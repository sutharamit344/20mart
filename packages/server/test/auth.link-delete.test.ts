import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@20mart/database';
import { linkGoogleToCustomer, upsertGoogleCustomer, getCustomerBySessionToken, createCustomerSession } from '../src/auth/customer';
import { linkPhoneToCustomer, upsertPhoneCustomer } from '../src/auth/phone';
import { deleteCustomerAccount } from '../src/account';
import { addItem } from '../src/cart';
import { createAddress } from '../src/addresses';
import { placeOrder } from '../src/orders';
import { addToWishlist } from '../src/wishlist';
import { AppError } from '../src/errors';
import { makeSellable, resetDb, setupDelivery, VALID_ADDRESS } from './helpers';

beforeEach(resetDb);

const expectCode = async (p: Promise<unknown>, code: string) => {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
};
const google = (sub: string, email: string) => ({ sub, email, emailVerified: true as const, name: 'Asha Patel', picture: 'https://example.com/a.png' });

/** Give a customer one COD order (status as requested). */
async function withOrder(userId: string, status?: 'DELIVERED' | 'PROCESSING', paymentStatus?: 'REFUND_PENDING') {
  await setupDelivery();
  const { product } = await makeSellable({ sku: `ZM-L-${randomUUID().slice(0, 6)}`, pricePaise: 5000, stock: 10 });
  const address = await createAddress(userId, VALID_ADDRESS);
  await addItem({ userId }, { productId: product.id, quantity: 1 });
  const res = await placeOrder(userId, { addressId: address.id, paymentMethod: 'CASH_ON_DELIVERY', idempotencyKey: randomUUID() });
  const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: res.orderNumber }, select: { id: true } });
  if (status || paymentStatus) await prisma.order.update({ where: { id: order.id }, data: { ...(status ? { status } : {}), ...(paymentStatus ? { paymentStatus } : {}) } });
  return order.id;
}

describe('linking sign-in methods', () => {
  it('a mobile account links Google and can then sign in with either', async () => {
    const { userId } = await upsertPhoneCustomer({ phoneNumber: '+919876543210' });
    await linkGoogleToCustomer(userId, google('g-1', 'Asha@Example.com'));
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u).toMatchObject({ googleSubjectId: 'g-1', email: 'asha@example.com', name: 'Asha Patel' });
    expect(u.emailVerified).toBeInstanceOf(Date);
    expect((await upsertGoogleCustomer(google('g-1', 'asha@example.com'))).userId).toBe(userId);
    expect((await upsertPhoneCustomer({ phoneNumber: '+919876543210' })).userId).toBe(userId);
  });

  it('a Google account verifies a mobile number (profile phone filled as 10 digits)', async () => {
    const { userId } = await upsertGoogleCustomer(google('g-2', 'b@example.com'));
    await linkPhoneToCustomer(userId, { phoneNumber: '+919811111111' });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { profile: true } });
    expect(u.phoneNumber).toBe('+919811111111');
    expect(u.profile?.phone).toBe('9811111111');
    const { token } = await createCustomerSession(userId);
    expect(await getCustomerBySessionToken(token)).toMatchObject({ phoneNumber: '+919811111111', hasGoogle: true });
  });

  it('retires an empty account that only used the proved identity, then moves it', async () => {
    const empty = await upsertPhoneCustomer({ phoneNumber: '+919822222222' }); // no orders, no Google
    const { userId } = await upsertGoogleCustomer(google('g-3', 'c@example.com'));
    await linkPhoneToCustomer(userId, { phoneNumber: '+919822222222' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).phoneNumber).toBe('+919822222222');
    const retired = await prisma.user.findUniqueOrThrow({ where: { id: empty.userId } });
    expect(retired).toMatchObject({ phoneNumber: null, status: 'SUSPENDED' });
    expect(retired.deletedAt).toBeInstanceOf(Date);
  });

  it('refuses identities that sign in to an account with orders, and never touches that account', async () => {
    const busy = await upsertPhoneCustomer({ phoneNumber: '+919833333333' });
    await withOrder(busy.userId, 'DELIVERED');
    const { userId } = await upsertGoogleCustomer(google('g-4', 'd@example.com'));
    await expectCode(linkPhoneToCustomer(userId, { phoneNumber: '+919833333333' }), 'PHONE_IN_USE');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: busy.userId } })).phoneNumber).toBe('+919833333333');

    const g = await upsertGoogleCustomer(google('g-5', 'e@example.com'));
    await withOrder(g.userId, 'DELIVERED');
    const phoneUser = await upsertPhoneCustomer({ phoneNumber: '+919844444444' });
    await expectCode(linkGoogleToCustomer(phoneUser.userId, google('g-5', 'e@example.com')), 'GOOGLE_IN_USE');
  });

  it('refuses a second, different Google account and an email owned elsewhere', async () => {
    const { userId } = await upsertGoogleCustomer(google('g-6', 'f@example.com'));
    await expectCode(linkGoogleToCustomer(userId, google('g-7', 'other@example.com')), 'GOOGLE_ALREADY_LINKED');

    const owner = await prisma.user.create({ data: { email: 'taken@example.com', phoneNumber: '+919855555555', profile: { create: {} } } });
    await withOrder(owner.id, 'DELIVERED');
    const phoneUser = await upsertPhoneCustomer({ phoneNumber: '+919866666666' });
    await expectCode(linkGoogleToCustomer(phoneUser.userId, google('g-8', 'taken@example.com')), 'EMAIL_IN_USE');
  });
});

