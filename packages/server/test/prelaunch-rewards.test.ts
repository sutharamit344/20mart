import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { prisma } from '@20mart/database';
import { addItem } from '../src/cart';
import { createAddress } from '../src/addresses';
import { applyCouponToCart, listCoupons, listCustomerCoupons, updateCoupon } from '../src/coupons';
import { cancelOrderCore, expireStaleReservations, markPaymentCaptured, placeOrder } from '../src/orders';
import { createRazorpayProvider, setPaymentProviderForTests } from '../src/payments';
import { setEmailProviderForTests } from '../src/email/provider';
import { dispatchEmail } from '../src/notifications';
import { verifyFirebasePhoneToken } from '../src/auth/phone';
import { managePrelaunch, registerPrelaunch, type PrelaunchDeps } from '../src/prelaunch';
import { activateRewards, cancelRewardAdmin, listRewardsAdmin, previewActivation, updateRewardSettings } from '../src/prelaunch-rewards';
import { anonymiseRegistration } from '../src/prelaunch-privacy';
import { toAppError } from '../src/errors';
import { adminRequest, adminSession, createCustomer, ctxParams, makeSellable, resetDb, setupDelivery, VALID_ADDRESS } from './helpers';

const PROJECT = process.env.FIREBASE_PROJECT_ID!;
const ADMIN = '../../../apps/20martadmin/src/app/api/admin';
let key: CryptoKey;
let deps: PrelaunchDeps;

beforeAll(async () => {
  const kp = await generateKeyPair('RS256');
  key = kp.privateKey as CryptoKey;
  const jwks: JWTVerifyGetKey = createLocalJWKSet({ keys: [{ ...(await exportJWK(kp.publicKey)), kid: 'fb-key', alg: 'RS256' }] });
  deps = { verifyPhone: (t) => verifyFirebasePhoneToken(t, jwks) };
});

const otpToken = (phone: string) =>
  new SignJWT({ phone_number: phone, auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: 'phone' } })
    .setProtectedHeader({ alg: 'RS256', kid: 'fb-key' })
    .setIssuer(`https://securetoken.google.com/${PROJECT}`)
    .setAudience(PROJECT)
    .setSubject('fb-uid')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    const err = toAppError(e);
    return (err.details as { reason?: string } | undefined)?.reason ? `${err.code}:${(err.details as { reason: string }).reason}` : err.code;
  }
};
const prelaunch = (on: boolean) => prisma.storeSettings.update({ where: { id: 'default' }, data: { prelaunchMode: on } });

let product: { id: string };
let admin: Awaited<ReturnType<typeof adminSession>>;

beforeEach(async () => {
  await resetDb();
  await setupDelivery({ onlinePaymentEnabled: true }); // serviceable PIN 380015
  setPaymentProviderForTests(
    createRazorpayProvider({
      keyId: 'rzp_test_key',
      keySecret: 'k',
      webhookSecret: 'w',
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        return new Response(JSON.stringify({ id: `order_${randomUUID().slice(0, 8)}`, amount: body.amount, currency: 'INR' }), { status: 200 });
      }) as typeof fetch,
    })
  );
  ({ product } = await makeSellable({ sku: 'RW-1', pricePaise: 15000, stock: 50 }));
  admin = await adminSession('rwmarketing', ['MARKETING_MANAGER']);
});
afterAll(() => setPaymentProviderForTests(null));

