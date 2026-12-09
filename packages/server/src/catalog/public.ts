import { prisma, type Prisma } from '@20mart/database';
import { readBulkPriceTiers,
  discountPercent,
  stockStateOf,
  type Paginated,
  type StorefrontCategory,
  type StorefrontProduct,
  type StorefrontProductDetail,
} from '@20mart/shared';
import { z } from 'zod';
import { productStockState, bestLineStock, type StockRow } from '../fulfillment';
import { prelaunchActive } from '../settings';

const inventoryStockSelect = {
  id: true,
  warehouseId: true,
  productId: true,
  variantId: true,
  availableQuantity: true,
  reservedQuantity: true,
  safetyStock: true,
  lowStockThreshold: true,
} satisfies Prisma.InventorySelect;
type InvStock = Prisma.InventoryGetPayload<{ select: typeof inventoryStockSelect }>;
const toStockRow = (r: InvStock): StockRow => ({
  inventoryId: r.id,
  warehouseId: r.warehouseId,
  productId: r.productId,
  variantId: r.variantId,
  sellable: Math.max(0, r.availableQuantity - r.reservedQuantity - r.safetyStock),
  lowStockThreshold: r.lowStockThreshold,
});

/** A product is publicly visible only when it, its category and (if set) its brand are active. */
export const visibleProductWhere: Prisma.ProductWhereInput = {
  status: 'ACTIVE',
  category: { status: 'ACTIVE' },
  OR: [{ brandId: null }, { brand: { status: 'ACTIVE' } }],
};

const cardSelect = {
  id: true,
  slug: true,
  name: true,
  shortDescription: true,
  sellingPricePaise: true,
  mrpPaise: true,
  isFeatured: true,
  brand: { select: { name: true, slug: true } },
  category: { select: { name: true, slug: true } },
  images: { where: { isPrimary: true }, take: 1, select: { url: true, altText: true } },
  // Location-agnostic (these pages are cached): stock at ACTIVE warehouses only. The customer's
  // delivery location is applied on top via /api/availability, cart and checkout.
  inventories: {
    where: { warehouse: { status: 'ACTIVE' }, OR: [{ variantId: null }, { variant: { status: 'ACTIVE' } }] },
    select: inventoryStockSelect,
  },
  // Presence check scoped to these products (a relation _count would aggregate every variant row).
  variants: { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 },
} satisfies Prisma.ProductSelect;

type CardRow = Prisma.ProductGetPayload<{ select: typeof cardSelect }>;

function toCard(p: CardRow, prelaunch = false): StorefrontProduct {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    shortDescription: p.shortDescription,
    sellingPricePaise: p.sellingPricePaise,
    mrpPaise: p.mrpPaise,
    discountPercent: discountPercent(p.sellingPricePaise, p.mrpPaise),
    brand: p.brand,
    category: p.category,
    image: p.images[0] ? { url: p.images[0].url, alt: p.images[0].altText || p.name } : null,
    // Pre-launch: no stock is held yet, so items stay addable to a shopping list (never sold).
    stockState: prelaunch ? 'IN_STOCK' : productStockState(p.inventories.map(toStockRow), p.variants.length > 0).state,
    isFeatured: p.isFeatured,
    hasVariants: p.variants.length > 0,
  };
}

// Query-string booleans: only true/'true'/'1' count (z.coerce.boolean would treat 'false' as true).
const flag = z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).optional();

export const publicProductQuery = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
  q: z.string().trim().max(80).optional().transform((v) => v || undefined),
  category: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(80).optional(),
  /** Exact merchandising price point in paise (e.g. 2000 = ₹20 collection). */
  pricePoint: z.coerce.number().int().min(1).max(10_000_000).optional(),
  /** Only products that can be bought right now. */
  inStock: flag,
  sort: z
    .enum(['featured', 'popular', 'newest', 'price_asc', 'price_desc', 'name_asc'])
    .default('featured')
    .transform((s) => (s === 'popular' ? 'featured' : s)),
  minPrice: z.coerce.number().int().min(0).max(10_000_000).optional(),
  maxPrice: z.coerce.number().int().min(1).max(10_000_000).optional(),
  featured: flag,
  deals: flag,
});
export type PublicProductQuery = z.input<typeof publicProductQuery>;

