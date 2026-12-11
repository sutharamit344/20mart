'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import { AlertCircle, ArrowLeft, Loader2, Smartphone } from 'lucide-react';
import { confirmOtpToken, PhoneAuthError, sendOtp, verifyOtp } from '../lib/phoneAuth';
import { mobileChangeHandler } from '../lib/mobile-input';

// 20Mart delivers only in India, so the country code is fixed.
const DIAL = '+91';
const MOBILE = /^[6-9]\d{9}$/;

const RESEND_SECONDS = 30;
const OTP_LENGTH = 6;
const RECAPTCHA_ID = 'phone-auth-recaptcha';

export type PhoneStep = 'phone' | 'otp';

/**
 * Mobile number + OTP sign-in, rendered inside the existing auth card. Reports its step so the card can adapt.
 * With `onVerified` it only verifies the number (no 20Mart session is created) and hands back the Firebase ID token.
 */
export function PhoneSignIn({
  returnTo,
  onStepChange,
  mode = 'signin',
  onVerified,
}: {
  returnTo: string;
  onStepChange?: (step: PhoneStep) => void;
  mode?: 'signin' | 'link';
  onVerified?: (idToken: string, e164: string) => void;
}) {
  const [step, setStep] = useState<PhoneStep>('phone');
  const [number, setNumber] = useState('');
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [cooldown, setCooldown] = useState(0);
  const confirmation = useRef<ConfirmationResult | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const inFlight = useRef(false);
  const cardTop = useRef<HTMLDivElement>(null);

  const clean = number.replace(/\D/g, '');
  const valid = MOBILE.test(clean);
  const e164 = `${DIAL}${clean}`;
  const validation = touched && clean.length > 0 && !valid ? 'Enter a valid 10-digit mobile number.' : null;

  useEffect(() => onStepChange?.(step), [step, onStepChange]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (step !== 'otp' || sending || verifying) return;
    const id = requestAnimationFrame(() => {
      inputs.current[0]?.focus();
      cardTop.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); // keep the boxes above the mobile keyboard
    });
    return () => cancelAnimationFrame(id);
  }, [step, sending, verifying]);

  const request = async () => {
    if (inFlight.current) return;
    setTouched(true);
    if (!valid) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    try {
      confirmation.current = await sendOtp(e164, RECAPTCHA_ID);
      setDigits(Array(OTP_LENGTH).fill(''));
      setCooldown(RESEND_SECONDS);
      setStep('otp');
    } catch (e) {
      setError(e instanceof PhoneAuthError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const submit = useCallback(
    async (code: string) => {
      if (inFlight.current || !confirmation.current || code.length !== OTP_LENGTH) return;
      inFlight.current = true;
      setVerifying(true);
      setError(null);
      try {
        if (onVerified) {
          const idToken = await confirmOtpToken(confirmation.current, code);
          confirmation.current = null;
          inFlight.current = false;
          setVerifying(false);
          onVerified(idToken, e164);
          return;
        }
        const to = await verifyOtp(confirmation.current, code, returnTo, mode);
        window.location.assign(to); // full load so the header, cart and account pick up the new session
        return; // keep the loading state while navigating
      } catch (e) {
        const err = e instanceof PhoneAuthError ? e : new PhoneAuthError('Something went wrong. Please try again.', 'unknown');
        setError(err.message);
        setDigits(Array(OTP_LENGTH).fill(''));
        // A wrong code can be retried with the same OTP session; anything else needs a fresh OTP.
        if (err.code !== 'auth/invalid-verification-code') {
          confirmation.current = null;
          setCooldown(0);
        }
        requestAnimationFrame(() => inputs.current[0]?.focus());
      }
      inFlight.current = false;
      setVerifying(false);
    },
    [returnTo, mode, onVerified, e164]
  );

  const fill = (start: number, raw: string) => {
    const chars = raw.replace(/\D/g, '').slice(0, OTP_LENGTH - start).split('');
    if (!chars.length) return;
    const next = [...digits];
    chars.forEach((c, i) => (next[start + i] = c));
    setDigits(next);
    const code = next.join('');
    if (code.length === OTP_LENGTH && !next.includes('')) {
      inputs.current[OTP_LENGTH - 1]?.blur();
      void submit(code);
    } else {
      inputs.current[Math.min(start + chars.length, OTP_LENGTH - 1)]?.focus();
    }
  };

  const onDigitChange = (i: number, value: string) => {
    if (verifying) return;
    if (value === '') {
      const next = [...digits];
      next[i] = '';
      setDigits(next);
      return;
    }
    // Typing over an existing digit yields two chars → keep the new one. Autofill/paste may deliver the whole code.
    fill(i, digits[i] && value.length === 2 ? value.replace(digits[i], '') || value.slice(-1) : value);
  };

  const onDigitKey = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) {
      e.preventDefault();
      const next = [...digits];
      next[i - 1] = '';
      setDigits(next);
      inputs.current[i - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && i > 0) inputs.current[i - 1]?.focus();
    else if (e.key === 'ArrowRight' && i < OTP_LENGTH - 1) inputs.current[i + 1]?.focus();
  };

  const changeNumber = () => {
    confirmation.current = null;
    setDigits(Array(OTP_LENGTH).fill(''));
    setError(null);
    setCooldown(0);
    setStep('phone');
  };

  const masked = `${DIAL} ${clean}`;
  const needsNewOtp = step === 'otp' && !confirmation.current && !verifying;

  return (
    <div ref={cardTop} className="space-y-4 scroll-mt-24">
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-xs text-danger">
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
          <span>{error}</span>
        </div>
      )}

      {step === 'phone' ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void request();
          }}
          className="space-y-3"
        >
          <label htmlFor="phone-number" className="block text-xs font-semibold text-ink-700">
            Mobile number
          </label>
          <div className={`flex h-12 overflow-hidden rounded-xl border bg-surface transition-colors focus-within:ring-2 focus-within:ring-brand-orange/40 ${validation ? 'border-danger' : 'border-line-strong focus-within:border-brand-green'}`}>
            <span className="flex shrink-0 items-center gap-1.5 border-r border-line-subtle bg-surface-muted px-3 text-sm font-semibold text-ink-800" aria-label="Country code India +91">
              <span className="text-2xs font-bold text-ink-500">IN</span>
              {DIAL}
            </span>
            <input
              id="phone-number"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="98765 43210"
              value={number}
              onChange={mobileChangeHandler(number, setNumber)}
              onBlur={() => setTouched(true)}
              disabled={sending}
              aria-invalid={!!validation}
              aria-describedby={validation ? 'phone-error' : undefined}
              className="min-w-0 flex-1 bg-transparent px-3 text-base text-ink placeholder:text-ink-400 focus:outline-none"
            />
          </div>
          {validation && (
            <p id="phone-error" className="text-2xs font-medium text-danger">
              {validation}
            </p>
          )}
          <button
            type="submit"
            disabled={sending || (touched && !valid)}
            className="flex w-full h-12 items-center justify-center gap-2 rounded-xl bg-brand-green px-4 text-sm font-bold text-white transition-all hover:bg-brand-green-hover active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-brand-orange/40 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Smartphone className="h-5 w-5" />}
            <span>{sending ? 'Sending OTP…' : mode === 'link' || onVerified ? 'Send OTP to verify' : 'Send OTP'}</span>
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-center text-xs text-ink-500">
            Enter the 6-digit OTP sent to <span className="font-bold text-ink-800 whitespace-nowrap">{masked}</span>
          </p>
          <div className="mx-auto grid w-full max-w-[20rem] grid-cols-6 gap-1.5 sm:gap-2" role="group" aria-label="One-time password">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => {
                  inputs.current[i] = el;
                }}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete={i === 0 ? 'one-time-code' : 'off'}
                autoFocus={i === 0}
                aria-label={`Digit ${i + 1}`}
                value={d}
                maxLength={i === 0 ? OTP_LENGTH : 1}
                disabled={verifying || needsNewOtp}
                onChange={(e) => onDigitChange(i, e.target.value)}
                onKeyDown={(e) => onDigitKey(i, e)}
                onPaste={(e) => {
                  e.preventDefault();
                  fill(i, e.clipboardData.getData('text'));
                }}
                onFocus={(e) => e.target.select()}
                className="h-12 w-full min-w-0 sm:h-14 rounded-xl border border-line-strong bg-surface text-center text-lg font-bold text-ink focus:border-brand-green focus:outline-none focus:ring-2 focus:ring-brand-orange/40 disabled:bg-surface-muted"
              />
            ))}
          </div>

          {verifying && (
            <p className="flex items-center justify-center gap-2 text-xs font-semibold text-brand-green" aria-live="polite">
              <Loader2 className="h-4 w-4 animate-spin" /> Verifying…
            </p>
          )}

          <div className="flex items-center justify-between gap-2 text-xs">
            <button type="button" onClick={changeNumber} disabled={verifying} className="inline-flex items-center gap-1 font-semibold text-ink-600 hover:text-brand-green disabled:opacity-50">
              <ArrowLeft className="h-3.5 w-3.5" /> Change number
            </button>
            {cooldown > 0 && !needsNewOtp ? (
              <span className="text-ink-400" aria-live="polite">
                Resend OTP in 0:{String(cooldown).padStart(2, '0')}
              </span>
            ) : (
              <button type="button" onClick={() => void request()} disabled={sending || verifying} className="inline-flex items-center gap-1 font-bold text-brand-orange hover:underline disabled:opacity-50">
                {sending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {needsNewOtp ? 'Send a new OTP' : 'Resend OTP'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Invisible reCAPTCHA required by Firebase Phone Auth. */}
      <div id={RECAPTCHA_ID} />
    </div>
  );
}
