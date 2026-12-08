import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@20mart/database';
import { addItem, getCart, setQuantity } from '../src/cart';
import { registerPrelaunch, trackPrelaunchStarted } from '../src/prelaunch';
import { anonymiseRegistration } from '../src/prelaunch-privacy';
import { activateRewards, cancelRewardAdmin } from '../src/prelaunch-rewards';
import { createMarketingSpend, getPrelaunchAnalytics } from '../src/prelaunch-analytics';
import { settleAnalytics } from '../src/tracking';
import { adminRequest, adminSession, ctxParams, makeSellable, resetDb, setupDelivery } from './helpers';

const ADMIN = '../../../apps/20martadmin/src/app/api/admin';
let a: { id: string };
let b: { id: string };

beforeEach(async () => {
  await resetDb();
  await setupDelivery(); // serviceable 380015
  await prisma.storeSettings.update({ where: { id: 'default' }, data: { prelaunchMode: true } });
  a = (await makeSellable({ sku: 'PA-A', pricePaise: 1000, category: 'kitchen' })).product;
  b = (await makeSellable({ sku: 'PA-B', pricePaise: 2500, category: 'home' })).product;
});

type Attr = { utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string; landingPath?: string; referrerHost?: string };
/** A guest cart with lines, submitted as a pre-launch list for `phone`. Returns ids for later steps. */
async function submit(phone: string, lines: [string, number][], opts: { pincode?: string; attribution?: Attr; guestToken?: string } = {}) {
  let token = opts.guestToken ?? null;
  let subtotal = 0;
  if (!token) {
    for (const [productId, quantity] of lines) {
      const r = await addItem(token ? { guestToken: token } : null, { productId, quantity });
      token = r.newGuestToken ?? token;
      subtotal = r.cart.subtotalPaise;
    }
  } else {
    subtotal = (await getCart({ guestToken: token })).subtotalPaise;
  }
  const res = await registerPrelaunch(
    { guestToken: token! },
    null,
    { fullName: 'Analytics Person', pincode: opts.pincode ?? '382481', locality: 'Gota', idToken: 'x'.repeat(30), expectedSubtotalPaise: subtotal, attribution: opts.attribution },
    { verifyPhone: async () => ({ phoneNumber: phone }) },
    { analyticsConsent: true } // attribution is only kept with analytics consent
  );
  return { ...res, guestToken: token! };
}

/** Move all submissions of a registration to `at` (test-only: the immutability trigger is lifted briefly). */
async function backdate(registrationId: string, at: Date) {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('ALTER TABLE "PrelaunchSubmission" DISABLE TRIGGER "PrelaunchSubmission_no_update"');
    await tx.prelaunchSubmission.updateMany({ where: { registrationId }, data: { submittedAt: at } });
    await tx.$executeRawUnsafe('ALTER TABLE "PrelaunchSubmission" ENABLE TRIGGER "PrelaunchSubmission_no_update"');
  });
  await prisma.prelaunchRegistration.update({ where: { id: registrationId }, data: { firstSubmittedAt: at, lastSubmittedAt: at } });
}

