import { prisma, Prisma } from '@20mart/database';
import { z } from 'zod';
import type { AdminContext } from './auth/admin';
import { audit } from './audit';
import { conflict } from './errors';
import { PINCODE_REGEX } from './settings';

/**
 * Admin Settings module: versioned business configuration sections stored in BusinessConfigurations,
 * with every change recorded in ConfigurationHistory (who, when, old → new, note) and the admin audit log.
 * Sections are typed here (one zod schema each) and read through getConfigSection(), which always falls
 * back to safe defaults, so a missing or older row never breaks a page.
 */

const pin = z.string().trim().regex(PINCODE_REGEX, 'Each PIN code must be 6 digits and not start with 0');

export const CONFIG_SECTIONS = {
  custom_kit_discount: z.object({
    enabled: z.boolean().default(false),
    minProducts: z.number().int().min(2).max(20).default(3),
    minSubtotalPaise: z.number().int().min(2).max(10_000_000).default(19_900),
    amountPaise: z.number().int().min(1).max(10_000_000).default(2_000),
  }).strict().refine((r) => r.amountPaise < r.minSubtotalPaise, {
    path: ['amountPaise'], message: 'Discount must be less than the minimum kit subtotal.',
  }),
  /** Target PINs for pre-launch shopping lists and demand reporting. */
  prelaunch_target: z.object({
    areaName: z.string().trim().min(2, 'Enter the launch area').max(80).default('Gota, Ahmedabad'),
    targetPincodes: z
      .array(pin)
      .min(1, 'Add at least one PIN code')
      .max(20)
      .transform((a) => [...new Set(a)])
      .default(['382481']),
    goalRegistrations: z.coerce.number().int().min(1).max(1_000_000).default(100),
  }),
} as const;

export type ConfigSection = keyof typeof CONFIG_SECTIONS;
export type ConfigValues<S extends ConfigSection> = z.output<(typeof CONFIG_SECTIONS)[S]>;

type Db = Prisma.TransactionClient | typeof prisma;

/** Current values (defaults filled in) and version of a section. */
export async function getConfigSection<S extends ConfigSection>(section: S, db: Db = prisma): Promise<{ values: ConfigValues<S>; version: number; updatedAt: Date | null; updatedBy: string | null }> {
  const row = await db.businessConfigurations.findUnique({ where: { section } });
  const schema = CONFIG_SECTIONS[section];
  const parsed = schema.safeParse(row?.values ?? {});
  const values = (parsed.success ? parsed.data : schema.parse({})) as ConfigValues<S>;
  return { values, version: row?.version ?? 0, updatedAt: row?.updatedAt ?? null, updatedBy: row?.updatedBy ?? null };
}

export const updateConfigInput = z.object({
  values: z.record(z.unknown()),
  /** Optimistic lock: the version the admin edited. A newer save in between is refused. */
  expectedVersion: z.coerce.number().int().min(0),
  note: z.string().trim().max(200).optional().transform((v) => v || null),
});

/** Validate and save a section; records history and audit in the same transaction. */
export async function updateConfigSection<S extends ConfigSection>(actor: AdminContext, section: S, raw: unknown) {
  const input = updateConfigInput.parse(raw);
  const next = CONFIG_SECTIONS[section].parse(input.values) as ConfigValues<S>;
  return prisma.$transaction(async (tx) => {
    // Serialise saves of one section.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'config:' + section}))`;
    const current = await getConfigSection(section, tx);
    if (current.version !== input.expectedVersion) {
      throw conflict('These settings were changed by someone else. Reload to see the latest values.');
    }
    const version = current.version + 1;
    await tx.businessConfigurations.upsert({
      where: { section },
      update: { values: next as Prisma.InputJsonValue, version, updatedBy: actor.admin.id },
      create: { section, values: next as Prisma.InputJsonValue, version, updatedBy: actor.admin.id },
    });
    await tx.configurationHistory.create({
      data: { section, oldValues: current.values as Prisma.InputJsonValue, newValues: next as Prisma.InputJsonValue, changedBy: actor.admin.id, changeNote: input.note },
    });
    await audit(tx, actor, { action: 'Updated settings', category: 'SETTINGS', entityType: 'BusinessConfigurations', entityId: section, details: `${section} v${version}${input.note ? `: ${input.note}` : ''}` });
    return { values: next, version };
  });
}

/** Recent changes (all sections or one), newest first, with the admin's name. */
export async function listConfigHistory(section?: ConfigSection, limit = 50) {
  const rows = await prisma.configurationHistory.findMany({
    where: section ? { section } : {},
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 200),
  });
  const admins = await prisma.adminUser.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.changedBy))] } }, select: { id: true, name: true } });
  const name = new Map(admins.map((a) => [a.id, a.name]));
  return rows.map((r) => ({ id: r.id, section: r.section, oldValues: r.oldValues, newValues: r.newValues, note: r.changeNote, changedBy: name.get(r.changedBy) ?? 'Unknown admin', createdAt: r.createdAt }));
}

/** Pre-launch launch target (area, PIN codes, goal) — the single source for the demand dashboard. */
export const getCustomKitDiscount = async (db: Db = prisma) => (await getConfigSection('custom_kit_discount', db)).values;

export const getLaunchTarget = async (db: Db = prisma) => (await getConfigSection('prelaunch_target', db)).values;

/** Launch eligibility is independent of delivery, warehouse, and capacity. */
export async function isLaunchTargetPin(pincode: string, db: Db = prisma) {
  return PINCODE_REGEX.test(pincode) && (await getLaunchTarget(db)).targetPincodes.includes(pincode);
}
