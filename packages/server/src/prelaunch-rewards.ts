import { randomBytes } from 'node:crypto';
import { prisma, Prisma } from '@20mart/database';
import { z } from 'zod';
import type { AdminContext } from './auth/admin';
import { audit } from './audit';
import { money, renderEmail } from './email/templates';
import { AppError, badRequest, conflict, notFound } from './errors';
import { PINCODE_REGEX } from './settings';
import { COUPON_CODE_RE } from './coupon-engine';
import { expireOverdueRewards, getRewardSettings, isEligibleArea, transitionReward, type RewardSettings } from './prelaunch-reward-rules';
import { maskPhone } from './prelaunch';

/**
 * Phase 2: launch-reward management. An admin explicitly activates RESERVED rewards; each activation
 * creates ONE personal coupon (unique random code, single use) through the existing coupon tables, so
 * checkout, locking, usage limits and reversal all reuse the existing coupon engine. Activation
 * records an in-app notice and may queue an email; it never creates orders or dispatches mail.
 */

/* ───────────────────────────── Settings ───────────────────────────── */

const pin = z.string().trim().regex(PINCODE_REGEX, 'Each PIN code must be 6 digits');
export const rewardSettingsInput = z.object({
  discountPaise: z.coerce.number().int().min(100).max(100_000),
  minOrderPaise: z.coerce.number().int().min(0).max(10_000_000),
  validityDays: z.coerce.number().int().min(1).max(365),
  eligiblePincodes: z.array(pin).max(500).transform((a) => [...new Set(a)].sort()),
  requireEligibleAreaForActivation: z.boolean(),
  firstOrderOnly: z.boolean(),
  maxBulkActivation: z.coerce.number().int().min(1).max(5000),
});

/** A save must name the version it was based on (optimistic concurrency, like Settings sections). */
export const rewardSettingsUpdateInput = rewardSettingsInput.extend({ expectedVersion: z.coerce.number().int().min(0) });

export async function updateRewardSettings(actor: AdminContext, raw: unknown) {
  const { expectedVersion, ...input } = rewardSettingsUpdateInput.parse(raw);
  await getRewardSettings();
  return prisma.$transaction(async (tx) => {
    // Atomic compare-and-set: never overwrite a newer save by another administrator.
    const { count } = await tx.prelaunchRewardSettings.updateMany({
      where: { id: 'default', version: expectedVersion },
      data: { ...input, updatedById: actor.admin.id, version: { increment: 1 } },
    });
    if (count !== 1) throw conflict('These settings were changed by someone else. Reload to see the latest values.');
    const s = await tx.prelaunchRewardSettings.findUniqueOrThrow({ where: { id: 'default' } });
    await audit(tx, actor, {
      action: 'Updated launch-reward settings',
      category: 'COUPON',
      entityType: 'PrelaunchRewardSettings',
      details: `₹${input.discountPaise / 100} off, min ₹${input.minOrderPaise / 100}, ${input.validityDays} days, ${input.eligiblePincodes.length || 'all serviceable'} PIN(s), first order only: ${input.firstOrderOnly}`,
    });
    return s;
  });
}

/* ───────────────────────────── Listing ───────────────────────────── */

const STATUSES = ['RESERVED', 'ACTIVATED', 'REDEEMED', 'EXPIRED', 'CANCELLED'] as const;
export const rewardListQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1).catch(1),
  status: z.enum(STATUSES).optional().catch(undefined),
  pincode: z.string().trim().regex(PINCODE_REGEX).optional().catch(undefined),
  q: z.string().trim().max(80).optional().transform((v) => v || undefined),
});

