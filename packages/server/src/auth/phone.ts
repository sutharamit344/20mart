import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { prisma } from '@20mart/database';
import { env } from '../env';
import { AppError } from '../errors';
import { retireIfEmpty } from '../account';

/**
 * Mobile number + OTP sign-in.
 *
 * Firebase Phone Auth sends the SMS and checks the code (with reCAPTCHA) in the browser. The browser then
 * hands us the resulting Firebase ID token once; we verify its signature and claims here and issue our own
 * 20Mart session, exactly like Google sign-in. No OTP value ever reaches this server, and Firebase sessions
 * are not used after the exchange.
 */
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const MAX_AUTH_AGE_S = 10 * 60; // the OTP must have been verified within the last 10 minutes

let defaultJwks: JWTVerifyGetKey | null = null;
const firebaseJwks = () => (defaultJwks ??= createRemoteJWKSet(new URL(FIREBASE_JWKS_URL)));

export const phoneAuthConfigured = () => !!env().FIREBASE_PROJECT_ID;

export interface VerifiedPhoneIdentity {
  phoneNumber: string; // E.164
}

const E164 = /^\+[1-9]\d{7,14}$/;

/** Verify a Firebase ID token produced by a phone (OTP) sign-in. */
export async function verifyFirebasePhoneToken(idToken: string, jwks: JWTVerifyGetKey = firebaseJwks(), now = Date.now()): Promise<VerifiedPhoneIdentity> {
  const projectId = env().FIREBASE_PROJECT_ID;
  if (!projectId) throw new AppError(503, 'PHONE_AUTH_NOT_CONFIGURED', 'Mobile sign-in is not available right now');
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 4096) throw new AppError(400, 'PHONE_TOKEN_INVALID', 'Verification failed. Please try again.');

  let claims: Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, jwks, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ['RS256'],
      clockTolerance: 30,
      currentDate: new Date(now),
    });
    claims = verified.payload as Record<string, unknown>;
  } catch {
    throw new AppError(400, 'PHONE_TOKEN_INVALID', 'Verification failed. Please try again.');
  }

  const firebase = claims.firebase as { sign_in_provider?: unknown } | undefined;
  const phone = claims.phone_number;
  const authTime = claims.auth_time;
  if (typeof claims.sub !== 'string' || !claims.sub || firebase?.sign_in_provider !== 'phone' || typeof phone !== 'string' || !E164.test(phone)) {
    throw new AppError(400, 'PHONE_TOKEN_INVALID', 'Verification failed. Please try again.');
  }
  if (typeof authTime !== 'number' || now / 1000 - authTime > MAX_AUTH_AGE_S) {
    throw new AppError(400, 'PHONE_TOKEN_EXPIRED', 'Your verification expired. Please request a new OTP.');
  }
  return { phoneNumber: phone };
}

/**
 * Find-or-create the customer for a verified mobile number. The verified number is the identity key.
 * Accounts are never merged by name, email or the unverified profile phone: an existing Google account
 * and a new phone sign-in are separate accounts unless the customer links them while signed in.
 */
export async function upsertPhoneCustomer(identity: VerifiedPhoneIdentity) {
  const existing = await prisma.user.findUnique({ where: { phoneNumber: identity.phoneNumber }, select: { id: true, status: true } });
  if (existing) {
    if (existing.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
    await prisma.user.update({ where: { id: existing.id }, data: { lastLoginAt: new Date(), phoneVerifiedAt: new Date() } });
    return { userId: existing.id, created: false };
  }
  try {
    const user = await prisma.user.create({
      data: {
        phoneNumber: identity.phoneNumber,
        phoneVerifiedAt: new Date(),
        lastLoginAt: new Date(),
        // Pre-fill the contact number used at checkout/payment; the customer can change it later.
        profile: { create: { phone: identity.phoneNumber.replace(/^\+91(?=[6-9]\d{9}$)/, '') } }, // profile/checkout use 10-digit Indian numbers
      },
      select: { id: true },
    });
    return { userId: user.id, created: true };
  } catch (e) {
    // Two simultaneous first sign-ins for the same number: the unique index wins, reuse the row.
    if ((e as { code?: string }).code === 'P2002') {
      const row = await prisma.user.findUnique({ where: { phoneNumber: identity.phoneNumber }, select: { id: true } });
      if (row) return { userId: row.id, created: false };
    }
    throw e;
  }
}

/**
 * Link (or change) the verified mobile number of the signed-in customer, e.g. a Google account adding
 * mobile sign-in. A number that signs in to another account is refused, unless that account is empty
 * (no orders, no Google link) — then it is retired and the number moves here.
 */
export async function linkPhoneToCustomer(userId: string, identity: VerifiedPhoneIdentity) {
  await prisma.$transaction(async (tx) => {
    const me = await tx.user.findUnique({ where: { id: userId }, select: { status: true, profile: { select: { phone: true } } } });
    if (!me || me.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
    const owner = await tx.user.findUnique({ where: { phoneNumber: identity.phoneNumber }, select: { id: true } });
    if (owner && owner.id !== userId && !(await retireIfEmpty(tx, owner.id, 'google'))) {
      throw new AppError(409, 'PHONE_IN_USE', 'This mobile number already signs in to another 20Mart account.');
    }
    const national = identity.phoneNumber.replace(/^\+91(?=[6-9]\d{9}$)/, '');
    await tx.user.update({
      where: { id: userId },
      data: {
        phoneNumber: identity.phoneNumber,
        phoneVerifiedAt: new Date(),
        profile: { upsert: { create: { phone: national }, update: me.profile?.phone ? {} : { phone: national } } },
      },
    });
  });
}
