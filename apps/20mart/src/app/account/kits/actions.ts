'use server';

import { getCurrentCustomer } from '@20mart/server/next';
import { getProduct } from '../../../lib/catalog';

export async function loadKitProductOptions(slug: string) {
  if (typeof slug !== 'string' || slug.length > 180 || !(await getCurrentCustomer())) return null;
  const product = await getProduct(slug);
  if (!product) return null;
  return {
    id: product.id,
    bulkPriceTiers: product.bulkPriceTiers,
    bulkQuoteFromQty: product.bulkQuoteFromQty ?? null,
    options: product.variants.map(({ id, name, sellingPricePaise, stockState }) => ({ id, name, sellingPricePaise, stockState })),
  };
}
