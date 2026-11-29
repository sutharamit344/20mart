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
 * Keyed one-way hash of a mobile number, so the 10-digit space cannot be brute-forced from a database
 * copy alone. Rotating AUTH_SECRET resets the "no second reward" protection for already-erased rows.
 */
export const hashPhone = (e164: string) => createHmac('sha256', env().AUTH_SECRET).update(`prelaunch-phone:${e164}`).digest('hex');

/** Remove personal data from one registration; demand data stays. Returns false if already anonymised. */
export async function anonymiseRegistration(tx: Tx, id: string, reason: PrelaunchAnonymiseReason, now = new Date()): Promise<boolean> {
  const reg = await tx.prelaunchRegistration.findUnique({ where: { id }, select: { anonymisedAt: true, phoneNumber: true, phoneHash: true, marketingConsent: true } });
  if (!reg || reg.anonymisedAt) return false;
  await tx.prelaunchRegistration.update({
    where: { id },
    data: {
      phoneHash: reg.phoneHash ?? (reg.phoneNumber ? hashPhone(reg.phoneNumber) : null),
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
  if (phoneNumber) or.push({ phoneNumber }, { phoneHash: hashPhone(phoneNumber) });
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
