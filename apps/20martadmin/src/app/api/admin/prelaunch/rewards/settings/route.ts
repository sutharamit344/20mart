import { getRewardSettings, updateRewardSettings } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const dynamic = 'force-dynamic';

export const GET = adminRoute('prelaunch.view', async () => getRewardSettings());
export const PUT = adminRoute('prelaunch.rewards.configure', async ({ req, admin }) => updateRewardSettings(admin, await req.json().catch(() => ({}))));
