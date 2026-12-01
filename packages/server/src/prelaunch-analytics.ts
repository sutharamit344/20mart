import { prisma, Prisma } from '@20mart/database';
import { z } from 'zod';
import type { AdminContext } from './auth/admin';
import { audit } from './audit';
import { badRequest, notFound } from './errors';
import { resolveRange } from './analytics';
import { PINCODE_REGEX } from './settings';
import { getLaunchTarget } from './admin-settings';

/**
 * Pre-launch demand analytics (Phase 3). Interest, not sales: nothing here reads orders, payments or
 * revenue, and reserved/activated rewards are never counted as money.
 *
 * Definitions (all dates are IST days; the range is [start, end) from resolveRange):
 *  - Unique customer: a pre-launch registration (one per verified mobile) with ≥1 submission in the range.
 *    Erased registrations still count (anonymous demand), but expose no personal data.
 *  - Submission: one saved shopping list (PrelaunchSubmission row). Updates are additional submissions.
 *  - Returning customer: a unique customer with ≥2 submissions up to the end of the range.
 *  - Demand (products, units, cart value): each customer's LATEST list submitted within the range, so a
 *    customer who updates their list is counted once, with what they want now (history, not just the cart).
 *  - Attribution: first touch stored on the registration (UTM / referrer / landing page). Missing = "(none)".
 *  - Category: the category recorded with the list at submission (Phase 3.1+), else the product's current one.
 *  - Launch target (area, PIN codes, goal) comes from Admin Settings (BusinessConfigurations "prelaunch_target").
 *  - Funnel: impressions and views = consenting visitors; adds = events (repeats included); form opens = carts per IST day;
 *    submissions = carts (from the registration's own data); registrations = customers. Event cart ids exist
 *    only for visitors who allowed analytics, so conversion % is computed among those identifiable carts.
 */

export const NONE = '(none)';

const slug = z.string().trim().max(80).optional().transform((v) => (v ? v.toLowerCase() : undefined));
export const prelaunchAnalyticsQuery = z.object({
  pincode: z.string().trim().regex(PINCODE_REGEX).optional().catch(undefined),
  source: slug.catch(undefined),
  campaign: slug.catch(undefined),
  category: z.string().uuid().optional().catch(undefined),
  product: z.string().uuid().optional().catch(undefined),
});

type Filters = z.infer<typeof prelaunchAnalyticsQuery>;
const num = (v: unknown) => Number(v ?? 0);

/** Registration-level filters (PIN, source, campaign) as SQL on alias r. */
function regConditions(f: Filters): Prisma.Sql[] {
  const c: Prisma.Sql[] = [];
  if (f.pincode) c.push(Prisma.sql`r."pincode" = ${f.pincode}`);
  if (f.source) c.push(f.source === NONE ? Prisma.sql`r."utmSource" IS NULL` : Prisma.sql`r."utmSource" = ${f.source}`);
  if (f.campaign) c.push(f.campaign === NONE ? Prisma.sql`r."utmCampaign" IS NULL` : Prisma.sql`r."utmCampaign" = ${f.campaign}`);
  return c;
}

/** Product/category filters on a latest-list row (alias l): the customer's list contains it. */
function listConditions(f: Filters): Prisma.Sql[] {
  const c: Prisma.Sql[] = [];
  if (f.product) c.push(Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements(l."items") fi WHERE fi->>'productId' = ${f.product})`);
  if (f.category) {
    c.push(
      Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements(l."items") fi LEFT JOIN "Product" fp ON fp."id" = fi->>'productId' WHERE coalesce(fi->>'categoryId', fp."categoryId") = ${f.category})`
    );
  }
  return c;
}

const and = (parts: Prisma.Sql[]) => (parts.length ? Prisma.sql`AND ${Prisma.join(parts, ' AND ')}` : Prisma.empty);

/** IST calendar day (YYYY-MM-DD) of a timestamp column stored in UTC. */
const istDaySql = (col: Prisma.Sql) => Prisma.sql`to_char(${col} + interval '330 minutes', 'YYYY-MM-DD')`;