describe('pre-launch analytics: customers, submissions and demand', () => {
  it('handles an empty dataset', async () => {
    const r = await getPrelaunchAnalytics({});
    expect(r.kpis).toMatchObject({ uniqueCustomers: 0, submissions: 0, returningCustomers: 0, averageCartValuePaise: 0, unitsRequested: 0, pincodes: 0, rewardsActivated: 0 });
    expect(r.series).toHaveLength(30);
    expect(r.series.every((d) => d.customers === 0)).toBe(true);
    expect(r.products).toEqual([]);
    expect(r.target).toMatchObject({ current: 0, percent: 0, registrations: 100 });
    expect(r.campaigns).toEqual([]);
    expect(r.funnel.stages.find((s) => s.key === 'impressions')!.value).toBe(0);
  });

  it('counts unique customers once, submissions every time, returning customers, and demand from the latest list', async () => {
    const first = await submit('+919700000001', [[a.id, 2]]);
    // Same customer updates the list from the same cart: 2 × A → 5 × A + 1 × B.
    const line = (await getCart({ guestToken: first.guestToken })).lines[0];
    await setQuantity({ guestToken: first.guestToken }, line.id, { quantity: 5 });
    await addItem({ guestToken: first.guestToken }, { productId: b.id, quantity: 1 });
    await submit('+919700000001', [], { guestToken: first.guestToken });
    await submit('+919700000002', [[b.id, 3]], { pincode: '380015' });

    const r = await getPrelaunchAnalytics({});
    expect(r.kpis).toMatchObject({
      uniqueCustomers: 2,
      submissions: 3,
      returningCustomers: 1,
      newCustomers: 2,
      unitsRequested: 5 + 1 + 3, // latest lists only (not 2 + 5 + 1 + 3)
      distinctProducts: 2,
      pincodes: 2,
      averageCartValuePaise: Math.round((7500 + 7500) / 2),
      totalIntendedValuePaise: 15000,
    });
    const byProduct = Object.fromEntries(r.products.map((p) => [p.name, p]));
    expect(byProduct['Item PA-A']).toMatchObject({ customers: 1, units: 5, valuePaise: 5000 });
    expect(byProduct['Item PA-B']).toMatchObject({ customers: 2, units: 4, valuePaise: 10000 });
    expect(Object.fromEntries(r.categories.map((c) => [c.name, c.units]))).toMatchObject({ Kitchen: 5, Home: 4 });
    expect(r.pincodes.map((p) => [p.pincode, p.customers, p.isTarget])).toEqual(
      expect.arrayContaining([
        ['382481', 1, true],
        ['380015', 1, false],
      ])
    );
    expect(r.target).toMatchObject({ current: 1, percent: 1 });
    expect(r.series.at(-1)).toMatchObject({ customers: 2, submissions: 3 });
  });

  it('uses submission history for the range, not only the current list', async () => {
    const old = await submit('+919700000011', [[a.id, 4]]);
    await backdate(old.registrationId, new Date(Date.now() - 45 * 86_400_000)); // before the default 30-day range
    await submit('+919700000012', [[b.id, 1]]);
    const last30 = await getPrelaunchAnalytics({});
    expect(last30.kpis).toMatchObject({ uniqueCustomers: 1, submissions: 1, unitsRequested: 1 });
    const fromDay = new Date(Date.now() - 60 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    const toDay = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const all = await getPrelaunchAnalytics({ range: 'custom', from: fromDay, to: toDay });
    expect(all.kpis).toMatchObject({ uniqueCustomers: 2, unitsRequested: 5, newCustomers: 2 });
    // The target counts all time.
    expect(last30.target.current).toBe(2);
  });

  it('applies PIN, product and category filters', async () => {
    await submit('+919700000021', [[a.id, 1]]);
    await submit('+919700000022', [[b.id, 2]], { pincode: '380015' });
    expect((await getPrelaunchAnalytics({ pincode: '380015' })).kpis).toMatchObject({ uniqueCustomers: 1, unitsRequested: 2, pincodes: 1 });
    expect((await getPrelaunchAnalytics({ product: a.id })).kpis.uniqueCustomers).toBe(1);
    const kitchen = await prisma.category.findUniqueOrThrow({ where: { slug: 'kitchen' } });
    expect((await getPrelaunchAnalytics({ category: kitchen.id })).kpis).toMatchObject({ uniqueCustomers: 1, unitsRequested: 1 });
    // Bad filter values are ignored, never an error.
    expect((await getPrelaunchAnalytics({ pincode: 'abc', product: 'nope', range: 'weird' })).kpis.uniqueCustomers).toBe(2);
  });

  it('uses IST day boundaries', async () => {
    const x = await submit('+919700000031', [[a.id, 1]]);
    const y = await submit('+919700000032', [[a.id, 1]]);
    await backdate(x.registrationId, new Date('2026-11-10T18:29:59.000Z')); // 10 Nov 23:59:59 IST
    await backdate(y.registrationId, new Date('2026-11-10T18:30:00.000Z')); // 11 Nov 00:00:00 IST
    const day10 = await getPrelaunchAnalytics({ range: 'custom', from: '2026-11-10', to: '2026-11-10' });
    const day11 = await getPrelaunchAnalytics({ range: 'custom', from: '2026-11-11', to: '2026-11-11' });
    expect(day10.kpis.uniqueCustomers).toBe(1);
    expect(day11.kpis.uniqueCustomers).toBe(1);
    expect(day10.series).toEqual([{ day: '2026-11-10', customers: 1, submissions: 1 }]);
    expect(day11.series).toEqual([{ day: '2026-11-11', customers: 1, submissions: 1 }]);
  });

  it('keeps erased customers as anonymous demand and never returns personal data', async () => {
    const e = await submit('+919700000041', [[a.id, 3]]);
    await prisma.$transaction((tx) => anonymiseRegistration(tx, e.registrationId, 'customer_request'));
    await submit('+919700000042', [[b.id, 1]]);
    const r = await getPrelaunchAnalytics({});
    expect(r.kpis).toMatchObject({ uniqueCustomers: 2, unitsRequested: 4 });
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/9700000041|9700000042|Analytics Person/);
  });
});

