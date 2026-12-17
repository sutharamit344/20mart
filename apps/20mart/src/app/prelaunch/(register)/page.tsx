'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Breadcrumb } from '@20mart/ui';
import { formatPaise, PRELAUNCH_REWARD_MIN_PRODUCTS } from '@20mart/shared';
import { LaunchRewardProgress } from '../../../components/LaunchRewardProgress';
import { AlertCircle, ArrowLeft, BadgeCheck, CheckCircle2, ClipboardList, Gift, Info, Loader2, ShoppingBag } from 'lucide-react';
import { storeApi, StoreApiError, useStore } from '../../../lib/store';
import { readAttribution } from '../../../lib/attribution';
import { useLocation } from '../../../lib/location';
import { launchPinView, PrelaunchBanner } from '../../../components/PrelaunchBanner';
import { PhoneSignIn } from '../../../components/PhoneSignIn';
import { phoneSignInEnabled } from '../../../lib/phoneAuth';

const panel = 'rounded-2xl border border-line-subtle bg-surface';
const inputCls =
  'h-12 w-full rounded-xl border bg-surface px-3 text-base text-ink placeholder:text-ink-400 focus:outline-none focus:ring-2 focus:ring-brand-orange/40 disabled:bg-surface-muted';
const PIN = /^[1-9]\d{5}$/;

interface Result {
  registrationId: string;
  isUpdate: boolean;
  phone: string;
  itemCount: number;
  totalQuantity: number;
  cartValuePaise: number;
  reward: { amountPaise: number; status: string } | null;
  distinctProductCount: number;
  rewardMinimumPaise: number;
  marketingConsent: boolean;
}

type Field = 'fullName' | 'pincode' | 'locality';

const maskE164 = (e164: string) => `${e164.slice(0, 3)} ••••• ${e164.slice(-5)}`;