/** A pre-launch registration (made while pre-launch is ON); pre-launch is switched OFF afterwards. */
async function register(phone: string, pincode = '380015') {
  await prelaunch(true);
  const { newGuestToken } = await addItem(null, { productId: product.id, quantity: 1 });
  const owner = { guestToken: newGuestToken! };
  const extras = await prisma.product.findMany({ where: { sku: { in: ['RW-BASKET-2', 'RW-BASKET-3'] } }, select: { id: true, sku: true } });
  const next = await Promise.all(['RW-BASKET-2', 'RW-BASKET-3'].map(async (sku) => extras.find((p) => p.sku === sku) ?? (await makeSellable({ sku })).product));
  await addItem(owner, { productId: next[0].id, quantity: 1 });
  const { cart } = await addItem(owner, { productId: next[1].id, quantity: 1 });
  const r = await registerPrelaunch({ guestToken: newGuestToken! }, null, { fullName: 'Asha Patel', pincode, locality: 'Satellite', idToken: await otpToken(phone), expectedSubtotalPaise: cart.subtotalPaise }, deps);
  await prelaunch(false);
  return prisma.prelaunchReward.findUniqueOrThrow({ where: { registrationId: r.registrationId } });
}
/** A real customer account whose verified mobile number is `phone`. */
async function customer(phone: string | null) {
  const c = await createCustomer('rw');
  if (phone) await prisma.user.update({ where: { id: c.user.id }, data: { phoneNumber: phone, phoneVerifiedAt: new Date() } });
  return c.user;
}
async function activate(rewardId: string) {
  await activateRewards(admin.ctx, { scope: { mode: 'reward', rewardId } });
  return prisma.prelaunchReward.findUniqueOrThrow({ where: { id: rewardId }, include: { coupon: true } });
}
/** Cart (2 × ₹150) + address + coupon, then place the order. */
async function orderWith(userId: string, code: string | null, paymentMethod: 'CASH_ON_DELIVERY' | 'ONLINE' = 'CASH_ON_DELIVERY') {
  await addItem({ userId }, { productId: product.id, quantity: 2 });
  const address = await createAddress(userId, VALID_ADDRESS);
  if (code) await applyCouponToCart(userId, { code });
  return placeOrder(userId, { addressId: address.id, paymentMethod, idempotencyKey: randomUUID() });
}
const rewardOf = (id: string) => prisma.prelaunchReward.findUniqueOrThrow({ where: { id }, include: { coupon: true, events: { orderBy: { createdAt: 'asc' } } } });

