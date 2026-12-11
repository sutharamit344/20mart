import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  verifyFirebasePhoneToken,
  upsertPhoneCustomer,
  linkPhoneToCustomer,
  getCustomerBySessionToken,
  createCustomerSession,
  customerSessionCookie,
  deleteCustomerSession,
  guestCartCookie,
  mergeGuestCart,
  onCustomerSignup,
  rateLimit,
  sanitizeReturnTo,
  toAppError,
  captureException,
  logger,
} from '@20mart/server';
import { assertBodySize, clientMeta, parseJson } from '@20mart/server/next';

export const dynamic = 'force-dynamic';

const Body = z.object({ idToken: z.string().min(20).max(4096), returnTo: z.string().max(300).optional(), mode: z.enum(['signin', 'link']).optional() });

/**
 * Exchange a Firebase phone-auth ID token (OTP already verified by Firebase in the browser) for a 20Mart session.
 * The token is verified server-side; the OTP itself never reaches this endpoint.
 */
export async function POST(req: NextRequest) {
  const meta = clientMeta(req);
  if (!(await rateLimit(`phone-auth:${meta.ipAddress ?? 'unknown'}`, 10, 60_000)).ok) {
    return NextResponse.json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a minute and try again.' } }, { status: 429 });
  }
  try {
    assertBodySize(req, 8 * 1024);
    const { idToken, returnTo, mode } = await parseJson(req, Body);
    const identity = await verifyFirebasePhoneToken(idToken);

    if (mode === 'link') {
      // A signed-in customer verifies (or changes) the mobile number on their existing account. No new session.
      const me = await getCustomerBySessionToken(req.cookies.get(customerSessionCookie().name)?.value);
      if (!me) return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Please sign in to continue' } }, { status: 401 });
      await linkPhoneToCustomer(me.id, identity);
      const destination = sanitizeReturnTo(returnTo);
      const redirectTo = destination === '/contact' || destination.startsWith('/contact?') ? destination : '/account?linked=phone';
      return NextResponse.json({ ok: true, redirectTo }, { headers: { 'cache-control': 'no-store' } });
    }
    const { userId, created } = await upsertPhoneCustomer(identity);
    if (created) await onCustomerSignup(userId, null); // welcome notification + auto-issued coupons

    const sessionCookie = customerSessionCookie();
    await deleteCustomerSession(req.cookies.get(sessionCookie.name)?.value);
    const { token, expiresAt } = await createCustomerSession(userId, meta);

    const cartCookie = guestCartCookie();
    await mergeGuestCart(req.cookies.get(cartCookie.name)?.value, userId).catch((e) => captureException(e, 'order.cart_merge_failed', { category: 'order' }));

    const res = NextResponse.json({ ok: true, created, redirectTo: sanitizeReturnTo(returnTo) });
    res.cookies.set(sessionCookie.name, token, { ...sessionCookie.options, expires: expiresAt });
    res.cookies.set(cartCookie.name, '', { ...cartCookie.options, maxAge: 0 });
    res.headers.set('cache-control', 'no-store');
    return res;
  } catch (err) {
    const e = toAppError(err);
    if (e.status >= 500) captureException(err, 'auth.phone_signin_failed', { category: 'auth' });
    else logger.warn('auth.phone_signin_rejected', { category: 'auth', code: e.code, status: e.status });
    return NextResponse.json({ error: { code: e.code, message: e.status >= 500 ? 'Something went wrong. Please try again.' : e.message } }, { status: e.status });
  }
}
