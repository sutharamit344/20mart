'use client';

/**
 * First-touch campaign attribution (UTM tags, landing page, referrer host) for this browser, kept for
 * 30 days in localStorage so a visitor who returns later (new tab, next day) is still attributed to the
 * campaign that first brought them. A later visit WITH new UTM tags replaces it (new campaign touch);
 * plain visits never overwrite it. Sent only when the customer submits a pre-launch registration.
 */
const KEY = '20m_attr';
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

function stored(): (Attribution & { at?: number }) | null {
  try {
    const raw = localStorage.getItem(KEY);
    const a = raw ? (JSON.parse(raw) as Attribution & { at?: number }) : null;
    return a && typeof a.at === 'number' && Date.now() - a.at < TTL_MS ? a : null;
  } catch {
    return null;
  }
}

export function captureAttribution() {
  try {
    const p = new URLSearchParams(window.location.search);
    const hasUtm = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].some((k) => p.get(k));
    if (stored() && !hasUtm) return;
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
      utmContent: slug(p.get('utm_content')),
      campaignSlug: campaignPath?.[1],
      landingPath: window.location.pathname.slice(0, 200),
      referrerHost,
    };
    localStorage.setItem(KEY, JSON.stringify({ ...a, at: Date.now() }));
  } catch {
    /* storage unavailable */
  }
}

export function readAttribution(): Attribution | undefined {
  const a = stored();
  if (!a) return undefined;
  const { at: _at, ...rest } = a;
  return rest;
}
