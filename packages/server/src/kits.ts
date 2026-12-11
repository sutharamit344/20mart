import { prisma, type Prisma } from '@20mart/database';
import { bulkCartLimit, bulkUnitPrice, readBulkPriceTiers } from '@20mart/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { audit } from './audit';
import type { AdminContext } from './auth/admin';
import { badRequest, conflict, notFound } from './errors';
import { getStoreSettings } from './settings';
import { getCustomKitDiscount } from './admin-settings';
import { customKitOffer } from '@20mart/shared';

type Kind = 'READY_MADE' | 'CUSTOM';
const uuid=z.string().uuid();
const line=z.object({productId:uuid,variantId:uuid.nullish().transform(v=>v??null),quantity:z.number().int().min(1).max(99)}).strict();
const key=(l:{productId:string,variantId:string|null})=>l.productId+':'+(l.variantId??'');
const lines=(min:number)=>z.array(line).min(min).max(20).refine(l=>new Set(l.map(key)).size===l.length,'Select each option once');
const base=z.object({name:z.string().trim().min(2).max(80),description:z.string().trim().max(500).nullish().transform(v=>v||null),items:lines(2)}).strict();
const ready=base.extend({status:z.enum(['DRAFT','ACTIVE','HIDDEN']),featured:z.boolean(),sellingPricePaise:z.number().int().min(1).max(100000000).nullish().transform(v=>v??null)});
const add=z.object({kitId:uuid,items:lines(1).optional()}).strict();
const select={id:true,slug:true,name:true,description:true,kind:true,status:true,featured:true,sellingPricePaise:true,items:true,createdAt:true,updatedAt:true} satisfies Prisma.MerchKitSelect;
type Row=Prisma.MerchKitGetPayload<{select:typeof select}> & {user?:{name:string|null,email:string|null}|null};
const published={kind:'READY_MADE',status:'ACTIVE'} as const;
const slugFor=(s:string,id:string)=>(s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'kit')+'-'+id;

