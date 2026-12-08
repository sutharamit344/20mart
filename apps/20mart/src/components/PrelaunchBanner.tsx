'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, Loader2, MapPin, RefreshCw, Rocket } from 'lucide-react';
import { useLocation, type Serviceability } from '../lib/location';
import { useStore } from '../lib/store';
import { InterestForm } from './LocationPicker';

/**
 * Pre-launch banner for the homepage and Shop page, driven by the selected delivery PIN.
 *
 * Eligibility uses the SAME rule as the location picker / product page: a PIN is in the launch area only
 * when the live serviceability check says `serviceable`. Only "no such PIN" results (NOT_SERVICEABLE,
 * NOT_CONFIGURED) count as outside the area; anything else that is not a yes (delivery switched off,
 * zone paused, capacity) is neutral — we never guess either way. Hidden when pre-launch mode is off.
 * The banner names the PIN, never an area: one PIN can cover several neighbourhoods.
 */

type View = 'none' | 'checking' | 'error' | 'eligible' | 'outside' | 'unknown';

const OUTSIDE: Serviceability['code'][] = ['NOT_SERVICEABLE', 'NOT_CONFIGURED'];

export function launchPinView(pincode: string | null, s: Serviceability | null, status: 'loading' | 'ready' | 'error'): View {
  if (status === 'loading') return 'checking';
  if (status === 'error') return 'error';
  if (!pincode || !s || s.code === 'INVALID') return 'none';
  if (s.serviceable) return 'eligible';
  if (OUTSIDE.includes(s.code)) return 'outside';
  return 'unknown';
}

const btn =
  'inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50';
const primary = `${btn} bg-brand-orange text-white hover:bg-brand-orange-700`;
const secondary = `${btn} border border-line bg-surface text-ink-700 hover:bg-surface-muted`;

export function PrelaunchBanner({ prelaunch: serverPrelaunch, page }: { prelaunch: boolean; page: 'home' | 'shop' | 'cart' | 'prelaunch' }) {
  const { pincode, serviceability, status, prelaunch: livePrelaunch, openPicker, retry } = useLocation();
  const { cart, cartReady } = useStore();
  // The live value (fetched with the PIN check) wins; the server-rendered one covers a failed/pending check.
  const on = livePrelaunch ?? serverPrelaunch;
  if (!on) return null;

  const view = launchPinView(pincode, serviceability, status);
  // The homepage header links to the PIN dialog; don't push the hero down for an unsupported PIN.
  if (page === 'home' && view === 'outside') return null;
  const inlineNotify = view === 'outside' && (page === 'cart' || page === 'prelaunch');
  const hasItems = cartReady && cart.totalQuantity > 0;
  const changePin = (
    <button type="button" onClick={openPicker} className={secondary}>
      <MapPin className="h-4 w-4" aria-hidden /> {pincode ? 'Change PIN code' : 'Check PIN code'}
    </button>
  );

  let title: string;
  let body: React.ReactNode = null;
  let actions: React.ReactNode;
  let tone = 'border-line-subtle bg-surface';
  let icon = <Rocket className="h-5 w-5 text-brand-orange" aria-hidden />;

  switch (view) {
    case 'none':
      title = '20Mart is launching soon. Check your PIN code.';
      actions = (
        <button type="button" onClick={openPicker} className={primary}>
          <MapPin className="h-4 w-4" aria-hidden /> Check PIN code
        </button>
      );
      break;
    case 'checking':
      // No PIN here: during a change, `pincode` is still the previous one.
      title = 'Checking launch availability for your PIN code…';
      icon = <Loader2 className="h-5 w-5 animate-spin text-ink-400" aria-hidden />;
      actions = null;
      break;
    case 'error':
      title = 'We could not check your PIN code right now.';
      body = 'Please try again in a moment.';
      icon = <MapPin className="h-5 w-5 text-ink-400" aria-hidden />;
      actions = (
        <>
          <button type="button" onClick={retry} className={primary}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Try again
          </button>
          {changePin}
        </>
      );
      break;
    case 'unknown':
      title = `We cannot confirm launch availability for PIN ${pincode} right now.`;
      body = 'Please check again later or try another PIN code.';
      icon = <MapPin className="h-5 w-5 text-ink-400" aria-hidden />;
      actions = (
        <>
          <button type="button" onClick={retry} className={primary}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Check again
          </button>
          {changePin}
        </>
      );
      break;
    case 'outside':
      title = '20Mart isn’t launching in your area yet.';
      body = `We don't deliver to PIN ${pincode} yet. Add items to your cart or wishlist to show us what you'd like in your area. This isn't an order.`;
      icon = <MapPin className="h-5 w-5 text-ink-500" aria-hidden />;
      actions = inlineNotify ? (
        <div className="w-full min-w-0 space-y-3">
          {pincode && <InterestForm key={pincode} pincode={pincode} />}
          {changePin}
        </div>
      ) : changePin;
      break;
    case 'eligible':
      title = 'Launching soon in your area. Save your shopping list. No payment today.';
      body = hasItems
        ? `PIN ${pincode}. Your cart is ready to save as your shopping list.`
        : page === 'shop'
          ? `PIN ${pincode}. Add the items you want below, then save them as your shopping list.`
          : `PIN ${pincode}. Browse products and add what you want to your list.`;
      tone = 'border-brand-green/30 bg-success-soft';
      icon = <Rocket className="h-5 w-5 text-brand-green" aria-hidden />;
      actions = (
        <>
          {hasItems ? (
            <Link href="/cart" className={primary}>
              Save my shopping list <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : page === 'home' ? (
            <Link href="/shop" className={primary}>
              Browse products <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : null}
          {changePin}
        </>
      );
      break;
  }

  return (
    <section
      aria-label="20Mart launch status"
      aria-live="polite"
      aria-busy={view === 'checking'}
      data-prelaunch-banner={view}
      className={`flex flex-col gap-3 rounded-2xl border p-3 sm:p-4 ${inlineNotify ? '' : 'sm:flex-row sm:items-center sm:justify-between'} ${tone}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">{title}</p>
          {body && <p className="mt-0.5 text-xs text-ink-600">{body}</p>}
        </div>
      </div>
      {actions && <div className={inlineNotify ? 'min-w-0 w-full' : 'flex flex-wrap gap-2 sm:shrink-0 sm:flex-nowrap'}>{actions}</div>}
    </section>
  );
}
