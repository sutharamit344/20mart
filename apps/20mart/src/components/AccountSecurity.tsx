'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Modal } from '@20mart/ui';
import { AlertTriangle, CheckCircle2, Loader2, Smartphone, Trash2 } from 'lucide-react';
import { storeApi, StoreApiError, useStore } from '../lib/store';
import { phoneSignInEnabled } from '../lib/phoneAuth';
import { PhoneSignIn } from './PhoneSignIn';

const LINK_ERRORS: Record<string, string> = {
  GOOGLE_IN_USE: 'That Google account already signs in to another 20Mart account. Sign in with it instead, or use a different Google account.',
  EMAIL_IN_USE: 'That email already belongs to another 20Mart account.',
  GOOGLE_ALREADY_LINKED: 'A different Google account is already linked to your 20Mart account.',
  ACCOUNT_SUSPENDED: 'This account is suspended. Please contact support.',
};

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5 shrink-0" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

// Rows are separated by a divider inside the section card (no card-in-card).
const rowCls = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line-subtle pt-3';
const btnCls = 'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface px-4 text-sm font-bold text-ink-800 hover:bg-surface-muted disabled:opacity-60';

/** "Sign-in methods" card: link Google to a mobile account, or verify a mobile number on a Google account. */
export function SignInMethods() {
  const { user, refreshUser, showToast } = useStore();
  const params = useSearchParams();
  const router = useRouter();
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Result of a Google link round-trip (?linked=google / ?link_error=CODE) or a phone link (?linked=phone).
  useEffect(() => {
    const linked = params.get('linked');
    const code = params.get('link_error');
    if (!linked && !code) return;
    if (linked) {
      showToast(linked === 'google' ? 'Google account linked' : 'Mobile number verified');
      void refreshUser();
    }
    if (code) setError(LINK_ERRORS[code] ?? 'We could not link that account. Please try again.');
    router.replace('/account', { scroll: false });
  }, [params, router, refreshUser, showToast]);

  if (!user) return null;

  return (
    <section className="section-card space-y-3">
      <div>
        <h2 className="section-title">Sign-in methods</h2>
        <p className="text-2xs text-ink-500">Use either method to sign in to this same account. Each can belong to only one 20Mart account.</p>
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-xs text-danger">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      <div className={rowCls}>
        <div className="flex min-w-0 items-center gap-3">
          <GoogleMark />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">Google</p>
            <p className="truncate text-2xs text-ink-500">{user.hasGoogle ? user.email : 'Link Google to get order emails and sign in with one tap'}</p>
          </div>
        </div>
        {user.hasGoogle ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-success">
            <CheckCircle2 className="h-4 w-4" /> Linked
          </span>
        ) : (
          <button
            type="button"
            className={btnCls}
            disabled={linking}
            onClick={() => {
              setLinking(true);
              window.location.assign('/api/auth/google?mode=link');
            }}
          >
            {linking && <Loader2 className="h-4 w-4 animate-spin" />} Link Google
          </button>
        )}
      </div>

      {phoneSignInEnabled && (
        <div className={rowCls}>
          <div className="flex min-w-0 items-center gap-3">
            <Smartphone className="h-5 w-5 shrink-0 text-brand-green" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">Mobile number</p>
              <p className="truncate text-2xs text-ink-500">{user.phoneNumber ?? 'Verify your number to sign in with an OTP'}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {user.phoneNumber && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-success">
                <CheckCircle2 className="h-4 w-4" /> Verified
              </span>
            )}
            <button type="button" className={btnCls} onClick={() => setPhoneOpen(true)}>
              {user.phoneNumber ? 'Change' : 'Verify mobile'}
            </button>
          </div>
        </div>
      )}

      <Modal isOpen={phoneOpen} onClose={() => setPhoneOpen(false)} title={user.phoneNumber ? 'Change mobile number' : 'Verify mobile number'}>
        <div className="space-y-3">
          <p className="text-xs text-ink-500">We will send an OTP to confirm the number is yours. A number already used to sign in to another account with orders cannot be added.</p>
          <PhoneSignIn mode="link" returnTo="/account" />
        </div>
      </Modal>
    </section>
  );
}

/** "Delete account" danger zone with a typed confirmation. */
export function DeleteAccount() {
  const { refreshUser } = useStore();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (confirm !== 'DELETE' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await storeApi('/api/account', { method: 'DELETE', body: { confirm: 'DELETE' } });
      await refreshUser().catch(() => undefined);
      window.location.assign('/');
    } catch (e) {
      setError(e instanceof StoreApiError ? e.message : 'Could not delete your account. Please try again.');
      setBusy(false);
    }
  };

  return (
    <section className="section-card space-y-2 border-danger-line bg-danger-soft/40">
      <h2 className="text-sm font-bold text-danger">Delete account</h2>
      <p className="text-xs text-ink-600">Permanently remove your profile, addresses, wishlist, cart and sign-in methods. This cannot be undone.</p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-danger bg-surface px-4 text-sm font-bold text-danger hover:bg-danger-soft"
      >
        <Trash2 className="h-4 w-4" /> Delete my account
      </button>

      <Modal
        isOpen={open}
        onClose={() => {
          if (busy) return;
          setOpen(false);
          setConfirm('');
          setError(null);
        }}
        title="Delete your account?"
      >
        <div className="space-y-3 text-sm text-ink-700">
          <ul className="list-disc space-y-1 pl-5 text-xs">
            <li>Your name, email, mobile number, addresses, wishlist, cart, coupons and notifications are deleted.</li>
            <li>Any pre-launch shopping list made with this account or its mobile number loses your personal details, and its launch coupon is cancelled.</li>
            <li>You are signed out everywhere and cannot sign in to this account again.</li>
            <li>Past orders and payments are kept, as required for invoices and tax records.</li>
            <li>You can create a new account later with the same Google account or mobile number.</li>
          </ul>
          {error && (
            <p role="alert" className="rounded-xl border border-danger-line bg-danger-soft p-3 text-xs text-danger">
              {error}
            </p>
          )}
          <label className="block text-xs font-semibold text-ink-700" htmlFor="delete-confirm">
            Type <span className="font-mono font-bold">DELETE</span> to confirm
          </label>
          <input
            id="delete-confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value.toUpperCase())}
            autoComplete="off"
            className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink focus:border-danger focus:outline-none"
          />
          <button
            type="button"
            disabled={confirm !== 'DELETE' || busy}
            onClick={() => void submit()}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-danger px-4 text-sm font-bold text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Permanently delete account
          </button>
        </div>
      </Modal>
    </section>
  );
}
