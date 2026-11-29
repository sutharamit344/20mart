import { previewActivation } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

/** How many rewards an activation scope would activate (shown before confirming). */
export const POST = adminRoute('prelaunch.rewards.manage', async ({ req }) => previewActivation(await req.json().catch(() => ({}))));
