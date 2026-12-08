import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { prisma } from '@20mart/database';
import { addItem, getCart } from '../src/cart';
import { verifyFirebasePhoneToken } from '../src/auth/phone';
import { registerPrelaunch, listPrelaunchAdmin, managePrelaunch, erasePrelaunchAdmin, purgeExpiredPrelaunch, getPrelaunchAdmin, type PrelaunchDeps } from '../src/prelaunch';
import { hashPhone } from '../src/prelaunch-privacy';
import { deleteCustomerAccount } from '../src/account';
import { placeOrder } from '../src/orders';
import { getCheckoutSummary } from '../src/checkout';
import { createAddress } from '../src/addresses';
import { getPublicProduct } from '../src/catalog/public';
import { AppError, toAppError } from '../src/errors';
import { adminRequest, adminSession, coverPincode, createCustomer, ctxParams, customerRequest, makeSellable, resetDb, setupDelivery, testWarehouse, VALID_ADDRESS } from './helpers';

const PROJECT = process.env.FIREBASE_PROJECT_ID!;
const STORE = '../../../apps/20mart/src/app/api';
let key: CryptoKey;
let deps: PrelaunchDeps;

beforeAll(async () => {
  const kp = await generateKeyPair('RS256');
  key = kp.privateKey as CryptoKey;
  const jwks: JWTVerifyGetKey = createLocalJWKSet({ keys: [{ ...(await exportJWK(kp.publicKey)), kid: 'fb-key', alg: 'RS256' }] });
  deps = { verifyPhone: (t) => verifyFirebasePhoneToken(t, jwks) };
});

/** A Firebase phone-auth ID token, as the browser receives it after a successful OTP. */
function otpToken(phone = '+919876543210', claims: Record<string, unknown> = {}) {
  return new SignJWT({ phone_number: phone, auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: 'phone' }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'fb-key' })
    .setIssuer(`https://securetoken.google.com/${PROJECT}`)
    .setAudience(PROJECT)
    .setSubject('firebase-uid-1')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return toAppError(e).code;
  }
};

const DETAILS = { fullName: 'Asha Patel', pincode: '382481', locality: 'Gota, Vande Mataram' };

async function prelaunchOn(on = true) {
  await prisma.storeSettings.update({ where: { id: 'default' }, data: { prelaunchMode: on } });
}

/** A guest cart with the given lines; returns the guest owner and current subtotal. */
async function guestCart(lines: { productId: string; quantity: number; variantId?: string }[]) {
  let token: string | null = null;
  let subtotal = 0;
  for (const l of lines) {
    const r = await addItem(token ? { guestToken: token } : null, l);
    token = r.newGuestToken ?? token;
    subtotal = r.cart.subtotalPaise;
  }
  return { owner: { guestToken: token! }, subtotal };
}

/** Counts that must never change because of a pre-launch registration. */
const realCommerceCounts = async () => ({
  orders: await prisma.order.count(),
  orderItems: await prisma.orderItem.count(),
  payments: await prisma.payment.count(),
  redemptions: await prisma.couponRedemption.count(),
  stockMovements: await prisma.stockMovement.count(),
  reserved: (await prisma.inventory.aggregate({ _sum: { reservedQuantity: true } }))._sum.reservedQuantity ?? 0,
  users: await prisma.user.count(),
  notifications: await prisma.notification.count(),
  emails: await prisma.emailMessage.count(),
});

beforeEach(async () => {
  await resetDb();
  await setupDelivery();
  await prelaunchOn();
});

