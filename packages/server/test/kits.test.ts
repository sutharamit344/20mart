import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@20mart/database';
import { addItem, addKitToCart, getCart, mergeGuestCart, removeKitFromCart } from '../src/cart';
import { createAddress } from '../src/addresses';
import { getCheckoutSummary } from '../src/checkout';
import { CONFIG_SECTIONS, getCustomKitDiscount } from '../src/admin-settings';
import { customKitOffer } from '@20mart/shared';
import { deleteCustomerKit, getCustomerKit, getPublicKit, listAdminKits, listPublicKits, resolveKitForCart, saveCustomerKit } from '../src/kits';
import { placeOrder } from '../src/orders';
import { VALID_ADDRESS, createCustomer, makeSellable, resetDb, setupDelivery } from './helpers';

beforeEach(async()=>{await resetDb();await setupDelivery();});
async function products(){
 const a=(await makeSellable({sku:'KIT-A',name:'Peeler <plain>',pricePaise:2000,stock:40})).product;
 const b=(await makeSellable({sku:'KIT-B',name:'Strainer',pricePaise:4000,stock:40})).product;
 const items=[{productId:a.id,variantId:null,quantity:2},{productId:b.id,variantId:null,quantity:1}];
 return {a,b,items};
}
async function ready(items: Awaited<ReturnType<typeof products>>['items'],sellingPricePaise:number){
 return prisma.merchKit.create({data:{name:'Kitchen Starter Kit',slug:'kitchen-starter-test',kind:'READY_MADE',featured:true,status:'ACTIVE',items,sellingPricePaise}});
}
describe('merch kits',()=>{
 it('counts product IDs, not variants or quantities, and checks both exact thresholds',()=>{
  const rule={enabled:true,minProducts:3,minSubtotalPaise:19900,amountPaise:2000};
  const items=[{productId:'a',quantity:2,unitPricePaise:4000},{productId:'b',quantity:1,unitPricePaise:6000},{productId:'c',quantity:1,unitPricePaise:5900}];
  expect(customKitOffer(rule,items)).toMatchObject({products:3,savingsPaise:2000,totalPaise:17900});
  expect(customKitOffer(rule,[...items.slice(0,2),{...items[2]!,productId:'a'}])).toMatchObject({products:2,savingsPaise:0,productsRemaining:1});
  expect(customKitOffer(rule,[...items.slice(0,2),{...items[2]!,unitPricePaise:5899}])).toMatchObject({subtotalRemainingPaise:1,savingsPaise:0});
  expect(customKitOffer(rule,items,false).savingsPaise).toBe(0);
  expect(CONFIG_SECTIONS.custom_kit_discount.safeParse({...rule,amountPaise:19900}).success).toBe(false);
 });
 it('applies the enabled custom offer in My Kits, cart, checkout summary and the placed order',async()=>{
  const {items,a}=await products(), {user}=await createCustomer(), owner={userId:user.id};
  const address=await createAddress(user.id,VALID_ADDRESS);
  const rule={enabled:true,minProducts:2,minSubtotalPaise:8000,amountPaise:1201};
  expect((await getCustomKitDiscount()).enabled).toBe(false);
  await prisma.businessConfigurations.create({data:{section:'custom_kit_discount',values:rule}});
  const kit=await saveCustomerKit(user.id,{name:'Eligible custom kit',items});
  expect(kit).toMatchObject({itemsTotalPaise:8000,totalPaise:6799,savingsPaise:1201});
  await addItem(owner,{productId:a.id,quantity:1});
  const {cart}=await addKitToCart(owner,{kitId:kit.id});
  expect(cart).toMatchObject({subtotalPaise:8799,customKitSavingsPaise:1201});
  expect(cart.kitGroups?.[0]).toMatchObject({sellingPricePaise:6799,customOffer:true});
  await prisma.businessConfigurations.update({where:{section:'custom_kit_discount'},data:{values:{...rule,enabled:false}}});
  expect(await getCart(owner)).toMatchObject({subtotalPaise:10000,customKitSavingsPaise:0});
  await prisma.businessConfigurations.update({where:{section:'custom_kit_discount'},data:{values:rule}});
  const preview=await getCheckoutSummary(user.id,address.id);
  expect(preview.cart).toMatchObject({subtotalPaise:8799,customKitSavingsPaise:1201});
  const placed=await placeOrder(user.id,{addressId:address.id,paymentMethod:'CASH_ON_DELIVERY',idempotencyKey:randomUUID()});
  const order=await prisma.order.findUniqueOrThrow({where:{orderNumber:placed.orderNumber},include:{items:true}});
  expect(order.subtotalPaise).toBe(8799);
  expect(order.items.reduce((n,l)=>n+l.totalPricePaise,0)).toBe(8799);
 });
 it('keeps custom kits private and only lists published ready-made kits publicly',async()=>{
  const {items}=await products();
  const a=await createCustomer('owner'),b=await createCustomer('other');
  const custom=await saveCustomerKit(a.user.id,{name:'My private kit',items});
  const publicKit=await ready(items,6501);
  expect((await listPublicKits(true)).map(k=>k.id)).toEqual([publicKit.id]);
  expect(await getPublicKit(custom.slug)).toBeNull();
  expect((await listAdminKits('CUSTOM')).items[0]).toMatchObject({id:custom.id,customer:{email:a.user.email}});
  expect((await getCustomerKit(a.user.id,custom.id)).totalPaise).toBe(8000);
  await expect(getCustomerKit(b.user.id,custom.id)).rejects.toMatchObject({status:404});
  await expect(deleteCustomerKit(b.user.id,custom.id)).rejects.toMatchObject({status:404});
  await expect(resolveKitForCart(null,{kitId:custom.id})).rejects.toMatchObject({status:404});
  await expect(saveCustomerKit(a.user.id,{name:'Price injection',items,sellingPricePaise:1})).rejects.toThrow();
  await prisma.merchKit.update({where:{id:publicKit.id},data:{status:'HIDDEN'}});
  expect(await listPublicKits()).toHaveLength(0);
 });
 it.each([6501,9001])('charges fixed kit price %s exactly in cart and checkout',async selling=>{
  const {items,a}=await products(), kit=await ready(items,selling);
  const {user}=await createCustomer();
  const address=await createAddress(user.id,VALID_ADDRESS),owner={userId:user.id};
  const detail=await getPublicKit(kit.slug);
  expect(detail).toMatchObject({totalPaise:selling,itemsTotalPaise:8000,savingsPaise:8000-selling});
  await addItem(owner,{productId:a.id,quantity:1});
  const {cart}=await addKitToCart(owner,{kitId:kit.id});
  expect(cart.subtotalPaise).toBe(selling+2000);
  expect(cart.kitGroups?.[0]).toMatchObject({kitId:kit.id,kitSlug:kit.slug,sellingPricePaise:selling});
  expect(cart.lines.reduce((n,l)=>n+l.lineTotalPaise,0)).toBe(selling+2000);
  const placed=await placeOrder(user.id,{addressId:address.id,paymentMethod:'CASH_ON_DELIVERY',idempotencyKey:randomUUID()});
  const order=await prisma.order.findUniqueOrThrow({where:{orderNumber:placed.orderNumber},include:{items:true,payments:true}});
  expect(order.subtotalPaise).toBe(selling+2000);
  expect(order.payments[0]?.amountPaise).toBe(order.totalPaise);
  expect(order.items.reduce((n,l)=>n+l.totalPricePaise,0)).toBe(selling+2000);
 });
 it('charges ordinary item totals after customization and removes only group quantities',async()=>{
  const {items,a,b}=await products(),kit=await ready(items,6500),{user}=await createCustomer();
  const owner={userId:user.id};
  await addItem(owner,{productId:b.id,quantity:1});
  const {cart}=await addKitToCart(owner,{kitId:kit.id,items:[{productId:b.id,quantity:1}]});
  expect(cart.subtotalPaise).toBe(8000);
  expect(cart.kitGroups?.[0]?.sellingPricePaise).toBeNull();
  const after=await removeKitFromCart(owner,cart.kitGroups![0]!.id);
  expect(after.lines.map(l=>[l.productId,l.quantity])).toEqual([[b.id,1]]);
  await expect(addKitToCart(owner,{kitId:kit.id,items:[{productId:a.id,quantity:3}]})).rejects.toMatchObject({status:400});
 });
 it('keeps just one ready-made kit when two add requests overlap, including legacy carts',async()=>{
  const {items,a}=await products(),kit=await ready(items,6500),{user}=await createCustomer();
  const owner={userId:user.id};
  await addItem(owner,{productId:a.id,quantity:1});
  await Promise.all([addKitToCart(owner,{kitId:kit.id}),addKitToCart(owner,{kitId:kit.id})]);
  const added=await getCart(owner);
  expect(added.kitGroups).toHaveLength(1);
  expect(added.subtotalPaise).toBe(8500);
  const {kitId: _storedKitId, ...legacyGroup}=added.kitGroups![0]!;
  await prisma.cart.updateMany({where:{userId:user.id,status:'ACTIVE'},data:{kitGroups:[legacyGroup]}});
  const retry=await addKitToCart(owner,{kitId:kit.id});
  expect(retry.cart.kitGroups).toHaveLength(1);
  expect(retry.cart.kitGroups?.[0]?.kitSlug).toBe(kit.slug);
  expect(retry.cart.subtotalPaise).toBe(8500);
 });
 it('retains an intact guest kit after signing in',async()=>{
  const {items}=await products(),kit=await ready(items,6500),{user}=await createCustomer();
  const guest=await addKitToCart(null,{kitId:kit.id});
  expect(guest.newGuestToken).toBeTruthy();
  await mergeGuestCart(guest.newGuestToken,user.id);
  const cart=await getCart({userId:user.id});
  expect(cart.kitGroups?.[0]?.sellingPricePaise).toBe(6500);
  expect(cart.subtotalPaise).toBe(6500);
 });
});
