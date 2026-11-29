import { prisma, Prisma, type PrelaunchRewardStatus } from '@20mart/database';
import { getStoreSettings, PINCODE_REGEX } from './settings';

/**
 * Launch-reward business rules (Phase 2). The ONLY place these rules live:
 * settings, area eligibility, the coupon-time ownership/first-order checks, the status state machine
 * and the redemption hooks used by the coupon engine and the order workflow.
 * Kept free of coupon-engine / order imports so both can depend on it.
 */

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/* ───────────────────────────── Settings ───────────────────────────── */

const SETTINGS_ID = 'default';

export async function getRewardSettings(db: Db = prisma) {
  return (
    (await db.prelaunchRewardSettings.findUnique({ where: { id: SETTINGS_ID } })) ??
    (await db.prelaunchRewardSettings.upsert({ where: { id: SETTINGS_ID }, update: {}, create: { id: SETTINGS_ID } }))
  );
}
export type RewardSettings = Awaited<ReturnType<typeof getRewardSettings>>;

/** Is this PIN code an approved launch area? Empty list = every currently serviceable PIN code. */
export async function isEligibleArea(pincode: string | null | undefined, settings: RewardSettings, db: Db = prisma) {
  if (!pincode || !PINCODE_REGEX.test(pincode)) return false;
  if (settings.eligiblePincodes.length) return settings.eligiblePincodes.includes(pincode);
  const row = await db.serviceablePincode.findUnique({ where: { pincode }, select: { isServiceable: true } });
  return !!row?.isServiceable;
}

/* ───────────────────────────── State machine ───────────────────────────── */

/** Allowed status changes. Anything else is refused. */
const TRANSITIONS: Record<PrelaunchRewardStatus, PrelaunchRewardStatus[]> = {
  RESERVED: ['ACTIVATED', 'CANCELLED'],
  ACTIVATED: ['REDEEMED', 'EXPIRED', 'CANCELLED'],
  REDEEMED: ['ACTIVATED', 'EXPIRED'], // only when the redeeming order is reversed (cancelled / failed)
  EXPIRED: [],
  CANCELLED: [],
};
export const canTransition = (from: PrelaunchRewardStatus, to: PrelaunchRewardStatus) => TRANSITIONS[from].includes(to);

export type RewardActor = { type: 'ADMIN'; adminId: string } | { type: 'SYSTEM' } | { type: 'CUSTOMER' };

/**
 * Move a reward from `from` to `to` atomically (compare-and-set on status) and record the event.
 * Returns false when the reward was not in `from` (changed concurrently) — nothing is written then.
 */
export async function transitionReward(
  tx: Tx,
  rewardId: string,
  from: PrelaunchRewardStatus,
  to: PrelaunchRewardStatus,
  actor: RewardActor,
  data: Prisma.PrelaunchRewardUpdateManyMutationInput & { couponId?: string | null } = {},
  extra: { orderId?: string | null; note?: string | null } = {}
): Promise<boolean> {
  if (!canTransition(from, to)) throw new Error(`Invalid reward transition ${from} -> ${to}`);
  const { couponId, ...rest } = data;
  const n = await tx.prelaunchReward.updateMany({
    where: { id: rewardId, status: from },
    data: { ...rest, ...(couponId !== undefined ? { couponId } : {}), status: to },
  });
  if (!n.count) return false;
  await tx.prelaunchRewardEvent.create({
    data: {
      rewardId,
      fromStatus: from,
      toStatus: to,
      actorType: actor.type,
      adminId: actor.type === 'ADMIN' ? actor.adminId : null,
      orderId: extra.orderId ?? null,
      note: extra.note?.slice(0, 300) ?? null,
    },
  });
  return true;
}

/* ───────────────────────────── Coupon-time checks ───────────────────────────── */

/** Order states that do NOT count as an earlier order for the first-order rule. */
const FAILED_ORDER_STATES = ['CANCELLED', 'FAILED'] as const;

export type LaunchRewardCheck = { ok: true } | { ok: false; reason: 'NOT_FOUND' | 'INACTIVE' | 'NOT_ELIGIBLE'; message: string };

/**
 * Is this a launch-reward coupon, and does it belong to this customer (linked account or same verified
 * mobile on a non-erased registration)? Checked FIRST by the coupon engine, so a non-owner learns nothing
 * about the code (not even that it is used, expired or inactive).
 */
export async function launchRewardOwnership(couponId: string, userId: string, db: Db = prisma): Promise<'NOT_LAUNCH' | 'OWNER' | 'NOT_OWNER'> {
  const reward = await db.prelaunchReward.findUnique({
    where: { couponId },
    select: { registration: { select: { userId: true, phoneNumber: true, anonymisedAt: true } } },
  });
  if (!reward) return 'NOT_LAUNCH';
  const reg = reward.registration;
  if (reg.anonymisedAt) return 'NOT_OWNER';
  if (reg.userId === userId) return 'OWNER';
  const user = await db.user.findUnique({ where: { id: userId }, select: { phoneNumber: true } });
  return !!reg.phoneNumber && !!user?.phoneNumber && user.phoneNumber === reg.phoneNumber ? 'OWNER' : 'NOT_OWNER';
}

/**
 * Extra checks for a personal launch-reward coupon (called by the coupon engine, also inside the
 * order transaction). Ownership failures answer exactly like an unknown code, so a valid code cannot
 * be confirmed by someone else (anti-enumeration).
 */