async function hydrate(rows:Row[], customer=false) {
 if(!rows.length) return [];
 const configs=rows.map(r=>lines(2).parse(r.items));
 const ids=[...new Set(configs.flatMap(l=>l.map(x=>x.productId)))];
 const [products, settings, offer]=await Promise.all([
  prisma.product.findMany({where:{id:{in:ids}},select:{id:true,name:true,slug:true,status:true,sellingPricePaise:true,bulkPriceTiers:true,bulkQuoteFromQty:true,
    category:{select:{status:true}},brand:{select:{status:true}},
    images:{orderBy:[{isPrimary:'desc'},{sortOrder:'asc'}],take:1,select:{url:true}},
    variants:{where:{status:'ACTIVE'},select:{id:true,name:true,sellingPricePaise:true}}}}),
  getStoreSettings(),
  rows.some(r => r.kind === 'CUSTOM') ? getCustomKitDiscount() : undefined,
 ]);
 const byId=new Map(products.map(p=>[p.id,p]));
 return rows.map((r,i)=>{
   const items=configs[i]!.map(l=>{
     const p=byId.get(l.productId),v=p?.variants.find(v=>v.id===l.variantId);
     const active=!!p&&p.status==='ACTIVE'&&p.category.status==='ACTIVE'&&(!p.brand||p.brand.status==='ACTIVE');
     const valid=active&&(l.variantId?!!v:!p!.variants.length);
     const tiers=readBulkPriceTiers(p?.bulkPriceTiers);
     const baseUnitPricePaise=valid?(v?.sellingPricePaise??p!.sellingPricePaise):0;
     const unitPricePaise=valid?bulkUnitPrice(baseUnitPricePaise,tiers,l.quantity):0;
     return {...l,name:active?p!.name:'Unavailable product',variantName:active?v?.name??null:null,slug:active?p!.slug:null,imageUrl:active?p!.images[0]?.url??null:null,
       unitPricePaise,baseUnitPricePaise,bulkPriceTiers:tiers,bulkQuoteFromQty:p?.bulkQuoteFromQty??null,lineTotalPaise:unitPricePaise*l.quantity,available:valid&&l.quantity<=bulkCartLimit(settings.maxQtyPerLine,tiers,p?.bulkQuoteFromQty)};
   });
   const {items:_raw,user,...other}=r;
   const itemsTotalPaise=items.reduce((n,l)=>n+l.lineTotalPaise,0);
   const totalPaise=r.kind==='CUSTOM' ? customKitOffer(offer,items,items.every(l=>l.available)).totalPaise : r.sellingPricePaise??itemsTotalPaise;
   return {...other,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),items,
     ...(customer?{customer:user??null}:{}),
     itemsTotalPaise,totalPaise,savingsPaise:itemsTotalPaise-totalPaise,pieceCount:items.reduce((n,l)=>n+l.quantity,0)};
 });
}
export type KitDto=Awaited<ReturnType<typeof hydrate>>[number];
export async function listPublicKits(featuredOnly=false,limit=60){return hydrate(await prisma.merchKit.findMany({where:{...published,...(featuredOnly?{featured:true}:{})},select,orderBy:[{featured:'desc'},{updatedAt:'desc'}],take:Math.max(1,Math.min(100,limit))}));}
export async function getPublicKit(slug:string){const row=await prisma.merchKit.findFirst({where:{...published,slug},select});return row?(await hydrate([row]))[0]!:null;}
export async function listAdminKits(kind:Kind, rawQ?:string, rawPage?:number){
 const q=rawQ?.trim().slice(0,80),pageSize=20,page=Math.max(1,Math.min(10000,Number.isSafeInteger(rawPage)?rawPage!:1));
 const where:Prisma.MerchKitWhereInput={kind,...(q?{OR:[{name:{contains:q,mode:'insensitive'}},...(kind==='CUSTOM'?[{user:{OR:[{name:{contains:q,mode:'insensitive' as const}},{email:{contains:q,mode:'insensitive' as const}}]}}]:[])]}:{})};
 const [rows,total]=await Promise.all([prisma.merchKit.findMany({where,select:{...select,user:{select:{name:true,email:true}}},orderBy:[{updatedAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize}),prisma.merchKit.count({where})]);
 return {items:await hydrate(rows,kind==='CUSTOM'),total,page,pageSize};
}
export async function getAdminKit(id:string,kind:Kind='READY_MADE'){
 const row=await prisma.merchKit.findFirst({where:{id:uuid.parse(id),kind},select:{...select,user:{select:{name:true,email:true}}}});
 if(!row)throw notFound('Kit');
 return (await hydrate([row],kind==='CUSTOM'))[0]!;
}
async function validate(data:z.infer<typeof base>){
 const now=new Date();
 const [v]=await hydrate([{...data,id:'',slug:'',kind:'CUSTOM',status:'DRAFT',featured:false,sellingPricePaise:null,createdAt:now,updatedAt:now}]);
 if(v!.items.some(l=>!l.available))throw badRequest('Choose active product options and check their quantities.');
}
export async function saveReadyKit(admin:AdminContext,raw:unknown,existingId?:string){
 const data=ready.parse(raw),id=existingId?uuid.parse(existingId):randomUUID();
 if(data.status!=='HIDDEN')await validate(data);
 const row=await prisma.$transaction(async tx=>{
  const result=existingId?await tx.merchKit.update({where:{id,kind:'READY_MADE'},data,select}):await tx.merchKit.create({data:{...data,id,slug:slugFor(data.name,id),kind:'READY_MADE'},select});
  await audit(tx,admin,{action:existingId?'Updated ready-made kit':'Created ready-made kit',category:'PRODUCT',entityType:'MerchKit',entityId:id,details:data.status});
  return result;
 });
 return (await hydrate([row]))[0]!;
}
export async function listCustomerKits(userId:string){return hydrate(await prisma.merchKit.findMany({where:{kind:'CUSTOM',userId},select,orderBy:{updatedAt:'desc'},take:50}));}
export async function getCustomerKit(userId:string,id:string){
 const row=await prisma.merchKit.findFirst({where:{id:uuid.parse(id),userId,kind:'CUSTOM'},select});if(!row)throw notFound('Kit');return (await hydrate([row]))[0]!;
}
export async function saveCustomerKit(userId:string,raw:unknown,existingId?:string){
 const data=base.parse(raw),id=existingId?uuid.parse(existingId):randomUUID();await validate(data);
 const row=await prisma.$transaction(async tx=>{
  if(existingId)return tx.merchKit.update({where:{id,userId,kind:'CUSTOM'},data,select});
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id"=${userId} FOR UPDATE`;
  if(await tx.merchKit.count({where:{userId,kind:'CUSTOM'}})>=50)throw conflict('Delete an old kit before saving another.');
  return tx.merchKit.create({data:{...data,id,userId,slug:slugFor('custom-kit',id),kind:'CUSTOM'},select});
 });
 return (await hydrate([row]))[0]!;
}
export async function deleteCustomerKit(userId:string,id:string){if(!(await prisma.merchKit.deleteMany({where:{id:uuid.parse(id),userId,kind:'CUSTOM'}})).count)throw notFound('Kit');}
export async function resolveKitForCart(userId:string|null,raw:unknown){
 const d=add.parse(raw),row=await prisma.merchKit.findFirst({where:{id:d.kitId,OR:[published,...(userId?[{kind:'CUSTOM' as const,userId}]:[])]},select});
 if(!row)throw notFound('Kit');
 const saved=lines(2).parse(row.items),q=new Map(saved.map(l=>[key(l),l.quantity]));
 if(d.items?.some(l=>l.quantity>(q.get(key(l))??0)))throw badRequest('Only items and quantities from this kit may be selected.');
 const unchanged=!d.items || (d.items.length===saved.length && d.items.every(l=>q.get(key(l))===l.quantity));
 return {kitId:row.id,kind:row.kind,name:row.name,items:d.items??saved,sellingPricePaise:unchanged?row.sellingPricePaise:null};
}
