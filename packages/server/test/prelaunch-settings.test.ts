import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@20mart/database';
import { addItem } from '../src/cart';
import { checkServiceability } from '../src/delivery';
import { isOutsideLaunchPin } from '../src/area-demand';
import { registerPrelaunch } from '../src/prelaunch';
import { getConfigSection, getLaunchTarget, isLaunchTargetPin, listConfigHistory, updateConfigSection } from '../src/admin-settings';
import { getPrelaunchAnalytics } from '../src/prelaunch-analytics';
import { ingestClientEvents, type TrackingContext } from '../src/tracking';
import { toAppError } from '../src/errors';
import { adminRequest, adminSession, ctxParams, makeSellable, resetDb, setupDelivery } from './helpers';

const ADMIN = '../../../apps/20martadmin/src/app/api/admin';
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return toAppError(e).code;
  }
};

let a: { id: string; categoryId: string };
let b: { id: string; categoryId: string };
beforeEach(async () => {
  await resetDb();
  await setupDelivery();
  await prisma.storeSettings.update({ where: { id: 'default' }, data: { prelaunchMode: true } });
  a = (await makeSellable({ sku: 'PS-A', pricePaise: 1000, category: 'kitchen' })).product;
  b = (await makeSellable({ sku: 'PS-B', pricePaise: 2000, category: 'home' })).product;
});

async function submit(phone: string, productId: string, pincode: string, attribution?: Record<string, string>) {
  const { cart, newGuestToken } = await addItem(null, { productId, quantity: 1 });
  return registerPrelaunch({ guestToken: newGuestToken! }, null, { fullName: 'Settings Test', pincode, locality: 'Area', idToken: 'x'.repeat(30), expectedSubtotalPaise: cart.subtotalPaise, attribution }, { verifyPhone: async () => ({ phoneNumber: phone }) }, { analyticsConsent: true });
}