export async function listRewardsAdmin(raw: unknown) {
  await expireOverdueRewards();
  const q = rewardListQuery.parse(raw ?? {});
  const pageSize = 25;
  const and: Prisma.PrelaunchRewardWhereInput[] = [];
  if (q.status) and.push({ status: q.status });
  if (q.pincode) and.push({ registration: { pincode: q.pincode } });
  if (q.q) {
    const digits = q.q.replace(/\D/g, '');
    and.push({
      OR: [
        { registration: { fullName: { contains: q.q, mode: 'insensitive' } } },
        { registration: { locality: { contains: q.q, mode: 'insensitive' } } },
        { coupon: { code: { contains: q.q.toUpperCase() } } },
        ...(PINCODE_REGEX.test(q.q) ? [{ registration: { pincode: q.q } }] : []),
        ...(digits.length >= 4 ? [{ registration: { phoneNumber: { contains: digits.slice(-10) } } }] : []),
      ],
    });
  }
  const where: Prisma.PrelaunchRewardWhereInput = and.length ? { AND: and } : {};
  const [rows, total, byStatus] = await Promise.all([
    prisma.prelaunchReward.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip: (q.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, status: true, amountPaise: true, activatedAt: true, expiresAt: true, redeemedAt: true, orderId: true, cancelledAt: true, cancelReason: true,
        coupon: { select: { code: true, minOrderValuePaise: true, redemptions: { where: { status: 'APPLIED' }, select: { order: { select: { orderNumber: true, paymentStatus: true } } } } } },
        registration: { select: { id: true, fullName: true, phoneNumber: true, pincode: true, locality: true, firstSubmittedAt: true, anonymisedAt: true } },
      },
    }),
    prisma.prelaunchReward.count({ where }),
    prisma.prelaunchReward.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  return {
    items: rows.map((r) => {
      const applied = r.coupon?.redemptions[0]?.order ?? null;
      return {
        id: r.id,
        status: r.status,
        amountPaise: r.amountPaise,
        couponCode: r.coupon?.code ?? null,
        activatedAt: r.activatedAt,
        expiresAt: r.expiresAt,
        redeemedAt: r.redeemedAt,
        cancelReason: r.cancelReason,
        /** Redemption state: REDEEMED, IN_USE (order placed, awaiting payment) or NONE. */
        redemption: r.status === 'REDEEMED' ? 'REDEEMED' : applied ? 'IN_USE' : 'NONE',
        orderNumber: applied?.orderNumber ?? null,
        registrationId: r.registration.id,
        fullName: r.registration.fullName ?? 'Anonymised',
        phone: maskPhone(r.registration.phoneNumber),
        pincode: r.registration.pincode,
        locality: r.registration.locality,
        registeredAt: r.registration.firstSubmittedAt,
        erased: !!r.registration.anonymisedAt,
      };
    }),
    total,
    page: q.page,
    pageSize,
    counts: Object.fromEntries(STATUSES.map((s) => [s, byStatus.find((b) => b.status === s)?._count._all ?? 0])) as Record<(typeof STATUSES)[number], number>,
  };
}

/* ───────────────────────────── Activation ───────────────────────────── */

export const activationScope = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('reward'), rewardId: z.string().uuid() }),
  z.object({ mode: z.literal('pincodes'), pincodes: z.array(pin).min(1).max(200) }),
  z.object({ mode: z.literal('all') }),
]);
export type ActivationScope = z.infer<typeof activationScope>;

/** RESERVED rewards in scope whose registration still holds personal data. */
function scopeWhere(scope: ActivationScope): Prisma.PrelaunchRewardWhereInput {
  const base: Prisma.PrelaunchRewardWhereInput = { status: 'RESERVED', registration: { anonymisedAt: null } };
  if (scope.mode === 'reward') return { ...base, id: scope.rewardId };
  if (scope.mode === 'pincodes') return { ...base, registration: { anonymisedAt: null, pincode: { in: scope.pincodes } } };
  return base;
}

async function eligibleInScope(scope: ActivationScope, settings: RewardSettings) {
  const candidates = await prisma.prelaunchReward.findMany({
    where: scopeWhere(scope),
    orderBy: { createdAt: 'asc' },
    select: { id: true, registration: { select: { pincode: true } } },
  });
  const areaCache = new Map<string, boolean>();
  const eligible: string[] = [];
  let outsideArea = 0;
  for (const c of candidates) {
    let ok = true;
    if (settings.requireEligibleAreaForActivation) {
      const p = c.registration.pincode;
      if (!areaCache.has(p)) areaCache.set(p, await isEligibleArea(p, settings));
      ok = areaCache.get(p)!;
    }
    if (ok) eligible.push(c.id);
    else outsideArea++;
  }
  return { eligible, outsideArea };
}

/** Count before activating (shown to the admin; bulk activation must confirm this exact number). */
export async function previewActivation(raw: unknown) {
  const scope = activationScope.parse(raw);
  const settings = await getRewardSettings();
  const { eligible, outsideArea } = await eligibleInScope(scope, settings);
  return {
    eligible: eligible.length,
    willActivate: Math.min(eligible.length, settings.maxBulkActivation),
    outsideArea,
    maxBulkActivation: settings.maxBulkActivation,
    coupon: { discountPaise: settings.discountPaise, minOrderPaise: settings.minOrderPaise, validityDays: settings.validityDays },
  };
}

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; // no 0/1/I/L/O/U: easy to read and type
/** 10 random characters (~49 bits) from a CSPRNG: not guessable or enumerable. */
export function generateRewardCode() {
  const bytes = randomBytes(10);
  let s = '';
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `LAUNCH-${s}`;
}

