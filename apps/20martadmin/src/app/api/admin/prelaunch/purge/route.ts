import { purgeExpiredPrelaunch } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

/** Retention purge: anonymise registrations past the retention period (audited). Never runs automatically. */
export const POST = adminRoute('prelaunch.manage', async ({ admin }) => purgeExpiredPrelaunch(admin));
