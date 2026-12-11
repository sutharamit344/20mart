import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@20mart/database';
import { createInquiry, listCustomerInquiries } from '../src/inquiries';
import { adminRequest, adminSession, createCustomer, ctxParams, customerRequest, makeSellable, resetDb } from './helpers';

const STORE = '../../../apps/20mart/src/app/api/inquiries/route';
const ADMIN = '../../../apps/20martadmin/src/app/api/admin/inquiries';

beforeEach(resetDb);

const valid = { name: 'Asha Patel', email: 'Asha@Example.com', phone: '+91 98765 43210', subject: 'Returns & Refunds', message: 'My order arrived with a broken lid.' };

const verifiedCustomer = async (label = 'inquiry', phone = '+919876543210') => {
  const customer = await createCustomer(label);
  await prisma.user.update({ where: { id: customer.user.id }, data: { phoneNumber: phone, phoneVerifiedAt: new Date() } });
  return customer;
};

describe('contact inquiries', () => {
  it('refuses guests and logged-in customers without a verified number without creating a ticket', async () => {
    const { POST } = await import(STORE);
    const guest = await POST(customerRequest('/api/inquiries', { method: 'POST', body: valid }));
    expect(guest.status).toBe(401);
    const signedIn = await createCustomer();
    await prisma.user.update({ where: { id: signedIn.user.id }, data: { phoneNumber: '+919876543210' } });
    const unverified = await POST(customerRequest('/api/inquiries', { method: 'POST', token: signedIn.token, body: valid }));
    expect(unverified.status).toBe(403);
    expect((await unverified.json()).code).toBe('INQUIRY_PHONE_NOT_VERIFIED');
    expect(await prisma.contactInquiry.count()).toBe(0);
  });
  it('saves quote details separately and allows an empty customer message', async () => {
    const { POST } = await import(STORE);
    const { product } = await makeSellable({ sku: 'QUOTE-TEST', name: '500 ml Test Bottle' });
    await prisma.product.update({ where: { id: product.id }, data: { bulkQuoteFromQty: 11 } });
    const quote = { productId: product.id, quantity: 11, pincode: "382481", productName: "Untrusted display name" };
    const { token } = await verifiedCustomer();
    const req = (body: unknown) => customerRequest('/api/inquiries', { method: 'POST', body, token });
    const res = await POST(req({ ...valid, message: '', quote }));
    expect(res.status).toBe(201);
    const row = await prisma.contactInquiry.findFirstOrThrow();
    expect(row).toMatchObject({ message: "", quoteProductId: product.id, quoteProductName: product.name, quoteProductSku: "QUOTE-TEST", quoteQuantity: 11, quotePincode: "382481" });
    expect((await POST(req({ ...valid, message: '', quote: { ...quote, quantity: 10 } }))).status).toBe(400);
    expect(await prisma.contactInquiry.count()).toBe(1);
  });
  it('stores a validated message with a server-issued ticket and server-chosen priority', async () => {
    const { POST } = await import(STORE);
    const { token, user } = await verifiedCustomer();
    const res = await POST(customerRequest('/api/inquiries', { method: 'POST', token, body: { ...valid, phone: '9000000000', priority: 'LOW', status: 'RESOLVED' } }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.inquiry.ticketNumber).toMatch(/^INQ-[0-9A-Z]{6}$/);
    expect(Object.keys(body.inquiry)).toEqual(['ticketNumber']); // nothing else echoed back
    const row = await prisma.contactInquiry.findUniqueOrThrow({ where: { ticketNumber: body.inquiry.ticketNumber } });
    expect(row).toMatchObject({ email: 'asha@example.com', phone: '9876543210', status: 'NEW', priority: 'HIGH', userId: user.id });
    const bad = await POST(customerRequest('/api/inquiries', { method: 'POST', token, body: { name: 'A', email: 'nope', message: 'hi' } }));
    expect(bad.status).toBe(400);
    expect(await prisma.contactInquiry.count()).toBe(1);
  });

  it('shows account history only for the signed-in owner, without claiming guest requests by email', async () => {
    const { POST } = await import(STORE);
    const a = await verifiedCustomer('inquiry-a');
    const b = await verifiedCustomer('inquiry-b', '+919876543211');
    const send = (token?: string) => POST(customerRequest('/api/inquiries', { method: 'POST', token, body: valid }));
    const own = (await (await send(a.token)).json()).inquiry.ticketNumber;
    await send(b.token);
    await createInquiry(valid); // a historical guest inquiry is not added to account history
    await prisma.contactInquiry.update({ where: { ticketNumber: own }, data: { adminNotes: 'Private note', quoteProductName: '500 ml Test Bottle', quoteQuantity: 11, quotePincode: '382481' } });
    const history = await listCustomerInquiries(a.user.id);
    expect(history.total).toBe(1);
    expect(history.items[0]).toMatchObject({ ticketNumber: own, subject: valid.subject, status: 'NEW', message: valid.message, quoteProductName: '500 ml Test Bottle', quoteQuantity: 11, quotePincode: '382481' });
    expect(Object.keys(history.items[0]!).sort()).toEqual(['createdAt', 'message', 'quotePincode', 'quoteProductName', 'quoteQuantity', 'status', 'subject', 'ticketNumber']);
    expect((await listCustomerInquiries(b.user.id)).items[0]!.ticketNumber).not.toBe(own);
  });

  it('links signed-in customers and exposes no public read endpoint', async () => {
    const mod = await import(STORE);
    expect('GET' in mod).toBe(false);
    const c = await verifiedCustomer();
    await mod.POST(customerRequest('/api/inquiries', { method: 'POST', token: c.token, body: valid }));
    expect((await prisma.contactInquiry.findFirstOrThrow()).userId).toBe(c.user.id);
  });

  it('admin access requires inquiries permissions; customers and other staff are refused', async () => {
    const { POST } = await import(STORE);
    const { token } = await verifiedCustomer();
    await POST(customerRequest('/api/inquiries', { method: 'POST', token, body: valid }));
    const id = (await prisma.contactInquiry.findFirstOrThrow()).id;
    const list = await import(`${ADMIN}/route`);
    const one = await import(`${ADMIN}/[id]/route`);
    const c = await createCustomer();
    expect((await list.GET(adminRequest('/api/admin/inquiries', { token: c.token }))).status).toBe(401);
    const inv = await adminSession('invmgr', ['INVENTORY_MANAGER']);
    expect((await list.GET(adminRequest('/api/admin/inquiries', { token: inv.token }))).status).toBe(403);
    const om = await adminSession('ordermgr', ['ORDER_MANAGER']);
    const listed = await (await list.GET(adminRequest('/api/admin/inquiries', { token: om.token }))).json();
    expect(listed.total).toBe(1);
    expect(listed.newCount).toBe(1);
    const upd = await one.PATCH(adminRequest('/x', { method: 'PATCH', token: om.token, body: { status: 'RESOLVED', adminNotes: 'Replacement sent' } }), ctxParams({ id }));
    expect(upd.status).toBe(200);
    expect(await prisma.contactInquiry.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'RESOLVED', adminNotes: 'Replacement sent' });
    expect(await prisma.adminAuditLog.count({ where: { entityId: id } })).toBe(1);
  });
});
