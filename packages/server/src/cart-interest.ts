/**
 * Admin read-only view of what signed-in customers currently hold in their
 * active cart and wishlist. Guest (session-only) carts are not counted.
 */
import { prisma, Prisma } from '@20mart/database';
import { z } from 'zod';

export type ProductInterest = { cartCustomers: number; cartUnits: number; wishlists: number };

/** Per-product counts for a page of products: customers with it in an active cart, units, wishlists. */
export async function productInterestCounts(productIds: string[]): Promise<Map<string, ProductInterest>> {
  const out = new Map<string, ProductInterest>();
  if (productIds.length === 0) return out;
  const [carts, wishes] = await Promise.all([
    prisma.$queryRaw<{ productId: string; customers: bigint; units: bigint }[]>`
      SELECT ci."productId", COUNT(DISTINCT c."userId") AS customers, COALESCE(SUM(ci."quantity"), 0) AS units
        FROM "CartItem" ci JOIN "Cart" c ON c."id" = ci."cartId"
       WHERE c."status" = 'ACTIVE' AND c."userId" IS NOT NULL AND ci."productId" IN (${Prisma.join(productIds)})
       GROUP BY ci."productId"`,
    prisma.wishlistItem.groupBy({ by: ['productId'], where: { productId: { in: productIds } }, _count: { _all: true } }),
  ]);
  const get = (id: string) => out.get(id) ?? out.set(id, { cartCustomers: 0, cartUnits: 0, wishlists: 0 }).get(id)!;
  for (const r of carts) Object.assign(get(r.productId), { cartCustomers: Number(r.customers), cartUnits: Number(r.units) });
  for (const w of wishes) get(w.productId).wishlists = w._count._all;
  return out;
}

/** Per-customer counts for a page of customers: active-cart items (lines + units) and wishlist items. */
export async function customerInterestCounts(userIds: string[]) {
  const out = new Map<string, { cartItems: number; cartUnits: number; wishlist: number }>();
  if (userIds.length === 0) return out;
  const [carts, wishes] = await Promise.all([
    prisma.cart.findMany({ where: { userId: { in: userIds }, status: 'ACTIVE' }, select: { userId: true, items: { select: { quantity: true } } } }),
    prisma.wishlistItem.groupBy({ by: ['userId'], where: { userId: { in: userIds } }, _count: { _all: true } }),
  ]);
  const get = (id: string) => out.get(id) ?? out.set(id, { cartItems: 0, cartUnits: 0, wishlist: 0 }).get(id)!;
  for (const c of carts) {
    const e = get(c.userId!);
    e.cartItems += c.items.length;
    e.cartUnits += c.items.reduce((a, i) => a + i.quantity, 0);
  }
  for (const w of wishes) get(w.userId).wishlist = w._count._all;
  return out;
}

/** Items in one customer's active cart(s) and wishlist, with current product details. */
export async function customerCartAndWishlist(userId: string) {
  z.string().uuid().parse(userId);
  const product = { select: { id: true, name: true, sku: true, status: true, sellingPricePaise: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } } } as const;
  const [cartItems, wishlist] = await Promise.all([
    prisma.cartItem.findMany({
      where: { cart: { userId, status: 'ACTIVE' } },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true, quantity: true, addedPricePaise: true, createdAt: true, updatedAt: true,
        cart: { select: { couponCode: true } },
        product,
        variant: { select: { name: true, sku: true, sellingPricePaise: true, status: true } },
      },
    }),
    prisma.wishlistItem.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true, product } }),
  ]);
  const img = (p: { images: { url: string }[] }) => p.images[0]?.url ?? null;
  const cart = cartItems.map(({ product: p, variant: v, cart: c, ...i }) => {
    const pricePaise = v?.sellingPricePaise ?? p.sellingPricePaise;
    return {
      ...i,
      couponCode: c.couponCode,
      product: { id: p.id, name: p.name, sku: v?.sku ?? p.sku, status: p.status, image: img(p) },
      variantName: v?.name ?? null,
      pricePaise,
      lineTotalPaise: pricePaise * i.quantity,
    };
  });
  return {
    cart,
    cartTotalPaise: cart.reduce((a, i) => a + i.lineTotalPaise, 0),
    cartUnits: cart.reduce((a, i) => a + i.quantity, 0),
    cartCoupon: cart.find((i) => i.couponCode)?.couponCode ?? null,
    lastCartActivity: cart[0]?.updatedAt ?? null,
    wishlist: wishlist.map((w) => ({ id: w.id, addedAt: w.createdAt, product: { id: w.product.id, name: w.product.name, sku: w.product.sku, status: w.product.status, pricePaise: w.product.sellingPricePaise, image: img(w.product) } })),
  };
}
