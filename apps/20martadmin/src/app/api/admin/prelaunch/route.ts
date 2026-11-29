import { listPrelaunchAdmin } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const dynamic = 'force-dynamic';

/** Read-only list of pre-launch registrations (mobile numbers masked). */
export const GET = adminRoute('prelaunch.view', async ({ req }) => listPrelaunchAdmin(Object.fromEntries(req.nextUrl.searchParams)));
