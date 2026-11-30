import { getPrelaunchAnalytics } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const dynamic = 'force-dynamic';

/** Pre-launch demand analytics (aggregates only; no mobile numbers or names). */
export const GET = adminRoute('analytics.view', async ({ req }) => getPrelaunchAnalytics(Object.fromEntries(req.nextUrl.searchParams)));
