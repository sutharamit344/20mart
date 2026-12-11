'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Logo } from '@20mart/ui';
import { Loader2, AlertCircle, ArrowLeft } from 'lucide-react';
import { useStore } from '../lib/store';
import { phoneSignInEnabled } from '../lib/phoneAuth';
import { PhoneSignIn, type PhoneStep } from './PhoneSignIn';

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled. Please try again.',
  expired: 'Your sign-in session expired. Please try again.',
  email_unverified: 'Your Google email address is not verified. Verify it with Google and try again.',
  suspended: 'This account has been suspended. Please contact support.',
  link_required:
    'An account with this email already exists. Please sign in with your original method to link Google.',
  google_not_configured: 'Google sign-in is not available right now. Please try again later.',
  rate_limited: 'Too many attempts. Please wait a minute and try again.',
  failed: 'We could not sign you in with Google. Please try again.',
  server_error: 'Something went wrong. Please try again.',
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

export function AuthPanel() {
  const router = useRouter();
  const params = useSearchParams();
  const { authStatus } = useStore();
  const [redirecting, setRedirecting] = useState(false);
  const [phoneStep, setPhoneStep] = useState<PhoneStep>('phone');

  const errorCode = params.get('error');
  const error = errorCode ? ERROR_MESSAGES[errorCode] ?? ERROR_MESSAGES.failed : null;
  const returnTo = params.get('returnTo') ?? '/account';
  const inquirySignIn = returnTo === '/contact' || returnTo.startsWith('/contact?');
  const otpStep = phoneSignInEnabled && phoneStep === 'otp';

  // Already signed in → go straight to the destination.
  useEffect(() => {
    if (authStatus === 'authenticated') router.replace(returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/account');
  }, [authStatus, returnTo, router]);

  const startGoogle = () => {
    setRedirecting(true);
    window.location.assign(`/api/auth/google?returnTo=${encodeURIComponent(returnTo)}`);
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-7xl flex-col items-center justify-center gap-3 px-4 py-8 sm:px-6">
      <div className="w-full max-w-md">
        <a href="/" className="inline-flex items-center gap-1 rounded-md text-xs font-semibold text-ink-600 hover:text-brand-green focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/40">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to shopping
        </a>
      </div>
      <div className="w-full max-w-md rounded-2xl border border-line-subtle bg-surface p-4 sm:p-8 shadow-card space-y-5">
        <div className="text-center space-y-2">
          <div className="flex justify-center mb-2">
            <Logo size="lg" showTagline={true} />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-ink">{otpStep ? 'Verify your mobile number' : 'Welcome to 20Mart'}</h1>
          {!otpStep && (
            <p className="text-xs text-ink-500">{inquirySignIn ? 'Sign in with your mobile number to continue to your inquiry.' : phoneSignInEnabled ? 'Sign in or create your account.' : 'Sign in or create your account in one tap with Google.'}</p>
          )}
        </div>

        {error && !otpStep && (
          <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-xs text-danger">
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
            <span>{error}</span>
          </div>
        )}

        {phoneSignInEnabled && <PhoneSignIn returnTo={returnTo} onStepChange={setPhoneStep} />}

        {inquirySignIn && !phoneSignInEnabled && <p role="alert" className="text-xs text-danger">Mobile sign-in is temporarily unavailable. Please try again later.</p>}

        {!otpStep && !inquirySignIn && (
          <>
            {phoneSignInEnabled && (
              <div className="flex items-center gap-3 text-2xs font-semibold uppercase tracking-wider text-ink-400" aria-hidden="true">
                <span className="h-px flex-1 bg-line-subtle" />
                or
                <span className="h-px flex-1 bg-line-subtle" />
              </div>
            )}

            <button
              type="button"
              onClick={startGoogle}
              disabled={redirecting || authStatus === 'authenticated'}
              className="flex w-full h-12 items-center justify-center gap-3 rounded-xl border border-line-strong bg-surface px-4 text-sm font-bold text-ink-800 transition-all hover:bg-surface-muted hover:border-ink-400 active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-brand-orange/40 disabled:opacity-70 disabled:cursor-wait"
            >
              {redirecting ? <Loader2 className="h-5 w-5 animate-spin text-ink-500" /> : <GoogleMark />}
              <span>{redirecting ? 'Redirecting to Google…' : 'Continue with Google'}</span>
            </button>
          </>
        )}

        <p className="text-center text-2xs text-ink-400">
          By continuing you agree to our{' '}
          <a href="/terms" className="font-semibold text-ink-600 hover:text-brand-orange">
            Terms
          </a>{' '}
          and{' '}
          <a href="/privacy" className="font-semibold text-ink-600 hover:text-brand-orange">
            Privacy Policy
          </a>
          .
        </p>
      </div>
    </div>
  );
}
