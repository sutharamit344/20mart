import { erasePrelaunchAdmin } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

/** Erase a registration's personal data on the customer's request (audited). */
export const POST = adminRoute('prelaunch.manage', async ({ admin, params }) => erasePrelaunchAdmin(admin, params.id));
