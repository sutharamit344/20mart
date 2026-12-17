'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ClipboardList, Crosshair, Loader2, MapPin, X, XCircle } from 'lucide-react';
import { formatPaise } from '@20mart/shared';
import { useLocation, type Serviceability } from '../lib/location';
import { storeApi, StoreApiError, useStore } from '../lib/store';

/**
 * Status line for a checked PIN code. Never shows an estimate unless the server returned one, and never
 * any delivery promise (estimate, fee) while the store is in pre-launch mode — orders are not open yet.
 */
export function ServiceabilityNote({ s, compact = false }: { s: Serviceability; compact?: boolean }) {
  const { prelaunch } = useLocation();
  if (prelaunch && (s.launchEligible ?? s.serviceable)) {
    return (
      <div className={`flex items-start gap-2 rounded-xl bg-success-soft text-success ${compact ? 'p-2 text-2xs' : 'p-3 text-xs'}`}>
        <ClipboardList className="w-4 h-4 shrink-0 mt-px" />
        <p className="font-bold">20Mart is launching soon in your area. You can save a shopping list now. No order or payment.</p>
      </div>
    );
  }
  if (s.serviceable) {
    return (
      <div className={`flex items-start gap-2 rounded-xl bg-success-soft text-success ${compact ? 'p-2 text-2xs' : 'p-3 text-xs'}`}>
        <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
        <div>
          <p className="font-bold">We deliver to {[s.area, s.pincode].filter(Boolean).join(', ')}</p>
          {s.estimateText && <p className="mt-0.5">{s.estimateText}.</p>}
          {!compact && <p className="mt-0.5 text-success">Delivery fee {s.feePaise ? formatPaise(s.feePaise) : 'free'} (free on larger orders).</p>}
        </div>
      </div>
    );
  }
  return (
    <div className={`flex items-start gap-2 rounded-xl bg-danger-soft text-danger ${compact ? 'p-2 text-2xs' : 'p-3 text-xs'}`}>
      <XCircle className="w-4 h-4 shrink-0 mt-px" />
      <p className="font-semibold">{s.reason ?? 'We do not deliver here yet'}</p>
    </div>
  );
}

export function InterestForm({ pincode }: { pincode: string }) {
  const { user } = useStore();
  const [email, setEmail] = useState(user?.email ?? '');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (state === 'done') return <p className="text-xs font-semibold text-success" role="status">Thanks! Your request for PIN {pincode} has been saved.</p>;
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setState('busy');
        setError(null);
        try {
          await storeApi('/api/delivery/interest', { body: { pincode, email } });
          setState('done');
        } catch (err) {
          setError(err instanceof StoreApiError ? err.message : 'Could not save. Please try again.');
          setState('idle');
        }
      }}
    >
      <p className="text-xs text-ink-600">Want 20Mart in your area? Leave your email to request an update if delivery becomes available.</p>
      <div className="flex flex-wrap gap-2">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="min-w-[180px] flex-1 rounded-xl border border-line px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-orange/40"
        />
        <button type="submit" disabled={state === 'busy'} className="shrink-0 rounded-xl bg-ink px-3 py-2 text-xs font-bold text-white disabled:opacity-60">
          {state === 'busy' ? '…' : 'Notify me'}
        </button>
      </div>
      {error && <p className="text-2xs text-danger">{error}</p>}
    </form>
  );
}

