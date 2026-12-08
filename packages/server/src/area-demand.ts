import { prisma, Prisma } from '@20mart/database';
import { resolveRange } from './analytics';
import { checkServiceability } from './delivery';
import { PINCODE_REGEX, prelaunchActive } from './settings';

const outsideCodes = ['NOT_SERVICEABLE', 'NOT_CONFIGURED'];

/** Classify at the time of a successful save, not using the PIN's current status at report time. */
export async function isOutsideLaunchPin(pincode: string | null, prelaunch?: boolean) {
  if (!pincode || !PINCODE_REGEX.test(pincode)) return false;
  try {
    if (!(prelaunch ?? await prelaunchActive())) return false;
    const result = await checkServiceability(pincode);
    return !result.serviceable && outsideCodes.includes(result.code);
  } catch {
    // Analytics must never break an add or drop its regular cart/wishlist event.
    return false;
  }
}

type AreaRow = { pincode: string; checks: bigint; carts: bigint; wishlistShoppers: bigint; products: bigint };
type ProductRow = { pincode: string; name: string; cartPicks: bigint; wishlistPicks: bigint; anonymousDays: bigint };

export async function getAreaDemand(raw: { pincode?: string }, now = new Date(), db: Pick<Prisma.TransactionClient, '$queryRaw'> = prisma) {
  const range = resolveRange({ range: '30d' }, now);
  const pincode = PINCODE_REGEX.test(raw.pincode ?? '') ? raw.pincode! : '';
  const filter = pincode ? Prisma.sql`AND "pincode" = ${pincode}` : Prisma.empty;
  const window = Prisma.sql`"occurredAt" >= (${range.start}::timestamptz AT TIME ZONE 'UTC') AND "occurredAt" < (${range.end}::timestamptz AT TIME ZONE 'UTC') AND "pincode" IS NOT NULL
    AND "source" = 'SERVER' ${filter}`;
  const [areas, products] = await Promise.all([
    db.$queryRaw<AreaRow[]>`
      SELECT "pincode",
        COUNT(*) FILTER (WHERE "name" = 'DELIVERY_CHECKED') AS checks,
        COUNT(DISTINCT "cartId") FILTER (WHERE "name" = 'CART_ITEM_ADDED') AS carts,
        COUNT(DISTINCT "userId") FILTER (WHERE "name" = 'WISHLIST_ADDED') AS "wishlistShoppers",
        COUNT(DISTINCT "productId") AS products
      FROM "AnalyticsEvent"
      WHERE ${window} AND (
        ("name" = 'DELIVERY_CHECKED' AND metadata->>'code' IN ('NOT_SERVICEABLE', 'NOT_CONFIGURED'))
        OR ("name" IN ('CART_ITEM_ADDED', 'WISHLIST_ADDED') AND metadata->>'outsideLaunch' = 'true')
      )
      GROUP BY "pincode"
      ORDER BY products DESC, checks DESC, "pincode"
      LIMIT 100
    `,
    db.$queryRaw<ProductRow[]>`
      WITH counts AS (
        SELECT "pincode", "productId",
          COUNT(DISTINCT "cartId") FILTER (WHERE "name" = 'CART_ITEM_ADDED') AS "cartPicks",
          COUNT(DISTINCT "userId") FILTER (WHERE "name" = 'WISHLIST_ADDED') AS "wishlistPicks",
          COUNT(DISTINCT (("occurredAt" + INTERVAL '330 minutes')::date)) FILTER (
            WHERE ("name" = 'CART_ITEM_ADDED' AND "cartId" IS NULL)
               OR ("name" = 'WISHLIST_ADDED' AND "userId" IS NULL)
          ) AS "anonymousDays"
        FROM "AnalyticsEvent"
        WHERE ${window} AND "name" IN ('CART_ITEM_ADDED', 'WISHLIST_ADDED')
          AND metadata->>'outsideLaunch' = 'true' AND "productId" IS NOT NULL
        GROUP BY "pincode", "productId"
      ), ranked AS (
        SELECT counts.*, ROW_NUMBER() OVER (
          PARTITION BY "pincode" ORDER BY ("cartPicks" + "wishlistPicks") DESC, "anonymousDays" DESC, "productId"
        ) AS rank
        FROM counts
      )
      SELECT ranked."pincode", COALESCE(p."name", 'Unavailable product') AS name,
        ranked."cartPicks", ranked."wishlistPicks", ranked."anonymousDays"
      FROM ranked LEFT JOIN "Product" p ON p.id = ranked."productId"
      WHERE rank <= 5
      ORDER BY ranked."pincode", rank
    `,
  ]);
  const byPin = new Map<string, { name: string; cartPicks: number; wishlistPicks: number; anonymousDays: number }[]>();
  for (const row of products) {
    const list = byPin.get(row.pincode) ?? [];
    list.push({ name: row.name, cartPicks: Number(row.cartPicks), wishlistPicks: Number(row.wishlistPicks), anonymousDays: Number(row.anonymousDays) });
    byPin.set(row.pincode, list);
  }
  return { pincode, areas: areas.map((row) => ({
    pincode: row.pincode, checks: Number(row.checks), carts: Number(row.carts),
    wishlistShoppers: Number(row.wishlistShoppers), products: Number(row.products), top: byPin.get(row.pincode) ?? [],
  })) };
}