describe('launch-reward activation', () => {
  it('activates one reward with a unique personal coupon, audited, and never twice', async () => {
    const reward = await register('+919800000001');
    const r = await activate(reward.id);
    expect(r).toMatchObject({ status: 'ACTIVATED', amountPaise: 5000, activatedById: admin.id });
    expect(r.coupon).toMatchObject({ discountType: 'FIXED', discountValue: 5000, usageLimit: 1, perCustomerLimit: 1, requiresGrant: true, isActive: true, minOrderValuePaise: 9900 });
    expect(r.coupon!.code).toMatch(/^LAUNCH-[2-9A-HJKMNP-TV-Z]{10}$/);
    const days = (r.coupon!.endsAt!.getTime() - r.coupon!.startsAt.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(30, 3);
    expect(r.expiresAt!.getTime()).toBe(r.coupon!.endsAt!.getTime());
    expect((await rewardOf(reward.id)).events.map((e) => `${e.fromStatus}>${e.toStatus}:${e.actorType}`)).toEqual(['RESERVED>ACTIVATED:ADMIN']);
    expect(await prisma.adminAuditLog.count({ where: { action: 'Activated launch reward' } })).toBe(1);

    expect(await codeOf(activateRewards(admin.ctx, { scope: { mode: 'reward', rewardId: reward.id } }))).toBe('NOT_RESERVED');
    // Concurrent activations of another reward create exactly one coupon.
    const other = await register('+919800000002');
    await Promise.all([1, 2, 3].map(() => activateRewards(admin.ctx, { scope: { mode: 'reward', rewardId: other.id } }).catch(() => null)));
    expect(await prisma.coupon.count({ where: { prelaunchReward: { isNot: null } } })).toBe(2);
    expect(await prisma.order.count()).toBe(0); // activation never creates orders
  });

  it('notifies the verified owner, queues one consented email, and hands it to a mock provider with no coupon code exposed', async () => {
    const phone = '+919800000011';
    const reward = await register(phone);
    const owner = await customer(phone);
    await prisma.user.update({ where: { id: owner.id }, data: { emailVerified: new Date(), profile: { update: { marketingOptIn: true } } } });
    await prisma.prelaunchRegistration.update({ where: { id: reward.registrationId }, data: { marketingConsent: true, marketingConsentAt: new Date() } });
    const send = vi.fn(async () => ({ id: 'mock-launch-reward-message' }));
    setEmailProviderForTests({ name: 'MOCK', send });
    try {
      await Promise.allSettled([activate(reward.id), activate(reward.id)]);
      const current = await rewardOf(reward.id);
      expect(current.status).toBe('ACTIVATED');
      expect(await managePrelaunch({ id: owner.id, phoneNumber: phone }, {}, deps)).toMatchObject({
        reward: { status: 'ACTIVATED', coupon: { code: current.coupon!.code } },
      });
      const notices = await prisma.notification.findMany({ where: { userId: owner.id, type: 'COUPON_ISSUED' } });
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ link: '/prelaunch/manage' });
      const emails = await prisma.emailMessage.findMany({ where: { userId: owner.id, type: 'COUPON_ISSUED' } });
      expect(emails).toHaveLength(1);
      expect(emails[0]).toMatchObject({ toEmail: owner.email, status: 'QUEUED' });
      expect(emails[0].html).toContain('/prelaunch/manage');
      expect(emails[0].html).not.toContain(current.coupon!.code);
      expect(send).not.toHaveBeenCalled();
      expect(await dispatchEmail(emails[0].id)).toBe('SENT');
      expect(send).toHaveBeenCalledTimes(1);
      expect(await prisma.order.count()).toBe(0);
    } finally {
      setEmailProviderForTests(null);
    }
  });

  it('keeps the coupon in-app without email unless both preferences and verified address allow delivery', async () => {
    for (const [i, emailVerified, accountOptIn, registrationOptIn] of [
      [1, false, true, true], [2, true, false, true], [3, true, true, false],
    ] as const) {
      const phone = '+91980000100' + i;
      const reward = await register(phone);
      const owner = await customer(phone);
      await prisma.user.update({ where: { id: owner.id }, data: { emailVerified: emailVerified ? new Date() : null, profile: { update: { marketingOptIn: accountOptIn } } } });
      await prisma.prelaunchRegistration.update({ where: { id: reward.registrationId }, data: { marketingConsent: registrationOptIn } });
      await activate(reward.id);
      expect(await prisma.notification.count({ where: { userId: owner.id, type: 'COUPON_ISSUED' } })).toBe(1);
      expect(await prisma.emailMessage.count({ where: { userId: owner.id, type: 'COUPON_ISSUED' } })).toBe(0);
    }
  });

  it('bulk activation by area needs the previewed count, skips ineligible areas and erased registrations', async () => {
    const inArea = [await register('+919811000001'), await register('+919811000002'), await register('+919811000003')];
    const outside = await register('+919811000004', '382481'); // not serviceable
    const erased = await register('+919811000005');
    await prisma.$transaction((tx) => anonymiseRegistration(tx, erased.registrationId, 'customer_request'));

    expect(await previewActivation({ mode: 'all' })).toMatchObject({ eligible: 3, outsideArea: 1 });
    expect(await previewActivation({ mode: 'pincodes', pincodes: ['380015'] })).toMatchObject({ eligible: 3, outsideArea: 0 });
    expect(await codeOf(activateRewards(admin.ctx, { scope: { mode: 'pincodes', pincodes: ['380015'] } }))).toBe('BAD_REQUEST');
    expect(await codeOf(activateRewards(admin.ctx, { scope: { mode: 'pincodes', pincodes: ['380015'] }, confirmCount: 2 }))).toBe('COUNT_CHANGED');
    expect(await activateRewards(admin.ctx, { scope: { mode: 'pincodes', pincodes: ['380015'] }, confirmCount: 3 })).toEqual({ activated: 3, skipped: 0, remaining: 0 });
    for (const r of inArea) expect((await rewardOf(r.id)).status).toBe('ACTIVATED');
    expect((await rewardOf(outside.id)).status).toBe('RESERVED');
    expect((await rewardOf(erased.id)).status).toBe('CANCELLED');
    expect(await codeOf(activateRewards(admin.ctx, { scope: { mode: 'reward', rewardId: outside.id } }))).toBe('AREA_NOT_ELIGIBLE');
    const codes = (await prisma.coupon.findMany({ where: { prelaunchReward: { isNot: null } }, select: { code: true } })).map((c) => c.code);
    expect(new Set(codes).size).toBe(3);

    // An approved-area list overrides serviceability.
    await updateRewardSettings((await adminSession('rwadmin', ['ADMIN'])).ctx, {
      discountPaise: 7500, minOrderPaise: 0, validityDays: 10, eligiblePincodes: ['382481'], requireEligibleAreaForActivation: true, firstOrderOnly: true, maxBulkActivation: 500,
      expectedVersion: (await prisma.prelaunchRewardSettings.findUniqueOrThrow({ where: { id: 'default' } })).version,
    });
    expect(await previewActivation({ mode: 'all' })).toMatchObject({ eligible: 1, coupon: { discountPaise: 7500, validityDays: 10 } });
    await activateRewards(admin.ctx, { scope: { mode: 'all' }, confirmCount: 1 });
    expect((await rewardOf(outside.id)).coupon).toMatchObject({ discountValue: 7500, minOrderValuePaise: 0 });
  });

  it('cancellation switches the coupon off and is refused while an order holds it', async () => {
    const reserved = await register('+919822000001');
    await cancelRewardAdmin(admin.ctx, reserved.id, { reason: 'Duplicate household' });
    expect((await rewardOf(reserved.id)).status).toBe('CANCELLED');
    expect(await codeOf(cancelRewardAdmin(admin.ctx, reserved.id, { reason: 'again' }))).toBe('NOT_CANCELLABLE');
    expect(await codeOf(activateRewards(admin.ctx, { scope: { mode: 'reward', rewardId: reserved.id } }))).toBe('NOT_RESERVED');

    const r = await activate((await register('+919822000002')).id);
    const owner = await customer('+919822000002');
    await orderWith(owner.id, r.coupon!.code); // COD order holds the coupon
    expect(await codeOf(cancelRewardAdmin(admin.ctx, r.id, { reason: 'Policy' }))).toBe('COUPON_IN_USE');

    const r3 = await activate((await register('+919822000003')).id);
    await cancelRewardAdmin(admin.ctx, r3.id, { reason: 'Policy' });
    expect((await rewardOf(r3.id)).coupon!.isActive).toBe(false);
    const owner3 = await customer('+919822000003');
    await addItem({ userId: owner3.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(owner3.id, { code: r3.coupon!.code }))).toBe('COUPON_INVALID:INACTIVE');
  });
});

