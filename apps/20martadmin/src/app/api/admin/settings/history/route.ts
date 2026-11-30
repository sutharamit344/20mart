import { CONFIG_SECTIONS, listConfigHistory, type ConfigSection } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';

export const dynamic = 'force-dynamic';

/** Recent settings changes (who, when, old → new, note). */
export const GET = adminRoute('settings.view', async ({ req }) => {
  const s = req.nextUrl.searchParams.get('section');
  return listConfigHistory(s && Object.prototype.hasOwnProperty.call(CONFIG_SECTIONS, s) ? (s as ConfigSection) : undefined);
});
