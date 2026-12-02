'use client';

/**
 * First-touch campaign attribution (UTM tags, campaign page, landing page, referrer host), stored in
 * localStorage for 30 days ONLY while the visitor allows analytics (consent granted and no Global
 * Privacy Control / Do Not Track signal). A later visit WITH new UTM tags replaces it (new campaign
 * touch); plain visits never overwrite it. Sent only when the customer submits a pre-launch registration,
 * and the server drops it again unless that request carries analytics consent.
 *
 * Consent is confirmed with the server once per page load (an outdated consent version counts as no
 * consent), and nothing is written or read before that confirmation.
 *
 * Without consent nothing is stored and any stored value is removed. This visit's own parameters are
 * held in memory only, so if the visitor allows analytics later on the same page load they can still be
 * recorded; earlier visits are never reconstructed.
 */
import { analyticsAllowed, ATTRIBUTION_KEY, clearAttribution, confirmConsent, consentConfirmed, CONSENT_CHANGED_EVENT } from './analytics';

const TTL_MS = 30 * 24 * 3600 * 1000;

export interface Attribution {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  campaignSlug?: string;
  landingPath?: string;
  referrerHost?: string;
}

const slug = (v: string | null, max = 64) => v?.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, max) || undefined;

/** This page load's attribution (memory only, never persisted without consent). */
let visit: { a: Attribution; hasUtm: boolean } | null = null;
let listening = false;

function stored(): (Attribution & { at?: number }) | null {
  try {
    const raw = localStorage.getItem(ATTRIBUTION_KEY);
    const a = raw ? (JSON.parse(raw) as Attribution & { at?: number }) : null;
    if (a && typeof a.at === 'number' && Date.now() - a.at < TTL_MS) return a;
    if (raw) localStorage.removeItem(ATTRIBUTION_KEY); // expired or malformed
    return null;
  } catch {
    return null;
  }
}

function snapshot() {
  const p = new URLSearchParams(window.location.search);
  let referrerHost: string | undefined;
  try {
    const host = document.referrer ? new URL(document.referrer).hostname : '';
    referrerHost = host && host !== window.location.hostname ? host.slice(0, 255) : undefined;
  } catch {
    referrerHost = undefined;
  }
  const campaignPath = window.location.pathname.match(/^\/campaigns\/([a-z0-9-]{1,80})/);
  return {
    hasUtm: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].some((k) => p.get(k)),
    a: {
      utmSource: slug(p.get('utm_source')),
      utmMedium: slug(p.get('utm_medium')),
      utmCampaign: slug(p.get('utm_campaign')),
      utmContent: slug(p.get('utm_content')),
      campaignSlug: campaignPath?.[1],
      landingPath: window.location.pathname.slice(0, 200),
      referrerHost,
    } satisfies Attribution,
  };
}

/** Call once per page load: records this visit (memory), persists it only with analytics consent. */
export function captureAttribution() {
  try {
    visit ??= snapshot();
    if (!listening) {
      listening = true;
      // Consent given or withdrawn later on this page: persist this visit, or erase what is stored.
      window.addEventListener(CONSENT_CHANGED_EVENT, () => persist());
    }
    persist();
  } catch {
    /* storage unavailable */
  }
}

function persist() {
  if (!analyticsAllowed()) {
    clearAttribution();
    return;
  }
  // Only once the server confirms consent for the CURRENT consent version (an outdated choice clears it).
  void confirmConsent().then((ok) => (ok ? write() : clearAttribution()));
}

function write() {
  if (!analyticsAllowed()) return clearAttribution();
  if (!visit || (stored() && !visit.hasUtm)) return;
  try {
    localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify({ ...visit.a, at: Date.now() }));
    visit = { ...visit, hasUtm: false }; // a later consent event must not refresh the first touch
  } catch {
    /* storage unavailable */
  }
}

/** Stored attribution, only while analytics is allowed (otherwise it is removed and nothing is sent). */
export function readAttribution(): Attribution | undefined {
  const ok = consentConfirmed();
  if (ok === false) {
    clearAttribution();
    return undefined;
  }
  if (ok !== true) return undefined; // not confirmed for the current consent version (yet): never sent
  const a = stored();
  if (!a) return undefined;
  const { at: _at, ...rest } = a;
  return rest;
}

/** Test hook: forget this page load's snapshot. */
export function resetAttributionForTests() {
  visit = null;
  listening = false;
}