describe('deleting an account', () => {
  it('refuses while an order is in progress or a refund is pending', async () => {
    const a = await upsertPhoneCustomer({ phoneNumber: '+919877777777' });
    await withOrder(a.userId, 'PROCESSING');
    await expectCode(deleteCustomerAccount(a.userId), 'ACCOUNT_HAS_OPEN_ORDERS');

    const b = await upsertPhoneCustomer({ phoneNumber: '+919888888888' });
    await withOrder(b.userId, 'DELIVERED', 'REFUND_PENDING');
    await expectCode(deleteCustomerAccount(b.userId), 'ACCOUNT_HAS_OPEN_ORDERS');
  });

  it('wipes personal data and sign-in methods, keeps orders, and frees the identities', async () => {
    const { userId } = await upsertGoogleCustomer(google('g-9', 'g@example.com'));
    await linkPhoneToCustomer(userId, { phoneNumber: '+919899999999' });
    const orderId = await withOrder(userId, 'DELIVERED');
    const { product } = await makeSellable({ sku: 'ZM-L-WISH', stock: 5 });
    await addToWishlist(userId, product.id);
    const { token } = await createCustomerSession(userId);

    await deleteCustomerAccount(userId);

    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { profile: true } });
    expect(u).toMatchObject({ name: null, email: null, image: null, googleSubjectId: null, phoneNumber: null, status: 'SUSPENDED' });
    expect(u.deletedAt).toBeInstanceOf(Date);
    expect(u.profile?.phone).toBeNull();
    expect(await prisma.address.count({ where: { userId } })).toBe(0);
    expect(await prisma.wishlistItem.count({ where: { userId } })).toBe(0);
    expect(await prisma.userSession.count({ where: { userId } })).toBe(0);
    expect(await getCustomerBySessionToken(token)).toBeNull();
    expect(await prisma.order.findUnique({ where: { id: orderId } })).not.toBeNull(); // kept for invoices

    // Same Google account / number can start over as a brand-new account.
    expect((await upsertGoogleCustomer(google('g-9', 'g@example.com'))).created).toBe(true);
    expect((await upsertPhoneCustomer({ phoneNumber: '+919899999999' })).created).toBe(true);
    await expectCode(deleteCustomerAccount(userId), 'NOT_FOUND');
  });
});
