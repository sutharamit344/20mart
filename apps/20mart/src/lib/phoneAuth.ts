'use client';

/**
 * Browser side of mobile OTP sign-in (Firebase Phone Auth). Firebase sends the SMS, runs reCAPTCHA and checks
 * the code; we then exchange the resulting ID token once at /api/auth/phone for a normal 20Mart session and
 * sign out of Firebase. The SDK is loaded lazily, only when a customer starts a phone sign-in.
 * OTP values are never logged or stored.
 */
import type { Auth, ConfirmationResult, RecaptchaVerifier } from 'firebase/auth';

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const phoneSignInEnabled = !!(config.apiKey && config.projectId && config.authDomain);

type AuthModule = typeof import('firebase/auth');
let loaded: Promise<{ auth: Auth; m: AuthModule }> | null = null;
let verifier: RecaptchaVerifier | null = null;

function load() {
  loaded ??= Promise.all([import('firebase/app'), import('firebase/auth')]).then(([app, m]) => {
    const fbApp = app.getApps()[0] ?? app.initializeApp(config);
    const auth = m.getAuth(fbApp);
    auth.useDeviceLanguage();
    return { auth, m };
  });
  loaded.catch(() => (loaded = null));
  return loaded;
}

export class PhoneAuthError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  'auth/invalid-phone-number': 'Enter a valid mobile number.',
  'auth/missing-phone-number': 'Enter your mobile number.',
  'auth/too-many-requests': 'Too many attempts from this device. Please wait a while and try again.',
  'auth/quota-exceeded': 'We cannot send OTPs right now. Please try again later or continue with Google.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
  'auth/invalid-verification-code': 'Incorrect OTP. Please check the code and try again.',
  'auth/missing-verification-code': 'Enter the 6-digit OTP.',
  'auth/code-expired': 'This OTP has expired. Please request a new one.',
  'auth/session-expired': 'This OTP has expired. Please request a new one.',
  'auth/invalid-verification-id': 'Your verification session expired. Please request a new OTP.',
  'auth/captcha-check-failed': 'Security check failed. Please try again.',
  'auth/invalid-app-credential': 'Security check failed. Please try again.',
  'auth/operation-not-allowed': 'Mobile sign-in is not available right now. Please continue with Google.',
  'auth/billing-not-enabled': 'Mobile sign-in is not available right now. Please continue with Google.',
  'auth/unauthorized-domain': 'Mobile sign-in is not available on this site yet. Please continue with Google.',
  'auth/user-disabled': 'This account has been suspended. Please contact support.',
};

const toError = (e: unknown): PhoneAuthError => {
  if (e instanceof PhoneAuthError) return e;
  // Errors without a Firebase code come from the reCAPTCHA widget itself (challenge closed, expired or timed out).
  const code = (e as { code?: string })?.code ?? 'auth/captcha-check-failed';
  if (process.env.NODE_ENV !== 'production') console.warn('[phone-auth]', code, (e as Error)?.message); // Firebase error only, never OTP/number
  const message = MESSAGES[code] ?? 'Something went wrong. Please try again.';
  return new PhoneAuthError(process.env.NODE_ENV !== 'production' ? `${message} [dev: ${code}]` : message, code);
};

function resetVerifier() {
  try {
    verifier?.clear();
  } catch {
    /* already cleared */
  }
  verifier = null;
}

/** Request an OTP for an E.164 number. `recaptchaContainer` is the id of an empty element on the page. */
export async function sendOtp(e164: string, recaptchaContainer: string): Promise<ConfirmationResult> {
  try {
    const { auth, m } = await load();
    if (!verifier) {
      const el = document.getElementById(recaptchaContainer);
      if (el) el.innerHTML = ''; // a cleared verifier leaves its widget behind
      verifier = new m.RecaptchaVerifier(auth, recaptchaContainer, { size: 'invisible' });
    }
    return await m.signInWithPhoneNumber(auth, e164, verifier);
  } catch (e) {
    resetVerifier(); // a used/failed reCAPTCHA token cannot be reused
    throw toError(e);
  }
}

/** Confirm the OTP, exchange the Firebase token for a 20Mart session. Returns where to go next. */
export async function verifyOtp(confirmation: ConfirmationResult, code: string, returnTo: string, mode: 'signin' | 'link' = 'signin'): Promise<string> {
  let idToken: string;
  try {
    const cred = await confirmation.confirm(code);
    idToken = await cred.user.getIdToken();
  } catch (e) {
    throw toError(e);
  }
  let res: Response;
  try {
    res = await fetch('/api/auth/phone', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken, returnTo, mode }),
      credentials: 'same-origin',
    });
  } catch {
    throw new PhoneAuthError(MESSAGES['auth/network-request-failed'], 'network');
  } finally {
    // Our own session is the source of truth; never keep a parallel Firebase session around.
    load()
      .then(({ auth, m }) => m.signOut(auth))
      .catch(() => undefined);
    resetVerifier();
  }
  const body = (await res.json().catch(() => null)) as { redirectTo?: string; error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    const code = body?.error?.code ?? 'server';
    const message = code === 'ACCOUNT_SUSPENDED' ? MESSAGES['auth/user-disabled'] : body?.error?.message ?? 'Something went wrong. Please try again.'; // incl. PHONE_IN_USE
    throw new PhoneAuthError(message, code);
  }
  return body?.redirectTo ?? '/account';
}

/**
 * Confirm the OTP and return the short-lived Firebase ID token WITHOUT creating a 20Mart session
 * (pre-launch registration verifies the number server-side with this token). Firebase is signed out at once.
 */
export async function confirmOtpToken(confirmation: ConfirmationResult, code: string): Promise<string> {
  try {
    const cred = await confirmation.confirm(code);
    return await cred.user.getIdToken();
  } catch (e) {
    throw toError(e);
  } finally {
    load()
      .then(({ auth, m }) => m.signOut(auth))
      .catch(() => undefined);
    resetVerifier();
  }
}