/**
 * The full dashboard for one filter set. Every query is bounded by the date range (indexed columns),
 * except the target progress (all time, one PIN) and the reward status counts (current state).
 */
export async function getPrelaunchAnalytics(raw: Record<string, unknown> = {}, now = new Date()) {
  const range = resolveRange({ range: raw.range ?? '30d', from: raw.from, to: raw.to }, now);
  const f = prelaunchAnalyticsQuery.parse(raw);
  const { start, end } = range;
  const regWhere = and(regConditions(f));
  const listWhere = and(listConditions(f));

  // Submissions in range (with their registration's filter fields) and each customer's latest list.
  const base = Prisma.sql`
    sub AS (
      SELECT s."id", s."registrationId", s."submittedAt", s."sequence", s."cartValuePaise", s."totalQuantity", s."items", s."cartId",
             r."pincode", r."utmSource", r."utmCampaign"
        FROM "PrelaunchSubmission" s
        JOIN "PrelaunchRegistration" r ON r."id" = s."registrationId"
       WHERE s."submittedAt" >= ${start} AND s."submittedAt" < ${end} ${regWhere}
    ),
    latest_all AS (SELECT DISTINCT ON ("registrationId") * FROM sub ORDER BY "registrationId", "submittedAt" DESC, "sequence" DESC),
    latest AS (SELECT l.* FROM latest_all l WHERE TRUE ${listWhere}),
    scoped_sub AS (SELECT s.* FROM sub s WHERE s."registrationId" IN (SELECT "registrationId" FROM latest))`;

  const [kpiRows, dayRows, pinRows, productRows, categoryRows, sourceRows, campaignRows, landingRows, referrerRows] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      WITH ${base}
      SELECT
        (SELECT count(*) FROM latest) AS customers,
        (SELECT count(*) FROM scoped_sub) AS submissions,
        (SELECT count(*) FROM latest l WHERE (SELECT count(*) FROM "PrelaunchSubmission" x WHERE x."registrationId" = l."registrationId" AND x."submittedAt" < ${end}) >= 2) AS returning,
        (SELECT count(*) FROM latest l JOIN "PrelaunchRegistration" r ON r."id" = l."registrationId" WHERE r."firstSubmittedAt" >= ${start}) AS new_customers,
        (SELECT coalesce(round(avg("cartValuePaise")), 0) FROM latest) AS avg_cart,
        (SELECT coalesce(sum("cartValuePaise"), 0) FROM latest) AS total_cart,
        (SELECT coalesce(sum("totalQuantity"), 0) FROM latest) AS units,
        (SELECT count(DISTINCT i->>'productId') FROM latest l, jsonb_array_elements(l."items") i) AS products,
        (SELECT count(DISTINCT "pincode") FROM latest) AS pincodes`,
    prisma.$queryRaw<{ day: string; submissions: bigint; customers: bigint }[]>`
      WITH ${base}
      SELECT ${istDaySql(Prisma.sql`"submittedAt"`)} AS day, count(*) AS submissions, count(DISTINCT "registrationId") AS customers
        FROM scoped_sub GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ pincode: string; customers: bigint; units: bigint; value: bigint }[]>`
      WITH ${base}
      SELECT "pincode", count(*) AS customers, coalesce(sum("totalQuantity"), 0) AS units, coalesce(sum("cartValuePaise"), 0) AS value
        FROM latest GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 50`,
    prisma.$queryRaw<{ product_id: string; name: string; customers: bigint; units: bigint; value: bigint }[]>`
      WITH ${base}
      SELECT i->>'productId' AS product_id, max(i->>'productName') AS name, count(DISTINCT l."registrationId") AS customers,
             sum((i->>'quantity')::int) AS units, sum((i->>'lineTotalPaise')::int) AS value
        FROM latest l, jsonb_array_elements(l."items") i
       GROUP BY 1 ORDER BY 4 DESC, 3 DESC LIMIT 20`,
    prisma.$queryRaw<{ category_id: string | null; name: string | null; customers: bigint; units: bigint }[]>`
      WITH ${base}
      SELECT c."id" AS category_id, c."name" AS name, count(DISTINCT l."registrationId") AS customers, sum((i->>'quantity')::int) AS units
        FROM latest l CROSS JOIN LATERAL jsonb_array_elements(l."items") i
        LEFT JOIN "Product" p ON p."id" = i->>'productId'
        LEFT JOIN "Category" c ON c."id" = coalesce(i->>'categoryId', p."categoryId")
       GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 20`,
    prisma.$queryRaw<{ source: string | null; customers: bigint; submissions: bigint }[]>`
      WITH ${base}
      SELECT l."utmSource" AS source, count(*) AS customers,
             (SELECT count(*) FROM scoped_sub s WHERE s."utmSource" IS NOT DISTINCT FROM l."utmSource") AS submissions
        FROM latest l GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
    prisma.$queryRaw<{ source: string | null; campaign: string | null; customers: bigint; submissions: bigint }[]>`
      WITH ${base}
      SELECT l."utmSource" AS source, l."utmCampaign" AS campaign, count(*) AS customers,
             (SELECT count(*) FROM scoped_sub s WHERE s."utmSource" IS NOT DISTINCT FROM l."utmSource" AND s."utmCampaign" IS NOT DISTINCT FROM l."utmCampaign") AS submissions
        FROM latest l GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 30`,
    prisma.$queryRaw<{ value: string | null; customers: bigint }[]>`
      WITH ${base}
      SELECT r."landingPath" AS value, count(*) AS customers FROM latest l JOIN "PrelaunchRegistration" r ON r."id" = l."registrationId" GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    prisma.$queryRaw<{ value: string | null; customers: bigint }[]>`
      WITH ${base}
      SELECT r."referrerHost" AS value, count(*) AS customers FROM latest l JOIN "PrelaunchRegistration" r ON r."id" = l."registrationId" GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
  ]);

  const k = kpiRows[0] ?? {};
  const launch = await getLaunchTarget();
  const [funnel, rewards, target, spend] = await Promise.all([
    getFunnel(start, end, f),
    getRewardBreakdown(f, start, end),
    prisma.prelaunchRegistration.count({ where: { pincode: { in: launch.targetPincodes } } }),
    spendInRange(start, end),
  ]);

  // Continuous IST day series for the range (days without submissions are real zeros).
  const byDay = new Map(dayRows.map((d) => [d.day, d]));
  const series: { day: string; submissions: number; customers: number }[] = [];
  for (let t = start.getTime(); t < end.getTime(); t += 86_400_000) {
    const day = new Date(t + 330 * 60_000).toISOString().slice(0, 10);
    const d = byDay.get(day);
    series.push({ day, submissions: num(d?.submissions), customers: num(d?.customers) });
  }

  const customersBy = (source: string | null, campaign: string | null | undefined) =>
    campaignRows.filter((c) => c.source === source && (campaign === undefined || campaign === null || c.campaign === campaign)).reduce((a, c) => a + num(c.customers), 0);

  return {
    range,
    filters: f,
    target: {
      area: launch.areaName,
      pincodes: launch.targetPincodes,
      registrations: launch.goalRegistrations,
      current: target,
      percent: Math.min(100, Math.round((target / launch.goalRegistrations) * 100)),
    },
    kpis: {
      uniqueCustomers: num(k.customers),
      newCustomers: num(k.new_customers),
      submissions: num(k.submissions),
      returningCustomers: num(k.returning),
      averageCartValuePaise: num(k.avg_cart),
      totalIntendedValuePaise: num(k.total_cart),
      unitsRequested: num(k.units),
      distinctProducts: num(k.products),
      pincodes: num(k.pincodes),
      rewardsActivated: rewards.activatedInRange,
    },
    series,
    pincodes: pinRows.map((p) => ({ pincode: p.pincode, isTarget: launch.targetPincodes.includes(p.pincode), customers: num(p.customers), units: num(p.units), valuePaise: num(p.value) })),
    products: productRows.map((p) => ({ productId: p.product_id, name: p.name ?? 'Unknown product', customers: num(p.customers), units: num(p.units), valuePaise: num(p.value) })),
    categories: categoryRows.map((c) => ({ categoryId: c.category_id, name: c.name ?? 'Uncategorised', customers: num(c.customers), units: num(c.units) })),
    sources: sourceRows.map((s) => ({ source: s.source ?? NONE, customers: num(s.customers), submissions: num(s.submissions) })),
    campaigns: campaignRows.map((c) => {
      const spent = spend
        .filter((e) => e.utmSource === (c.source ?? '') && (e.utmCampaign === null || e.utmCampaign === c.campaign))
        .reduce((a, e) => a + e.inRangePaise * (e.utmCampaign === null ? num(c.customers) / Math.max(1, customersBy(c.source, null)) : 1), 0);
      const customers = num(c.customers);
      return {
        source: c.source ?? NONE,
        campaign: c.campaign ?? NONE,
        customers,
        submissions: num(c.submissions),
        spendPaise: Math.round(spent),
        costPerCustomerPaise: spent > 0 && customers > 0 ? Math.round(spent / customers) : null,
      };
    }),
    landingPages: landingRows.map((r) => ({ label: r.value ?? NONE, customers: num(r.customers) })),
    referrers: referrerRows.map((r) => ({ label: r.value ?? NONE, customers: num(r.customers) })),
    funnel,
    rewards,
    spend,
  };
}
export type PrelaunchAnalytics = Awaited<ReturnType<typeof getPrelaunchAnalytics>>;

/* ───────────────────────────── Funnel ───────────────────────────── */

/**
 * Funnel for the range. Not filtered by PIN/campaign/product (events carry no registration data).
 * Product impressions are not tracked anywhere, so that stage is reported as unavailable.
 */
export async function getFunnel(start: Date, end: Date, f: Filters = {}) {
  // Privacy rule of the event pipeline: an event's cartId is kept only when the visitor allowed analytics.
  // So cart-level joins are only possible for consenting visitors; totals use what is complete for everyone.
  // Filters: product/category apply to product events; PIN to events that carry a delivery PIN; source and
  // campaign through the visitor's analytics session (consenting visitors only). Submission and registration
  // stages use the registration's own PIN/attribution and list contents, so they are always complete.
  const evConds: Prisma.Sql[] = [];
  if (f.product) evConds.push(Prisma.sql`("name" = 'PRELAUNCH_STARTED' OR "productId" = ${f.product})`);
  if (f.category) evConds.push(Prisma.sql`("name" = 'PRELAUNCH_STARTED' OR "categoryId" = ${f.category})`);
  if (f.pincode) evConds.push(Prisma.sql`"pincode" = ${f.pincode}`);
  const sessionConds: Prisma.Sql[] = [];
  if (f.source) sessionConds.push(f.source === NONE ? Prisma.sql`s."utmSource" IS NULL` : Prisma.sql`s."utmSource" = ${f.source}`);
  if (f.campaign) sessionConds.push(f.campaign === NONE ? Prisma.sql`s."utmCampaign" IS NULL` : Prisma.sql`s."utmCampaign" = ${f.campaign}`);
  if (sessionConds.length) evConds.push(Prisma.sql`"sessionId" IN (SELECT s."id" FROM "AnalyticsSession" s WHERE ${Prisma.join(sessionConds, ' AND ')})`);
  const subConds: Prisma.Sql[] = [...regConditions(f)];
  if (f.product) subConds.push(Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements(x."items") fi WHERE fi->>'productId' = ${f.product})`);
  if (f.category) {
    subConds.push(
      Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements(x."items") fi LEFT JOIN "Product" fp ON fp."id" = fi->>'productId' WHERE coalesce(fi->>'categoryId', fp."categoryId") = ${f.category})`
    );
  }
  const subWhere = and(subConds);
  const evWhere = and(evConds);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH ev AS (
      SELECT "name", "cartId", "visitorId" FROM "AnalyticsEvent"
       WHERE "occurredAt" >= ${start} AND "occurredAt" < ${end}
         AND "name" IN ('PRODUCT_IMPRESSION', 'PRODUCT_VIEWED', 'CART_ITEM_ADDED', 'PRELAUNCH_STARTED') ${evWhere}
    ),
    subs AS (
      SELECT x."cartId", x."registrationId" FROM "PrelaunchSubmission" x JOIN "PrelaunchRegistration" r ON r."id" = x."registrationId"
       WHERE x."submittedAt" >= ${start} AND x."submittedAt" < ${end} ${subWhere}
    ),
    added_known AS (SELECT DISTINCT "cartId" FROM ev WHERE "name" = 'CART_ITEM_ADDED' AND "cartId" IS NOT NULL),
    opened_known AS (SELECT DISTINCT "cartId" FROM ev WHERE "name" = 'PRELAUNCH_STARTED' AND "cartId" IS NOT NULL),
    submitted AS (SELECT DISTINCT "cartId" FROM subs WHERE "cartId" IS NOT NULL)
    SELECT
      (SELECT count(DISTINCT "visitorId") FROM ev WHERE "name" = 'PRODUCT_IMPRESSION' AND "visitorId" IS NOT NULL) AS impression_visitors,
      (SELECT count(*) FROM ev WHERE "name" = 'PRODUCT_IMPRESSION') AS impression_events,
      (SELECT count(DISTINCT "visitorId") FROM ev WHERE "name" = 'PRODUCT_VIEWED' AND "visitorId" IS NOT NULL) AS viewers,
      (SELECT count(*) FROM ev WHERE "name" = 'PRODUCT_VIEWED') AS view_events,
      (SELECT count(*) FROM ev WHERE "name" = 'CART_ITEM_ADDED') AS add_events,
      (SELECT count(*) FROM added_known) AS added_known,
      (SELECT count(*) FROM ev WHERE "name" = 'PRELAUNCH_STARTED') AS opened,
      (SELECT count(*) FROM opened_known) AS opened_known,
      (SELECT count(*) FROM submitted) AS submitted_carts,
      (SELECT count(*) FROM added_known a WHERE a."cartId" IN (SELECT "cartId" FROM opened_known)) AS added_then_opened,
      (SELECT count(*) FROM opened_known o WHERE o."cartId" IN (SELECT "cartId" FROM submitted)) AS opened_then_submitted,
      (SELECT count(*) FROM subs) AS submissions,
      (SELECT count(*) FROM subs WHERE "cartId" IS NULL) AS submissions_without_cart,
      (SELECT count(DISTINCT "registrationId") FROM subs) AS registrations,
      (SELECT count(DISTINCT v."visitorId") FROM ev v WHERE v."name" = 'PRODUCT_VIEWED' AND v."visitorId" IN (SELECT "visitorId" FROM ev WHERE "name" = 'PRODUCT_IMPRESSION')) AS impressed_then_viewed
`;
  const r = rows[0] ?? {};
  const productFiltered = !!(f.product || f.category);
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
  const addedKnown = num(r.added_known);
  const openedKnown = num(r.opened_known);
  return {
    stages: [
      {
        key: 'impressions',
        label: 'Product impressions',
        unit: 'consenting visitors',
        value: num(r.impression_visitors) as number | null,
        note: `${num(r.impression_events)} impressions (a product card at least half visible, once per product per page view). Only visitors who allowed analytics; tracked from Phase 3.1 on.`,
      },
      { key: 'views', label: 'Product views', unit: 'consenting visitors', value: num(r.viewers), note: `${num(r.view_events)} view events. Only visitors who allowed analytics are recorded, so this is a lower bound.` },
      {
        key: 'added',
        label: 'Added to cart',
        unit: 'add events',
        value: num(r.add_events),
        note: `Every add is recorded (repeat adds included). ${addedKnown} distinct cart(s) identifiable (visitors who allowed analytics).`,
      },
      {
        key: 'opened',
        label: 'Opened shopping-list form',
        unit: 'carts per day',
        value: productFiltered ? null : num(r.opened),
        note: productFiltered ? 'Not filterable by product or category (the form is opened for the whole cart).' : 'Each cart counts at most once per IST day (server-recorded for everyone).',
      },
      {
        key: 'submitted',
        label: 'Shopping list submitted',
        unit: 'carts',
        value: num(r.submitted_carts),
        note: `${num(r.submissions)} submissions in total${num(r.submissions_without_cart) ? `; ${num(r.submissions_without_cart)} saved before cart tracking existed are not linked to a cart` : ''}.`,
      },
      { key: 'registrations', label: 'Unique verified registrations', unit: 'customers', value: num(r.registrations), note: 'Distinct verified mobile numbers that submitted in the range.' },
    ],
    conversions: [
      {
        from: 'impressions',
        to: 'views',
        percent: pct(num(r.impressed_then_viewed), num(r.impression_visitors)),
        reason: 'Consenting visitors who saw a product card and then opened a product page.',
      },
      { from: 'views', to: 'added', percent: null as number | null, reason: 'Not comparable: views count consenting visitors, adds count events from everyone.' },
      {
        from: 'added',
        to: 'opened',
        percent: productFiltered ? null : pct(num(r.added_then_opened), addedKnown),
        reason: `Among ${addedKnown} identifiable cart(s) (visitors who allowed analytics): share that also opened the form.`,
      },
      {
        from: 'opened',
        to: 'submitted',
        percent: productFiltered ? null : pct(num(r.opened_then_submitted), openedKnown),
        reason: `Among ${openedKnown} identifiable cart(s) that opened the form: share submitted from the same cart.`,
      },
    ],
  };
}

