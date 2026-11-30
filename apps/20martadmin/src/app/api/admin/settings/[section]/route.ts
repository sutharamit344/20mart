import { CONFIG_SECTIONS, getConfigSection, updateConfigSection, type ConfigSection } from '@20mart/server';
import { adminRoute } from '@20mart/server/next';
import { notFound } from '@20mart/server';

export const dynamic = 'force-dynamic';

const section = (p: Record<string, string>): ConfigSection => {
  if (!Object.prototype.hasOwnProperty.call(CONFIG_SECTIONS, p.section)) throw notFound('Settings section');
  return p.section as ConfigSection;
};

/** A versioned settings section (values with defaults + version for optimistic locking). */
export const GET = adminRoute('settings.view', async ({ params }) => getConfigSection(section(params)));
export const PUT = adminRoute('settings.update', async ({ req, admin, params }) => updateConfigSection(admin, section(params), await req.json().catch(() => ({}))));
