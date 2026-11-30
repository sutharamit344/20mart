import { createHmac } from 'node:crypto';
import { prisma, type Prisma } from '@20mart/database';
import { env } from './env';
import { cancelRewardForErasure } from './prelaunch-reward-rules';

type Tx = Prisma.TransactionClient;

/**
 * Pre-launch personal-data handling, kept dependency-free so account deletion can use it.
 *
 * Retention policy:
 *  - Identifiable data (name, mobile, locality, account link) is kept while the registration is useful:
 *    until 20Mart launches in the area, and at most PRELAUNCH_RETENTION_MONTHS after the last submission.
 *  - It is anonymised (never silently): when the customer deletes their 20Mart account, when they ask
 *    (self-service or support), or when an admin runs the retention purge.
 *  - Kept after anonymisation: PIN code, product/quantity/price snapshots, submission history and
 *    campaign source (anonymous demand data), plus a keyed hash of the number so a reward is never
 *    claimed twice. The reward itself is cancelled.
 */
export const PRELAUNCH_RETENTION_MONTHS = 12;

export type PrelaunchAnonymiseReason = 'account_deleted' | 'customer_request' | 'admin_request' | 'retention_expired';

/**
 * Keyed one-way hash of a mobile number (HMAC-SHA256), so the 10-digit space cannot be brute-forced from a
 * database copy alone. It is what keeps "one reward per number" working after personal data is erased.
 *
 * Key: PRELAUNCH_PHONE_HASH_SECRET, a dedicated secret that must never be rotated casually — it is NOT
 * the session secret, so rotating AUTH_SECRET (e.g. after a leak) no longer changes these hashes. When it
 * must change, move the old value to PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS: lookups accept every listed key,
 * and a number found under an old key is re-hashed with the current key on its next save.
 * Fallback: without a dedicated secret, AUTH_SECRET is used (the behaviour before this setting existed),
 * and it stays an accepted lookup key after a dedicated secret is introduced, so nothing is lost.
 */
export const hmacPhone = (secret: string, e164: string) => createHmac('sha256', secret).update(`prelaunch-phone:${e164}`).digest('hex');

/** Keys in priority order: [current (used for new hashes), ...accepted older keys]. */
export function phoneHashKeys(e = env()): string[] {
  const current = e.PRELAUNCH_PHONE_HASH_SECRET || e.AUTH_SECRET;
  const previous = (e.PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set([current, ...previous, e.AUTH_SECRET])];
}

/** Hash for storing: always the current key. */
export const hashPhone = (e164: string) => hmacPhone(phoneHashKeys()[0], e164);

/** Every hash this number may have been stored under (current and accepted older keys), for lookups. */
export const phoneHashCandidates = (e164: string) => phoneHashKeys().map((k) => hmacPhone(k, e164));

/** Remove personal data from one registration; demand data stays. Returns false if already anonymised. */
export async function anonymiseRegistration(tx: Tx, id: string, reason: PrelaunchAnonymiseReason, now = new Date()): Promise<boolean> {
  const reg = await tx.prelaunchRegistration.findUnique({ where: { id }, select: { anonymisedAt: true, phoneNumber: true, phoneHash: true, marketingConsent: true } });
  if (!reg || reg.anonymisedAt) return false;
  await tx.prelaunchRegistration.update({
    where: { id },
    data: {
      // Keep (or upgrade to the current key) the hash that blocks a second reward for this number.
      phoneHash: reg.phoneNumber ? hashPhone(reg.phoneNumber) : reg.phoneHash,
      phoneNumber: null,
      fullName: null,
      locality: null,
      userId: null,
      marketingConsent: false,
      ...(reg.marketingConsent ? { marketingConsentWithdrawnAt: now } : {}),
      anonymisedAt: now,
      anonymisedReason: reason,
    },
  });
  // Cancel a reserved/activated reward (its personal coupon is switched off) before dropping the number.
  await cancelRewardForErasure(tx, id);
  await tx.prelaunchReward.updateMany({ where: { registrationId: id }, data: { phoneNumber: null } });
  return true;
}

/** Account deletion: anonymise registrations linked to the account or made with its verified number. */
export async function anonymisePrelaunchForUser(tx: Tx, userId: string, phoneNumber: string | null) {
  const or: Prisma.PrelaunchRegistrationWhereInput[] = [{ userId }];
  if (phoneNumber) or.push({ phoneNumber }, { phoneHash: { in: phoneHashCandidates(phoneNumber) } });
  const regs = await tx.prelaunchRegistration.findMany({ where: { OR: or, anonymisedAt: null }, select: { id: true } });
  for (const r of regs) await anonymiseRegistration(tx, r.id, 'account_deleted');
  return regs.length;
}

/** Cut-off for the retention purge: last submitted before this date. */
export const retentionCutoff = (now = new Date()) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - PRELAUNCH_RETENTION_MONTHS);
  return d;
};

export const purgeEligibleWhere = (now = new Date()): Prisma.PrelaunchRegistrationWhereInput => ({ anonymisedAt: null, lastSubmittedAt: { lt: retentionCutoff(now) } });

export const countPurgeEligible = (now = new Date()) => prisma.prelaunchRegistration.count({ where: purgeEligibleWhere(now) });
