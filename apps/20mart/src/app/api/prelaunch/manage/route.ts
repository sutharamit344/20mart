import { managePrelaunch } from '@20mart/server';
import { customerRoute } from '@20mart/server/next';

/**
 * Customer self-service for a pre-launch registration: view it, withdraw/give promotional consent, or
 * erase personal data. Ownership: the signed-in account, or a fresh OTP token for the number.
 */
export const POST = customerRoute({ auth: 'optional', rateLimit: { key: 'prelaunch-manage', limit: 10, windowMs: 60_000 } }, async ({ req, customer }) =>
  managePrelaunch(customer, await req.json().catch(() => ({})))
);