describe('pre-launch analytics: attribution and spend', () => {
  it('reports first-touch UTM (incl. utm_content) by source and campaign, with missing attribution as (none)', async () => {
    const ig = { utmSource: 'Instagram', utmMedium: 'social', utmCampaign: 'gota-launch', utmContent: 'reel-1', landingPath: '/shop?utm_source=instagram', referrerHost: 'l.instagram.com' };
    const r1 = await submit('+919700000051', [[a.id, 1]], { attribution: ig });
    await submit('+919700000052', [[a.id, 2]], { attribution: { ...ig, utmContent: 'story-2' } });
    await submit('+919700000053', [[b.id, 1]]); // direct
    expect(await prisma.prelaunchRegistration.findUniqueOrThrow({ where: { id: r1.registrationId } })).toMatchObject({ utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'gota-launch', utmContent: 'reel-1', referrerHost: 'l.instagram.com' });

    const r = await getPrelaunchAnalytics({});
    expect(Object.fromEntries(r.sources.map((s) => [s.source, s.customers]))).toEqual({ instagram: 2, '(none)': 1 });
    expect(r.campaigns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'instagram', campaign: 'gota-launch', customers: 2, submissions: 2, costPerCustomerPaise: null }),
        expect.objectContaining({ source: '(none)', campaign: '(none)', customers: 1 }),
      ])
    );
    expect(r.referrers[0]).toMatchObject({ label: 'l.instagram.com', customers: 2 });
    expect((await getPrelaunchAnalytics({ source: 'instagram' })).kpis.uniqueCustomers).toBe(2);
    expect((await getPrelaunchAnalytics({ source: '(none)' })).kpis.uniqueCustomers).toBe(1);
    expect((await getPrelaunchAnalytics({ campaign: 'gota-launch' })).kpis.uniqueCustomers).toBe(2);

    // Spend: ₹600 over 3 days inside the range → ₹300 per unique customer; amounts are never revenue.
    const { ctx } = await adminSession('pamarketing', ['MARKETING_MANAGER']);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    await createMarketingSpend(ctx, { utmSource: 'Instagram', utmCampaign: 'gota-launch', amountPaise: 60000, startDate: twoDaysAgo, endDate: today });
    const withSpend = await getPrelaunchAnalytics({});
    expect(withSpend.campaigns.find((c) => c.source === 'instagram')).toMatchObject({ spendPaise: 60000, costPerCustomerPaise: 30000 });
    // A one-day range only gets that day's share (pro-rated).
    const todayOnly = await getPrelaunchAnalytics({ range: 'today' });
    expect(todayOnly.spend[0].inRangePaise).toBe(20000);
    expect(await prisma.adminAuditLog.count({ where: { entityType: 'MarketingSpend' } })).toBe(1);
  });

  it('validates spend input', async () => {
    const { ctx } = await adminSession('pamarketing2', ['MARKETING_MANAGER']);
    await expect(createMarketingSpend(ctx, { utmSource: '', amountPaise: 100, startDate: '2026-11-01', endDate: '2026-11-02' })).rejects.toThrow();
    await expect(createMarketingSpend(ctx, { utmSource: 'instagram', amountPaise: 0, startDate: '2026-11-01', endDate: '2026-11-02' })).rejects.toThrow();
    await expect(createMarketingSpend(ctx, { utmSource: 'instagram', amountPaise: 1000, startDate: '2026-11-05', endDate: '2026-11-02' })).rejects.toThrow();
    expect(await prisma.marketingSpend.count()).toBe(0);
  });
});

