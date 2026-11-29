import { prisma, Prisma } from '@20mart/database';
import { AppError } from './errors';
import { logger } from './observability';
import { anonymisePrelaunchForUser } from './prelaunch-privacy';

type Tx = Prisma.TransactionClient;

/** Orders in these states are finished; anything else blocks account deletion. */
const CLOSED_ORDER_STATUSES = ['DELIVERED', 'CANCELLED', 'FAILED', 'REFUNDED'] as const;

/**
 * Wipe a customer's personal data and sign-in identities, keeping orders/payments/redemptions
 * (needed for invoices, GST records and refunds). The account can no longer sign in, and the same
 * Google account or mobile number can later create a brand-new account.
 */
async function anonymise(tx: Tx, userId: string) {
  await tx.userSession.deleteMany({ where: { userId } });
  await tx.address.deleteMany({ where: { userId } }); // orders keep their own shipping snapshot
  await tx.wishlistItem.deleteMany({ where: { userId } });
  await tx.cart.deleteMany({ where: { userId } });
  await tx.notification.deleteMany({ where: { userId } });
  await tx.couponGrant.deleteMany({ where: { userId } });
  await tx.campaignParticipant.deleteMany({ where: { userId } });
  await tx.campaignCartItem.deleteMany({ where: { userId } });
  await tx.campaignFavorite.deleteMany({ where: { userId } });
  await tx.customerProfile.updateMany({ where: { userId }, data: { phone: null, marketingOptIn: false } });
  await tx.user.update({
    where: { id: userId },
    data: {
      name: null,
      email: null,
      emailVerified: null,
      image: null,
      googleSubjectId: null,
      phoneNumber: null,
      phoneVerifiedAt: null,
      status: 'SUSPENDED',
      deletedAt: new Date(),
    },
  });
}

/** Customer-initiated deletion. Refused while an order is still in progress or a refund is pending. */
export async function deleteCustomerAccount(userId: string) {
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { deletedAt: true, phoneNumber: true } });
    if (!user || user.deletedAt) throw new AppError(404, 'NOT_FOUND', 'Account not found');
    const open = await tx.order.count({
      where: {
        userId,
        OR: [{ status: { notIn: [...CLOSED_ORDER_STATUSES] } }, { paymentStatus: 'REFUND_PENDING' }],
      },
    });
    if (open > 0) {
      throw new AppError(409, 'ACCOUNT_HAS_OPEN_ORDERS', 'You have an order in progress or a refund pending. Please wait until it is completed, then try again.');
    }
    // Pre-launch shopping lists made by this person (linked account or its verified number) lose their
    // personal data too; anonymous demand data stays. Not done when an account is merely retired on link.
    await anonymisePrelaunchForUser(tx, userId, user.phoneNumber);
    await anonymise(tx, userId);
  });
  logger.info('customer.account_deleted', { category: 'auth', userId });
}

/**
 * An account that holds nothing worth keeping: no orders and no sign-in method other than the one being
 * proved. When a customer proves they own its only identity (OTP / Google), it is retired so the identity
 * can move to the account they are signed in to. Accounts with orders are never touched.
 */
export async function retireIfEmpty(tx: Tx, userId: string, otherIdentity: 'google' | 'phone'): Promise<boolean> {
  const u = await tx.user.findUnique({
    where: { id: userId },
    select: { googleSubjectId: true, phoneNumber: true, _count: { select: { orders: true } } },
  });
  if (!u || u._count.orders > 0) return false;
  if (otherIdentity === 'google' ? u.googleSubjectId : u.phoneNumber) return false;
  await anonymise(tx, userId);
  logger.info('customer.account_retired_on_link', { category: 'auth', userId });
  return true;
}
