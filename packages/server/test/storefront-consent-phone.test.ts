import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeMobileEdit, normalizeMobileInput, parseConsent } from '@20mart/shared';

/* Storefront browser modules, run against a minimal stubbed browser (no DOM library needed). */
const LIB = '../../../apps/20mart/src/lib';

type Browser = {
  url: string;
  /** Raw consent cookie value, e.g. "1.granted" (version.choice). */
  cookie?: string;
  /** The server's current consent version (AnalyticsSettings.consentVersion). */
  serverVersion?: number;
  gpc?: boolean;
  dnt?: boolean;
  referrer?: string;
  stored?: Record<string, unknown>;
};

function browser(b: Browser) {
  const serverVersion = b.serverVersion ?? 1;
  const store = new Map<string, string>();
  if (b.stored) store.set('20m_attr', JSON.stringify(b.stored));
  const u = new URL(b.url);
  const win = Object.assign(new EventTarget(), { location: { search: u.search, pathname: u.pathname, hostname: u.hostname, protocol: u.protocol } });
  const doc = { cookie: b.cookie ? `20m_consent=${b.cookie}` : '', referrer: b.referrer ?? '' };
  const prompts: { outdated: boolean }[] = [];
  win.addEventListener('20m:consent-open', (e) => prompts.push({ outdated: (e as CustomEvent).detail?.outdated === true }));
  const optOut = b.gpc === true || b.dnt === true;
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { globalPrivacyControl: b.gpc === true, doNotTrack: b.dnt ? '1' : null });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) });
  // A tiny stand-in for /api/analytics/consent using the server's real version rule (parseConsent).
  vi.stubGlobal('fetch', async (_url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === 'POST') {
      const { analytics } = JSON.parse(init.body!) as { analytics: boolean };
      doc.cookie = `20m_consent=${serverVersion}.${analytics ? 'granted' : 'denied'}`;
      return { ok: true, status: 200, json: async () => ({ analytics: analytics ? 'granted' : 'denied' }) };
    }
    const raw = /20m_consent=([^;]*)/.exec(doc.cookie)?.[1];
    return { ok: true, status: 200, json: async () => ({ analytics: optOut ? 'denied' : parseConsent(raw, serverVersion), version: serverVersion, browserOptOut: optOut }) };
  });
  return { store, doc, prompts, attr: () => (store.has('20m_attr') ? JSON.parse(store.get('20m_attr')!) : null) };
}

