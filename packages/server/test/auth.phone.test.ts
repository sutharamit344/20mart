import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { prisma } from '@20mart/database';
import { upsertPhoneCustomer, verifyFirebasePhoneToken } from '../src/auth/phone';
import { getCustomerBySessionToken, createCustomerSession, upsertGoogleCustomer } from '../src/auth/customer';
import { AppError } from '../src/errors';
import { resetDb } from './helpers';

const PROJECT = process.env.FIREBASE_PROJECT_ID!;
let key: CryptoKey;
let otherKey: CryptoKey;
let jwks: JWTVerifyGetKey;

beforeAll(async () => {
  const kp = await generateKeyPair('RS256');
  key = kp.privateKey as CryptoKey;
  jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(kp.publicKey)), kid: 'fb-key', alg: 'RS256' }] });
  otherKey = (await generateKeyPair('RS256')).privateKey as CryptoKey;
});
beforeEach(resetDb);

const nowS = () => Math.floor(Date.now() / 1000);

function token(claims: Record<string, unknown> = {}, o: { key?: CryptoKey; aud?: string; iss?: string; exp?: string } = {}) {
  return new SignJWT({ phone_number: '+919876543210', auth_time: nowS(), firebase: { sign_in_provider: 'phone', identities: { phone: ['+919876543210'] } }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'fb-key' })
    .setIssuer(o.iss ?? `https://securetoken.google.com/${PROJECT}`)
    .setAudience(o.aud ?? PROJECT)
    .setSubject('firebase-uid-1')
    .setIssuedAt()
    .setExpirationTime(o.exp ?? '1h')
    .sign(o.key ?? key);
}

const expectCode = async (p: Promise<unknown>, code: string) => {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
};

describe('Firebase phone token verification', () => {
  it('accepts a valid phone sign-in token and returns the E.164 number', async () => {
    await expect(verifyFirebasePhoneToken(await token(), jwks)).resolves.toEqual({ phoneNumber: '+919876543210' });
  });

  it('rejects tokens signed by another key, for another project, or from another issuer', async () => {
    await expectCode(verifyFirebasePhoneToken(await token({}, { key: otherKey }), jwks), 'PHONE_TOKEN_INVALID');
    await expectCode(verifyFirebasePhoneToken(await token({}, { aud: 'other-project' }), jwks), 'PHONE_TOKEN_INVALID');
    await expectCode(verifyFirebasePhoneToken(await token({}, { iss: 'https://securetoken.google.com/other-project' }), jwks), 'PHONE_TOKEN_INVALID');
  });

  it('rejects expired tokens and stale OTP verifications', async () => {
    await expectCode(verifyFirebasePhoneToken(await token({}, { exp: '-5m' }), jwks), 'PHONE_TOKEN_INVALID');
    await expectCode(verifyFirebasePhoneToken(await token({ auth_time: nowS() - 11 * 60 }), jwks), 'PHONE_TOKEN_EXPIRED');
  });

  it('rejects non-phone providers and malformed numbers', async () => {
    await expectCode(verifyFirebasePhoneToken(await token({ firebase: { sign_in_provider: 'password' } }), jwks), 'PHONE_TOKEN_INVALID');
    await expectCode(verifyFirebasePhoneToken(await token({ phone_number: '9876543210' }), jwks), 'PHONE_TOKEN_INVALID');
    await expectCode(verifyFirebasePhoneToken(await token({ phone_number: undefined }), jwks), 'PHONE_TOKEN_INVALID');
    await expectCode(verifyFirebasePhoneToken('not-a-jwt-but-long-enough', jwks), 'PHONE_TOKEN_INVALID');
  });
});

describe('phone customer accounts', () => {
  it('creates a new customer on first sign-in, pre-filling the checkout phone', async () => {
    const { userId, created } = await upsertPhoneCustomer({ phoneNumber: '+919876543210' });
    expect(created).toBe(true);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { profile: true } });
    expect(user.phoneNumber).toBe('+919876543210');
    expect(user.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(user.email).toBeNull();
    expect(user.profile?.phone).toBe('+919876543210');

    const { token: session } = await createCustomerSession(userId);
    expect(await getCustomerBySessionToken(session)).toMatchObject({ id: userId, phoneNumber: '+919876543210' });
  });

  it('signs an existing phone customer back in without creating a duplicate', async () => {
    const first = await upsertPhoneCustomer({ phoneNumber: '+919876543210' });
    const again = await upsertPhoneCustomer({ phoneNumber: '+919876543210' });
    expect(again).toEqual({ userId: first.userId, created: false });
    // Simultaneous first sign-ins resolve to one account.
    const [a, b] = await Promise.all([upsertPhoneCustomer({ phoneNumber: '+919811111111' }), upsertPhoneCustomer({ phoneNumber: '+919811111111' })]);
    expect(a.userId).toBe(b.userId);
    expect(await prisma.user.count({ where: { phoneNumber: { not: null } } })).toBe(2);
  });

  it('never merges into a Google account (even when its profile phone matches)', async () => {
    const g = await upsertGoogleCustomer({ sub: 'g-1', email: 'a@x.com', emailVerified: true });
    await prisma.customerProfile.update({ where: { userId: g.userId }, data: { phone: '+919876543210' } });
    const p = await upsertPhoneCustomer({ phoneNumber: '+919876543210' });
    expect(p.userId).not.toBe(g.userId);
    expect(p.created).toBe(true);
  });

  it('refuses suspended accounts', async () => {
    const { userId } = await upsertPhoneCustomer({ phoneNumber: '+919876543210' });
    await prisma.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
    await expectCode(upsertPhoneCustomer({ phoneNumber: '+919876543210' }), 'ACCOUNT_SUSPENDED');
  });
});
