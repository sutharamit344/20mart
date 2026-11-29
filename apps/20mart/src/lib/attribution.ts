'use client';

/**
 * First-touch campaign attribution for this browser tab (UTM tags, landing page, referrer host).
 * Kept only in sessionStorage and sent only when a customer submits a pre-launch registration.
 */
const KEY = '20m_attr';

export interface Attribution {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  campaignSlug?: string;
  landingPath?: string;
  referrerHost?: string;
}

const slug = (v: string | null, max = 64) => v?.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, max) || undefined;

export function captureAttribution() {
  try {
    if (sessionStorage.getItem(KEY)) return;
    const p = new URLSearchParams(window.location.search);
    let referrerHost: string | undefined;
    try {
      const host = document.referrer ? new URL(document.referrer).hostname : '';
      referrerHost = host && host !== window.location.hostname ? host.slice(0, 255) : undefined;
    } catch {
      referrerHost = undefined;
    }
    const campaignPath = window.location.pathname.match(/^\/campaigns\/([a-z0-9-]{1,80})/);
    const a: Attribution = {
      utmSource: slug(p.get('utm_source')),
      utmMedium: slug(p.get('utm_medium')),
      utmCampaign: slug(p.get('utm_campaign')),
      campaignSlug: campaignPath?.[1],
      landingPath: window.location.pathname.slice(0, 200),
      referrerHost,
    };
    sessionStorage.setItem(KEY, JSON.stringify(a));
  } catch {
    /* storage unavailable */
  }
}

export function readAttribution(): Attribution | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Attribution) : undefined;
  } catch {
    return undefined;
  }
}