async function load() {
  vi.resetModules();
  return { ...(await import(`${LIB}/attribution`)), ...(await import(`${LIB}/analytics`)) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

const CAMPAIGN = 'https://20mart.example/shop?utm_source=Instagram&utm_medium=social&utm_campaign=gota-launch&utm_content=reel-1';
const OLD = { utmSource: 'whatsapp', utmCampaign: 'old-campaign', landingPath: '/', at: Date.now() - 86_400_000 };

afterEach(() => vi.unstubAllGlobals());

describe('campaign attribution (20m_attr) follows analytics consent', () => {
  it('analytics allowed (current version): stores first-touch attribution and returns it for the registration', async () => {
    const b = browser({ url: CAMPAIGN, cookie: '1.granted', referrer: 'https://l.instagram.com/x' });
    const m = await load();
    m.captureAttribution();
    await settle();
    expect(b.attr()).toMatchObject({ utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'gota-launch', utmContent: 'reel-1', landingPath: '/shop', referrerHost: 'l.instagram.com' });
    expect(m.readAttribution()).toMatchObject({ utmSource: 'instagram', utmCampaign: 'gota-launch' });
    expect(m.readAttribution()).not.toHaveProperty('at');
    expect(b.prompts).toEqual([]);
  });

  it('nothing is written or read before the server confirms consent', async () => {
    const b = browser({ url: CAMPAIGN, cookie: '1.granted', stored: OLD });
    const m = await load();
    m.captureAttribution();
    expect(m.readAttribution()).toBeUndefined(); // not confirmed yet: never sent
    expect(b.attr()).toEqual(OLD); // and not yet replaced
    await settle();
    expect(m.readAttribution()).toMatchObject({ utmSource: 'instagram' });
  });

  it.each([
    ['essential only', { cookie: '1.denied' }],
    ['no choice yet', {}],
    ['Global Privacy Control', { cookie: '1.granted', gpc: true }],
    ['Do Not Track', { cookie: '1.granted', dnt: true }],
  ])('%s: stores nothing, removes an existing value and sends nothing', async (_label, opts) => {
    const b = browser({ url: CAMPAIGN, stored: OLD, ...opts });
    const m = await load();
    m.captureAttribution();
    await settle();
    expect(b.store.has('20m_attr')).toBe(false);
    expect(m.readAttribution()).toBeUndefined();
  });

  it('outdated consent version: an existing value is deleted, never read or reused, and the visitor is asked again', async () => {
    // Consent given under version 1; the wording changed and the server is now on version 2.
    const b = browser({ url: CAMPAIGN, cookie: '1.granted', serverVersion: 2, stored: OLD });
    const m = await load();
    m.captureAttribution();
    expect(m.readAttribution()).toBeUndefined();
    await settle();
    expect(b.store.has('20m_attr')).toBe(false);
    expect(m.readAttribution()).toBeUndefined();
    expect(b.prompts).toEqual([{ outdated: true }]); // a fresh question, not "current choice: allowed"
    // A later plain visit under the outdated choice still keeps nothing.
    const later = browser({ url: 'https://20mart.example/', cookie: '1.granted', serverVersion: 2, stored: OLD });
    const again = await load();
    again.captureAttribution();
    await settle();
    expect(later.store.has('20m_attr')).toBe(false);
    expect(again.readAttribution()).toBeUndefined();
  });

  it('outdated consent, then allowed again under the current version: records only this visit', async () => {
    const b = browser({ url: CAMPAIGN, cookie: '1.granted', serverVersion: 2, stored: OLD });
    const m = await load();
    m.captureAttribution();
    await settle();
    expect(b.attr()).toBeNull();
    await m.saveConsent(true);
    await settle();
    expect(b.doc.cookie).toBe('20m_consent=2.granted');
    expect(b.attr()).toMatchObject({ utmSource: 'instagram', utmCampaign: 'gota-launch' });
    expect(m.readAttribution()).toMatchObject({ utmSource: 'instagram' });
  });

  it('withdrawal ("Essential only" later) erases stored attribution at once', async () => {
    const b = browser({ url: CAMPAIGN, cookie: '1.granted' });
    const m = await load();
    m.captureAttribution();
    await settle();
    expect(b.attr()).not.toBeNull();
    const pending = m.saveConsent(false);
    expect(b.store.has('20m_attr')).toBe(false); // before the server answers
    await pending;
    await settle();
    expect(b.store.has('20m_attr')).toBe(false);
    expect(m.readAttribution()).toBeUndefined();
  });

  it('consent given later on the same page load records only this visit', async () => {
    const b = browser({ url: CAMPAIGN });
    const m = await load();
    m.captureAttribution();
    await settle();
    expect(b.store.has('20m_attr')).toBe(false);
    await m.saveConsent(true);
    await settle();
    expect(b.attr()).toMatchObject({ utmSource: 'instagram', utmCampaign: 'gota-launch', landingPath: '/shop' });
  });

  it('keeps first touch for plain visits, replaces it on a new campaign visit, and expires after 30 days', async () => {
    let b = browser({ url: 'https://20mart.example/product/x', cookie: '1.granted', stored: OLD });
    (await load()).captureAttribution();
    await settle();
    expect(b.attr()).toEqual(OLD);

    b = browser({ url: CAMPAIGN, cookie: '1.granted', stored: OLD });
    (await load()).captureAttribution();
    await settle();
    expect(b.attr()).toMatchObject({ utmSource: 'instagram' });

    b = browser({ url: 'https://20mart.example/', cookie: '1.granted', stored: { ...OLD, at: Date.now() - 31 * 86_400_000 } });
    const m = await load();
    await m.confirmConsent();
    expect(m.readAttribution()).toBeUndefined(); // expired value is not sent
    expect(b.store.has('20m_attr')).toBe(false);
  });
});

describe('mobile number input normalisation', () => {
  const edit = (raw: string, previous = '', caret = raw.length) => normalizeMobileEdit(raw, caret, previous);

  it('keeps a 10-digit number', () => expect(normalizeMobileInput('9876543210')).toBe('9876543210'));
  it('11 digits starting with 9 keeps the first 10 (never drops the first digit)', () => expect(normalizeMobileInput('98765432101')).toBe('9876543210'));
  it('11 digits starting with 0 strips the trunk 0', () => expect(normalizeMobileInput('09876543210')).toBe('9876543210'));
  it('12 digits starting with 91 strips the country code', () => expect(normalizeMobileInput('919876543210')).toBe('9876543210'));
  it('a pasted +91 number', () => expect(normalizeMobileInput('+91 98765 43210')).toBe('9876543210'));
  it('leading/trailing spaces and punctuation', () => {
    expect(normalizeMobileInput('  (+91) 98765-43210.  ')).toBe('9876543210');
    expect(normalizeMobileInput(' 098765 43210 ')).toBe('9876543210');
    expect(normalizeMobileInput('98765.43210')).toBe('9876543210');
  });
  it('does not strip 91 or 0 from numbers that are not exactly prefix + 10 digits', () => {
    expect(normalizeMobileInput('9198765432')).toBe('9198765432'); // a real 10-digit number starting 91
    expect(normalizeMobileInput('91987654321')).toBe('9198765432'); // 11 digits: no country-code strip
  });
  it('typing an eleventh digit is ignored, wherever the cursor is', () => {
    expect(edit('98765432101', '9876543210')).toEqual({ value: '9876543210', caret: 10 });
    expect(edit('91987654321', '9198765432')).toEqual({ value: '9198765432', caret: 10 });
    expect(edit('98765432310', '9876543210', 8)).toEqual({ value: '9876543210', caret: 7 }); // typed mid-number
    expect(edit('09876543210', '9876543210', 1)).toEqual({ value: '9876543210', caret: 0 });
  });
  it('deleting digits after normalisation behaves normally', () => {
    const pasted = edit('+91 98765 43210');
    expect(pasted).toEqual({ value: '9876543210', caret: 10 });
    expect(edit('987654321', pasted.value)).toEqual({ value: '987654321', caret: 9 }); // backspace at end
    expect(edit('98765321', '987654321', 5)).toEqual({ value: '98765321', caret: 5 }); // delete in the middle
    expect(edit('', '98765321')).toEqual({ value: '', caret: 0 });
  });
  it('keeps the cursor beside the edited digit when punctuation is removed', () => {
    expect(edit('98765 4', '98765', 7)).toEqual({ value: '987654', caret: 6 });
    expect(edit('+91 98765 43210', '', 9)).toEqual({ value: '9876543210', caret: 5 }); // after "98765"
  });
});
