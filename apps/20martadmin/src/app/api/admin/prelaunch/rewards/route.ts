import { listRewardsAdmin } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const dynamic = 'force-dynamic';

/** Launch rewards (mobile numbers masked). */
export const GET = adminRoute('prelaunch.view', async ({ req }) => listRewardsAdmin(Object.fromEntries(req.nextUrl.searchParams)));
