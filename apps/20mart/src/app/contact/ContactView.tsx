'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Breadcrumb, Button } from '@20mart/ui';
import { storeApi, useStore } from '../../lib/store';
import { useLocation } from '../../lib/location';
import { PhoneSignIn } from '../../components/PhoneSignIn';
import { phoneSignInEnabled } from '../../lib/phoneAuth';
import { BULK_MAX_QTY, type SavedAddress } from '@20mart/shared';
import {
  Send,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Truck,
  Check,
  RefreshCw,
} from 'lucide-react';

export default function ContactView({ verifiedPhone, returnTo }: { verifiedPhone: string | null; returnTo: string }) {
  const { showToast, user, authStatus } = useStore();
  const { pincode, openPicker } = useLocation();
  const [quote, setQuote] = useState<{ productId: string; variantId?: string; product: string; quantity: number } | null>(null);
  const [contactDraft, setContactDraft] = useState<Partial<Record<'name' | 'email', string>>>({});
  const name = contactDraft.name ?? user?.name ?? "";
  const email = contactDraft.email ?? user?.email ?? "";
  const phone = verifiedPhone ?? "";
  const [savedLocation, setSavedLocation] = useState<{ userId: string; pincode: string } | null>(null);
  const deliveryPin = pincode ?? (savedLocation?.userId === user?.id ? savedLocation?.pincode ?? null : null);
  const [subject, setSubject] = useState('Order & Delivery Inquiry');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedTicket, setSubmittedTicket] = useState<{
    ticketNumber: string;
    name: string;
    subject: string;
    receiptQueued: boolean;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const product = params.get('bulkProduct')?.trim().slice(0, 230);
    const quantity = Number(params.get('bulkQty'));
    const productId = params.get('bulkProductId');
    const variantId = params.get('bulkVariantId') || undefined;
    if (productId && product && Number.isSafeInteger(quantity) && quantity >= 2 && quantity <= BULK_MAX_QTY) {
      setSubject('Partnership & Bulk Procurement');
      setQuote({ productId, variantId, product, quantity });
    }
  }, []);

  useEffect(() => {
    if (!quote || authStatus !== 'authenticated' || !user?.id || pincode) return;
    let aborted = false;
    const userId = user.id;
    void storeApi<{ items: SavedAddress[] }>('/api/account/addresses').then(({ items }) => {
      const pin = items.find((a) => a.isDefault)?.pincode;
      if (!aborted && pin) setSavedLocation({ userId, pincode: pin });
    }).catch(() => undefined);
    return () => { aborted = true; };
  }, [quote, authStatus, user?.id, pincode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedPhone) return;
    if (!name.trim() || !email.trim() || (!quote && message.trim().length < 10)) {
      showToast('Please fill all required fields');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await fetch('/api/inquiries', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          subject,
          message: message.trim(),
          ...(quote ? { quote: { productId: quote.productId, variantId: quote.variantId, quantity: quote.quantity, pincode: deliveryPin ?? undefined } } : {}),
        }),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && data?.inquiry?.ticketNumber) {
        // Only a ticket number issued by the server is ever shown.
        const ticketNum: string = data.inquiry.ticketNumber;
        setSubmittedTicket({ ticketNumber: ticketNum, name: name.trim(), subject, receiptQueued: data.receiptQueued === true });
        showToast(`Inquiry #${ticketNum} submitted successfully!`);
      } else if (res.status === 401) {
        window.location.assign('/auth?returnTo=' + encodeURIComponent(returnTo));
      } else if (data?.code === 'INQUIRY_PHONE_NOT_VERIFIED') {
        window.location.reload();
      } else {
        showToast(data?.error ?? 'Your message could not be sent. Please check the form and try again.');
      }
    } catch {
      showToast('Network error — your message was not sent. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setContactDraft({});
    setSubject(quote ? 'Partnership & Bulk Procurement' : 'Order & Delivery Inquiry');
    setMessage('');
    setSubmittedTicket(null);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-2.5 pb-8 sm:pt-3.5 space-y-4 sm:space-y-5">
      {/* Breadcrumb */}
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Contact Us' },
        ]}
        className="mb-1.5 sm:mb-2"
      />

      {/* Header Banner - Compact & Minimal */}
      <div className="text-center space-y-1.5 max-w-xl mx-auto pb-2">
        <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-success-soft text-brand-green text-2xs font-bold border border-success-line">
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Customer Care & Helpdesk</span>
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-ink tracking-tight">
          How Can We Help You Today?
        </h1>
        <p className="text-xs text-ink-500">
          Have a question about an order, delivery timing, or product? Submit your inquiry below and our team will get back to you promptly.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 lg:gap-8 items-start">
        {/* Contact Form Container */}
        <div className="section-card md:col-span-7 sm:p-6">
          <h2 className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-sm font-bold text-ink sm:text-base">
            <span>Send Customer Support a Message</span>
            {verifiedPhone && <span className="text-2xs font-semibold text-ink-400">* Required fields</span>}
          </h2>

          {!verifiedPhone ? (
            <section className="space-y-3" aria-labelledby="inquiry-verify-title">
              <h3 id="inquiry-verify-title" className="font-bold text-ink">Verify your mobile number</h3>
              <p className="text-xs text-ink-500">We will use your verified number to follow up about this inquiry.</p>
              {phoneSignInEnabled ? <PhoneSignIn mode="link" returnTo={returnTo} /> : <p role="alert" className="text-xs text-danger">Mobile verification is temporarily unavailable. Please try again later.</p>}
            </section>
          ) : submittedTicket ? (
            <div className="rounded-xl bg-success-soft p-4 sm:p-6 text-center space-y-3.5 animate-in fade-in duration-200">
              <div className="w-12 h-12 rounded-full bg-success text-white flex items-center justify-center mx-auto shadow-sm">
                <Check className="w-6 h-6 stroke-[3]" />
              </div>

              <div>
                <span className="text-2xs font-bold uppercase tracking-wider text-success">
                  Inquiry Logged
                </span>
                <h3 className="text-lg font-bold text-success mt-0.5">
                  Ticket #{submittedTicket.ticketNumber}
                </h3>
                <p className="text-xs text-success/90 mt-1 max-w-md mx-auto leading-relaxed">
                  Thank you, <strong>{submittedTicket.name}</strong>. Your message regarding{' '}
                  <em>"{submittedTicket.subject}"</em> has been received by our support team.
                </p>
              </div>

              <div className="mx-auto max-w-sm space-y-1 divide-y divide-success-line/40 text-left text-xs">
                                  <div className="pt-1 text-center">
                    <Link href="/account/inquiries" className="font-bold text-brand-green underline">View My Inquiries</Link>
                  </div>
                {submittedTicket.receiptQueued ? (
                  <div className="pt-1 text-center text-ink-500">
                    Confirmation email queued for your verified account email.
                  </div>
                ) : (
                  <p className="pt-1 text-center text-ink-500">Email confirmation is unavailable. You can find your ticket in My Inquiries.</p>
                )}
                <div className="flex items-center justify-between gap-2 pt-1 text-ink-500 text-2xs">
                  <span>Target response time:</span>
                  <span className="font-bold text-success">Within 24 Hours</span>
                </div>
              </div>

              <div className="pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleReset}
                  className="rounded-xl font-bold bg-surface"
                >
                  Submit Another Inquiry
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              {quote && (
                <section className="rounded-xl border border-line bg-surface-muted p-3" aria-labelledby="bulk-quote-title">
                  <h3 id="bulk-quote-title" className="mb-2 text-sm font-bold text-ink">Bulk quote details</h3>
                  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <div className="col-span-2 sm:col-span-1"><dt className="text-ink-500">Product</dt><dd className="font-semibold break-words">{quote.product}</dd></div>
                    <div><dt className="text-ink-500">Quantity</dt><dd className="font-semibold">{quote.quantity} pieces</dd></div>
                    <div><dt className="text-ink-500">Delivery PIN</dt><dd className="font-semibold">{deliveryPin ?? 'Not selected'}</dd></div>
                  </dl>
                  {!deliveryPin && <button type="button" onClick={openPicker} className="mt-2 font-semibold text-brand-orange-700 underline">Choose delivery location</button>}
                </section>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-ink-700 mb-1">Your Full Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setContactDraft({ ...contactDraft, name: e.target.value })}
                    autoComplete="name"
                    placeholder="e.g. Amit Kumar"
                    className="w-full rounded-xl border border-line px-3 py-2.5 text-sm focus:border-brand-orange focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-ink-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setContactDraft({ ...contactDraft, email: e.target.value })}
                    autoComplete="email"
                    placeholder="amit@example.com"
                    className="w-full rounded-xl border border-line px-3 py-2.5 text-sm focus:border-brand-orange focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-ink-700 mb-1">
                    Verified Mobile Number
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    readOnly
                    autoComplete="tel"
                    className="w-full rounded-xl border border-line px-3 py-2.5 text-sm focus:border-brand-orange focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-ink-700 mb-1">Subject Category</label>
                  <select
                    value={subject}
                    disabled={!!quote}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full rounded-xl border border-line px-3 py-2.5 text-sm focus:border-brand-orange focus:outline-none bg-surface font-medium"
                  >
                    <option value="Order & Delivery Inquiry">Order & Delivery Inquiry</option>
                    <option value="Product Quality / Replacement Request">
                      Product Quality / Replacement Request
                    </option>
                    <option value="Coupon & Rewards Assistance">Coupon & Rewards Assistance</option>
                    <option value="Partnership & Bulk Procurement">
                      Partnership & Bulk Procurement
                    </option>
                    <option value="General Feedback">General Feedback</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="inquiry-message" className="block font-bold text-ink-700 mb-1">{quote ? 'Your Message (optional)' : 'Your Message *'}</label>
                <textarea
                  id="inquiry-message"
                  required={!quote}
                  minLength={quote ? undefined : 10}
                  maxLength={2000}
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Please describe your question or order details..."
                  className="w-full rounded-xl border border-line px-3 py-2.5 text-sm focus:border-brand-orange focus:outline-none"
                />
              </div>

              <Button
                type="submit"
                size="md"
                variant="primary"
                disabled={isSubmitting}
                rightIcon={
                  isSubmitting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )
                }
                className="w-full rounded-xl font-bold py-2.5 "
              >
                {isSubmitting ? 'Submitting Ticket...' : 'Send Inquiry'}
              </Button>
            </form>
          )}
        </div>

        {/* Right Info Cards: Verified Support Policies & Help Channels */}
        <div className="md:col-span-5 space-y-3.5">
          <div className="section-card space-y-3.5">
            <h3 className="text-xs sm:text-sm font-bold text-ink border-b border-line-subtle pb-2">
              Customer Support & Guarantees
            </h3>

            {/* 24/7 Digital Help Desk */}
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-brand-orange-50 text-brand-orange shrink-0">
                <MessageSquare className="w-4 h-4" />
              </div>
              <div className="text-xs">
                <span className="text-ink-400 font-semibold block text-2xs uppercase tracking-wider">
                  24/7 Digital Help Desk
                </span>
                <p className="font-bold text-ink mt-0.5">Online Ticketing System</p>
                <p className="text-2xs text-ink-400">
                  Submit inquiries directly through our portal for quick review and tracking.
                </p>
              </div>
            </div>

            {/* Replacement Guarantee */}
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-info-soft text-info shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="text-xs">
                <span className="text-ink-400 font-semibold block text-2xs uppercase tracking-wider">
                  Damage Protection
                </span>
                <p className="font-bold text-ink mt-0.5">Courier Damage Replacement</p>
                <p className="text-2xs text-ink-400">
                  Item damaged during delivery? Free replacement dispatched within 48 hours.
                </p>
              </div>
            </div>

            {/* Quality Assurance */}
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-success-soft text-brand-green shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="text-xs">
                <span className="text-ink-400 font-semibold block text-2xs uppercase tracking-wider">
                  100% Quality Checked
                </span>
                <p className="font-bold text-ink mt-0.5">Direct Everyday Essentials</p>
                <p className="text-2xs text-ink-400">
                  Carefully vetted utility essentials delivered fresh to your doorstep.
                </p>
              </div>
            </div>
          </div>

          {/* Service Areas Card */}
          <div className="section-card space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <Truck className="w-3.5 h-3.5 text-brand-green" />
              <span>Doorstep Delivery Areas</span>
            </div>
            <p className="text-xs text-ink-500 leading-relaxed">
              Serving households across Gujarat: <strong>Ahmedabad</strong>, <strong>Gandhinagar</strong>, <strong>Vadodara</strong>, <strong>Surat</strong>, and <strong>Rajkot</strong>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