describe('pre-launch analytics: funnel and rewards', () => {
  it('without analytics consent: counts add events, form opens per cart/day and submitted carts; no conversion %', async () => {
    await prisma.analyticsEvent.createMany({
      data: ['v1', 'v1', 'v2'].map((v) => ({ id: randomUUID(), name: 'PRODUCT_VIEWED' as const, category: 'BEHAVIORAL' as const, source: 'CLIENT' as const, occurredAt: new Date(), visitorId: v, productId: a.id })),
    });
    // Cart 1: adds, opens the form twice (same day → one event), submits.
    const r1 = await addItem(null, { productId: a.id, quantity: 1 });
    const t1 = r1.newGuestToken!;
    await trackPrelaunchStarted({ guestToken: t1 });
    await trackPrelaunchStarted({ guestToken: t1 });
    await submit('+919700000061', [], { guestToken: t1 });
    // Cart 2: adds only.
    await addItem(null, { productId: b.id, quantity: 1 });
    await settleAnalytics();
    expect(await prisma.analyticsEvent.count({ where: { name: 'PRELAUNCH_STARTED' } })).toBe(1);
    expect(await prisma.analyticsEvent.count({ where: { name: 'PRELAUNCH_STARTED', cartId: { not: null } } })).toBe(0); // no consent → no cart id
    expect((await prisma.prelaunchSubmission.findFirstOrThrow()).cartId).not.toBeNull();

    const f = (await getPrelaunchAnalytics({})).funnel;
    expect(Object.fromEntries(f.stages.map((s) => [s.key, s.value]))).toMatchObject({ impressions: 0, views: 2, added: 2, opened: 1, submitted: 1, registrations: 1 });
    expect(Object.fromEntries(f.conversions.map((x) => [`${x.from}>${x.to}`, x.percent]))).toEqual({ 'impressions>views': null, 'views>added': null, 'added>opened': null, 'opened>submitted': null });
  });

  it('with consented (identifiable) carts: conversion % between carts that added, opened and submitted', async () => {
    const r1 = await addItem(null, { productId: a.id, quantity: 1 });
    const t1 = r1.newGuestToken!;
    await submit('+919700000062', [], { guestToken: t1 });
    await settleAnalytics();
    const cart1 = (await prisma.prelaunchSubmission.findFirstOrThrow()).cartId!;
    const ev = (name: 'CART_ITEM_ADDED' | 'PRELAUNCH_STARTED', cartId: string) => ({ id: randomUUID(), name, category: 'OPERATIONAL' as const, source: 'SERVER' as const, occurredAt: new Date(), cartId });
    // As recorded for visitors who allowed analytics: cart 1 adds twice and opens the form; cart 2 only adds.
    await prisma.analyticsEvent.createMany({ data: [ev('CART_ITEM_ADDED', cart1), ev('CART_ITEM_ADDED', cart1), ev('CART_ITEM_ADDED', randomUUID()), ev('PRELAUNCH_STARTED', cart1)] });
    const f = (await getPrelaunchAnalytics({})).funnel;
    expect(Object.fromEntries(f.conversions.map((x) => [`${x.from}>${x.to}`, x.percent]))).toEqual({ 'impressions>views': null, 'views>added': null, 'added>opened': 50, 'opened>submitted': 100 });
  });

  it('source/campaign filter options include values seen only in analytics sessions, without duplicates', async () => {
    await submit('+919700000063', [[a.id, 1]], { attribution: { utmSource: 'instagram', utmCampaign: 'gota-launch' } });
    await submit('+919700000064', [[a.id, 1]]); // direct
    const sess = (id: string, utmSource: string | null, utmCampaign: string | null) => ({ id, visitorId: `v-${id}`, utmSource, utmCampaign });
    await prisma.analyticsSession.createMany({ data: [sess('s-wa', 'whatsapp', 'diwali'), sess('s-ig', 'instagram', 'gota-launch'), sess('s-none', null, null)] });
    const ev = (sessionId: string) => ({ id: randomUUID(), name: 'PRODUCT_VIEWED' as const, category: 'BEHAVIORAL' as const, source: 'CLIENT' as const, occurredAt: new Date(), visitorId: `v-${sessionId}`, sessionId, productId: a.id });
    await prisma.analyticsEvent.createMany({ data: [ev('s-wa'), ev('s-wa'), ev('s-ig'), ev('s-none')] });

    const { getPrelaunchFilterOptions } = await import('../src/prelaunch-analytics');
    const o = await getPrelaunchFilterOptions();
    expect([...o.sources].sort()).toEqual(['(none)', 'instagram', 'whatsapp']);
    expect([...o.campaigns].sort()).toEqual(['(none)', 'diwali', 'gota-launch']);

    // A session-only source: no registrations match, the funnel shows only that source's events.
    const wa = await getPrelaunchAnalytics({ source: 'whatsapp' });
    expect(wa.kpis.uniqueCustomers).toBe(0);
    expect(wa.funnel.stages.find((s) => s.key === 'views')?.value).toBe(1); // distinct viewers, not events
    const diwali = await getPrelaunchAnalytics({ campaign: 'diwali' });
    expect(diwali.kpis.uniqueCustomers).toBe(0);
    expect(diwali.funnel.stages.find((s) => s.key === 'views')?.value).toBe(1);
    // Unfiltered totals are unchanged by the extra options.
    const all = await getPrelaunchAnalytics({});
    expect(all.kpis.uniqueCustomers).toBe(2);
    expect(all.funnel.stages.find((s) => s.key === 'views')?.value).toBe(3);
    expect((await getPrelaunchAnalytics({ source: 'instagram' })).kpis.uniqueCustomers).toBe(1);
  });

  it('never records the form-opened signal outside pre-launch mode or for an empty cart', async () => {
    expect(await trackPrelaunchStarted(null)).toEqual({ tracked: false });
    const r = await addItem(null, { productId: a.id, quantity: 1 });
    await prisma.storeSettings.update({ where: { id: 'default' }, data: { prelaunchMode: false } });
    expect(await trackPrelaunchStarted({ guestToken: r.newGuestToken! })).toEqual({ tracked: false });
  });

  it('breaks rewards down by status without counting money', async () => {
    const { product: extra } = await makeSellable({ sku: 'PA-REWARD-EXTRA' });
    const basket: [string, number][] = [[a.id, 1], [b.id, 1], [extra.id, 1]];
    const x = await submit('+919700000071', basket, { pincode: '380015' });
    const y = await submit('+919700000072', basket, { pincode: '380015' });
    await submit('+919700000073', basket, { pincode: '380015' });
    const { ctx } = await adminSession('parewards', ['MARKETING_MANAGER']);
    const rx = await prisma.prelaunchReward.findUniqueOrThrow({ where: { registrationId: x.registrationId } });
    const ry = await prisma.prelaunchReward.findUniqueOrThrow({ where: { registrationId: y.registrationId } });
    await activateRewards(ctx, { scope: { mode: 'reward', rewardId: rx.id } });
    await cancelRewardAdmin(ctx, ry.id, { reason: 'duplicate household' });
    const r = await getPrelaunchAnalytics({});
    expect(r.rewards).toMatchObject({ reserved: 1, activated: 1, heldByOrders: 0, redeemed: 0, expired: 0, cancelled: 1, activatedInRange: 1 });
    expect(r.kpis.rewardsActivated).toBe(1);
    expect(Object.keys(r.rewards).some((k) => /paise|revenue|amount/i.test(k))).toBe(false);
  });
});