export async function checkLaunchRewardCoupon(
  couponId: string,
  userId: string,
  ctx: { pincode?: string | null; excludeOrderId?: string | null },
  db: Db = prisma
): Promise<LaunchRewardCheck> {
  const reward = await db.prelaunchReward.findUnique({
    where: { couponId },
    select: { status: true, registration: { select: { userId: true, phoneNumber: true, anonymisedAt: true } } },
  });
  if (!reward) return { ok: true }; // not a launch coupon
  const unknown = { ok: false as const, reason: 'NOT_FOUND' as const, message: 'This coupon code is not valid' };
  const reg = reward.registration;
  if (reg.anonymisedAt) return unknown;
  const user = await db.user.findUnique({ where: { id: userId }, select: { phoneNumber: true } });
  const owner = reg.userId === userId || (!!reg.phoneNumber && !!user?.phoneNumber && user.phoneNumber === reg.phoneNumber);
  if (!owner) return unknown;
  if ((await getStoreSettings()).prelaunchMode) {
    return { ok: false, reason: 'INACTIVE', message: 'Launch coupons can be used once 20Mart starts taking orders' };
  }
  if (reward.status !== 'ACTIVATED') return { ok: false, reason: 'INACTIVE', message: 'This coupon is not active' };
  const settings = await getRewardSettings(db);
  if (settings.firstOrderOnly) {
    const earlier = await db.order.count({
      where: { userId, status: { notIn: [...FAILED_ORDER_STATES] }, ...(ctx.excludeOrderId ? { id: { not: ctx.excludeOrderId } } : {}) },
    });
    if (earlier > 0) return { ok: false, reason: 'NOT_ELIGIBLE', message: 'This launch coupon is only valid on your first order' };
  }
  if (ctx.pincode !== undefined && !(await isEligibleArea(ctx.pincode, settings, db))) {
    return { ok: false, reason: 'NOT_ELIGIBLE', message: 'This launch coupon is not valid for delivery to this PIN code' };
  }
  return { ok: true };
}

/* ───────────────────────────── Redemption hooks ───────────────────────────── */

/** Order placed with a launch coupon: remember the order (status stays ACTIVATED until paid). */
export async function linkRewardToOrder(tx: Tx, couponId: string, orderId: string) {
  await tx.prelaunchReward.updateMany({ where: { couponId, status: 'ACTIVATED' }, data: { orderId } });
}

/** Payment received for the order (online capture, or COD collected on delivery): reward REDEEMED. */
export async function markRewardRedeemed(tx: Tx, orderId: string) {
  const r = await tx.prelaunchReward.findFirst({ where: { orderId, status: 'ACTIVATED' }, select: { id: true } });
  if (!r) return false;
  const redemption = await tx.couponRedemption.findUnique({ where: { orderId }, select: { status: true } });
  if (redemption?.status !== 'APPLIED') return false;
  return transitionReward(tx, r.id, 'ACTIVATED', 'REDEEMED', { type: 'SYSTEM' }, { redeemedAt: new Date() }, { orderId, note: 'Payment received' });
}

/**
 * The order's coupon use was reversed (cancelled / payment failed / delivery failed): the reward is
 * usable again until its expiry, or EXPIRED if that has passed. Called from reverseRedemption.
 */
export async function releaseRewardForOrder(tx: Tx, couponId: string, orderId: string, now = new Date()) {
  const r = await tx.prelaunchReward.findFirst({ where: { couponId, orderId }, select: { id: true, status: true, expiresAt: true } });
  if (!r) return;
  const expired = !!r.expiresAt && r.expiresAt <= now;
  if (r.status === 'REDEEMED') {
    await transitionReward(tx, r.id, 'REDEEMED', expired ? 'EXPIRED' : 'ACTIVATED', { type: 'SYSTEM' }, { orderId: null, redeemedAt: null }, { orderId, note: 'Order reversed' });
  } else if (r.status === 'ACTIVATED') {
    if (expired) await transitionReward(tx, r.id, 'ACTIVATED', 'EXPIRED', { type: 'SYSTEM' }, { orderId: null }, { orderId, note: 'Order reversed after expiry' });
    else await tx.prelaunchReward.updateMany({ where: { id: r.id, status: 'ACTIVATED' }, data: { orderId: null } });
  } else {
    await tx.prelaunchReward.updateMany({ where: { id: r.id }, data: { orderId: null } });
  }
}

/** Mark activated rewards past their expiry (and not held by an order) as EXPIRED. Idempotent. */
export async function expireOverdueRewards(now = new Date()) {
  const due = await prisma.prelaunchReward.findMany({ where: { status: 'ACTIVATED', orderId: null, expiresAt: { lte: now } }, select: { id: true }, take: 1000 });
  let n = 0;
  for (const r of due) {
    if (await prisma.$transaction((tx) => transitionReward(tx, r.id, 'ACTIVATED', 'EXPIRED', { type: 'SYSTEM' }, {}, { note: 'Validity period ended' }))) n++;
  }
  return n;
}

/** Cancel a reward because its registration's personal data was erased (privacy). Deactivates the coupon. */
export async function cancelRewardForErasure(tx: Tx, registrationId: string, actor: RewardActor = { type: 'SYSTEM' }) {
  const r = await tx.prelaunchReward.findUnique({ where: { registrationId }, select: { id: true, status: true, couponId: true } });
  if (!r || (r.status !== 'RESERVED' && r.status !== 'ACTIVATED')) return false;
  const done = await transitionReward(tx, r.id, r.status, 'CANCELLED', actor, { cancelledAt: new Date(), cancelReason: 'Personal data erased' }, { note: 'Personal data erased' });
  if (done && r.couponId) await tx.coupon.update({ where: { id: r.couponId }, data: { isActive: false } });
  return done;
}
