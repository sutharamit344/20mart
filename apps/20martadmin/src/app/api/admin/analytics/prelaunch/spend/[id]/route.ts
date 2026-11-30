import { deleteMarketingSpend } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const DELETE = adminRoute('prelaunch.analytics.manage', async ({ admin, params }) => deleteMarketingSpend(admin, params.id));