export default function PrelaunchPage() {
  const { cart, cartReady, user, authStatus, refreshCart } = useStore();
  const { pincode, serviceability, status, openPicker } = useLocation();
  const pinEligible = launchPinView(pincode, serviceability, status) === 'eligible';
  // Funnel signal (server-recorded, deduplicated per cart per day): the form was opened with items.
  const startedSent = useRef(false);
  const hasLines = cartReady && cart.lines.length > 0;
  useEffect(() => {
    if (!pinEligible || !hasLines || startedSent.current) return;
    startedSent.current = true;
    void fetch('/api/prelaunch/started', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
  }, [hasLines, pinEligible]);
  const [form, setForm] = useState<Omit<Record<Field, string>, 'pincode'>>({ fullName: '', locality: '' });
  const [nameTouched, setNameTouched] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [verified, setVerified] = useState<{ idToken: string; e164: string } | null>(null);
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const accountPhone = authStatus === 'authenticated' ? (user?.phoneNumber ?? null) : null;
  const phoneReady = !!accountPhone || !!verified;
  const fullName = nameTouched ? form.fullName : form.fullName || user?.name || '';

  if (result) return <Confirmation result={result} />;

  if (!cartReady || authStatus === 'loading') {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-brand-green" aria-label="Loading" />
      </div>
    );
  }

  if (!cart.lines.length) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <ShoppingBag className="mx-auto h-10 w-10 text-ink-300" aria-hidden />
        <h1 className="mt-3 text-lg font-semibold text-ink">Your cart is empty</h1>
        <p className="mt-1 text-sm text-ink-500">Add the products you would like to buy, then save them as your shopping list.</p>
        <Link href="/shop" className="mt-5 inline-flex h-11 items-center rounded-xl bg-brand-orange px-5 text-sm font-semibold text-white hover:bg-brand-orange-600">
          Browse products
        </Link>
      </div>
    );
  }

  if (!pinEligible) {
    return (
      <div className="mx-auto max-w-5xl px-4 pb-16 pt-4 sm:px-6">
        <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Cart', href: '/cart' }, { label: 'Launch availability' }]} className="mb-3" />
        <PrelaunchBanner prelaunch page="prelaunch" />
      </div>
    );
  }

  const validate = () => {
    const e: Partial<Record<Field, string>> = {};
    const name = fullName.trim();
    if (name.length < 2) e.fullName = 'Enter your full name';
    else if (!/^[\p{L}][\p{L}\p{M} .'-]*$/u.test(name)) e.fullName = 'Use letters only';
    if (!PIN.test(pincode ?? '')) e.pincode = 'Enter a valid 6-digit PIN code';
    if (form.locality.trim().length < 2) e.locality = 'Enter your area or locality';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async () => {
    setMessage(null);
    if (!pinEligible || !pincode || !validate()) return;
    if (!phoneReady) return setMessage('Please verify your mobile number with an OTP.');
    if (cart.hasIssues) return setMessage('Some items in your cart need attention. Please review your cart.');
    setSubmitting(true);
    try {
      const r = await storeApi<Result>('/api/prelaunch/register', {
        body: {
          fullName: fullName.trim(),
          pincode,
          locality: form.locality.trim(),
          idToken: accountPhone ? undefined : verified?.idToken,
          expectedSubtotalPaise: cart.subtotalPaise,
          marketingConsent: consent,
          attribution: readAttribution(),
        },
      });
      setResult(r);
      window.scrollTo({ top: 0 });
    } catch (e) {
      const err = e instanceof StoreApiError ? e : null;
      if (err?.code === 'PRICE_CHANGED') {
        await refreshCart();
        setMessage('Some prices were updated. Please review your list and submit again.');
      } else if (err?.code === 'PHONE_TOKEN_EXPIRED' || err?.code === 'PHONE_TOKEN_INVALID' || err?.code === 'PHONE_NOT_VERIFIED') {
        setVerified(null);
        setMessage('Your mobile verification expired. Please verify again with a new OTP.');
      } else if (err?.code === 'CART_EMPTY' || err?.code === 'CART_HAS_ISSUES') {
        await refreshCart();
        setMessage(err.message);
      } else if (err && Object.keys(err.fieldErrors).length) {
        setErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([k, v]) => [k, v[0]])) as Partial<Record<Field, string>>);
        setMessage('Please check the highlighted fields.');
      } else {
        setMessage(err?.message ?? 'Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const field = (key: Field, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div>
      <label htmlFor={`pl-${key}`} className="mb-1 block text-xs font-semibold text-ink-700">
        {label}
      </label>
      <input
        id={`pl-${key}`}
        {...props}
        aria-invalid={!!errors[key]}
        aria-describedby={errors[key] ? `pl-${key}-error` : undefined}
        className={`${inputCls} ${errors[key] ? 'border-danger' : 'border-line-strong focus:border-brand-green'}`}
      />
      {errors[key] && (
        <p id={`pl-${key}-error`} className="mt-1 text-2xs font-medium text-danger">
          {errors[key]}
        </p>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-3 sm:px-6 sm:pt-4">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Cart', href: '/cart' }, { label: 'Save shopping list' }]} className="mb-3" />
      <h1 className="text-lg font-semibold text-ink sm:text-xl">Save your shopping list</h1>

      <div className="mt-3 flex items-start gap-2 rounded-2xl border border-info/20 bg-info-soft p-3 text-sm text-ink-700">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
        <div>
          <p className="font-semibold text-ink">20Mart is in pre-launch.</p>
          <p className="mt-0.5">
            We are preparing to start deliveries in Gota, Ahmedabad. You can&apos;t place an order yet: saving your list collects <b>no payment</b>, places <b>no order</b> and
            schedules <b>no delivery</b>.
          </p>
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-line bg-surface p-3">
        <LaunchRewardProgress lines={cart.lines} valid={!cart.hasIssues} />
      </div>
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-12 lg:gap-6">
        <div className="space-y-4 lg:col-span-7">
          <section className={`${panel} space-y-3 p-4`} aria-labelledby="pl-details">
            <h2 id="pl-details" className="text-sm font-semibold text-ink">
              Your details
            </h2>
            {field('fullName', 'Full name', {
              value: fullName,
              autoComplete: 'name',
              maxLength: 80,
              placeholder: 'e.g. Priya Patel',
              onChange: (e) => {
                setNameTouched(true);
                setForm({ ...form, fullName: e.target.value });
              },
            })}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-1">
                {field('pincode', 'PIN code', {
                  value: pincode ?? '',
                  readOnly: true,
                  inputMode: 'numeric',
                  autoComplete: 'postal-code',
                  maxLength: 6,
                  placeholder: '382481',
                })}
                <button type="button" onClick={openPicker} className="mt-1 text-xs font-semibold text-brand-orange-700 hover:underline">Change PIN code</button>
              </div>
              <div className="sm:col-span-2">
                {field('locality', 'Area / locality', {
                  value: form.locality,
                  autoComplete: 'address-level3',
                  maxLength: 100,
                  placeholder: 'e.g. Gota, Vande Mataram',
                  onChange: (e) => setForm({ ...form, locality: e.target.value }),
                })}
              </div>
            </div>
          </section>

          <section className={`${panel} space-y-3 p-4`} aria-labelledby="pl-mobile">
            <h2 id="pl-mobile" className="text-sm font-semibold text-ink">
              Mobile number
            </h2>
            {accountPhone || verified ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-success-soft px-3 py-2.5 text-sm">
                <span className="flex items-center gap-2 font-semibold text-success">
                  <BadgeCheck className="h-4 w-4" aria-hidden /> Verified · <span className="tabular-nums">{maskE164(accountPhone ?? verified!.e164)}</span>
                </span>
                {!accountPhone && (
                  <button type="button" onClick={() => setVerified(null)} className="text-xs font-semibold text-ink-600 hover:text-brand-green">
                    Change
                  </button>
                )}
              </div>
            ) : phoneSignInEnabled ? (
              <>
                <p className="text-xs text-ink-500">We&apos;ll send a one-time password to confirm it&apos;s you. One registration and one launch coupon per mobile number.</p>
                <PhoneSignIn returnTo="/prelaunch" onVerified={(idToken, e164) => setVerified({ idToken, e164 })} />
              </>
            ) : (
              <p className="text-sm text-ink-500">Mobile verification is not available right now. Please try again later.</p>
            )}
          </section>
        </div>

        <aside className={`${panel} space-y-3 p-4 lg:sticky lg:top-24 lg:col-span-5`} aria-labelledby="pl-list">
          <h2 id="pl-list" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ClipboardList className="h-4 w-4 text-brand-green" aria-hidden /> Your shopping list
          </h2>
          <ul className="divide-y divide-line-subtle text-sm">
            {cart.lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-ink">{l.name}</span>
                  <span className="text-2xs text-ink-500">
                    {l.variantName ? `${l.variantName} · ` : ''}
                    {l.quantity} × {formatPaise(l.unitPricePaise)}
                  </span>
                  {l.state !== 'ok' && <span className="block text-2xs font-medium text-warning">{l.message}</span>}
                </span>
                <span className="shrink-0 font-medium tabular-nums text-ink">{formatPaise(l.lineTotalPaise)}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-baseline justify-between border-t border-line-subtle pt-3">
            <span className="text-sm font-semibold text-ink">List value</span>
            <span className="text-lg font-bold tabular-nums text-ink">{formatPaise(cart.subtotalPaise)}</span>
          </div>
          <Link href="/cart" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-orange-700 hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Edit cart
          </Link>

          <label className="flex items-start gap-2 text-xs text-ink-600">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-brand-green" />
            <span>Send me 20Mart offers and launch updates by SMS/WhatsApp. Optional — not needed for the launch coupon. You can withdraw any time.</span>
          </label>
          {message && (
            <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-xs text-danger">
              <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden />
              <span>{message}</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void submit()}
            disabled={submitting || !phoneReady || cart.hasIssues}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-orange px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-brand-orange-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {submitting ? 'Saving…' : 'Save my shopping list'}
          </button>
          {!phoneReady && <p className="text-center text-2xs text-ink-500">Verify your mobile number to continue.</p>}
          <p className="text-center text-2xs text-ink-500">
            No payment is collected. This is not an order. We use your details only for the launch and your coupon; see our{' '}
            <Link href="/privacy" className="underline">
              privacy policy
            </Link>
            .
          </p>
        </aside>
      </div>
    </div>
  );
}

function Confirmation({ result }: { result: Result }) {
  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:py-14">
      <div className={`${panel} p-5 text-center sm:p-6`}>
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold text-ink">Your shopping list is saved!</h1>
        {result.isUpdate && <p className="mt-1 text-xs font-medium text-brand-green">Your earlier list was updated.</p>}
        <p className="mt-2 text-sm text-ink-600">Thank you for showing interest in 20Mart. We are preparing to launch in your area.</p>
        {!result.reward ? (
          <p className="mt-4 rounded-xl bg-surface-muted p-3 text-left text-sm text-ink-600">
            Add {Math.max(1, PRELAUNCH_REWARD_MIN_PRODUCTS - result.distinctProductCount)} more different {PRELAUNCH_REWARD_MIN_PRODUCTS - result.distinctProductCount === 1 ? 'product' : 'products'} and save your updated list to qualify for the launch coupon.
          </p>
        ) : result.reward.status === 'RESERVED' || result.reward.status === 'ACTIVATED' ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-brand-green/5 p-3 text-left text-sm text-ink-700">
            <Gift className="mt-0.5 h-5 w-5 shrink-0 text-brand-green" aria-hidden />
            <span>
              Your <b>{formatPaise(result.reward.amountPaise)}</b> first-order launch coupon {result.reward.status === 'ACTIVATED' ? 'is active' : 'is reserved for launch'}.
              {result.rewardMinimumPaise > 0 && <> First order minimum: {formatPaise(result.rewardMinimumPaise)}.</>}
            </span>
          </div>
        ) : (
          <p className="mt-4 rounded-xl bg-surface-muted p-3 text-left text-sm text-ink-600">
            This mobile number&apos;s launch coupon is no longer available.
          </p>
        )}
        <ul className="mt-4 space-y-1.5 text-left text-sm text-ink-600">
          <li className="flex gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden /> No payment has been collected.
          </li>
          <li className="flex gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden /> No actual order has been placed.
          </li>
          <li className="flex gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden /> Delivery is not currently available.
          </li>
        </ul>
        <p className="mt-4 text-2xs text-ink-500">
          Saved for {result.phone} · {result.itemCount} item{result.itemCount === 1 ? '' : 's'} · {formatPaise(result.cartValuePaise)}. Coupon subject to launch reward terms.
        </p>
        <Link href="/shop" className="mt-5 inline-flex h-11 items-center rounded-xl bg-brand-orange px-5 text-sm font-semibold text-white hover:bg-brand-orange-600">
          Keep browsing
        </Link>
        <p className="mt-3 text-2xs">
          <Link href="/prelaunch/manage" className="font-semibold text-ink-600 underline hover:text-brand-green">
            Manage offers consent or delete my registration
          </Link>
        </p>
      </div>
    </div>
  );
}