export const LocationPicker: React.FC = () => {
  const { pincode, serviceability, prelaunch, gpsAvailable, setPincode, locateMe, closePicker } = useLocation();
  const { cart } = useStore();
  const [value, setValue] = useState(pincode ?? '');
  const [busy, setBusy] = useState<'pin' | 'gps' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Serviceability | null>(serviceability);
  const inputRef = useRef<HTMLInputElement>(null);
  const launchEligible = !!prelaunch && !!result && (result.launchEligible ?? result.serviceable);
  const outsideLaunch = !!prelaunch && !!result && (result.launchEligible === false || (result.launchEligible === undefined && (result.code === 'NOT_SERVICEABLE' || result.code === 'NOT_CONFIGURED')));

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closePicker();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closePicker]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[1-9]\d{5}$/.test(value)) {
      setError('Enter a valid 6-digit PIN code');
      return;
    }
    setBusy('pin');
    setError(null);
    try {
      setResult(await setPincode(value));
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : 'Could not check this PIN code');
    } finally {
      setBusy(null);
    }
  };

  const gps = async () => {
    setBusy('gps');
    setError(null);
    const check = await locateMe();
    setBusy(null);
    if (typeof check === 'string') {
      setError(check);
    } else {
      setValue(check.pincode);
      setResult(check);
      if (check.serviceable && !prelaunch && check.launchEligible === undefined) closePicker();
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={closePicker}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="loc-title"
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-pop space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="loc-title" className="flex items-center gap-2 text-base font-bold text-ink">
            <MapPin className="w-4 h-4 text-brand-orange" /> Choose delivery location
          </h2>
          <button type="button" onClick={closePicker} aria-label="Close" className="p-1 rounded-lg text-ink-400 hover:text-ink-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-2">
          <label htmlFor="loc-pin" className="block text-xs font-bold text-ink-600">
            Enter your delivery PIN code
          </label>
          <div className="flex gap-2">
            <input
              id="loc-pin"
              ref={inputRef}
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={6}
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="e.g. 380015"
              className="flex-1 min-w-0 rounded-xl border border-line px-3 py-2.5 text-sm font-semibold tracking-widest focus:outline-none focus:ring-2 focus:ring-brand-orange/40"
            />
            <button type="submit" disabled={busy !== null} className="rounded-xl bg-brand-orange px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60">
              {busy === 'pin' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Check'}
            </button>
          </div>
          {/* Directly under the PIN field (inside the form's tighter spacing); type="button" so it never submits. */}
          <button
            type="button"
            onClick={gps}
            disabled={busy !== null || !gpsAvailable}
            className="flex min-h-8 items-center gap-1.5 rounded text-xs font-semibold text-brand-orange underline underline-offset-2 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
          >
            {busy === 'gps' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />}
            Use my location to get PIN code
          </button>
          {!gpsAvailable && <p className="text-xs text-ink-600">Location lookup is unavailable. Enter your PIN code above.</p>}
        </form>

        {error && <p className="text-xs font-semibold text-danger">{error}</p>}
        {result && !error && (outsideLaunch ? (
          <div role="status" className="rounded-xl border border-line bg-surface-muted p-3 text-xs text-ink-700">
            <p className="font-bold text-ink">20Mart isn’t launching in your area yet.</p>
            <p className="mt-1">We don’t deliver to PIN {result.pincode} yet. Add items to your cart or wishlist to show us what you’d like in your area.</p>
          </div>
        ) : <ServiceabilityNote s={result} />)}
        {result && !error && !result.serviceable && result.code !== 'INVALID' && result.code !== 'DISABLED' && <InterestForm key={result.pincode} pincode={result.pincode} />}
        {launchEligible && !error && cart.lines.length > 0 && (
          <Link href="/cart" onClick={closePicker} className="block rounded-xl bg-brand-green px-4 py-2.5 text-center text-sm font-bold text-white">Save my shopping list</Link>
        )}
        {result && !error && (launchEligible ? cart.lines.length === 0 : !prelaunch && result.serviceable) && (
          <button type="button" onClick={closePicker} className="w-full rounded-xl bg-brand-green px-4 py-2.5 text-sm font-bold text-white">
            Continue shopping
          </button>
        )}
      </div>
    </div>
  );
};

/** Compact "Delivering to …" trigger used in the header bars. */
export const LocationButton: React.FC<{ tone?: 'dark' | 'light'; className?: string }> = ({ tone = 'dark', className = '' }) => {
  const { ready, label, serviceability, openPicker } = useLocation();
  const off = serviceability && !serviceability.serviceable;
  const unavailablePin = off && (serviceability.code === 'NOT_SERVICEABLE' || serviceability.code === 'NOT_CONFIGURED');
  return (
    <button type="button" onClick={openPicker} className={`flex min-h-8 items-center gap-1.5 min-w-0 cursor-pointer ${className}`} aria-label="Change delivery location">
      <MapPin className={`w-3.5 h-3.5 shrink-0 ${tone === 'dark' ? 'text-brand-orange-300' : 'text-brand-orange'}`} />
      <span className={`shrink-0 ${tone === 'dark' ? 'text-white/75' : 'text-ink-600'}`}>{unavailablePin ? 'PIN' : label ? 'Delivering to' : 'Deliver to'}</span>
      <span className={`truncate font-semibold ${tone === 'dark' ? 'text-white' : 'text-ink'} hover:underline`}>
        {!ready ? '…' : label ?? 'Select location'}
      </span>
      {off &&
        (serviceability.code === 'DISABLED' ? (
          // Store-wide pause (delivery switched off): not a problem with the shopper's PIN code.
          <span className={`shrink-0 rounded-full px-1.5 py-px text-2xs font-bold ${tone === 'dark' ? 'bg-white/15 text-white' : 'bg-surface-muted text-ink-700'}`}>Ordering paused</span>
        ) : (
          <span className={`shrink-0 rounded-full px-1.5 py-px text-2xs font-bold ${tone === 'dark' ? 'bg-danger text-white' : 'bg-danger-soft text-danger'}`}>{unavailablePin ? 'Not available' : 'Not serviceable'}</span>
        ))}
    </button>
  );
};
