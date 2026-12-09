
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@20mart/database';
import { addItem, setQuantity, getCart } from '../src/cart';
import { assertLinesCurrent } from '../src/orders';
import { updateProduct, getProductForAdmin } from '../src/catalog/products';
import { getPublicProduct } from '../src/catalog/public';
import { adminSession, createCustomer, makeSellable, resetDb, setupDelivery } from './helpers';

const tiers = [{ fromQty: 20, toQty: 49, unitPricePaise: 1800 }, { fromQty: 50, toQty: 99, unitPricePaise: 1700 }];
beforeEach(async () => { await resetDb(); await setupDelivery(); });

describe('bulk price flow', () => {
  it('saves in Admin, exposes table data, prices the existing cart and guards order pricing', async () => {
    const { ctx } = await adminSession('bulkadmin', ['SUPER_ADMIN']);
    const { product } = await makeSellable({ sku: 'BULK-E2E', stock: 120 });
    const { product: ordinary } = await makeSellable({ sku: 'BULK-ORDINARY', stock: 20 });
    await updateProduct(ctx, product.id, { bulkPriceTiers: [...tiers].reverse(), bulkQuoteFromQty: 100 });
    expect((await getProductForAdmin(product.id)).bulkPriceTiers).toEqual(tiers);
    expect(await getPublicProduct(product.slug)).toMatchObject({ bulkPriceTiers: tiers, bulkQuoteFromQty: 100 });
    const { user } = await createCustomer();
    const owner = { userId: user.id };
    const first = await addItem(owner, { productId: product.id, quantity: 19 });
    const lineId = first.cart.lines[0]!.id;
    expect(first.cart.lines[0]!.unitPricePaise).toBe(2000);
    expect(first.cart.subtotalPaise).toBe(38000);
    const twentyFive = await setQuantity(owner, lineId, { quantity: 25 });
    expect(twentyFive.subtotalPaise).toBe(45000);
    await expect(prisma.$transaction((tx) => assertLinesCurrent(tx, twentyFive.lines))).resolves.toBeUndefined();
    expect((await setQuantity(owner, lineId, { quantity: 50 })).subtotalPaise).toBe(85000);
    expect((await setQuantity(owner, lineId, { quantity: 19 })).subtotalPaise).toBe(38000);
    await expect(setQuantity(owner, lineId, { quantity: 100 })).rejects.toMatchObject({ code: 'BULK_QUOTE_REQUIRED' });
    expect((await getCart(owner)).lines[0]!.quantity).toBe(19);
    await expect(addItem(owner, { productId: ordinary.id, quantity: 11 })).rejects.toMatchObject({ code: 'QTY_LIMIT' });
    await updateProduct(ctx, product.id, { bulkPriceTiers: [{ ...tiers[0]!, unitPricePaise: 1750 }, tiers[1]!] });
    await expect(prisma.$transaction((tx) => assertLinesCurrent(tx, twentyFive.lines))).rejects.toMatchObject({ code: 'PRICE_CHANGED' });
  });
  it('rejects overlaps and tier prices above retail without saving', async () => {
    const { ctx } = await adminSession('bulkvalidator', ['SUPER_ADMIN']);
    const { product } = await makeSellable({ sku: 'BULK-VALIDATE' });
    await expect(updateProduct(ctx, product.id, { bulkPriceTiers: [tiers[0], { ...tiers[1], fromQty: 49 }] })).rejects.toThrow(/overlap/i);
    await expect(updateProduct(ctx, product.id, { bulkPriceTiers: [{ ...tiers[0], unitPricePaise: 2001 }] })).rejects.toThrow(/selling price/i);
    expect((await getProductForAdmin(product.id)).bulkPriceTiers).toEqual([]);
  });
});
