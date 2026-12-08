import { prisma, Prisma } from '@20mart/database';
import { distinctLaunchProducts, PRELAUNCH_REWARD_MIN_PRODUCTS } from '@20mart/shared';
import { getRewardSettings } from './prelaunch-reward-rules';
import { z } from 'zod';
import { anonymiseRegistration, countPurgeEligible, hashPhone, phoneHashCandidates, PRELAUNCH_RETENTION_MONTHS, purgeEligibleWhere } from './prelaunch-privacy';
import { audit } from './audit';
import type { AdminContext } from './auth/admin';
import { logger } from './observability';
import { evaluateCart, findCartId, type CartOwner } from './cart';
import { AppError, notFound } from './errors';
import { getStoreSettings, PINCODE_REGEX } from './settings';
import { verifyFirebasePhoneToken, type VerifiedPhoneIdentity } from './auth/phone';
import type { CurrentCustomer } from './auth/customer';
import { istDay, trackServerEvents, type AnalyticsCaller } from './tracking/events';

/**
 * Pre-launch shopping-interest registrations (Phase 1).
 *
 * While StoreSettings.prelaunchMode is on, a customer's cart can be saved as a shopping list with a
 * verified mobile number. This is NOT an order: no stock is reserved, no payment or delivery is
 * created, no order message is sent, and analytics never reads these tables. Each verified number
 * has exactly one registration (resubmitting replaces the list) and at most one ₹50 reward, which
 * stays RESERVED until a later phase activates it.
 */

export const PRELAUNCH_REWARD_PAISE = 5000;
export const PRELAUNCH_REWARD_TERMS = 'launch-2026-v2';
/** Indian mobile numbers only (E.164). */
const INDIAN_MOBILE = /^\+91[6-9]\d{9}$/;

// Strip control and zero-width characters, collapse whitespace.
const clean = (s: string) =>
  s
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
const slugish = (max: number) =>
  z
    .string()
    .max(500)
    .transform((v) => v.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, max) || undefined)
    .optional();