export async function listPublicProducts(raw: PublicProductQuery = {}): Promise<Paginated<StorefrontProduct>> {
  const query = publicProductQuery.parse(raw);
  const prelaunch = await prelaunchActive();
  const and: Prisma.ProductWhereInput[] = [visibleProductWhere];
  if (query.category) and.push({ OR: [{ category: { slug: query.category } }, { category: { parent: { slug: query.category } } }] });
  if (query.brand) and.push({ brand: { slug: query.brand } });
  if (query.pricePoint) and.push({ pricePoint: { amountPaise: query.pricePoint, isActive: true } });
  if (query.inStock && !prelaunch) {
    // Sellable stock (after reservations and safety stock) at an ACTIVE warehouse,
    // on the product row (no variants) or on an active variant row.
    const rows = await prisma.$queryRaw<{ productId: string }[]>`
      SELECT DISTINCT i."productId" FROM "Inventory" i
        JOIN "Warehouse" w ON w."id" = i."warehouseId" AND w."status" = 'ACTIVE'
        LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
       WHERE i."availableQuantity" - i."reservedQuantity" - i."safetyStock" > 0
         AND (i."variantId" IS NULL OR v."status" = 'ACTIVE')`;
    and.push({ id: { in: rows.map((r) => r.productId) } });
  }
  if (query.minPrice) and.push({ sellingPricePaise: { gte: query.minPrice } });
  if (query.maxPrice) and.push({ sellingPricePaise: { lte: query.maxPrice } });
  if (query.featured) and.push({ isFeatured: true });
  if (query.q) {
    and.push({
      OR: [
        { name: { contains: query.q, mode: 'insensitive' } },
        { sku: { contains: query.q, mode: 'insensitive' } },
        { variants: { some: { status: 'ACTIVE', sku: { contains: query.q, mode: 'insensitive' } } } },
        { shortDescription: { contains: query.q, mode: 'insensitive' } },
        { brand: { name: { contains: query.q, mode: 'insensitive' } } },
        { category: { name: { contains: query.q, mode: 'insensitive' } } },
      ],
    });
  }
  if (query.deals) {
    // "Deal" = selling price below MRP (column comparison via field reference).
    and.push({ sellingPricePaise: { lt: prisma.product.fields.mrpPaise } });
  }
  const where: Prisma.ProductWhereInput = { AND: and };
  const orderBy: Prisma.ProductOrderByWithRelationInput[] =
    query.sort === 'price_asc'
      ? [{ sellingPricePaise: 'asc' }, { name: 'asc' }]
      : query.sort === 'price_desc'
        ? [{ sellingPricePaise: 'desc' }, { name: 'asc' }]
        : query.sort === 'newest'
          ? [{ publishedAt: 'desc' }, { createdAt: 'desc' }]
          : query.sort === 'name_asc'
            ? [{ name: 'asc' }]
            : [{ isFeatured: 'desc' }, { publishedAt: 'desc' }, { name: 'asc' }];

  const [rows, total] = await Promise.all([
    prisma.product.findMany({ where, orderBy, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: cardSelect }),
    prisma.product.count({ where }),
  ]);
  return { items: rows.map((r) => toCard(r, prelaunch)), total, page: query.page, pageSize: query.pageSize };
}

/** Public cards for a set of ids (wishlist/cart hydration). Order follows `ids`. */
export async function getPublicProductsByIds(ids: string[], limit = 60): Promise<StorefrontProduct[]> {
  const unique = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, limit);
  if (!unique.length) return [];
  const [rows, prelaunch] = await Promise.all([
    prisma.product.findMany({ where: { AND: [visibleProductWhere, { id: { in: unique } }] }, select: cardSelect }),
    prelaunchActive(),
  ]);
  const byId = new Map(rows.map((r) => [r.id, toCard(r, prelaunch)]));
  return unique.map((id) => byId.get(id)).filter((p): p is StorefrontProduct => !!p);
}

export async function getPublicProduct(slug: string): Promise<StorefrontProductDetail | null> {
  if (!/^[a-z0-9-]{1,100}$/.test(slug)) return null;
  const p = await prisma.product.findFirst({
    where: { AND: [visibleProductWhere, { slug }] },
    select: {
      ...cardSelect,
      sku: true,
      bulkPriceTiers: true,
      bulkQuoteFromQty: true,
      description: true,
      seoTitle: true,
      seoDescription: true,
      images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], select: { url: true, altText: true } },
      variants: {
        where: { status: 'ACTIVE' },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          name: true,
          sellingPricePaise: true,
          mrpPaise: true,
          inventories: { where: { warehouse: { status: 'ACTIVE' } }, select: inventoryStockSelect },
        },
      },
    },
  });
  if (!p) return null;
  const prelaunch = await prelaunchActive();
  const card = toCard({ ...p, images: p.images.slice(0, 1) }, prelaunch);
  return {
    ...card,
    sku: p.sku,
    bulkPriceTiers: readBulkPriceTiers(p.bulkPriceTiers),
    bulkQuoteFromQty: p.bulkQuoteFromQty,
    description: p.description,
    seoTitle: p.seoTitle,
    seoDescription: p.seoDescription,
    prelaunch,
    images: p.images.map((i) => ({ url: i.url, alt: i.altText || p.name })),
    variants: p.variants.map((v) => {
      const inv = bestLineStock(v.inventories.map(toStockRow), p.id, v.id);
      return {
        id: v.id,
        name: v.name,
        sellingPricePaise: v.sellingPricePaise,
        mrpPaise: v.mrpPaise,
        stockState: prelaunch ? 'IN_STOCK' : inv ? stockStateOf(inv.sellable, inv.lowStockThreshold) : 'OUT',
      };
    }),
  };
}

