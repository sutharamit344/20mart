import { z } from 'zod';
import { updateStoreSettings } from '@20mart/server';
import { adminRoute, parseJson } from '@20mart/server/next';

/** Turn pre-launch mode on or off from Settings (same store setting as the Delivery page; audited there). */
export const PATCH = adminRoute('settings.update', async ({ req, admin }) => {
  const { prelaunchMode } = await parseJson(req, z.object({ prelaunchMode: z.boolean() }));
  const s = await updateStoreSettings(admin, { prelaunchMode });
  return { prelaunchMode: s.prelaunchMode };
});