describe('settings module: launch target', () => {
  it('keeps launch PIN eligibility independent of disabled delivery', async () => {
    await prisma.storeSettings.update({ where: { id: 'default' }, data: { deliveryEnabled: false } });
    expect(await checkServiceability('382481')).toMatchObject({ serviceable: false, code: 'DISABLED' });
    expect(await isLaunchTargetPin('382481')).toBe(true);
    expect(await isLaunchTargetPin('307029')).toBe(false);
    expect(await isOutsideLaunchPin('382481', true)).toBe(false);
    expect(await isOutsideLaunchPin('307029', true)).toBe(true);
    const saved = await submit('+919600001481', a.id, '382481');
    expect(saved).toBeTruthy();
  });

  it('has safe defaults, saves versioned changes with history and audit, and refuses stale or invalid saves', async () => {
    expect(await getConfigSection('prelaunch_target')).toMatchObject({ version: 0, values: { areaName: 'Gota, Ahmedabad', targetPincodes: ['382481'], goalRegistrations: 100 } });
    const boss = await adminSession('ssuper', ['SUPER_ADMIN']);
    const saved = await updateConfigSection(boss.ctx, 'prelaunch_target', { values: { areaName: 'Gota & Chandlodiya', targetPincodes: ['382481', '382470', '382481'], goalRegistrations: 150 }, expectedVersion: 0, note: 'Add Chandlodiya' });
    expect(saved).toMatchObject({ version: 1, values: { targetPincodes: ['382481', '382470'], goalRegistrations: 150 } });
    expect(await getLaunchTarget()).toMatchObject({ areaName: 'Gota & Chandlodiya', targetPincodes: ['382481', '382470'] });

    // Someone else saved meanwhile → the old version is refused.
    expect(await codeOf(updateConfigSection(boss.ctx, 'prelaunch_target', { values: { areaName: 'Elsewhere', targetPincodes: ['382481'], goalRegistrations: 1 }, expectedVersion: 0 }))).toBe('CONFLICT');
    // Invalid values never save.
    expect(await codeOf(updateConfigSection(boss.ctx, 'prelaunch_target', { values: { areaName: 'X', targetPincodes: ['012345'], goalRegistrations: 1 }, expectedVersion: 1 }))).toBe('VALIDATION_ERROR');
    expect(await codeOf(updateConfigSection(boss.ctx, 'prelaunch_target', { values: { areaName: 'X', targetPincodes: [], goalRegistrations: 1 }, expectedVersion: 1 }))).toBe('VALIDATION_ERROR');
    expect(await codeOf(updateConfigSection(boss.ctx, 'prelaunch_target', { values: { areaName: 'X', targetPincodes: ['382481'], goalRegistrations: 0 }, expectedVersion: 1 }))).toBe('VALIDATION_ERROR');
    expect((await getConfigSection('prelaunch_target')).version).toBe(1);

    const history = await listConfigHistory('prelaunch_target');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ section: 'prelaunch_target', note: 'Add Chandlodiya', changedBy: 'ssuper name', oldValues: { goalRegistrations: 100 }, newValues: { goalRegistrations: 150 } });
    expect(await prisma.adminAuditLog.count({ where: { entityType: 'BusinessConfigurations', entityId: 'prelaunch_target' } })).toBe(1);
  });

  it('drives the dashboard target: several PIN codes and the goal come from settings', async () => {
    await submit('+919600000001', a.id, '382481');
    await submit('+919600000002', a.id, '382470');
    await submit('+919600000003', a.id, '380015');
    expect((await getPrelaunchAnalytics({})).target).toMatchObject({ pincodes: ['382481'], current: 1, registrations: 100, percent: 1 });
    const boss = await adminSession('ssuper2', ['SUPER_ADMIN']);
    await updateConfigSection(boss.ctx, 'prelaunch_target', { values: { areaName: 'Gota & Chandlodiya', targetPincodes: ['382481', '382470'], goalRegistrations: 4 }, expectedVersion: 0 });
    const r = await getPrelaunchAnalytics({});
    expect(r.target).toMatchObject({ area: 'Gota & Chandlodiya', current: 2, registrations: 4, percent: 50 });
    expect(r.pincodes.filter((p) => p.isTarget).map((p) => p.pincode).sort()).toEqual(['382470', '382481']);
  });

  it('enforces permissions: settings.view to read, settings.update to change; pre-launch mode switch', async () => {
    const section = await import(`${ADMIN}/settings/[section]/route`);
    const mode = await import(`${ADMIN}/settings/prelaunch-mode/route`);
    const admin = await adminSession('sadmin', ['ADMIN']); // settings.view but not settings.update
    const marketing = await adminSession('smkt', ['MARKETING_MANAGER']); // neither
    const boss = await adminSession('sboss', ['SUPER_ADMIN']);
    const put = (token: string) =>
      section.PUT(adminRequest('/api/admin/settings/prelaunch_target', { method: 'PUT', token, body: { values: { areaName: 'Gota', targetPincodes: ['382481'], goalRegistrations: 120 }, expectedVersion: 0 } }), ctxParams({ section: 'prelaunch_target' }));
    expect((await section.GET(adminRequest('/api/admin/settings/prelaunch_target', { token: marketing.token }), ctxParams({ section: 'prelaunch_target' }))).status).toBe(403);
    expect((await section.GET(adminRequest('/api/admin/settings/prelaunch_target', { token: admin.token }), ctxParams({ section: 'prelaunch_target' }))).status).toBe(200);
    expect((await section.GET(adminRequest('/api/admin/settings/nope', { token: admin.token }), ctxParams({ section: 'nope' }))).status).toBe(404);
    expect((await put(admin.token)).status).toBe(403);
    expect((await put(boss.token)).status).toBe(200);

    const toggle = (token: string, on: boolean) => mode.PATCH(adminRequest('/api/admin/settings/prelaunch-mode', { method: 'PATCH', token, body: { prelaunchMode: on } }), ctxParams());
    expect((await toggle(admin.token, false)).status).toBe(403);
    expect((await toggle(boss.token, false)).status).toBe(200);
    expect((await prisma.storeSettings.findUniqueOrThrow({ where: { id: 'default' } })).prelaunchMode).toBe(false);
  });
});

