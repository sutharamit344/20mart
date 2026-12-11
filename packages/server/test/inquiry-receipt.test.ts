import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@20mart/database';
import { dispatchEmail, queueInquiryConfirmation, setEmailProviderForTests } from '../src/index';
import { createCustomer, customerRequest, makeSellable, resetDb } from './helpers';

const STORE = '../../../apps/20mart/src/app/api/inquiries/route';
const valid = { name: 'Receipt Test', email: 'Receipt@Example.com', phone: '+91 98765 43210', subject: 'Other', message: 'Please quote for this product: <script>alert(1)</script>' };

beforeEach(resetDb);
afterEach(() => setEmailProviderForTests(null));

describe('inquiry receipt', () => {
  it('queues one detailed verified-account receipt and sends only through the outbox with an idempotency key', async () => {
    const send = vi.fn(async () => ({ id: 'fake-provider-message-id' }));
    setEmailProviderForTests({ name: 'RESEND', send });
    const { POST } = await import(STORE);
    const { product } = await makeSellable({ sku: 'RECEIPT-BOTTLE', name: 'Receipt & Sample Bottle' });
    await prisma.product.update({ where: { id: product.id }, data: { bulkQuoteFromQty: 11 } });
    const customer = await createCustomer();
    await prisma.user.update({ where: { id: customer.user.id }, data: { phoneNumber: '+919876543210', phoneVerifiedAt: new Date(), emailVerified: new Date() } });
    const quote = { productId: product.id, quantity: 11, pincode: '382481' };
    const res = await POST(customerRequest('/api/inquiries', { method: 'POST', token: customer.token, body: { ...valid, quote } }));
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data).toMatchObject({ receiptQueued: true, canViewInquiries: true });
    const inquiry = await prisma.contactInquiry.findUniqueOrThrow({ where: { ticketNumber: data.inquiry.ticketNumber } });
    const queued = await prisma.emailMessage.findFirstOrThrow();
    expect(queued).toMatchObject({ userId: customer.user.id, status: 'QUEUED', toEmail: customer.user.email, type: 'INQUIRY_CONFIRMATION' });
    expect(queued.html).toContain(inquiry.ticketNumber);
    for (const detail of ['Partnership &amp; Bulk Procurement', 'Receipt &amp; Sample Bottle', 'Quantity', '>11<', '382481', '&lt;script&gt;', '/contact']) {
      expect(queued.html).toContain(detail);
    }
    expect(queued.html).not.toContain('<script>');
    for (const detail of [inquiry.name, inquiry.email, inquiry.phone!]) {
      expect(queued.html).not.toContain(detail);
    }
    expect(await queueInquiryConfirmation(inquiry)).toBe(queued.id);
    expect(await prisma.emailMessage.count()).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect(await dispatchEmail(queued.id)).toBe('SENT');
    expect(await dispatchEmail(queued.id)).toBe('SENT');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: queued.toEmail, idempotencyKey: queued.id }));
  });

  it('sends signed-in receipts only to the verified account address', async () => {
    const customer = await createCustomer();
    await prisma.user.update({ where: { id: customer.user.id }, data: { phoneNumber: '+919876543210', phoneVerifiedAt: new Date(), emailVerified: new Date() } });
    const send = vi.fn(async () => ({ id: 'fake-account-provider-id' }));
    setEmailProviderForTests({ name: 'RESEND', send });
    const { POST } = await import(STORE);
    const res = await POST(customerRequest('/api/inquiries', { method: 'POST', token: customer.token, body: valid }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ receiptQueued: true, canViewInquiries: true });
    const queued = await prisma.emailMessage.findFirstOrThrow();
    expect(queued.toEmail).toBe(customer.user.email);
    expect(queued.toEmail).not.toBe(valid.email.toLowerCase());
    expect(queued.userId).toBe(customer.user.id);
    expect(queued.html).toContain('/account/inquiries');
    expect(await dispatchEmail(queued.id)).toBe('SENT');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: customer.user.email }));
  });

  it('never falls back to the form address for an unverified account', async () => {
    const customer = await createCustomer();
    await prisma.user.update({ where: { id: customer.user.id }, data: { phoneNumber: '+919876543210', phoneVerifiedAt: new Date() } });
    const send = vi.fn(async () => ({ id: 'must-not-send' }));
    setEmailProviderForTests({ name: 'RESEND', send });
    const { POST } = await import(STORE);
    const res = await POST(customerRequest('/api/inquiries', { method: 'POST', token: customer.token, body: valid }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ receiptQueued: false, canViewInquiries: true });
    expect(await prisma.emailMessage.count({ where: { type: 'INQUIRY_CONFIRMATION' } })).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});
