import { trackPrelaunchStarted } from '@20mart/server';
import { customerRoute } from '@20mart/server/next';

const owner = (c: { id: string } | null, g: string | null) => (c ? { userId: c.id } : g ? { guestToken: g } : null);

/** Funnel signal: the pre-launch form was opened with a non-empty cart (server-side, once per cart per IST day). */
export const POST = customerRoute({ auth: 'optional', rateLimit: { key: 'prelaunch-started', limit: 30, windowMs: 60_000 } }, async ({ req, customer, guestToken }) =>
  trackPrelaunchStarted(owner(customer, guestToken), { req, userId: customer?.id ?? null })
);