const REWARD_LINK = '/prelaunch/manage';

/** Record the notice in the activation transaction; only queue mail for a verified, opted-in recipient. */
async function queueRewardNotice(
  tx: Prisma.TransactionClient,
  registration: { userId: string | null; phoneNumber: string | null; marketingConsent: boolean; marketingConsentWithdrawnAt: Date | null },
  amountPaise: number,
) {
  // Prefer the linked account. For a guest registration, only a verified phone match is sufficient.
  if (!registration.userId && !registration.phoneNumber) return;
  const user = await tx.user.findFirst({
    where: {
      status: 'ACTIVE',
      deletedAt: null,
      ...(registration.userId ? { id: registration.userId } : { phoneNumber: registration.phoneNumber, phoneVerifiedAt: { not: null } }),
    },
    select: { id: true, email: true, emailVerified: true, profile: { select: { marketingOptIn: true } } },
  });
  if (!user) return;
  const title = 'Your 20Mart launch coupon is ready';
  const body = 'View your personal ' + money(amountPaise) + ' coupon in 20Mart. You can use it on your first eligible order once ordering opens.';
  await tx.notification.create({ data: { userId: user.id, type: 'COUPON_ISSUED', title, body, link: REWARD_LINK } });
  // Registration opt-in and the account's current preference both apply; never put a private code in an email.
  if (user.email && user.emailVerified && user.profile?.marketingOptIn && registration.marketingConsent && !registration.marketingConsentWithdrawnAt) {
    await tx.emailMessage.create({
      data: {
        userId: user.id, type: 'COUPON_ISSUED', toEmail: user.email, subject: title, status: 'QUEUED',
        html: renderEmail({ heading: title, paragraphs: [body], cta: { label: 'View my coupon', href: REWARD_LINK } }),
      },
    });
  }
}

