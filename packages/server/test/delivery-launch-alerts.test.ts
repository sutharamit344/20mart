import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@20mart/database';
import { setEmailProviderForTests } from '../src/email/provider';
import { dispatchEmail } from '../src/notifications';
import { adminRequest, adminSession, coverPincode, ctxParams, customerRequest, resetDb, setupDelivery, testWarehouse } from './helpers';

const PATH = '/api/admin/delivery/interest/launch';
const PIN = '307029';
const other = '382481';
const SIGNUP = '/api/delivery/interest';
const routes = () => import('../../../apps/20martadmin/src/app/api/admin/delivery/interest/launch/route');
const submit = async (pincode: string, email: string) => {
  const { POST } = await import('../../../apps/20mart/src/app/api/delivery/interest/route');
  const res = await POST(customerRequest(SIGNUP, { method: 'POST', body: { pincode, email } }), ctxParams({}));
  expect(res.status).toBe(200);
};
const ctx = ctxParams({});

beforeEach(async () => { await resetDb(); });
afterEach(() => setEmailProviderForTests(null));

describe('delivery launch emails', () => {
  it('saves user requests, blocks early email, previews the exact PIN batch and delivers only once through a mock provider', async () => {
    await setupDelivery({ prelaunchMode: true });
    const send = vi.fn(async () => ({ id: 'mock-launch-accepted' }));
    setEmailProviderForTests({ name: 'MOCK', send });
    const admin = await adminSession('deliveryqa', ['SUPER_ADMIN']);
    const { GET, POST } = await routes();
    const preview = async () => {
      const res = await GET(adminRequest(`${PATH}?pincode=${PIN}`, { token: admin.token }), ctx);
      expect(res.status).toBe(200);
      return res.json() as Promise<{ count: number; blocked: string | null; confirmation: string; copy: { subject: string } }>;
    };
    const queue = (confirmation: string, auth = admin.token) =>
      POST(adminRequest(PATH, { method: 'POST', token: auth, body: { pincode: PIN, confirmation } }), ctx);

    await submit(PIN, 'launch-qa@example.invalid');
    await submit(PIN, 'LAUNCH-QA@example.invalid');
    await submit(other, 'other@example.invalid');
    expect(await prisma.deliveryInterest.count()).toBe(2);
    expect(await prisma.emailMessage.count()).toBe(0);
    expect((await GET(adminRequest(`${PATH}?pincode=${PIN}`), ctx)).status).toBe(401);
    const restricted = await adminSession('deliveryreadonly', ['CONTENT_MANAGER']);
    expect((await GET(adminRequest(`${PATH}?pincode=${PIN}`, { token: restricted.token }), ctx)).status).toBe(403);
    expect((await queue('0'.repeat(64), restricted.token)).status).toBe(403);

    const early = await preview();
    expect(early).toMatchObject({ count: 1, blocked: expect.stringMatching(/pre-launch/) });
    expect((await queue(early.confirmation)).status).toBe(409);
    await setupDelivery({ prelaunchMode: false });
    expect((await preview()).blocked).toMatch(/not available/);
    await coverPincode(PIN, (await testWarehouse()).id);
    const ready = await preview();
    expect(ready).toMatchObject({ count: 1, blocked: null, copy: { subject: expect.stringContaining(PIN) } });
    expect(JSON.stringify(ready)).not.toContain('@example.invalid');
    expect((await queue('0'.repeat(64))).status).toBe(409);
    const queued = await queue(ready.confirmation);
    expect(queued.status).toBe(200);
    expect(await queued.json()).toMatchObject({ queued: 1, pincode: PIN });
    expect(send).not.toHaveBeenCalled();

    const message = await prisma.emailMessage.findFirstOrThrow();
    expect(message).toMatchObject({ toEmail: 'launch-qa@example.invalid', status: 'QUEUED' });
    expect(message.html).toContain('Shop 20Mart');
    expect(message.html).toContain('one-time update');
    expect((await queue(ready.confirmation)).status).toBe(409);
    expect((await preview()).count).toBe(0);
    expect(await prisma.emailMessage.count()).toBe(1);
    expect(await dispatchEmail(message.id)).toBe('SENT');
    await dispatchEmail(message.id);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: message.id, to: 'launch-qa@example.invalid' }));
  });
});
