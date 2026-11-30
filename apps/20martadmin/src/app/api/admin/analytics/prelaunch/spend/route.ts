import { createMarketingSpend } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

/** Add a marketing spend entry (used only for cost per registration; never revenue). */
export const POST = adminRoute('prelaunch.analytics.manage', async ({ req, admin }) => createMarketingSpend(admin, await req.json().catch(() => ({}))));