export const prelaunchRegisterInput = z.object({
  fullName: z
    .string()
    .max(200)
    .transform(clean)
    .pipe(
      z
        .string()
        .min(2, 'Enter your full name')
        .max(80, 'Name is too long')
        .regex(/^[\p{L}][\p{L}\p{M} .'-]*$/u, 'Use letters only')
    ),
  pincode: z.string().trim().regex(PINCODE_REGEX, 'Enter a valid 6-digit PIN code'),
  locality: z
    .string()
    .max(300)
    .transform(clean)
    .pipe(z.string().min(2, 'Enter your area or locality').max(100, 'Area is too long').regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'()/&#-]*$/u, 'Remove special characters')),
  /** Firebase ID token from a fresh OTP verification (not needed when signed in with a mobile number). */
  idToken: z.string().max(4096).optional(),
  /** Optional promotional consent (unticked by default; not needed for the reward). */
  marketingConsent: z.boolean().optional().default(false),
  /** Cart value the customer saw; a mismatch means prices changed and must be reviewed. */
  expectedSubtotalPaise: z.number().int().min(0).max(100_000_000),
  attribution: z
    .object({
      utmSource: slugish(64),
      utmMedium: slugish(64),
      utmCampaign: slugish(64),
      utmContent: slugish(64),
      campaignSlug: slugish(80),
      landingPath: z
        .string()
        .max(500)
        .transform((v) => (v.startsWith('/') ? v.replace(/[^\x21-\x7e]/g, '').slice(0, 200) : undefined))
        .optional(),
      referrerHost: z
        .string()
        .max(500)
        .transform((v) => v.toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 255) || undefined)
        .optional(),
    })
    .optional(),
});
export type PrelaunchRegisterInput = z.input<typeof prelaunchRegisterInput>;

export const maskPhone = (e164: string | null) => (e164 ? `${e164.slice(0, 3)} ••••• ${e164.slice(-5)}` : 'Anonymised');

export interface SubmissionItem {
  productId: string;
  variantId: string | null;
  productName: string;
  productSku: string;
  /** Category at submission time (Phase 3.1+; older rows fall back to the product's current category). */
  categoryId?: string | null;
  variantName: string | null;
  quantity: number;
  unitPricePaise: number;
  mrpPaise: number;
  lineTotalPaise: number;
}
export interface SubmissionChanges {
  added: { productId: string; variantId: string | null; productName: string; variantName: string | null; quantity: number }[];
  removed: { productId: string; variantId: string | null; productName: string; variantName: string | null; quantity: number }[];
  quantityChanged: { productId: string; variantId: string | null; productName: string; variantName: string | null; from: number; to: number }[];
}

/** Products added, removed or with a changed quantity between two submissions. */
export function diffSubmissions(before: SubmissionItem[], after: SubmissionItem[]): SubmissionChanges {
  const key = (i: SubmissionItem) => `${i.productId}:${i.variantId ?? '-'}`;
  const pick = (i: SubmissionItem) => ({ productId: i.productId, variantId: i.variantId, productName: i.productName, variantName: i.variantName });
  const old = new Map(before.map((i) => [key(i), i]));
  const now = new Map(after.map((i) => [key(i), i]));
  const changes: SubmissionChanges = { added: [], removed: [], quantityChanged: [] };
  for (const [k, i] of now) {
    const o = old.get(k);
    if (!o) changes.added.push({ ...pick(i), quantity: i.quantity });
    else if (o.quantity !== i.quantity) changes.quantityChanged.push({ ...pick(i), from: o.quantity, to: i.quantity });
  }
  for (const [k, o] of old) if (!now.has(k)) changes.removed.push({ ...pick(o), quantity: o.quantity });
  return changes;
}

export interface PrelaunchDeps {
  verifyPhone: (idToken: string) => Promise<VerifiedPhoneIdentity>;
}
const defaultDeps: PrelaunchDeps = { verifyPhone: (t) => verifyFirebasePhoneToken(t) };

async function resolvePhone(customer: Pick<CurrentCustomer, 'phoneNumber'> | null, idToken: string | undefined, deps: PrelaunchDeps) {
  // A signed-in account's phoneNumber is only ever set by a verified Firebase OTP (sign-in or link).
  let phone = customer?.phoneNumber ?? null;
  if (!phone) {
    if (!idToken) throw new AppError(401, 'PHONE_NOT_VERIFIED', 'Please verify your mobile number with an OTP');
    phone = (await deps.verifyPhone(idToken)).phoneNumber;
  }
  if (!INDIAN_MOBILE.test(phone)) throw new AppError(400, 'PHONE_NOT_SUPPORTED', 'Please use an Indian mobile number (+91)');
  return phone;
}

export async function registerPrelaunch(
  owner: CartOwner | null,
  customer: Pick<CurrentCustomer, 'id' | 'phoneNumber'> | null,
  raw: unknown,
  deps: PrelaunchDeps = defaultDeps,
  /** Campaign attribution is kept only when the request carries analytics consent (server-checked: consent
   *  cookie of the current version, no GPC/DNT). Without it the submitted attribution is discarded. */
  opts: { analyticsConsent?: boolean } = {}
) {
  const input = prelaunchRegisterInput.parse(raw);
  const settings = await getStoreSettings();
  if (!settings.prelaunchMode) throw new AppError(409, 'PRELAUNCH_CLOSED', 'Pre-launch registration is closed');

  const phoneNumber = await resolvePhone(customer, input.idToken, deps);

  const cartId = owner ? await findCartId(owner) : null;
  const evaluation = cartId ? await evaluateCart(cartId) : null;
  const lines = evaluation?.lines ?? [];
  if (!lines.length) throw new AppError(400, 'CART_EMPTY', 'Add a few products to your cart first');
  const issues = lines.filter((l) => l.state !== 'ok');
  if (issues.length) {
    throw new AppError(409, 'CART_HAS_ISSUES', 'Some items in your cart need attention', { lines: issues.map((l) => ({ id: l.id, name: l.name, message: l.message })) });
  }
  const distinctProductCount = distinctLaunchProducts(lines);
  const cartValuePaise = lines.reduce((a, l) => a + l.lineTotalPaise, 0);
  if (cartValuePaise !== input.expectedSubtotalPaise) {
    throw new AppError(409, 'PRICE_CHANGED', 'Some prices changed. Please review your list.', { cartValuePaise });
  }

  const a = (opts.analyticsConsent === true ? input.attribution : undefined) ?? {};
  const campaignId = a.campaignSlug ? ((await prisma.campaign.findUnique({ where: { slug: a.campaignSlug }, select: { id: true } }))?.id ?? null) : null;
  const now = new Date();
  const items = lines.map((l) => ({
    productId: l.productId,
    variantId: l.variantId,
    productName: l.name,
    productSku: l.sku,
    categoryId: l.categoryId,
    variantName: l.variantName,
    quantity: l.quantity,
    unitPricePaise: l.unitPricePaise,
    mrpPaise: l.mrpPaise,
    lineTotalPaise: l.lineTotalPaise,
    addedPricePaise: l.addedPricePaise,
  }));
  const summary = {
    fullName: input.fullName,
    pincode: input.pincode,
    locality: input.locality,
    itemCount: lines.length,
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    cartValuePaise,
    lastSubmittedAt: now,
    ...(customer ? { userId: customer.id } : {}),
  };

  const phoneHash = hashPhone(phoneNumber);
  const result = await prisma.$transaction(async (tx) => {
    // Serialise submissions for one number: one registration and one reward, even under double submits.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'prelaunch:' + phoneNumber}))`;
    // The hash also finds a registration whose personal data was erased: same row, no second reward.
    const existing = await tx.prelaunchRegistration.findFirst({
      // Any accepted key (current or older): the same person after erasure or a key rotation.
      where: { OR: [{ phoneHash: { in: phoneHashCandidates(phoneNumber) } }, { phoneNumber }] },
      select: { id: true, marketingConsent: true, marketingConsentAt: true },
    });
    const consent = input.marketingConsent
      ? { marketingConsent: true, marketingConsentAt: existing?.marketingConsent ? existing.marketingConsentAt : now, marketingConsentWithdrawnAt: null }
      : existing?.marketingConsent
        ? { marketingConsent: false, marketingConsentWithdrawnAt: now }
        : {};
    const reg = existing
      ? await tx.prelaunchRegistration.update({
          where: { id: existing.id },
          data: { ...summary, ...consent, phoneNumber, phoneHash, anonymisedAt: null, anonymisedReason: null, submitCount: { increment: 1 } },
        })
      : await tx.prelaunchRegistration.create({
          data: {
            ...summary,
            ...consent,
            phoneNumber,
            phoneHash,
            firstSubmittedAt: now,
            utmSource: a.utmSource ?? null,
            utmMedium: a.utmMedium ?? null,
            utmCampaign: a.utmCampaign ?? null,
            utmContent: a.utmContent ?? null,
            landingPath: a.landingPath ?? null,
            referrerHost: a.referrerHost ?? null,
            campaignId,
          },
        });
    // Immutable history: snapshot + what changed since the previous submission.
    const previous = await tx.prelaunchSubmission.findFirst({ where: { registrationId: reg.id }, orderBy: { sequence: 'desc' }, select: { items: true } });
    const snapshot: SubmissionItem[] = items.map(({ addedPricePaise: _a, ...i }) => i);
    await tx.prelaunchSubmission.create({
      data: {
        registrationId: reg.id,
        sequence: reg.submitCount,
        submittedAt: now,
        cartId,
        itemCount: summary.itemCount,
        totalQuantity: summary.totalQuantity,
        cartValuePaise,
        items: snapshot as unknown as Prisma.InputJsonValue,
        changes: previous ? (diffSubmissions(previous.items as unknown as SubmissionItem[], snapshot) as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      },
    });
    await tx.prelaunchRegistrationItem.deleteMany({ where: { registrationId: reg.id } });
    await tx.prelaunchRegistrationItem.createMany({ data: items.map(({ categoryId: _c, ...i }) => ({ ...i, registrationId: reg.id })) });
    const rewardSettings = await getRewardSettings(tx);
    if (distinctProductCount >= PRELAUNCH_REWARD_MIN_PRODUCTS) {
      await tx.prelaunchReward.createMany({
        data: [{ registrationId: reg.id, phoneNumber, amountPaise: rewardSettings.discountPaise, termsVersion: PRELAUNCH_REWARD_TERMS }],
        skipDuplicates: true,
      });
    }
    // Preserve existing rewards on shorter updates, including any cancelled reward; never reissue one.
    const previousReward = await tx.prelaunchReward.findUnique({ where: { registrationId: reg.id }, select: { id: true } });
    const reward = previousReward
      ? await tx.prelaunchReward.update({ where: { id: previousReward.id }, data: { phoneNumber }, select: { amountPaise: true, status: true } })
      : null;
    return { reg, reward, rewardMinimumPaise: rewardSettings.minOrderPaise, isUpdate: !!existing };
  });

  return {
    registrationId: result.reg.id,
    isUpdate: result.isUpdate,
    phone: maskPhone(phoneNumber),
    itemCount: result.reg.itemCount,
    totalQuantity: result.reg.totalQuantity,
    cartValuePaise: result.reg.cartValuePaise,
    reward: result.reward,
    rewardMinimumPaise: result.rewardMinimumPaise,
    distinctProductCount,
    marketingConsent: result.reg.marketingConsent,
  };
}

/**
 * Funnel stage "pre-launch form opened": the customer opened /prelaunch with a non-empty cart while
 * pre-launch mode is on. Recorded by the server (never trusted from the browser), once per cart per
 * IST day (stable event id), separate from the real CHECKOUT_STARTED so sales analytics are unaffected.
 */
export async function trackPrelaunchStarted(owner: CartOwner | null, analytics: AnalyticsCaller = null) {
  if (!owner || !(await getStoreSettings()).prelaunchMode) return { tracked: false };
  const cartId = await findCartId(owner);
  if (!cartId) return { tracked: false };
  const lines = await prisma.cartItem.aggregate({ where: { cartId }, _count: { _all: true }, _sum: { quantity: true } });
  if (!lines._count._all) return { tracked: false };
  const day = istDay();
  trackServerEvents(analytics, () => [
    { name: 'PRELAUNCH_STARTED', cartId, quantity: lines._sum.quantity ?? 0, metadata: { lines: lines._count._all }, dedupeKey: `${cartId}:${day}` },
  ]);
  return { tracked: true };
}

/* ─────────────────────────── Customer self-service ─────────────────────────── */

export const prelaunchManageInput = z.object({
  /** Fresh OTP token; not needed when the signed-in account owns the registration. */
  idToken: z.string().max(4096).optional(),
  action: z.enum(['status', 'withdraw_consent', 'give_consent', 'erase']).default('status'),
});

const ownRegistrationSelect = {
  id: true, fullName: true, phoneNumber: true, pincode: true, locality: true, itemCount: true, totalQuantity: true,
  cartValuePaise: true, submitCount: true, lastSubmittedAt: true, marketingConsent: true,
  reward: { select: { amountPaise: true, status: true, expiresAt: true, orderId: true, coupon: { select: { code: true, minOrderValuePaise: true } } } },
} satisfies Prisma.PrelaunchRegistrationSelect;

/**
 * Let a customer see their registration, withdraw (or give) promotional consent, or erase their personal
 * data. Ownership is proved by the signed-in account (linked account or its verified number) or by a fresh OTP.
 */
export async function managePrelaunch(customer: Pick<CurrentCustomer, 'id' | 'phoneNumber'> | null, raw: unknown, deps: PrelaunchDeps = defaultDeps) {
  const input = prelaunchManageInput.parse(raw);
  const or: Prisma.PrelaunchRegistrationWhereInput[] = [];
  if (customer) {
    or.push({ userId: customer.id });
    if (customer.phoneNumber) or.push({ phoneNumber: customer.phoneNumber }, { phoneHash: { in: phoneHashCandidates(customer.phoneNumber) } });
  }
  if (input.idToken) {
    const phone = (await deps.verifyPhone(input.idToken)).phoneNumber;
    or.push({ phoneNumber: phone }, { phoneHash: { in: phoneHashCandidates(phone) } });
  }
  if (!or.length) throw new AppError(401, 'PHONE_NOT_VERIFIED', 'Please verify your mobile number with an OTP');
  const reg = await prisma.prelaunchRegistration.findFirst({ where: { OR: or, anonymisedAt: null }, orderBy: { lastSubmittedAt: 'desc' }, select: ownRegistrationSelect });
  if (!reg) {
    if (input.action === 'status') return { registered: false as const };
    throw notFound('Registration');
  }
  const now = new Date();
  if (input.action === 'withdraw_consent' && reg.marketingConsent) {
    await prisma.prelaunchRegistration.update({ where: { id: reg.id }, data: { marketingConsent: false, marketingConsentWithdrawnAt: now } });
  } else if (input.action === 'give_consent' && !reg.marketingConsent) {
    await prisma.prelaunchRegistration.update({ where: { id: reg.id }, data: { marketingConsent: true, marketingConsentAt: now, marketingConsentWithdrawnAt: null } });
  } else if (input.action === 'erase') {
    await prisma.$transaction((tx) => anonymiseRegistration(tx, reg.id, 'customer_request', now));
    logger.info('prelaunch.erased', { category: 'app', reason: 'customer_request' });
    return { registered: false as const, erased: true };
  }
  const fresh = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: reg.id }, select: ownRegistrationSelect });
  const { id: _id, phoneNumber, reward, ...rest } = fresh;
  return {
    registered: true as const,
    ...rest,
    phone: maskPhone(phoneNumber),
    reward: reward && {
      amountPaise: reward.amountPaise,
      status: reward.status,
      /** Applied to an order that is not paid yet (the code cannot be used elsewhere meanwhile). */
      inUse: reward.status === 'ACTIVATED' && !!reward.orderId,
      // The personal code is shown only to its verified owner, and only while usable.
      coupon: reward.status === 'ACTIVATED' && !reward.orderId && reward.coupon ? { code: reward.coupon.code, minOrderPaise: reward.coupon.minOrderValuePaise, expiresAt: reward.expiresAt } : null,
    },
  };
}