describe('pre-launch registration', () => {
  it('saves a two-product shopping list without reserving a coupon, even when quantity exceeds three', async () => {
    const { product: a } = await makeSellable({ sku: 'PL-A', pricePaise: 2000, mrpPaise: 2500, stock: 0 }); // no stock: allowed pre-launch
    const { product: b } = await makeSellable({ sku: 'PL-B', pricePaise: 6000, stock: 3 });
    const { owner, subtotal } = await guestCart([
      { productId: a.id, quantity: 3 },
      { productId: b.id, quantity: 1 },
    ]);
    expect(subtotal).toBe(3 * 2000 + 6000);
    const before = await realCommerceCounts();

    const res = await registerPrelaunch(owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: subtotal, attribution: { utmSource: 'Instagram', utmCampaign: 'gota-launch', landingPath: '/shop?x=1', referrerHost: 'l.instagram.com' } }, deps, { analyticsConsent: true });
    expect(res).toMatchObject({ isUpdate: false, itemCount: 2, totalQuantity: 4, cartValuePaise: 12_000, phone: '+91 ••••• 43210', distinctProductCount: 2, reward: null });

    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: res.registrationId }, include: { items: true, reward: true } });
    expect(reg).toMatchObject({ phoneNumber: '+919876543210', fullName: 'Asha Patel', pincode: '382481', locality: 'Gota, Vande Mataram', userId: null, status: 'SUBMITTED', submitCount: 1, utmSource: 'instagram', utmCampaign: 'gota-launch', landingPath: '/shop?x=1', referrerHost: 'l.instagram.com' });
    expect(reg.firstSubmittedAt).toBeInstanceOf(Date);
    expect(reg.items.map((i) => [i.productSku, i.productName, i.quantity, i.unitPricePaise, i.mrpPaise, i.lineTotalPaise]).sort()).toEqual(
      [
        ['PL-A', 'Item PL-A', 3, 2000, 2500, 6000],
        ['PL-B', 'Item PL-B', 1, 6000, 6000, 6000],
      ].sort()
    );
    expect(reg.reward).toBeNull();

    // Not an order: no order, payment, stock hold, stock movement, user, notification or email.
    expect(await realCommerceCounts()).toEqual(before);
    // The cart is left as it was.
    expect((await getCart(owner)).lines).toHaveLength(2);
  });

  it('reserves a reward on adding a third distinct product and keeps it on shorter updates', async () => {
    const { product: a } = await makeSellable({ sku: 'PL-COUNT-A' });
    const { product: b } = await makeSellable({ sku: 'PL-COUNT-B' });
    const { product: c } = await makeSellable({ sku: 'PL-COUNT-C' });
    const one = await guestCart([{ productId: a.id, quantity: 3 }]);
    const three = await guestCart([{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }, { productId: c.id, quantity: 1 }]);
    const idToken = await otpToken();
    const save = ({ owner, subtotal }: typeof one) => registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal }, deps);
    const first = await save(one);
    expect(first).toMatchObject({ distinctProductCount: 1, totalQuantity: 3, reward: null });
    const qualified = await save(three);
    expect(qualified).toMatchObject({ registrationId: first.registrationId, distinctProductCount: 3, reward: { amountPaise: 5000, status: 'RESERVED' } });
    expect(await save(one)).toMatchObject({ distinctProductCount: 1, reward: { status: 'RESERVED' } });
    expect(await prisma.prelaunchReward.count()).toBe(1);
  });

  it('snapshots variants', async () => {
    const { product } = await makeSellable({ sku: 'PL-V', pricePaise: 1000 });
    const v = await prisma.productVariant.create({ data: { productId: product.id, sku: 'PL-V-1KG', name: '1 kg', sellingPricePaise: 4500, mrpPaise: 5000 } });
    const { owner, subtotal } = await guestCart([{ productId: product.id, variantId: v.id, quantity: 2 }]);
    const res = await registerPrelaunch(owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: subtotal }, deps);
    const [item] = await prisma.prelaunchRegistrationItem.findMany({ where: { registrationId: res.registrationId } });
    expect(item).toMatchObject({ variantId: v.id, variantName: '1 kg', productSku: 'PL-V-1KG', quantity: 2, unitPricePaise: 4500, lineTotalPaise: 9000 });
  });

  it('requires a verified Indian mobile number', async () => {
    const { product } = await makeSellable({ sku: 'PL-M' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    const body = { ...DETAILS, expectedSubtotalPaise: subtotal };
    expect(await codeOf(registerPrelaunch(owner, null, body, deps))).toBe('PHONE_NOT_VERIFIED');
    expect(await codeOf(registerPrelaunch(owner, null, { ...body, idToken: 'not-a-valid-firebase-token-xyz' }, deps))).toBe('PHONE_TOKEN_INVALID');
    expect(await codeOf(registerPrelaunch(owner, null, { ...body, idToken: await otpToken('+919876543210', { auth_time: Math.floor(Date.now() / 1000) - 11 * 60 }) }, deps))).toBe('PHONE_TOKEN_EXPIRED');
    expect(await codeOf(registerPrelaunch(owner, null, { ...body, idToken: await otpToken('+14155550123') }, deps))).toBe('PHONE_NOT_SUPPORTED');
    expect(await codeOf(registerPrelaunch(owner, null, { ...body, idToken: await otpToken('+915876543210') }, deps))).toBe('PHONE_NOT_SUPPORTED');
    expect(await prisma.prelaunchRegistration.count()).toBe(0);
  });

  it('validates and sanitises PIN code, name and locality', async () => {
    const { product } = await makeSellable({ sku: 'PL-P' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    const idToken = await otpToken();
    const send = (over: Record<string, unknown>) => codeOf(registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal, ...over }, deps));
    for (const pincode of ['012345', '38248', 'abcdef', '3824811', '']) expect(await send({ pincode })).toBe('VALIDATION_ERROR');
    for (const fullName of ['', 'A', '<script>alert(1)</script>', '12345', 'x'.repeat(81)]) expect(await send({ fullName })).toBe('VALIDATION_ERROR');
    for (const locality of ['', '<b>Gota</b>', 'a'.repeat(101)]) expect(await send({ locality })).toBe('VALIDATION_ERROR');
    expect(await send({ expectedSubtotalPaise: -1 })).toBe('VALIDATION_ERROR');
    expect(await prisma.prelaunchRegistration.count()).toBe(0);

    // Whitespace and invisible characters are cleaned before storing.
    const res = await registerPrelaunch(owner, null, { ...DETAILS, fullName: '  Asha ​  Patel ', locality: ' Gota\n  Ahmedabad ', idToken, expectedSubtotalPaise: subtotal }, deps);
    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: res.registrationId } });
    expect(reg.fullName).toBe('Asha Patel');
    expect(reg.locality).toBe('Gota Ahmedabad');
  });

  it('refuses an empty cart', async () => {
    const idToken = await otpToken();
    expect(await codeOf(registerPrelaunch(null, null, { ...DETAILS, idToken, expectedSubtotalPaise: 0 }, deps))).toBe('CART_EMPTY');
    expect(await codeOf(registerPrelaunch({ guestToken: 'no-such-cart-token' }, null, { ...DETAILS, idToken, expectedSubtotalPaise: 0 }, deps))).toBe('CART_EMPTY');
    const { user } = await createCustomer();
    expect(await codeOf(registerPrelaunch({ userId: user.id }, { id: user.id, phoneNumber: '+919876543210' }, { ...DETAILS, expectedSubtotalPaise: 0 }, deps))).toBe('CART_EMPTY');
    expect(await prisma.prelaunchReward.count()).toBe(0);
  });

  it('detects price changes between adding to cart and submitting, and stores the current price', async () => {
    const { product } = await makeSellable({ sku: 'PL-C', pricePaise: 2000 });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 2 }]);
    await prisma.product.update({ where: { id: product.id }, data: { sellingPricePaise: 2500, mrpPaise: 2500 } });
    const idToken = await otpToken();
    const err = await registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal }, deps).catch((e: AppError) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('PRICE_CHANGED');
    expect((err as AppError).details).toEqual({ cartValuePaise: 5000 });

    const res = await registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: 5000 }, deps);
    const [item] = await prisma.prelaunchRegistrationItem.findMany({ where: { registrationId: res.registrationId } });
    expect(item).toMatchObject({ unitPricePaise: 2500, addedPricePaise: 2000, lineTotalPaise: 5000 });
  });

  it('refuses lines that are no longer available', async () => {
    const { product } = await makeSellable({ sku: 'PL-X' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    await prisma.product.update({ where: { id: product.id }, data: { status: 'INACTIVE' } });
    expect(await codeOf(registerPrelaunch(owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: subtotal }, deps))).toBe('CART_HAS_ISSUES');
  });

  it('keeps one registration per mobile number and accepts updates without a reward', async () => {
    const { product: a } = await makeSellable({ sku: 'PL-D1', pricePaise: 2000 });
    const { product: b } = await makeSellable({ sku: 'PL-D2', pricePaise: 3000 });
    const first = await guestCart([{ productId: a.id, quantity: 1 }]);
    const r1 = await registerPrelaunch(first.owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: first.subtotal, attribution: { utmSource: 'whatsapp' } }, deps, { analyticsConsent: true });

    // Same number from another browser, different list.
    const second = await guestCart([
      { productId: b.id, quantity: 4 },
      { productId: a.id, quantity: 2 },
    ]);
    const r2 = await registerPrelaunch(second.owner, null, { ...DETAILS, locality: 'Gota', idToken: await otpToken(), expectedSubtotalPaise: second.subtotal, attribution: { utmSource: 'instagram' } }, deps, { analyticsConsent: true });
    expect(r2).toMatchObject({ registrationId: r1.registrationId, isUpdate: true, itemCount: 2, cartValuePaise: 16_000 });
    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r1.registrationId }, include: { items: true } });
    expect(reg.submitCount).toBe(2);
    expect(reg.locality).toBe('Gota');
    expect(reg.utmSource).toBe('whatsapp'); // first-touch attribution is kept
    expect(reg.items.map((i) => `${i.productSku}x${i.quantity}`).sort()).toEqual(['PL-D1x2', 'PL-D2x4']);
    expect(reg.lastSubmittedAt.getTime()).toBeGreaterThanOrEqual(reg.firstSubmittedAt.getTime());
    expect(await prisma.prelaunchRegistration.count()).toBe(1);
    expect(await prisma.prelaunchReward.count()).toBe(0);

    // A different number is a separate registration, also below the coupon threshold.
    await registerPrelaunch(second.owner, null, { ...DETAILS, idToken: await otpToken('+919812345678'), expectedSubtotalPaise: second.subtotal }, deps);
    expect(await prisma.prelaunchRegistration.count()).toBe(2);
    expect(await prisma.prelaunchReward.count()).toBe(0);
  });

  it('concurrent double submits still create exactly one registration and one reward', async () => {
    const { product } = await makeSellable({ sku: 'PL-R' });
    const { product: b } = await makeSellable({ sku: 'PL-RB' });
    const { product: c } = await makeSellable({ sku: 'PL-RC' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 2 }, { productId: b.id, quantity: 1 }, { productId: c.id, quantity: 1 }]);
    const body = { ...DETAILS, idToken: await otpToken('+919000000001'), expectedSubtotalPaise: subtotal };
    const results = await Promise.all([1, 2, 3, 4].map(() => registerPrelaunch(owner, null, body, deps)));
    expect(new Set(results.map((r) => r.registrationId)).size).toBe(1);
    expect(results.filter((r) => !r.isUpdate)).toHaveLength(1);
    expect(await prisma.prelaunchRegistration.count()).toBe(1);
    expect(await prisma.prelaunchReward.count()).toBe(1);
    expect(await prisma.prelaunchRegistrationItem.count()).toBe(3);
  });

  it('signed-in customers: a verified account number needs no OTP; otherwise an OTP is required', async () => {
    const { product } = await makeSellable({ sku: 'PL-U', pricePaise: 1500 });
    const withPhone = await createCustomer('phone');
    await prisma.user.update({ where: { id: withPhone.user.id }, data: { phoneNumber: '+919811111111', phoneVerifiedAt: new Date() } });
    const { cart } = await addItem({ userId: withPhone.user.id }, { productId: product.id, quantity: 2 });
    const res = await registerPrelaunch({ userId: withPhone.user.id }, { id: withPhone.user.id, phoneNumber: '+919811111111' }, { ...DETAILS, expectedSubtotalPaise: cart.subtotalPaise }, deps);
    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: res.registrationId } });
    expect(reg).toMatchObject({ phoneNumber: '+919811111111', userId: withPhone.user.id });

    const google = await createCustomer('google');
    const g = await addItem({ userId: google.user.id }, { productId: product.id, quantity: 1 });
    const owner = { userId: google.user.id };
    const me = { id: google.user.id, phoneNumber: null };
    expect(await codeOf(registerPrelaunch(owner, me, { ...DETAILS, expectedSubtotalPaise: g.cart.subtotalPaise }, deps))).toBe('PHONE_NOT_VERIFIED');
    const ok = await registerPrelaunch(owner, me, { ...DETAILS, idToken: await otpToken('+919822222222'), expectedSubtotalPaise: g.cart.subtotalPaise }, deps);
    expect((await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: ok.registrationId } })).userId).toBe(google.user.id);
    // Registering never changes the account itself.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: google.user.id } })).phoneNumber).toBeNull();
  });

  it('is closed when pre-launch mode is off', async () => {
    const { product } = await makeSellable({ sku: 'PL-OFF' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    await prelaunchOn(false);
    expect(await codeOf(registerPrelaunch(owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: subtotal }, deps))).toBe('PRELAUNCH_CLOSED');
  });

  it('admin list masks mobile numbers', async () => {
    const { product } = await makeSellable({ sku: 'PL-ADM' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    await registerPrelaunch(owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: subtotal }, deps);
    const list = await listPrelaunchAdmin({ q: '43210' });
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ phone: '+91 ••••• 43210', fullName: 'Asha Patel', reward: null });
    expect(JSON.stringify(list)).not.toContain('9876543210');
    expect((await listPrelaunchAdmin({ pincode: '380015' })).total).toBe(0);
  });
});

