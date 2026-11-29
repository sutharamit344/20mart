'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatPaise } from '@20mart/shared';
import { AlertCircle, ClipboardList, Loader2 } from 'lucide-react';
import { storeApi, StoreApiError, useStore } from '../lib/store';
import { PhoneSignIn } from './PhoneSignIn';
import { phoneSignInEnabled } from '../lib/phoneAuth';

interface Registration {
  registered: true;
  fullName: string;
  phone: string;
  pincode: string;
  locality: string;
  itemCount: number;
  totalQuantity: number;
  cartValuePaise: number;
  submitCount: number;
  lastSubmittedAt: string;
  marketingConsent: boolean;
  reward: { amountPaise: number; status: string; inUse?: boolean; coupon: { code: string; minOrderPaise: number; expiresAt: string | null } | null } | null;
}
type Status = Registration | { registered: false; erased?: boolean };
type Action = 'status' | 'withdraw_consent' | 'give_consent' | 'erase';

const panel = 'rounded-2xl border border-line-subtle bg-surface';

/**
 * View a pre-launch registration, change promotional consent, or erase personal data.
 * Signed-in owners are recognised by their account; anyone else proves the number with an OTP.
 * `embedded` (My Account): renders nothing unless the account has a registration.
 */
export function PrelaunchManage({ embedded = false }: { embedded?: boolean }) {
  const { authStatus } = useStore();
  const [status, setStatus] = useState<Status | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmErase, setConfirmErase] = useState(false);

  const call = useCallback(
    async (action: Action, token = idToken) => {
      setBusy(action);
      setError(null);
      try {
        setStatus(await storeApi<Status>('/api/prelaunch/manage', { body: { action, ...(token ? { idToken: token } : {}) } }));
      } catch (e) {
        const err = e instanceof StoreApiError ? e : null;
        if (err?.code === 'PHONE_TOKEN_EXPIRED' || err?.code === 'PHONE_TOKEN_INVALID') {
          setIdToken(null);
          setStatus(null);
          setError('Your verification expired. Please verify your number again.');
        } else if (err?.code === 'PHONE_NOT_VERIFIED') {
          setStatus({ registered: false });
        } else {
          setError(err?.message ?? 'Something went wrong. Please try again.');
        }
      } finally {
        setBusy(null);
        setConfirmErase(false);
      }
    },
    [idToken]
  );

  useEffect(() => {
    if (authStatus === 'authenticated') void call('status', null);
    else if (authStatus === 'guest' && embedded) setStatus({ registered: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authStatus]);

  if (embedded && (!status || !status.registered)) return null;

  const loading = authStatus === 'loading' || (authStatus === 'authenticated' && !status && busy === 'status');

  return (
    <section className={`${panel} space-y-3 p-4`} aria-labelledby="pl-manage">
      <h2 id="pl-manage" className="flex items-center gap-2 text-sm font-semibold text-ink">
        <ClipboardList className="h-4 w-4 text-brand-green" aria-hidden /> Pre-launch shopping list
      </h2>
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-xs text-danger">
          <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      )}
      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin text-brand-green" aria-label="Loading" />
      ) : status?.registered ? (
        <div className="space-y-3 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-ink-700">
            <dt className="text-ink-500">Name</dt>
            <dd>{status.fullName}</dd>
            <dt className="text-ink-500">Mobile</dt>
            <dd className="tabular-nums">{status.phone}</dd>
            <dt className="text-ink-500">Area</dt>
            <dd>
              {status.locality}, {status.pincode}
            </dd>
            <dt className="text-ink-500">List</dt>
            <dd>
              {status.itemCount} item{status.itemCount === 1 ? '' : 's'} · {formatPaise(status.cartValuePaise)}
            </dd>
            <dt className="text-ink-500">Launch coupon</dt>
            <dd>
              {!status.reward
                ? 'Not available'
                : status.reward.status === 'RESERVED'
                  ? `₹${status.reward.amountPaise / 100} reserved`
                  : status.reward.inUse
                    ? 'Applied to your current order (used once the order is paid)'
                  : status.reward.status === 'ACTIVATED' && status.reward.coupon
                    ? (
                        <span>
                          <span className="font-mono font-bold text-ink">{status.reward.coupon.code}</span> · ₹{status.reward.amountPaise / 100} off your first order
                          {status.reward.coupon.minOrderPaise ? ` above ${formatPaise(status.reward.coupon.minOrderPaise)}` : ''}
                          {status.reward.coupon.expiresAt ? `, valid until ${new Date(status.reward.coupon.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : ''}
                        </span>
                      )
                    : status.reward.status === 'REDEEMED'
                      ? 'Used on your first order'
                      : 'Not available'}
            </dd>
          </dl>
          <label className="flex items-start gap-2 text-xs text-ink-700">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-brand-green"
              checked={status.marketingConsent}
              disabled={!!busy}
              onChange={(e) => void call(e.target.checked ? 'give_consent' : 'withdraw_consent')}
            />
            <span>Send me 20Mart offers and launch updates. {busy === 'withdraw_consent' || busy === 'give_consent' ? 'Saving…' : ''}</span>
          </label>
          {confirmErase ? (
            <div className="space-y-2 rounded-xl border border-danger/30 bg-danger-soft p-3 text-xs text-danger">
              <p>This removes your name, mobile number and area from your shopping list and cancels your ₹50 launch coupon. It cannot be undone.</p>
              <div className="flex gap-2">
                <button type="button" disabled={!!busy} onClick={() => void call('erase')} className="h-9 rounded-lg bg-danger px-3 font-semibold text-white disabled:opacity-60">
                  {busy === 'erase' ? 'Deleting…' : 'Yes, delete my details'}
                </button>
                <button type="button" disabled={!!busy} onClick={() => setConfirmErase(false)} className="h-9 rounded-lg px-3 font-medium text-ink-600 hover:bg-surface">
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmErase(true)} className="text-xs font-semibold text-danger hover:underline">
              Delete my pre-launch registration
            </button>
          )}
        </div>
      ) : status && 'erased' in status && status.erased ? (
        <p className="text-sm text-ink-600">Your personal details have been removed from your pre-launch shopping list.</p>
      ) : idToken || authStatus === 'authenticated' ? (
        <>
          <p className="text-sm text-ink-600">We couldn&apos;t find a pre-launch registration for {idToken ? 'this number' : 'your account'}.</p>
          {!idToken && phoneSignInEnabled && (
            <>
              <p className="text-xs text-ink-500">Registered with a different number? Verify it below.</p>
              <PhoneSignIn
                returnTo="/prelaunch/manage"
                onVerified={(token) => {
                  setIdToken(token);
                  void call('status', token);
                }}
              />
            </>
          )}
        </>
      ) : phoneSignInEnabled ? (
        <>
          <p className="text-xs text-ink-500">Verify the mobile number you registered with to view or delete your registration.</p>
          <PhoneSignIn
            returnTo="/prelaunch/manage"
            onVerified={(token) => {
              setIdToken(token);
              void call('status', token);
            }}
          />
        </>
      ) : (
        <p className="text-sm text-ink-500">Mobile verification is not available right now. Please contact us to manage your registration.</p>
      )}
    </section>
  );
}