describe('launch-reward coupon at checkout', () => {
  it('online: the owner gets ₹50 off, and the reward is REDEEMED only once payment is captured', async () => {
    const r = await activate((await register('+919833000001')).id);
    const owner = await customer('+919833000001');
    const res = await orderWith(owner.id, r.coupon!.code, 'ONLINE');
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNumber: res.orderNumber } });
    expect(order).toMatchObject({ discountPaise: 5000, subtotalPaise: 30000, couponCode: r.coupon!.code });
    let now = await rewardOf(r.id);
    expect(now).toMatchObject({ status: 'ACTIVATED', orderId: order.id });

    await markPaymentCaptured(res.payment!.providerOrderId, 'pay_1', order.totalPaise);
    now = await rewardOf(r.id);
    expect(now).toMatchObject({ status: 'REDEEMED', orderId: order.id });
    expect(now.redeemedAt).toBeInstanceOf(Date);
    expect(now.events.at(-1)).toMatchObject({ fromStatus: 'ACTIVATED', toStatus: 'REDEEMED', actorType: 'SYSTEM', orderId: order.id });

    // Used: no second order with the same coupon.
    await addItem({ userId: owner.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(owner.id, { code: r.coupon!.code }))).toMatch(/COUPON_INVALID:(EXHAUSTED|ALREADY_USED)/);
    // The owner sees it as used.
    expect(await managePrelaunch({ id: owner.id, phoneNumber: '+919833000001' }, {}, deps)).toMatchObject({ reward: { status: 'REDEEMED', coupon: null } });
  });

  it('failed payment and cancellation give the coupon back; never redeemed', async () => {
    const r = await activate((await register('+919844000001')).id);
    const owner = await customer('+919844000001');
    const res = await orderWith(owner.id, r.coupon!.code, 'ONLINE');
    await expireStaleReservations(new Date(Date.now() + 24 * 3600 * 1000)); // payment never completed
    let now = await rewardOf(r.id);
    expect(now).toMatchObject({ status: 'ACTIVATED', orderId: null });
    expect(now.coupon!.usedCount).toBe(0);
    expect(await prisma.couponRedemption.findFirst({ where: { orderId: (await prisma.order.findUniqueOrThrow({ where: { orderNumber: res.orderNumber } })).id } })).toMatchObject({ status: 'REVERSED' });

    // Use it again on a COD order, then cancel that order.
    const cod = await orderWith(owner.id, r.coupon!.code);
    const codOrder = await prisma.order.findUniqueOrThrow({ where: { orderNumber: cod.orderNumber } });
    expect((await rewardOf(r.id)).orderId).toBe(codOrder.id);
    await cancelOrderCore(codOrder.id, { by: 'customer', reason: 'Changed my mind', actorLabel: 'customer', userId: owner.id });
    now = await rewardOf(r.id);
    expect(now).toMatchObject({ status: 'ACTIVATED', orderId: null });
    expect(now.coupon!.usedCount).toBe(0);
  });

  it('only the owner can use it: someone else gets "not valid" (no enumeration)', async () => {
    const r = await activate((await register('+919855000001')).id);
    const stranger = await customer('+919855000099');
    await addItem({ userId: stranger.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(stranger.id, { code: r.coupon!.code }))).toBe('COUPON_INVALID:NOT_FOUND');
    const noPhone = await customer(null);
    await addItem({ userId: noPhone.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(noPhone.id, { code: r.coupon!.code }))).toBe('COUPON_INVALID:NOT_FOUND');
    // Unknown codes look exactly the same.
    expect(await codeOf(applyCouponToCart(noPhone.id, { code: 'LAUNCH-ABCDEFGHJK' }))).toBe('COUPON_INVALID:NOT_FOUND');
    // The registration's linked account is also an owner.
    const linked = await customer(null);
    await prisma.prelaunchRegistration.update({ where: { id: r.registrationId }, data: { userId: linked.id } });
    await addItem({ userId: linked.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(linked.id, { code: r.coupon!.code }))).toBe('OK');
  });

  it('a coupon held by an unpaid order reveals nothing to others, and its owner sees it as in use', async () => {
    const r = await activate((await register('+919855100001')).id);
    const owner = await customer('+919855100001');
    await orderWith(owner.id, r.coupon!.code); // COD order holds it (usedCount 1)
    const stranger = await customer('+919855100099');
    await addItem({ userId: stranger.id }, { productId: product.id, quantity: 2 });
    // Not "usage limit reached": exactly like an unknown code.
    expect(await codeOf(applyCouponToCart(stranger.id, { code: r.coupon!.code }))).toBe('COUPON_INVALID:NOT_FOUND');
    expect(await managePrelaunch({ id: owner.id, phoneNumber: '+919855100001' }, {}, deps)).toMatchObject({ reward: { status: 'ACTIVATED', inUse: true, coupon: null } });
  });

  it('never works while pre-launch mode is on', async () => {
    const r = await activate((await register('+919866000001')).id);
    const owner = await customer('+919866000001');
    await addItem({ userId: owner.id }, { productId: product.id, quantity: 2 });
    await prelaunch(true);
    expect(await codeOf(applyCouponToCart(owner.id, { code: r.coupon!.code }))).toBe('COUPON_INVALID:INACTIVE');
    await prelaunch(false);
    expect(await codeOf(applyCouponToCart(owner.id, { code: r.coupon!.code }))).toBe('OK');
    await prelaunch(true);
    const address = await createAddress(owner.id, VALID_ADDRESS);
    expect(await codeOf(placeOrder(owner.id, { addressId: address.id, paymentMethod: 'CASH_ON_DELIVERY', idempotencyKey: randomUUID() }))).toBe('PRELAUNCH_MODE');
  });

  it('first order only, approved delivery area only, and not after expiry', async () => {
    const r = await activate((await register('+919877000001')).id);
    const owner = await customer('+919877000001');
    // An earlier real order (no coupon) makes the coupon ineligible.
    await orderWith(owner.id, null);
    await addItem({ userId: owner.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(owner.id, { code: r.coupon!.code }))).toBe('COUPON_INVALID:NOT_ELIGIBLE');

    const r3 = await activate((await register('+919877000003')).id); // activated before the area rule changes
    // Delivery PIN outside the approved launch areas → refused at order time.
    const r2 = await activate((await register('+919877000002')).id);
    const owner2 = await customer('+919877000002');
    await updateRewardSettings((await adminSession('rwadmin2', ['ADMIN'])).ctx, {
      discountPaise: 5000, minOrderPaise: 9900, validityDays: 30, eligiblePincodes: ['382481'], requireEligibleAreaForActivation: true, firstOrderOnly: true, maxBulkActivation: 500,
      expectedVersion: (await prisma.prelaunchRewardSettings.findUniqueOrThrow({ where: { id: 'default' } })).version,
    });
    expect(await codeOf(orderWith(owner2.id, r2.coupon!.code))).toBe('COUPON_INVALID:NOT_ELIGIBLE');
    expect(await prisma.order.count({ where: { userId: owner2.id } })).toBe(0);

    // Expiry: the coupon stops working and the reward is marked EXPIRED.
    const past = new Date(Date.now() - 1000);
    await prisma.coupon.update({ where: { id: r3.couponId! }, data: { startsAt: new Date(Date.now() - 3600_000), endsAt: past } });
    await prisma.prelaunchReward.update({ where: { id: r3.id }, data: { expiresAt: past } });
    const owner3 = await customer('+919877000003');
    await addItem({ userId: owner3.id }, { productId: product.id, quantity: 2 });
    expect(await codeOf(applyCouponToCart(owner3.id, { code: r3.coupon!.code }))).toBe('COUPON_INVALID:EXPIRED');
    await listRewardsAdmin({});
    expect((await rewardOf(r3.id)).status).toBe('EXPIRED');
    expect(await codeOf(cancelRewardAdmin(admin.ctx, r3.id, { reason: 'late' }))).toBe('NOT_CANCELLABLE');
  });

  it('concurrent redemption attempts: exactly one order gets the coupon', async () => {
    const r = await activate((await register('+919888000001')).id);
    const owner = await customer('+919888000001');
    await addItem({ userId: owner.id }, { productId: product.id, quantity: 2 });
    const address = await createAddress(owner.id, VALID_ADDRESS);
    await applyCouponToCart(owner.id, { code: r.coupon!.code });
    const results = await Promise.allSettled([1, 2, 3].map(() => placeOrder(owner.id, { addressId: address.id, paymentMethod: 'CASH_ON_DELIVERY', idempotencyKey: randomUUID() })));
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.couponRedemption.count({ where: { couponId: r.couponId!, status: 'APPLIED' } })).toBe(1);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: r.couponId! } })).usedCount).toBe(1);
  });

  it('erasing the registration cancels the reward and switches its coupon off', async () => {
    const r = await activate((await register('+919899000001')).id);
    await prisma.$transaction((tx) => anonymiseRegistration(tx, r.registrationId, 'customer_request'));
    const now = await rewardOf(r.id);
    expect(now.status).toBe('CANCELLED');
    expect(now.coupon!.isActive).toBe(false);
    expect(now.events.at(-1)).toMatchObject({ toStatus: 'CANCELLED', actorType: 'SYSTEM' });
  });
});