/* ─────────────────────────────── Admin ─────────────────────────────── */

/** Erase one registration's personal data on the customer's request (audited). */
export async function erasePrelaunchAdmin(actor: AdminContext, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Registration');
  return prisma.$transaction(async (tx) => {
    const done = await anonymiseRegistration(tx, id, 'admin_request');
    if (!done) throw new AppError(409, 'ALREADY_ANONYMISED', 'This registration has no personal data left');
    await audit(tx, actor, { action: 'Erased pre-launch registration personal data', category: 'CUSTOMER', entityType: 'PrelaunchRegistration', entityId: id, details: 'customer request' });
    return { ok: true };
  });
}

/** Retention purge: anonymise registrations last submitted more than PRELAUNCH_RETENTION_MONTHS ago (audited). */
export async function purgeExpiredPrelaunch(actor: AdminContext, now = new Date()) {
  const ids = (await prisma.prelaunchRegistration.findMany({ where: purgeEligibleWhere(now), select: { id: true }, take: 1000 })).map((r) => r.id);
  let count = 0;
  for (const id of ids) {
    if (await prisma.$transaction((tx) => anonymiseRegistration(tx, id, 'retention_expired', now))) count++;
  }
  await prisma.$transaction((tx) =>
    audit(tx, actor, { action: 'Purged expired pre-launch registrations', category: 'CUSTOMER', entityType: 'PrelaunchRegistration', details: `${count} anonymised (older than ${PRELAUNCH_RETENTION_MONTHS} months)` })
  );
  return { anonymised: count, remaining: await countPurgeEligible(now) };
}

