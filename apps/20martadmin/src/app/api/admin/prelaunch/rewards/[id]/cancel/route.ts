import { cancelRewardAdmin } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

/** Cancel a reserved or activated reward (refused while its coupon is held by an order). */
export const POST = adminRoute('prelaunch.rewards.manage', async ({ req, admin, params }) => cancelRewardAdmin(admin, params.id, await req.json().catch(() => ({}))));