describe('existing coupons and security', () => {
  it('regular coupons keep working; launch coupons stay out of public lists and generic coupon admin', async () => {
    const r = await activate((await register('+919800100001')).id);
    await prisma.coupon.create({ data: { code: 'WELCOME20', title: 'Welcome', discountType: 'FIXED', discountValue: 2000, isActive: true } });
    const c = await customer(null);
    const res = await orderWith(c.id, 'WELCOME20');
    expect((await prisma.order.findUniqueOrThrow({ where: { orderNumber: res.orderNumber } })).discountPaise).toBe(2000);

    const mine = await listCustomerCoupons(c.id);
    expect(mine.items.map((i) => i.code)).toEqual(['WELCOME20']);
    expect((await listCoupons({})).items.map((i) => i.code)).toEqual(['WELCOME20']);
    expect(await codeOf(updateCoupon(admin.ctx, r.couponId!, { code: r.coupon!.code, title: 'x', discountType: 'FIXED', discountValue: 1 }))).toBe('LAUNCH_REWARD_COUPON');
  });

  it('enforces reward permissions on the admin routes', async () => {
    const reward = await register('+919800200001');
    const content = await adminSession('rwcontent', ['CONTENT_MANAGER']);
    const activateRoute = await import(`${ADMIN}/prelaunch/rewards/activate/route`);
    const settingsRoute = await import(`${ADMIN}/prelaunch/rewards/settings/route`);
    const cancelRoute = await import(`${ADMIN}/prelaunch/rewards/[id]/cancel/route`);
    const body = { scope: { mode: 'reward', rewardId: reward.id } };
    expect((await activateRoute.POST(adminRequest('/api/admin/prelaunch/rewards/activate', { method: 'POST', token: content.token, body }), ctxParams())).status).toBe(403);
    expect((await cancelRoute.POST(adminRequest(`/api/admin/prelaunch/rewards/${reward.id}/cancel`, { method: 'POST', token: content.token, body: { reason: 'nope' } }), ctxParams({ id: reward.id }))).status).toBe(403);
    // Marketing can activate but not change the rules.
    const settingsBody = { discountPaise: 9900, minOrderPaise: 0, validityDays: 30, eligiblePincodes: [], requireEligibleAreaForActivation: true, firstOrderOnly: true, maxBulkActivation: 500, expectedVersion: 0 };
    expect((await settingsRoute.PUT(adminRequest('/api/admin/prelaunch/rewards/settings', { method: 'PUT', token: admin.token, body: settingsBody }), ctxParams())).status).toBe(403);
    expect((await activateRoute.POST(adminRequest('/api/admin/prelaunch/rewards/activate', { method: 'POST', token: admin.token, body }), ctxParams())).status).toBe(200);
    expect((await rewardOf(reward.id)).status).toBe('ACTIVATED');
    // Invalid settings are refused server-side.
    const boss = await adminSession('rwboss', ['ADMIN']);
    expect((await settingsRoute.PUT(adminRequest('/api/admin/prelaunch/rewards/settings', { method: 'PUT', token: boss.token, body: { ...settingsBody, validityDays: 0 } }), ctxParams())).status).toBe(400);
    expect((await settingsRoute.PUT(adminRequest('/api/admin/prelaunch/rewards/settings', { method: 'PUT', token: boss.token, body: { ...settingsBody, eligiblePincodes: ['12'] } }), ctxParams())).status).toBe(400);
  });

  it('reward rules use optimistic concurrency: a stale save is refused with 409 and never overwrites newer rules', async () => {
    const route = await import(`${ADMIN}/prelaunch/rewards/settings/route`);
    const a = await adminSession('rwconc-a', ['ADMIN']);
    const b = await adminSession('rwconc-b', ['ADMIN']);
    const loaded = await (await route.GET(adminRequest('/api/admin/prelaunch/rewards/settings', { token: a.token }), ctxParams())).json();
    expect(loaded.version).toBe(0);
    const rules = { discountPaise: 6000, minOrderPaise: 9900, validityDays: 30, eligiblePincodes: [], requireEligibleAreaForActivation: true, firstOrderOnly: true, maxBulkActivation: 500 };
    const put = (token: string, body: unknown) => route.PUT(adminRequest('/api/admin/prelaunch/rewards/settings', { method: 'PUT', token, body }), ctxParams());
    // Both admins loaded version 0; A saves first.
    const first = await put(a.token, { ...rules, expectedVersion: loaded.version });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ discountPaise: 6000, version: 1 });
    // B's save, based on version 0, is refused and A's values stay.
    const second = await put(b.token, { ...rules, discountPaise: 8000, expectedVersion: loaded.version });
    expect(second.status).toBe(409);
    expect((await second.json()).error.code).toBe('CONFLICT');
    expect(await prisma.prelaunchRewardSettings.findUniqueOrThrow({ where: { id: 'default' } })).toMatchObject({ discountPaise: 6000, version: 1 });
    // After reloading, B can save; the version is required.
    expect((await put(b.token, { ...rules, discountPaise: 8000 })).status).toBe(400);
    expect(await (await put(b.token, { ...rules, discountPaise: 8000, expectedVersion: 1 })).json()).toMatchObject({ discountPaise: 8000, version: 2 });
    // Two simultaneous saves from the same version: exactly one wins.
    const race = await Promise.all([put(a.token, { ...rules, discountPaise: 7000, expectedVersion: 2 }), put(b.token, { ...rules, discountPaise: 7100, expectedVersion: 2 })]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await prisma.prelaunchRewardSettings.findUniqueOrThrow({ where: { id: 'default' } })).version).toBe(3);
    expect(await prisma.adminAuditLog.count({ where: { action: 'Updated launch-reward settings' } })).toBe(3);
  });
});