/** Activate one reward inside its own transaction. Returns false if it was no longer activatable. */
async function activateOne(actor: AdminContext, rewardId: string, settings: RewardSettings, now: Date) {
  const endsAt = new Date(now.getTime() + settings.validityDays * 24 * 3600 * 1000);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        // Lock the reward; re-check it is still RESERVED and its registration still identifiable.
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "PrelaunchReward" WHERE "id" = ${rewardId} AND "status" = 'RESERVED' FOR UPDATE`;
        if (!locked.length) return false;
        const reg = await tx.prelaunchRegistration.findFirst({
          where: { reward: { id: rewardId }, anonymisedAt: null },
          select: { pincode: true, userId: true, phoneNumber: true, marketingConsent: true, marketingConsentWithdrawnAt: true },
        });
        if (!reg) return false;
        if (settings.requireEligibleAreaForActivation && !(await isEligibleArea(reg.pincode, settings, tx))) return false;
        const code = generateRewardCode();
        if (!COUPON_CODE_RE.test(code)) throw new Error('generated code does not match coupon format');
        const coupon = await tx.coupon.create({
          data: {
            code,
            title: `₹${settings.discountPaise / 100} launch reward`,
            description: 'Personal pre-launch reward: one use on your first order.',
            discountType: 'FIXED',
            discountValue: settings.discountPaise,
            minOrderValuePaise: settings.minOrderPaise,
            startsAt: now,
            endsAt,
            isActive: true,
            usageLimit: 1,
            perCustomerLimit: 1,
            requiresGrant: true, // never listed as a public coupon; ownership is checked by the launch-reward rules
            createdById: actor.admin.id,
          },
          select: { id: true },
        });
        const ok = await transitionReward(
          tx,
          rewardId,
          'RESERVED',
          'ACTIVATED',
          { type: 'ADMIN', adminId: actor.admin.id },
          { couponId: coupon.id, activatedAt: now, activatedById: actor.admin.id, expiresAt: endsAt, amountPaise: settings.discountPaise }
        );
        if (!ok) throw new AppError(409, 'CONFLICT', 'Reward changed during activation'); // rolls back the coupon
        await queueRewardNotice(tx, reg, settings.discountPaise);
        return true;
      });
    } catch (e) {
      // Astronomically rare code collision → retry with a new code.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target ?? '').includes('code')) continue;
      if (e instanceof AppError && e.code === 'CONFLICT') return false;
      throw e;
    }
  }
  throw new AppError(500, 'CODE_GENERATION_FAILED', 'Could not generate a unique coupon code. Please try again.');
}

export const activateInput = z.object({
  scope: activationScope,
  /** Bulk only: the eligible count the admin saw and confirmed. Must still match. */
  confirmCount: z.coerce.number().int().min(0).optional(),
});

/**
 * Explicit admin activation (never automatic). Individual: one reward. Bulk (area or all eligible):
 * requires confirmCount equal to the current eligible count, so the admin confirms exactly what runs.
 */
export async function activateRewards(actor: AdminContext, raw: unknown, now = new Date()) {
  const { scope, confirmCount } = activateInput.parse(raw);
  const settings = await getRewardSettings();
  const { eligible } = await eligibleInScope(scope, settings);
  if (scope.mode === 'reward') {
    if (!eligible.length) {
      const r = await prisma.prelaunchReward.findUnique({ where: { id: scope.rewardId }, select: { status: true, registration: { select: { anonymisedAt: true } } } });
      if (!r) throw notFound('Reward');
      if (r.status !== 'RESERVED') throw new AppError(409, 'NOT_RESERVED', `This reward is ${r.status.toLowerCase()} and cannot be activated`);
      if (r.registration.anonymisedAt) throw new AppError(409, 'ERASED', 'This registration was erased; its reward cannot be activated');
      throw new AppError(409, 'AREA_NOT_ELIGIBLE', 'This customer’s PIN code is not an approved launch area');
    }
  } else {
    if (confirmCount === undefined) throw badRequest('Confirm the number of rewards to activate');
    if (confirmCount !== eligible.length) {
      throw new AppError(409, 'COUNT_CHANGED', `The number of eligible rewards changed (now ${eligible.length}). Please review and confirm again.`, { eligible: eligible.length });
    }
  }
  const batch = eligible.slice(0, settings.maxBulkActivation);
  let activated = 0;
  for (const id of batch) if (await activateOne(actor, id, settings, now)) activated++;
  await prisma.$transaction((tx) =>
    audit(tx, actor, {
      action: scope.mode === 'reward' ? 'Activated launch reward' : 'Bulk-activated launch rewards',
      category: 'COUPON',
      entityType: 'PrelaunchReward',
      entityId: scope.mode === 'reward' ? scope.rewardId : undefined,
      details:
        scope.mode === 'pincodes'
          ? `${activated} activated for PIN ${scope.pincodes.join(', ')}`
          : scope.mode === 'all'
            ? `${activated} activated (all eligible)`
            : `${activated} activated`,
    })
  );
  return { activated, skipped: batch.length - activated, remaining: Math.max(0, eligible.length - batch.length) };
}

/* ───────────────────────────── Cancellation ───────────────────────────── */

export const cancelRewardInput = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(300) });

/** Cancel a RESERVED or ACTIVATED reward. Refused while its coupon is held by an order awaiting payment. */
export async function cancelRewardAdmin(actor: AdminContext, id: string, raw: unknown) {
  z.string().uuid().parse(id);
  const { reason } = cancelRewardInput.parse(raw);
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string; status: string; couponId: string | null }[]>`
      SELECT "id", "status"::text AS "status", "couponId" FROM "PrelaunchReward" WHERE "id" = ${id} FOR UPDATE`;
    if (!locked.length) throw notFound('Reward');
    const r = locked[0];
    if (r.status !== 'RESERVED' && r.status !== 'ACTIVATED') throw new AppError(409, 'NOT_CANCELLABLE', `A ${r.status.toLowerCase()} reward cannot be cancelled`);
    if (r.couponId) {
      // Lock the coupon too, so an order cannot take it while we cancel.
      await tx.$queryRaw`SELECT "id" FROM "Coupon" WHERE "id" = ${r.couponId} FOR UPDATE`;
      const inUse = await tx.couponRedemption.count({ where: { couponId: r.couponId, status: 'APPLIED' } });
      if (inUse) throw new AppError(409, 'COUPON_IN_USE', 'This coupon is applied to an order. Cancel that order first.');
      await tx.coupon.update({ where: { id: r.couponId }, data: { isActive: false } });
    }
    const ok = await transitionReward(
      tx,
      id,
      r.status as 'RESERVED' | 'ACTIVATED',
      'CANCELLED',
      { type: 'ADMIN', adminId: actor.admin.id },
      { cancelledAt: new Date(), cancelledById: actor.admin.id, cancelReason: reason },
      { note: reason }
    );
    if (!ok) throw new AppError(409, 'CONFLICT', 'The reward changed at the same time. Please refresh.');
    await audit(tx, actor, { action: 'Cancelled launch reward', category: 'COUPON', entityType: 'PrelaunchReward', entityId: id, details: reason });
    return { ok: true };
  });
}