describe('pre-launch mode and the real store', () => {
  it('allows zero-stock items in carts and shows them as available only while pre-launch is on', async () => {
    const { product } = await makeSellable({ sku: 'PL-Z', stock: 0 });
    expect((await getPublicProduct(product.slug))!.stockState).toBe('IN_STOCK');
    const { cart } = await addItem(null, { productId: product.id, quantity: 2 });
    expect(cart.lines[0]).toMatchObject({ state: 'ok', quantity: 2 });

    await prelaunchOn(false);
    expect((await getPublicProduct(product.slug))!.stockState).toBe('OUT');
    expect(await codeOf(addItem(null, { productId: product.id, quantity: 1 }))).toBe('OUT_OF_STOCK');
  });

  it('still enforces the per-line quantity limit', async () => {
    const { product } = await makeSellable({ sku: 'PL-Q', stock: 0 });
    expect(await codeOf(addItem(null, { productId: product.id, quantity: 11 }))).toBe('QTY_LIMIT');
  });

  it('refuses real orders while pre-launch is on, and places them normally when off', async () => {
    const { product } = await makeSellable({ sku: 'PL-O', pricePaise: 3000, stock: 5 });
    const c = await createCustomer();
    await addItem({ userId: c.user.id }, { productId: product.id, quantity: 1 });
    const address = await createAddress(c.user.id, VALID_ADDRESS);
    const body = () => ({ addressId: address.id, paymentMethod: 'CASH_ON_DELIVERY', idempotencyKey: randomUUID() });

    expect(await codeOf(placeOrder(c.user.id, body()))).toBe('PRELAUNCH_MODE');
    expect((await getCheckoutSummary(c.user.id, address.id)).blockers[0]).toMatch(/isn't taking orders yet/);
    expect(await prisma.order.count()).toBe(0);

    await prelaunchOn(false);
    const order = await placeOrder(c.user.id, body());
    expect(order.orderNumber).toBeTruthy();
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.prelaunchRegistration.count()).toBe(0);
  });

  it('route: guests must verify a number, and cross-site posts are refused', async () => {
    await coverPincode(DETAILS.pincode, (await testWarehouse()).id);
    const { product } = await makeSellable({ sku: 'PL-RT' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    const { POST } = await import(`${STORE}/prelaunch/register/route`);
    const res = await POST(customerRequest('/api/prelaunch/register', { method: 'POST', guestToken: owner.guestToken, body: { ...DETAILS, expectedSubtotalPaise: subtotal } }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('PHONE_NOT_VERIFIED');
    const cross = await POST(customerRequest('/api/prelaunch/register', { method: 'POST', guestToken: owner.guestToken, origin: 'https://evil.example', body: { ...DETAILS, expectedSubtotalPaise: subtotal } }));
    expect(cross.status).toBe(403);
    expect(await prisma.prelaunchRegistration.count()).toBe(0);
  });

  it('route: campaign attribution is kept only with analytics consent (current version, no GPC/DNT)', async () => {
    const { resetRateLimits } = await import('../src/rateLimit');
    const { clearAnalyticsSettingsCache } = await import('../src/tracking/settings');
    resetRateLimits();
    clearAnalyticsSettingsCache();
    await coverPincode(DETAILS.pincode, (await testWarehouse()).id);
    const { product } = await makeSellable({ sku: 'PL-CONSENT' });
    const { POST } = await import(`${STORE}/prelaunch/register/route`);
    const attribution = { utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'gota-launch', utmContent: 'reel-1', landingPath: '/shop', referrerHost: 'l.instagram.com' };
    const cases: [string, Record<string, string>, Record<string, string>, boolean][] = [
      ['analytics allowed', { '20m_consent': '1.granted' }, {}, true],
      ['essential only', { '20m_consent': '1.denied' }, {}, false],
      ['no choice yet', {}, {}, false],
      ['GPC', { '20m_consent': '1.granted' }, { 'sec-gpc': '1' }, false],
      ['DNT', { '20m_consent': '1.granted' }, { dnt: '1' }, false],
      ['choice under an older consent version', { '20m_consent': '0.granted' }, {}, false],
    ];
    for (const [i, [label, cookies, headers, kept]] of cases.entries()) {
      const { user, token } = await createCustomer(`consent${i}`);
      const phone = `+9197000001${String(i).padStart(2, '0')}`;
      await prisma.user.update({ where: { id: user.id }, data: { phoneNumber: phone, phoneVerifiedAt: new Date() } });
      const { cart } = await addItem({ userId: user.id }, { productId: product.id, quantity: 1 });
      const cookie = [`20m_session=${token}`, ...Object.entries(cookies).map(([k, v]) => `${k}=${v}`)].join('; ');
      const h = new Headers({ origin: 'http://localhost:3000', 'content-type': 'application/json', cookie, ...headers });
      const res = await POST(new NextRequest(new URL('/api/prelaunch/register', 'http://localhost:3000'), { method: 'POST', headers: h, body: JSON.stringify({ ...DETAILS, expectedSubtotalPaise: cart.subtotalPaise, attribution }) }));
      expect(res.status, label).toBe(200);
      const reg = await prisma.prelaunchRegistration.findFirstOrThrow({ where: { phoneNumber: phone } });
      const stored = { utmSource: reg.utmSource, utmMedium: reg.utmMedium, utmCampaign: reg.utmCampaign, utmContent: reg.utmContent, landingPath: reg.landingPath, referrerHost: reg.referrerHost };
      expect(stored, label).toEqual(kept ? attribution : { utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null, landingPath: null, referrerHost: null });
    }

    // The consent wording changed (version 1 → 2): a visitor still holding "1.granted" and an old
    // attribution value registers normally, but the attribution is not attached; "2.granted" keeps it.
    await prisma.analyticsSettings.update({ where: { id: 'default' }, data: { consentVersion: 2 } });
    clearAnalyticsSettingsCache();
    for (const [i, [cookieValue, kept]] of ([['1.granted', false], ['2.granted', true]] as const).entries()) {
      const { user, token } = await createCustomer(`consentv2-${i}`);
      const phone = `+9197000002${String(i).padStart(2, '0')}`;
      await prisma.user.update({ where: { id: user.id }, data: { phoneNumber: phone, phoneVerifiedAt: new Date() } });
      const { cart } = await addItem({ userId: user.id }, { productId: product.id, quantity: 1 });
      const h = new Headers({ origin: 'http://localhost:3000', 'content-type': 'application/json', cookie: `20m_session=${token}; 20m_consent=${cookieValue}` });
      const res = await POST(new NextRequest(new URL('/api/prelaunch/register', 'http://localhost:3000'), { method: 'POST', headers: h, body: JSON.stringify({ ...DETAILS, expectedSubtotalPaise: cart.subtotalPaise, attribution }) }));
      expect(res.status, cookieValue).toBe(200);
      const reg = await prisma.prelaunchRegistration.findFirstOrThrow({ where: { phoneNumber: phone }, include: { reward: true } });
      expect(reg.utmSource, cookieValue).toBe(kept ? 'instagram' : null);
      expect(reg.utmCampaign, cookieValue).toBe(kept ? 'gota-launch' : null);
      expect(reg.reward, cookieValue).toBeNull(); // one product saves, but does not qualify
    }
  });
});

describe('pre-launch submission history (Phase 1.1)', () => {
  it('records an immutable snapshot per submission with added / removed / quantity changes', async () => {
    const { product: a } = await makeSellable({ sku: 'PH-A', pricePaise: 1000 });
    const { product: b } = await makeSellable({ sku: 'PH-B', pricePaise: 2000 });
    const { product: c } = await makeSellable({ sku: 'PH-C', pricePaise: 3000 });
    const idToken = await otpToken();
    const first = await guestCart([
      { productId: a.id, quantity: 1 },
      { productId: b.id, quantity: 2 },
    ]);
    const r1 = await registerPrelaunch(first.owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: first.subtotal }, deps);
    const second = await guestCart([
      { productId: b.id, quantity: 5 },
      { productId: c.id, quantity: 1 },
    ]);
    await registerPrelaunch(second.owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: second.subtotal }, deps);

    const subs = await prisma.prelaunchSubmission.findMany({ where: { registrationId: r1.registrationId }, orderBy: { sequence: 'asc' } });
    expect(subs.map((s) => [s.sequence, s.itemCount, s.totalQuantity, s.cartValuePaise])).toEqual([
      [1, 2, 3, 5000],
      [2, 2, 6, 13000],
    ]);
    expect(subs[0].changes).toBeNull();
    expect((subs[0].items as { productSku: string }[]).map((i) => i.productSku).sort()).toEqual(['PH-A', 'PH-B']);
    const ch = subs[1].changes as { added: unknown[]; removed: unknown[]; quantityChanged: unknown[] };
    expect(ch.added).toEqual([expect.objectContaining({ productName: 'Item PH-C', quantity: 1 })]);
    expect(ch.removed).toEqual([expect.objectContaining({ productName: 'Item PH-A', quantity: 1 })]);
    expect(ch.quantityChanged).toEqual([expect.objectContaining({ productName: 'Item PH-B', from: 2, to: 5 })]);

    // History rows cannot be edited.
    await expect(prisma.prelaunchSubmission.update({ where: { id: subs[0].id }, data: { cartValuePaise: 1 } })).rejects.toThrow(/immutable/);

    // Unique customers vs submissions.
    const list = await listPrelaunchAdmin({});
    expect(list.total).toBe(1);
    expect(list.submissions).toBe(2);
    expect((await getPrelaunchAdmin(r1.registrationId)).submissions).toHaveLength(2);
  });
});

describe('pre-launch privacy (Phase 1.1)', () => {
  it('records optional consent and lets it be withdrawn on resubmit or by self-service', async () => {
    const { product } = await makeSellable({ sku: 'PC-1' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 1 }]);
    const idToken = await otpToken();
    const r = await registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal, marketingConsent: true }, deps);
    expect(r.marketingConsent).toBe(true);
    let reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r.registrationId } });
    expect(reg.marketingConsentAt).toBeInstanceOf(Date);
    expect(reg.phoneHash).toBe(hashPhone('+919876543210'));

    // Default is no consent; resubmitting unticked withdraws it.
    await registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal }, deps);
    reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r.registrationId } });
    expect(reg.marketingConsent).toBe(false);
    expect(reg.marketingConsentWithdrawnAt).toBeInstanceOf(Date);

    // Self-service by OTP: give, then withdraw.
    expect(await managePrelaunch(null, { idToken, action: 'give_consent' }, deps)).toMatchObject({ registered: true, marketingConsent: true, phone: '+91 ••••• 43210' });
    expect(await managePrelaunch(null, { idToken, action: 'withdraw_consent' }, deps)).toMatchObject({ marketingConsent: false });
    expect(await codeOf(managePrelaunch(null, { action: 'status' }, deps))).toBe('PHONE_NOT_VERIFIED');
    expect(await managePrelaunch(null, { idToken: await otpToken('+919999999999') }, deps)).toEqual({ registered: false });
  });

  it('customer erasure removes personal data, cancels the reward, keeps demand data, and never re-issues the reward', async () => {
    const { product } = await makeSellable({ sku: 'PE-1', pricePaise: 4000 });
    const { product: b } = await makeSellable({ sku: 'PE-1B', pricePaise: 1000 });
    const { product: c } = await makeSellable({ sku: 'PE-1C', pricePaise: 1000 });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 2 }, { productId: b.id, quantity: 1 }, { productId: c.id, quantity: 1 }]);
    const idToken = await otpToken();
    const r = await registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal, marketingConsent: true }, deps);
    expect(await managePrelaunch(null, { idToken, action: 'erase' }, deps)).toEqual({ registered: false, erased: true });

    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r.registrationId }, include: { items: true, reward: true, submissions: true } });
    expect(reg).toMatchObject({ phoneNumber: null, fullName: null, locality: null, userId: null, marketingConsent: false, anonymisedReason: 'customer_request', pincode: '382481', cartValuePaise: 10_000 });
    expect(reg.anonymisedAt).toBeInstanceOf(Date);
    expect(reg.items).toHaveLength(3);
    expect(reg.submissions).toHaveLength(1);
    expect(reg.reward).toMatchObject({ status: 'CANCELLED', phoneNumber: null });
    expect(JSON.stringify(reg)).not.toContain('9876543210');
    expect(await managePrelaunch(null, { idToken }, deps)).toEqual({ registered: false });

    // Registering again with the same number reuses the row; the cancelled reward is not re-issued.
    const again = await registerPrelaunch(owner, null, { ...DETAILS, idToken, expectedSubtotalPaise: subtotal }, deps);
    expect(again).toMatchObject({ registrationId: r.registrationId, isUpdate: true, reward: { status: 'CANCELLED' } });
    expect(await prisma.prelaunchReward.count()).toBe(1);
    expect(await prisma.prelaunchSubmission.count()).toBe(2);
  });

  it('signed-in customers manage their registration from their account', async () => {
    const { product } = await makeSellable({ sku: 'PE-2' });
    const c = await createCustomer('acct');
    const { cart } = await addItem({ userId: c.user.id }, { productId: product.id, quantity: 1 });
    const me = { id: c.user.id, phoneNumber: null };
    await registerPrelaunch({ userId: c.user.id }, me, { ...DETAILS, idToken: await otpToken('+919833333333'), expectedSubtotalPaise: cart.subtotalPaise }, deps);
    expect(await managePrelaunch(me, {}, deps)).toMatchObject({ registered: true, phone: '+91 ••••• 33333' });
    const other = await createCustomer('other');
    expect(await managePrelaunch({ id: other.user.id, phoneNumber: null }, {}, deps)).toEqual({ registered: false });
  });

  it('deleting an account anonymises registrations linked to it or made with its number', async () => {
    const { product } = await makeSellable({ sku: 'PE-3' });
    const { product: extra1 } = await makeSellable({ sku: 'PE-3B' });
    const { product: extra2 } = await makeSellable({ sku: 'PE-3C' });
    const c = await createCustomer('del');
    await prisma.user.update({ where: { id: c.user.id }, data: { phoneNumber: '+919844444444', phoneVerifiedAt: new Date() } });
    // A guest registration with the account's number, made before signing in.
    const g = await guestCart([{ productId: product.id, quantity: 1 }, { productId: extra1.id, quantity: 1 }, { productId: extra2.id, quantity: 1 }]);
    const guestReg = await registerPrelaunch(g.owner, null, { ...DETAILS, idToken: await otpToken('+919844444444'), expectedSubtotalPaise: g.subtotal }, deps);
    // Someone else's registration must not be touched.
    const o = await guestCart([{ productId: product.id, quantity: 1 }]);
    const otherReg = await registerPrelaunch(o.owner, null, { ...DETAILS, idToken: await otpToken('+919855555555'), expectedSubtotalPaise: o.subtotal }, deps);

    await deleteCustomerAccount(c.user.id);
    const a = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: guestReg.registrationId }, include: { reward: true } });
    expect(a).toMatchObject({ phoneNumber: null, fullName: null, anonymisedReason: 'account_deleted', reward: { status: 'CANCELLED' } });
    expect((await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: otherReg.registrationId } })).phoneNumber).toBe('+919855555555');
  });

  it('admin erase and retention purge are audited and need prelaunch.manage', async () => {
    const { product } = await makeSellable({ sku: 'PE-4' });
    const regs: string[] = [];
    for (const phone of ['+919866666661', '+919866666662', '+919866666663']) {
      const g = await guestCart([{ productId: product.id, quantity: 1 }]);
      regs.push((await registerPrelaunch(g.owner, null, { ...DETAILS, idToken: await otpToken(phone), expectedSubtotalPaise: g.subtotal }, deps)).registrationId);
    }
    const old = new Date(Date.now() - 13 * 30 * 24 * 3600 * 1000);
    await prisma.prelaunchRegistration.updateMany({ where: { id: { in: regs.slice(0, 2) } }, data: { lastSubmittedAt: old } });
    expect((await listPrelaunchAdmin({})).purgeEligible).toBe(2);

    const { ctx, token } = await adminSession('plmarketing', ['MARKETING_MANAGER']);
    await erasePrelaunchAdmin(ctx, regs[2]);
    expect(await codeOf(erasePrelaunchAdmin(ctx, regs[2]))).toBe('ALREADY_ANONYMISED');
    expect(await purgeExpiredPrelaunch(ctx)).toEqual({ anonymised: 2, remaining: 0 });
    expect(await prisma.prelaunchRegistration.count({ where: { anonymisedAt: null } })).toBe(0);
    expect(await prisma.adminAuditLog.count({ where: { entityType: 'PrelaunchRegistration' } })).toBe(2);

    // Permission checks on the admin routes.
    const content = await adminSession('plcontent', ['CONTENT_MANAGER']);
    const ADMIN = '../../../apps/20martadmin/src/app/api/admin';
    const list = await import(`${ADMIN}/prelaunch/route`);
    const purge = await import(`${ADMIN}/prelaunch/purge/route`);
    const erase = await import(`${ADMIN}/prelaunch/[id]/erase/route`);
    expect((await list.GET(adminRequest('/api/admin/prelaunch', { token: content.token }), ctxParams())).status).toBe(403);
    expect((await purge.POST(adminRequest('/api/admin/prelaunch/purge', { method: 'POST', token: content.token, body: {} }), ctxParams())).status).toBe(403);
    expect((await erase.POST(adminRequest(`/api/admin/prelaunch/${regs[0]}/erase`, { method: 'POST', token: content.token, body: {} }), ctxParams({ id: regs[0] }))).status).toBe(403);
    expect((await list.GET(adminRequest('/api/admin/prelaunch', { token }), ctxParams())).status).toBe(200);
  });
});

describe('pre-launch SEO (Phase 1.1)', () => {
  it('never advertises products as InStock while pre-launch is on', async () => {
    const { productJsonLd } = await import('../../../apps/20mart/src/lib/seo');
    const { product } = await makeSellable({ sku: 'PS-1', pricePaise: 2500, stock: 5 });
    const on = (await getPublicProduct(product.slug))!;
    expect(on.prelaunch).toBe(true);
    expect(productJsonLd(on).offers).toMatchObject({ availability: 'https://schema.org/OutOfStock' });
    await prelaunchOn(false);
    const off = (await getPublicProduct(product.slug))!;
    expect(productJsonLd(off).offers).toMatchObject({ availability: 'https://schema.org/InStock' });
  });
});