/* ───────────────────────────── Rewards ───────────────────────────── */

/** Reward counts by status (current state) for registrations matching PIN/source/campaign. Never money. */
export async function getRewardBreakdown(f: Filters, start: Date, end: Date) {
  const regWhere = and(regConditions(f));
  const rows = await prisma.$queryRaw<{ status: string; held: boolean; n: bigint }[]>`
    SELECT w."status"::text AS status, (w."status" = 'ACTIVATED' AND w."orderId" IS NOT NULL) AS held, count(*) AS n
      FROM "PrelaunchReward" w JOIN "PrelaunchRegistration" r ON r."id" = w."registrationId"
     WHERE TRUE ${regWhere}
     GROUP BY 1, 2`;
  const activated = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "PrelaunchReward" w JOIN "PrelaunchRegistration" r ON r."id" = w."registrationId"
     WHERE w."activatedAt" >= ${start} AND w."activatedAt" < ${end} ${regWhere}`;
  const count = (status: string, held?: boolean) => rows.filter((x) => x.status === status && (held === undefined || x.held === held)).reduce((a, x) => a + num(x.n), 0);
  return {
    reserved: count('RESERVED'),
    activated: count('ACTIVATED', false),
    heldByOrders: count('ACTIVATED', true),
    redeemed: count('REDEEMED'),
    expired: count('EXPIRED'),
    cancelled: count('CANCELLED'),
    activatedInRange: num(activated[0]?.n),
  };
}

/* ───────────────────────────── Campaign spend ───────────────────────────── */

const DAY = 86_400_000;
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const marketingSpendInput = z
  .object({
    utmSource: z.string().trim().min(1).max(64).transform((v) => v.toLowerCase().replace(/[^a-z0-9_.-]/g, '')).pipe(z.string().min(1, 'Enter a UTM source')),
    utmCampaign: z
      .string()
      .trim()
      .max(64)
      .optional()
      .transform((v) => (v ? v.toLowerCase().replace(/[^a-z0-9_.-]/g, '') || null : null)),
    amountPaise: z.coerce.number().int().min(100, 'Minimum ₹1').max(100_000_000),
    startDate: dateOnly,
    endDate: dateOnly,
    note: z.string().trim().max(200).optional().transform((v) => v || null),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'End date must be on or after the start date', path: ['endDate'] });

/** Spend entries overlapping the range, with the part of each amount that falls inside it (pro-rated by IST day). */
export async function spendInRange(start: Date, end: Date) {
  const fromDay = new Date(start.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const toDay = new Date(end.getTime() - 1 + 330 * 60_000).toISOString().slice(0, 10);
  const rows = await prisma.marketingSpend.findMany({
    where: { startDate: { lte: new Date(`${toDay}T00:00:00Z`) }, endDate: { gte: new Date(`${fromDay}T00:00:00Z`) } },
    orderBy: { startDate: 'asc' },
    take: 500,
  });
  const lo = Date.parse(`${fromDay}T00:00:00Z`);
  const hi = Date.parse(`${toDay}T00:00:00Z`);
  return rows.map((e) => {
    const s = e.startDate.getTime();
    const t = e.endDate.getTime();
    const days = Math.round((t - s) / DAY) + 1;
    const overlap = Math.round((Math.min(t, hi) - Math.max(s, lo)) / DAY) + 1;
    return {
      id: e.id,
      utmSource: e.utmSource,
      utmCampaign: e.utmCampaign,
      amountPaise: e.amountPaise,
      startDate: e.startDate.toISOString().slice(0, 10),
      endDate: e.endDate.toISOString().slice(0, 10),
      note: e.note,
      inRangePaise: Math.round((e.amountPaise * Math.max(0, overlap)) / days),
    };
  });
}

export async function createMarketingSpend(actor: AdminContext, raw: unknown) {
  const v = marketingSpendInput.parse(raw);
  return prisma.$transaction(async (tx) => {
    const row = await tx.marketingSpend.create({
      data: { ...v, startDate: new Date(`${v.startDate}T00:00:00Z`), endDate: new Date(`${v.endDate}T00:00:00Z`), createdById: actor.admin.id },
    });
    await audit(tx, actor, {
      action: 'Added marketing spend',
      category: 'CAMPAIGN',
      entityType: 'MarketingSpend',
      entityId: row.id,
      details: `${v.utmSource}/${v.utmCampaign ?? '*'} ₹${v.amountPaise / 100} ${v.startDate}..${v.endDate}`,
    });
    return { id: row.id };
  });
}

export async function deleteMarketingSpend(actor: AdminContext, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw badRequest('Invalid id');
  return prisma.$transaction(async (tx) => {
    const row = await tx.marketingSpend.findUnique({ where: { id } });
    if (!row) throw notFound('Spend entry');
    await tx.marketingSpend.delete({ where: { id } });
    await audit(tx, actor, { action: 'Deleted marketing spend', category: 'CAMPAIGN', entityType: 'MarketingSpend', entityId: id, details: `${row.utmSource}/${row.utmCampaign ?? '*'} ₹${row.amountPaise / 100}` });
    return { ok: true };
  });
}

/* ───────────────────────────── Filter options ───────────────────────────── */

/** Choices for the dashboard filters (small, bounded lists; no personal data). */
export async function getPrelaunchFilterOptions() {
  const [pins, sources, campaigns, products, categories] = await Promise.all([
    prisma.$queryRaw<{ v: string }[]>`SELECT DISTINCT "pincode" AS v FROM "PrelaunchRegistration" ORDER BY 1 LIMIT 200`,
    prisma.$queryRaw<{ v: string | null }[]>`
      SELECT DISTINCT "utmSource" AS v FROM (
        SELECT "utmSource" FROM "PrelaunchRegistration"
        UNION
        SELECT "utmSource" FROM "AnalyticsSession"
      ) s ORDER BY 1 LIMIT 100`,
    prisma.$queryRaw<{ v: string | null }[]>`
      SELECT DISTINCT "utmCampaign" AS v FROM (
        SELECT "utmCampaign" FROM "PrelaunchRegistration"
        UNION
        SELECT "utmCampaign" FROM "AnalyticsSession"
      ) c ORDER BY 1 LIMIT 100`,
    prisma.$queryRaw<{ id: string; name: string }[]>`
      SELECT "productId" AS id, max("productName") AS name FROM "PrelaunchRegistrationItem" GROUP BY 1 ORDER BY 2 LIMIT 200`,
    prisma.$queryRaw<{ id: string; name: string }[]>`
      SELECT DISTINCT c."id", c."name" FROM "PrelaunchRegistrationItem" x JOIN "Product" p ON p."id" = x."productId" JOIN "Category" c ON c."id" = p."categoryId" ORDER BY 2 LIMIT 100`,
  ]);
  const withNone = (rows: { v: string | null }[]) => [...new Set(rows.map((r) => r.v ?? NONE))];
  return { pincodes: pins.map((p) => p.v), sources: withNone(sources), campaigns: withNone(campaigns), products, categories };
}