describe('gap fixes: impressions, funnel filters and category snapshots', () => {
  const granted = (visitor: string, session: string, pincode: string | null = null): TrackingContext => ({ consent: 'granted', visitorToken: visitor, sessionToken: session, userId: null, pincode, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });
  const imp = (productId: string) => ({ id: randomUUID(), name: 'PRODUCT_IMPRESSION', occurredAt: Date.now(), productId });
  const view = (productId: string) => ({ id: randomUUID(), name: 'PRODUCT_VIEWED', occurredAt: Date.now(), productId });

  it('records product impressions (consent only, server-resolved category) and reports impressions → views', async () => {
    // v1 sees A and B, then opens A; v2 only sees B.
    const r1 = await ingestClientEvents({ events: [imp(a.id), imp(b.id), view(a.id)], context: { path: '/shop', utmSource: 'instagram', utmCampaign: 'gota-launch' } }, granted('vis-1-token-aaaaaaaaaaaaaaaaaaaa', 'ses-1-token-aaaaaaaaaaaaaaaaaaaa', '382481'));
    await ingestClientEvents({ events: [imp(b.id)], context: { path: '/shop' } }, granted('vis-2-token-bbbbbbbbbbbbbbbbbbbb', 'ses-2-token-bbbbbbbbbbbbbbbbbbbb', '380015'));
    expect(r1).toMatchObject({ accepted: 3, dropped: 0 });
    // Unknown products are dropped; without consent nothing is stored.
    expect(await ingestClientEvents({ events: [imp(randomUUID())] }, granted('vis-3-token-cccccccccccccccccccc', 'ses-3-token-cccccccccccccccccccc'))).toMatchObject({ accepted: 0, dropped: 1 });
    await ingestClientEvents({ events: [imp(a.id)] }, { ...granted('vis-4-token-dddddddddddddddddddd', 'ses-4-token-dddddddddddddddddddd'), consent: 'denied' });
    const stored = await prisma.analyticsEvent.findMany({ where: { name: 'PRODUCT_IMPRESSION' } });
    expect(stored).toHaveLength(3);
    expect(stored.every((e) => e.category === 'BEHAVIORAL' && e.source === 'CLIENT' && !!e.categoryId)).toBe(true);

    const f = (await getPrelaunchAnalytics({})).funnel;
    expect(Object.fromEntries(f.stages.map((s) => [s.key, s.value]))).toMatchObject({ impressions: 2, views: 1 });
    expect(f.conversions.find((c) => c.from === 'impressions')!.percent).toBe(50);

    // Filters reach the funnel: product, category, PIN and campaign (through the analytics session).
    const stage = async (q: Record<string, string>, key: string) => (await getPrelaunchAnalytics(q)).funnel.stages.find((s) => s.key === key)!.value;
    expect(await stage({ product: a.id }, 'impressions')).toBe(1);
    expect(await stage({ category: b.categoryId }, 'impressions')).toBe(2);
    expect(await stage({ pincode: '380015' }, 'impressions')).toBe(1);
    expect(await stage({ source: 'instagram' }, 'impressions')).toBe(1);
    expect(await stage({ campaign: 'gota-launch' }, 'views')).toBe(1);
    // The form-opened stage cannot be split by product.
    expect(await stage({ product: a.id }, 'opened')).toBeNull();
  });

  it('applies PIN, source and product filters to the submission and registration stages', async () => {
    await submit('+919600000011', a.id, '382481', { utmSource: 'instagram', utmCampaign: 'gota-launch' });
    await submit('+919600000012', b.id, '380015');
    const stage = async (q: Record<string, string>) => (await getPrelaunchAnalytics(q)).funnel.stages.find((s) => s.key === 'registrations')!.value;
    expect(await stage({})).toBe(2);
    expect(await stage({ pincode: '382481' })).toBe(1);
    expect(await stage({ source: 'instagram' })).toBe(1);
    expect(await stage({ source: '(none)' })).toBe(1);
    expect(await stage({ product: b.id })).toBe(1);
  });

  it('keeps the category a product had when the list was submitted', async () => {
    const r = await submit('+919600000021', a.id, '382481');
    const snap = await prisma.prelaunchSubmission.findFirstOrThrow({ where: { registrationId: r.registrationId } });
    expect((snap.items as { categoryId?: string }[])[0].categoryId).toBe(a.categoryId);
    // The product moves to another category later: demand stays under the original one.
    const home = await prisma.category.findUniqueOrThrow({ where: { slug: 'home' } });
    await prisma.product.update({ where: { id: a.id }, data: { categoryId: home.id } });
    const cats = (await getPrelaunchAnalytics({})).categories;
    expect(cats).toEqual([expect.objectContaining({ name: 'Kitchen', units: 1 })]);
    expect((await getPrelaunchAnalytics({ category: a.categoryId })).kpis.uniqueCustomers).toBe(1);
    expect((await getPrelaunchAnalytics({ category: home.id })).kpis.uniqueCustomers).toBe(0);
  });
});