describe('pre-launch analytics: permissions', () => {
  it('needs analytics.view to read and prelaunch.analytics.manage to add spend', async () => {
    const view = await import(`${ADMIN}/analytics/prelaunch/route`);
    const spend = await import(`${ADMIN}/analytics/prelaunch/spend/route`);
    const content = await adminSession('pacontent', ['CONTENT_MANAGER']);
    const marketing = await adminSession('pamkt', ['MARKETING_MANAGER']);
    const orders = await adminSession('paorders', ['ORDER_MANAGER']);
    const body = { utmSource: 'instagram', utmCampaign: 'gota-launch', amountPaise: 50000, startDate: '2026-11-01', endDate: '2026-11-30' };
    expect((await view.GET(adminRequest('/api/admin/analytics/prelaunch', { token: content.token }), ctxParams())).status).toBe(403);
    expect((await view.GET(adminRequest('/api/admin/analytics/prelaunch', { token: marketing.token }), ctxParams())).status).toBe(200);
    expect((await spend.POST(adminRequest('/api/admin/analytics/prelaunch/spend', { method: 'POST', token: orders.token, body }), ctxParams())).status).toBe(403);
    expect((await spend.POST(adminRequest('/api/admin/analytics/prelaunch/spend', { method: 'POST', token: marketing.token, body }), ctxParams())).status).toBe(200);
  });
});