export async function getRelatedProducts(productId: string, categorySlug: string, limit = 5): Promise<StorefrontProduct[]> {
  const rows = await prisma.product.findMany({
    where: { AND: [visibleProductWhere, { category: { slug: categorySlug } }, { id: { not: productId } }] },
    orderBy: [{ isFeatured: 'desc' }, { publishedAt: 'desc' }],
    take: limit,
    select: cardSelect,
  });
  const prelaunch = await prelaunchActive();
  return rows.map((r) => toCard(r, prelaunch));
}

const visibleCountFilter = { where: visibleProductWhere } as const;

export async function listPublicCategories(): Promise<StorefrontCategory[]> {
  const rows = await prisma.category.findMany({
    where: { status: 'ACTIVE', parentId: null },
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      imageUrl: true,
      _count: { select: { products: visibleCountFilter } },
    },
  });
  return rows.map(({ _count, ...c }) => ({ ...c, productCount: _count.products }));
}

export async function getPublicCategory(slug: string) {
  if (!/^[a-z0-9-]{1,100}$/.test(slug)) return null;
  const c = await prisma.category.findFirst({
    where: { slug, status: 'ACTIVE' },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      imageUrl: true,
      seoTitle: true,
      seoDescription: true,
      _count: { select: { products: visibleCountFilter } },
      children: {
        where: { status: 'ACTIVE' },
        orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, slug: true },
      },
    },
  });
  if (!c) return null;
  const { _count, ...rest } = c;
  return { ...rest, productCount: _count.products };
}

export async function searchSuggestions(q: string, limit = 8) {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const rows = await prisma.product.findMany({
    where: {
      AND: [
        visibleProductWhere,
        {
          OR: [
            { name: { contains: term, mode: 'insensitive' } },
            { sku: { contains: term, mode: 'insensitive' } },
            { brand: { name: { contains: term, mode: 'insensitive' } } },
            { category: { name: { contains: term, mode: 'insensitive' } } },
          ],
        },
      ],
    },
    orderBy: [{ isFeatured: 'desc' }, { name: 'asc' }],
    take: Math.min(limit, 10),
    select: { slug: true, name: true, sellingPricePaise: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } },
  });
  return rows.map((r) => ({ slug: r.slug, name: r.name, sellingPricePaise: r.sellingPricePaise, imageUrl: r.images[0]?.url ?? null }));
}

/** Active brands that have at least one visible product (for the storefront brand filter). */
export async function listPublicBrands() {
  const rows = await prisma.brand.findMany({
    where: { status: 'ACTIVE', products: { some: visibleProductWhere } },
    orderBy: { name: 'asc' },
    select: { name: true, slug: true, _count: { select: { products: { where: visibleProductWhere } } } },
  });
  return rows.map((b) => ({ name: b.name, slug: b.slug, productCount: b._count.products }));
}

export async function listPublicPricePoints() {
  return prisma.pricePoint.findMany({ where: { isActive: true }, orderBy: [{ displayOrder: 'asc' }, { amountPaise: 'asc' }], select: { amountPaise: true, label: true } });
}

/**
 * Popular = most units sold in confirmed/paid orders over the last 30 days.
 * Falls back to featured/newest when there is no sales history yet (no invented data).
 */
export async function listPopularProducts(limit = 10): Promise<StorefrontProduct[]> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const top = await prisma.orderItem.groupBy({
    by: ['productId'],
    where: { order: { createdAt: { gte: since }, status: { in: ['CONFIRMED', 'PROCESSING', 'PACKED', 'READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED'] } } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: 'desc' } },
    take: limit * 2,
  });
  const ranked = await getPublicProductsByIds(top.map((t) => t.productId));
  if (ranked.length >= limit) return ranked.slice(0, limit);
  const filler = await listPublicProducts({ sort: 'featured', pageSize: limit, inStock: true });
  const seen = new Set(ranked.map((p) => p.id));
  return [...ranked, ...filler.items.filter((p) => !seen.has(p.id))].slice(0, limit);
}

/** Max URLs in one sitemap file (protocol limit is 50,000). */
export const SITEMAP_LIMIT = 45_000;

/**
 * Public URLs for sitemap.xml: only what a visitor can actually open (visible products,
 * active categories, live campaigns). Selects slugs and timestamps only.
 */
export async function listSitemapEntries(now = new Date()) {
  const [products, categories, campaigns] = await Promise.all([
    prisma.product.findMany({ where: visibleProductWhere, orderBy: { updatedAt: 'desc' }, take: SITEMAP_LIMIT, select: { slug: true, updatedAt: true } }),
    prisma.category.findMany({ where: { status: 'ACTIVE', OR: [{ parentId: null }, { parent: { status: 'ACTIVE' } }] }, select: { slug: true, updatedAt: true } }),
    prisma.campaign.findMany({
      where: { isActive: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      take: 200,
      select: { slug: true, updatedAt: true },
    }),
  ]);
  return { products, categories, campaigns };
}
