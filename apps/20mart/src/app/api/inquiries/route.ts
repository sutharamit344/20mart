import { after, NextResponse, type NextRequest } from 'next/server';
import { createInquiry, customerSessionCookie, dispatchEmail, getCustomerBySessionToken, queueInquiryConfirmation, rateLimit, toAppError } from '@20mart/server';
import { clientMeta } from '@20mart/server/next';

// NOTE: there is intentionally no GET handler. Inquiries contain customer PII and are
// only readable in the authenticated admin app (permission inquiries.view).

/** Contact form submission → ContactInquiry row in PostgreSQL. */
export async function POST(req: NextRequest) {
  const ip = clientMeta(req).ipAddress ?? 'unknown';
  if (!(await rateLimit(`inquiry:${ip}`, 5, 10 * 60 * 1000)).ok) {
    return NextResponse.json({ error: 'Too many messages. Please try again later.' }, { status: 429 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const customer = await getCustomerBySessionToken(req.cookies.get(customerSessionCookie().name)?.value);
    if (!customer) return NextResponse.json({ code: 'INQUIRY_SIGN_IN_REQUIRED', error: 'Sign in with your mobile number to submit an inquiry.' }, { status: 401 });
    if (!customer.phoneNumber || !/^\+91[6-9]\d{9}$/.test(customer.phoneNumber)) {
      return NextResponse.json({ code: 'INQUIRY_PHONE_NOT_VERIFIED', error: 'Verify your mobile number before submitting an inquiry.' }, { status: 403 });
    }
    const inquiry = await createInquiry({ ...body, phone: customer.phoneNumber }, customer.id);
    const receiptId = await queueInquiryConfirmation(inquiry);
    if (receiptId) {
      try {
        // Attempt as soon as the response flushes; the durable queue and cron cover interruptions.
        after(async () => { await dispatchEmail(receiptId).catch(() => undefined); });
      } catch {
        // Outside Next request handling (e.g. direct route tests), leave the receipt for the cron.
      }
    }
    const receiptQueued = receiptId !== null;
    // Only the non-sensitive ticket reference is echoed back.
    return NextResponse.json({ success: true, inquiry: { ticketNumber: inquiry.ticketNumber }, canViewInquiries: true, receiptQueued }, { status: 201 });
  } catch (err) {
    const e = toAppError(err);
    return NextResponse.json({ error: e.code === 'VALIDATION_ERROR' ? 'Check your name, email and inquiry details before submitting.' : e.message }, { status: e.status });
  }
}
