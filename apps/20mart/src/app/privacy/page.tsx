import React from 'react';
import Link from 'next/link';
import { Breadcrumb } from '@20mart/ui';
import { Shield, Lock, Eye, FileText, BarChart3 } from 'lucide-react';
import { PrivacyChoicesLink } from '../../components/ConsentBanner';
import type { Metadata } from 'next';
import { pageMetadata } from '../../lib/seo';

export const metadata: Metadata = pageMetadata({
  title: 'Privacy Policy – 20Mart',
  description: 'How 20Mart collects, uses and protects your personal information.',
  path: '/privacy',
});

export default function PrivacyPolicyPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Privacy Policy' },
        ]}
      />

      <div className="space-y-2">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-success-soft text-brand-green text-xs font-bold border border-success-line/50">
          <Shield className="w-3.5 h-3.5" />
          <span>Security & Data Protection</span>
        </div>
        <h1 className="text-xl font-semibold text-ink sm:text-2xl">20Mart Privacy Policy</h1>
        <p className="text-xs text-ink-400">Effective Date: December 2026 • 20Mart Retail India</p>
      </div>

      <div className="rounded-2xl border border-line-subtle bg-surface p-4 sm:p-8 text-sm text-ink-600 space-y-6 leading-relaxed break-words">
        <section className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
            <Lock className="w-4 h-4 text-brand-green" />
            <span>1. Information We Collect</span>
          </h2>
          <p>
            When you register on 20Mart, place an order, or participate in the Early Access survey, we collect information including your name, delivery address, phone number for OTP verification, email address, and order transaction history.
          </p>
          <p>
            We do not store your credit card, debit card, or UPI PIN on our servers. All online payments are securely processed by RBI-licensed payment gateways with end-to-end encryption.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
            <Eye className="w-4 h-4 text-brand-green" />
            <span>2. How We Use Your Data</span>
          </h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>To dispatch, track, and deliver your grocery and home essentials packages.</li>
            <li>To sign you in securely with your Google account (we receive only your verified name, email and photo).</li>
            <li>To provide continuous customer support regarding replacements or delivery queries.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
            <FileText className="w-4 h-4 text-brand-green" />
            <span>3. Data Protection & Sharing</span>
          </h2>
          <p>
            20Mart strictly does not sell, rent, or trade your personal data with third-party advertisers. We only share necessary delivery details (such as address and phone number) with our verified delivery partners to fulfill your doorstep orders.
          </p>
        </section>

        <section id="analytics" className="space-y-2 scroll-mt-24">
          <h2 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-brand-green" />
            <span>4. Cookies & Shopping Analytics</span>
          </h2>
          <p>
            <b>Essential cookies</b> keep you signed in, remember your cart and your delivery PIN code, and protect the site. They are always on because the store cannot work without them.
          </p>
          <p>
            <b>Optional analytics</b> runs only if you choose &ldquo;Allow analytics&rdquo;. It records which products and categories you view and what you search for on 20Mart, using a random first-party identifier (no advertising networks, nothing sold). If you are signed in, this activity is linked to your account. Search terms that look like an email address or phone number are not stored. If your browser sends a Global Privacy Control or Do Not Track signal, optional analytics stays off.
          </p>
          <p>
            <b>Campaign attribution</b> is also part of optional analytics. If you allow analytics, we remember in your browser how you first reached 20Mart: the campaign tags in the
            link you followed (source, medium, campaign and content, e.g. &ldquo;instagram / social / gota-launch&rdquo;), the campaign page, the first page you opened and the website
            that linked to you (its name only, not the full address). We use this only to measure which of our posts, messages and ads bring shoppers, and it is kept for 30 days in
            your browser; a newer campaign link replaces it. It is attached to a pre-launch shopping list only if you save one while analytics is allowed. Without your analytics
            permission (&ldquo;Essential only&rdquo;, or a Global Privacy Control / Do Not Track signal) it is not stored or sent, and withdrawing permission deletes it from your
            browser.
          </p>
          <p>
            To run the store we also count shopping events such as items added to or removed from carts, checkouts, orders, coupon use and attempts to buy items that are out of stock. Without your analytics permission these counts are stored without any link to you.
          </p>
          <p>
            Optional analytics records are deleted after 180 days. You can change your choice at any time with{' '}
            <PrivacyChoicesLink className="font-bold text-brand-green underline" />; choosing &ldquo;Essential only&rdquo; deletes the browsing records collected in this browser.
          </p>
        </section>

        <section id="prelaunch" className="space-y-2 scroll-mt-24">
          <h2 className="text-sm sm:text-base font-bold text-ink">5. Pre-launch Shopping Lists</h2>
          <p>
            Before 20Mart starts delivering in your area you can save your cart as a shopping list. We keep your name, verified mobile number, PIN code, area and the products you chose, only to plan
            our launch and to activate your launch coupon. If you allowed analytics, the campaign that first brought you to 20Mart is saved with your list (see{' '}
            <a href="#analytics" className="text-brand-green font-bold underline">
              campaign attribution
            </a>
            ). Offers and launch updates are sent only if you tick the optional consent box, and you can withdraw that consent at any time.
          </p>
          <p>
            Your details are kept for at most 12 months after your last submission, or until you delete them. You can view, change consent or delete your registration on the{' '}
            <Link href="/prelaunch/manage" className="text-brand-green font-bold underline">
              manage registration
            </Link>{' '}
            page (or in My Account). Deleting your 20Mart account also removes these details. After deletion we keep only anonymous data (PIN code and products) and a one-way code of your number
            so the launch coupon cannot be claimed twice.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-ink">6. Contact Our Data Protection Team</h2>
          <p>
            For inquiries regarding privacy, data deletion, or updating your information, please visit our{' '}
            <Link href="/contact" className="text-brand-green font-bold underline">
              Contact Page
            </Link>
            .
          </p>
        </section>
      </div>
    </div>
  );
}

