import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@20mart/database';
import { addItem } from '../src/cart';
import { registerPrelaunch } from '../src/prelaunch';
import { anonymiseRegistration, hmacPhone, phoneHashCandidates, phoneHashKeys } from '../src/prelaunch-privacy';
import { resetEnvCache, type Env } from '../src/env';
import { makeSellable, resetDb, setupDelivery } from './helpers';

const PHONE = '+919812300001';
const K1 = 'k1-dedicated-phone-hash-secret-0123456789abcdef';
const K2 = 'k2-dedicated-phone-hash-secret-0123456789abcdef';
const ORIGINAL = { AUTH_SECRET: process.env.AUTH_SECRET, CUR: process.env.PRELAUNCH_PHONE_HASH_SECRET, PREV: process.env.PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS };

function setSecrets(s: { auth?: string; current?: string; previous?: string }) {
  if (s.auth !== undefined) process.env.AUTH_SECRET = s.auth;
  process.env.PRELAUNCH_PHONE_HASH_SECRET = s.current ?? '';
  process.env.PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS = s.previous ?? '';
  resetEnvCache();
}

let productIds: string[];
beforeEach(async () => {
  await resetDb();
  await setupDelivery();
  productIds = [];
  for (const sku of ['PH-HASH', 'PH-HASH-B', 'PH-HASH-C']) productIds.push((await makeSellable({ sku })).product.id);
});
afterEach(() => {
  process.env.AUTH_SECRET = ORIGINAL.AUTH_SECRET;
  process.env.PRELAUNCH_PHONE_HASH_SECRET = ORIGINAL.CUR ?? '';
  process.env.PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS = ORIGINAL.PREV ?? '';
  resetEnvCache();
});

/** Register PHONE (pre-launch ON), returning the registration and reward. */
async function register() {
  await prisma.storeSettings.update({ where: { id: 'default' }, data: { prelaunchMode: true } });
  const { newGuestToken } = await addItem(null, { productId: productIds[0], quantity: 1 });
  await addItem({ guestToken: newGuestToken! }, { productId: productIds[1], quantity: 1 });
  const { cart } = await addItem({ guestToken: newGuestToken! }, { productId: productIds[2], quantity: 1 });
  const r = await registerPrelaunch({ guestToken: newGuestToken! }, null, { fullName: 'Hash Test', pincode: '380015', locality: 'Satellite', idToken: 'x'.repeat(30), expectedSubtotalPaise: cart.subtotalPaise }, { verifyPhone: async () => ({ phoneNumber: PHONE }) });
  return prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r.registrationId }, include: { reward: true } });
}
const erase = (id: string) => prisma.$transaction((tx) => anonymiseRegistration(tx, id, 'customer_request'));

describe('phone hash keys', () => {
  const base = { AUTH_SECRET: 'a'.repeat(40), PRELAUNCH_PHONE_HASH_SECRET: '', PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS: '' } as Env;
  it('uses the dedicated secret first, then older keys, then AUTH_SECRET (legacy); falls back to AUTH_SECRET', () => {
    expect(phoneHashKeys(base)).toEqual(['a'.repeat(40)]);
    expect(phoneHashKeys({ ...base, PRELAUNCH_PHONE_HASH_SECRET: K2, PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS: ` ${K1} , ` })).toEqual([K2, K1, 'a'.repeat(40)]);
    expect(hmacPhone(K1, PHONE)).toMatch(/^[0-9a-f]{64}$/);
    expect(hmacPhone(K1, PHONE)).toBe(hmacPhone(K1, PHONE));
    expect(hmacPhone(K1, PHONE)).not.toBe(hmacPhone(K2, PHONE));
    expect(hmacPhone(K1, PHONE)).not.toBe(hmacPhone(K1, '+919812300002'));
  });
});

describe('no second reward across secret changes', () => {
  it('rotating AUTH_SECRET does not affect hashes when a dedicated secret is set', async () => {
    setSecrets({ current: K1 });
    const first = await register();
    expect(first.phoneHash).toBe(hmacPhone(K1, PHONE));
    await erase(first.id);

    setSecrets({ auth: 'rotated-session-secret-0123456789abcdefghij', current: K1 }); // session secret rotated
    const again = await register();
    expect(again.id).toBe(first.id); // same row found through the hash
    expect(again.reward?.status).toBe('CANCELLED'); // reward not re-issued
    expect(await prisma.prelaunchReward.count()).toBe(1);
  });

  it('legacy AUTH_SECRET hashes are still recognised after a dedicated secret is introduced, and upgraded', async () => {
    setSecrets({}); // before the dedicated secret existed: AUTH_SECRET keys the hash
    const first = await register();
    expect(first.phoneHash).toBe(hmacPhone(process.env.AUTH_SECRET!, PHONE));
    await erase(first.id);

    setSecrets({ current: K1 });
    const again = await register();
    expect(again.id).toBe(first.id);
    expect(again.reward?.status).toBe('CANCELLED');
    expect(again.phoneHash).toBe(hmacPhone(K1, PHONE)); // re-hashed with the current key on save
  });

  it('a planned rotation keeps protection when the old key is listed as previous (and loses it if not)', async () => {
    setSecrets({ current: K1 });
    const first = await register();
    await erase(first.id);

    setSecrets({ current: K2, previous: K1 });
    expect(phoneHashCandidates(PHONE)).toContain(hmacPhone(K1, PHONE));
    const again = await register();
    expect(again.id).toBe(first.id);
    expect(again.reward?.status).toBe('CANCELLED');
    expect(again.phoneHash).toBe(hmacPhone(K2, PHONE));
    await erase(again.id);

    // Documented consequence: dropping every old key (and the AUTH_SECRET that never keyed it) forgets the number.
    setSecrets({ auth: 'another-session-secret-0123456789abcdefghij', current: 'k3-dedicated-phone-hash-secret-0123456789abcd' });
    const forgotten = await register();
    expect(forgotten.id).not.toBe(first.id);
    expect(forgotten.reward?.status).toBe('RESERVED');
  });

  it('erasure keeps the hash and drops the number', async () => {
    setSecrets({ current: K1 });
    const first = await register();
    await erase(first.id);
    const row = await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: first.id } });
    expect(row).toMatchObject({ phoneNumber: null, phoneHash: hmacPhone(K1, PHONE) });
  });
});
