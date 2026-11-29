import { activateRewards } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

/** Explicit activation: one reward, an area (PIN codes) or all eligible. Bulk requires the confirmed count. */
export const POST = adminRoute('prelaunch.rewards.manage', async ({ req, admin }) => activateRewards(admin, await req.json().catch(() => ({}))));
