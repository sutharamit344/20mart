import { AppError, checkServiceability, prelaunchRegisterInput, rateLimit, registerPrelaunch, trackingContext } from '@20mart/server';
import { clientMeta, customerRoute } from '@20mart/server/next';

const owner = (c: { id: string } | null, g: string | null) => (c ? { userId: c.id } : g ? { guestToken: g } : null);

/**
 * Save the cart as a pre-launch shopping list (no order, payment, stock hold or delivery).
 * The mobile number comes from the session (verified account) or a fresh Firebase OTP token; never the body.
 * Campaign attribution in the body is kept only with analytics consent (current consent version, no GPC/DNT).
 */
export const POST = customerRoute(
  { auth: 'optional', rateLimit: { key: 'prelaunch-register', limit: 5, windowMs: 60_000 } },
  async ({ req, customer, guestToken }) => {
    const ip = clientMeta(req).ipAddress ?? 'anon';
    const r = await rateLimit(`prelaunch-ip:${ip}`, 20, 10 * 60_000);
    if (!r.ok) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please try again later.');
    const body: unknown = await req.json().catch(() => ({}));
    const { pincode } = prelaunchRegisterInput.parse(body);
    const serviceability = await checkServiceability(pincode);
    if (!serviceability.serviceable) {
      const outside = serviceability.code === 'NOT_SERVICEABLE' || serviceability.code === 'NOT_CONFIGURED';
      throw new AppError(409, 'PRELAUNCH_PIN_UNAVAILABLE', outside
        ? "20Mart isn't launching in your area yet."
        : 'We cannot confirm launch availability for this PIN right now.');
    }
    // An analytics failure never blocks registration; it only means attribution is not kept.
    const tracking = await trackingContext(req, customer?.id ?? null).catch(() => null);
    return registerPrelaunch(owner(customer, guestToken), customer, body, undefined, { analyticsConsent: tracking?.consent === 'granted' });
  }
);
