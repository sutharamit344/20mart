import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { prisma } from '@20mart/database';
import { addItem, getCart } from '../src/cart';
import { verifyFirebasePhoneToken } from '../src/auth/phone';
import { registerPrelaunch, listPrelaunchAdmin, type PrelaunchDeps } from '../src/prelaunch';
import { placeOrder } from '../src/orders';
import { getCheckoutSummary } from '../src/checkout';
import { createAddress } from '../src/addresses';
import { getPublicProduct } from '../src/catalog/public';
import { AppError, toAppError } from '../src/errors';
import { createCustomer, customerRequest, makeSellable, resetDb, setupDelivery, VALID_ADDRESS } from './helpers';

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
  it('saves a guest shopping list with a price snapshot and one RESERVED ₹50 reward, and creates nothing else', async () => {
    const { product: a } = await makeSellable({ sku: 'PL-A', pricePaise: 2000, mrpPaise: 2500, stock: 0 }); // no stock: allowed pre-launch
    const { product: b } = await makeSellable({ sku: 'PL-B', pricePaise: 6000, stock: 3 });
    const { owner, subtotal } = await guestCart([
      { productId: a.id, quantity: 3 },
      { productId: b.id, quantity: 1 },
    ]);
    expect(subtotal).toBe(3 * 2000 + 6000);
    const before = await realCommerceCounts();

    const res = await registerPrelaunch(owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: subtotal, attribution: { utmSource: 'Instagram', utmCampaign: 'gota-launch', landingPath: '/shop?x=1', referrerHost: 'l.instagram.com' } }, deps);
    expect(res).toMatchObject({ isUpdate: false, itemCount: 2, totalQuantity: 4, cartValuePaise: 12_000, phone: '+91 ••••• 43210', reward: { amountPaise: 5000, status: 'RESERVED' } });

    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: res.registrationId }, include: { items: true, reward: true } });
    expect(reg).toMatchObject({ phoneNumber: '+919876543210', fullName: 'Asha Patel', pincode: '382481', locality: 'Gota, Vande Mataram', userId: null, status: 'SUBMITTED', submitCount: 1, utmSource: 'instagram', utmCampaign: 'gota-launch', landingPath: '/shop?x=1', referrerHost: 'l.instagram.com' });
    expect(reg.firstSubmittedAt).toBeInstanceOf(Date);
    expect(reg.items.map((i) => [i.productSku, i.productName, i.quantity, i.unitPricePaise, i.mrpPaise, i.lineTotalPaise]).sort()).toEqual(
      [
        ['PL-A', 'Item PL-A', 3, 2000, 2500, 6000],
        ['PL-B', 'Item PL-B', 1, 6000, 6000, 6000],
      ].sort()
    );
    expect(reg.reward).toMatchObject({ amountPaise: 5000, status: 'RESERVED', phoneNumber: '+919876543210', couponId: null, activatedAt: null });

    // Not an order: no order, payment, stock hold, stock movement, user, notification or email.
    expect(await realCommerceCounts()).toEqual(before);
    // The cart is left as it was.
    expect((await getCart(owner)).lines).toHaveLength(2);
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

  it('keeps one registration and one reward per mobile number; resubmitting updates the list', async () => {
    const { product: a } = await makeSellable({ sku: 'PL-D1', pricePaise: 2000 });
    const { product: b } = await makeSellable({ sku: 'PL-D2', pricePaise: 3000 });
    const first = await guestCart([{ productId: a.id, quantity: 1 }]);
    const r1 = await registerPrelaunch(first.owner, null, { ...DETAILS, idToken: await otpToken(), expectedSubtotalPaise: first.subtotal, attribution: { utmSource: 'whatsapp' } }, deps);

    // Same number from another browser, different list.
    const second = await guestCart([
      { productId: b.id, quantity: 4 },
      { productId: a.id, quantity: 2 },
    ]);
    const r2 = await registerPrelaunch(second.owner, null, { ...DETAILS, locality: 'Gota', idToken: await otpToken(), expectedSubtotalPaise: second.subtotal, attribution: { utmSource: 'instagram' } }, deps);
    expect(r2).toMatchObject({ registrationId: r1.registrationId, isUpdate: true, itemCount: 2, cartValuePaise: 16_000 });
    const reg = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r1.registrationId }, include: { items: true } });
    expect(reg.submitCount).toBe(2);
    expect(reg.locality).toBe('Gota');
    expect(reg.utmSource).toBe('whatsapp'); // first-touch attribution is kept
    expect(reg.items.map((i) => `${i.productSku}x${i.quantity}`).sort()).toEqual(['PL-D1x2', 'PL-D2x4']);
    expect(reg.lastSubmittedAt.getTime()).toBeGreaterThanOrEqual(reg.firstSubmittedAt.getTime());
    expect(await prisma.prelaunchRegistration.count()).toBe(1);
    expect(await prisma.prelaunchReward.count()).toBe(1);

    // A different number is a separate registration with its own reward.
    await registerPrelaunch(second.owner, null, { ...DETAILS, idToken: await otpToken('+919812345678'), expectedSubtotalPaise: second.subtotal }, deps);
    expect(await prisma.prelaunchReward.count()).toBe(2);
  });

  it('concurrent double submits still create exactly one registration and one reward', async () => {
    const { product } = await makeSellable({ sku: 'PL-R' });
    const { owner, subtotal } = await guestCart([{ productId: product.id, quantity: 2 }]);
    const body = { ...DETAILS, idToken: await otpToken('+919000000001'), expectedSubtotalPaise: subtotal };
    const results = await Promise.all([1, 2, 3, 4].map(() => registerPrelaunch(owner, null, body, deps)));
    expect(new Set(results.map((r) => r.registrationId)).size).toBe(1);
    expect(results.filter((r) => !r.isUpdate)).toHaveLength(1);
    expect(await prisma.prelaunchRegistration.count()).toBe(1);
    expect(await prisma.prelaunchReward.count()).toBe(1);
    expect(await prisma.prelaunchRegistrationItem.count()).toBe(1);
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
    expect(list.items[0]).toMatchObject({ phone: '+91 ••••• 43210', fullName: 'Asha Patel', reward: { status: 'RESERVED', amountPaise: 5000 } });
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
});