export const prelaunchListQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  q: z.string().trim().max(80).optional().transform((v) => v || undefined),
  pincode: z.string().trim().regex(PINCODE_REGEX).optional().catch(undefined),
  status: z.enum(['SUBMITTED', 'CONTACTED', 'CONVERTED', 'CANCELLED']).optional().catch(undefined),
});

export async function listPrelaunchAdmin(raw: unknown) {
  const q = prelaunchListQuery.parse(raw ?? {});
  const pageSize = 25;
  const and: Prisma.PrelaunchRegistrationWhereInput[] = [];
  if (q.q) {
    const digits = q.q.replace(/\D/g, '');
    and.push({
      OR: [
        { fullName: { contains: q.q, mode: 'insensitive' } },
        { locality: { contains: q.q, mode: 'insensitive' } },
        ...(digits.length >= 4 ? [{ phoneNumber: { contains: digits.slice(-10) } }] : []),
      ],
    });
  }
  if (q.pincode) and.push({ pincode: q.pincode });
  if (q.status) and.push({ status: q.status });
  const where: Prisma.PrelaunchRegistrationWhereInput = and.length ? { AND: and } : {};
  const [rows, total, totals, purgeEligible] = await Promise.all([
    prisma.prelaunchRegistration.findMany({
      where,
      orderBy: { lastSubmittedAt: 'desc' },
      skip: (q.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, fullName: true, phoneNumber: true, pincode: true, locality: true, status: true, itemCount: true,
        totalQuantity: true, cartValuePaise: true, submitCount: true, lastSubmittedAt: true, userId: true, anonymisedAt: true, marketingConsent: true,
        reward: { select: { status: true, amountPaise: true } },
      },
    }),
    prisma.prelaunchRegistration.count({ where }),
    prisma.prelaunchRegistration.aggregate({ where, _sum: { cartValuePaise: true, submitCount: true } }),
    countPurgeEligible(),
  ]);
  /** Unique customers = registrations (total); submissions = every save, including updates. */
  const submissions = totals._sum.submitCount ?? 0;
  return {
    items: rows.map(({ phoneNumber, ...r }) => ({ ...r, phone: maskPhone(phoneNumber) })),
    total,
    page: q.page,
    pageSize,
    totalCartValuePaise: totals._sum.cartValuePaise ?? 0,
    submissions,
    purgeEligible,
    retentionMonths: PRELAUNCH_RETENTION_MONTHS,
  };
}

export async function getPrelaunchAdmin(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Registration');
  const reg = await prisma.prelaunchRegistration.findUnique({
    where: { id },
    include: {
      items: { orderBy: { createdAt: 'asc' } },
      reward: { include: { coupon: { select: { code: true } }, events: { orderBy: { createdAt: 'desc' }, take: 50 } } },
      submissions: { orderBy: { sequence: 'desc' } },
      campaign: { select: { name: true, slug: true } },
      user: { select: { id: true, name: true } },
    },
  });
  if (!reg) throw notFound('Registration');
  return reg;
}
