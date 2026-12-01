import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeMobileEdit, normalizeMobileInput } from '@20mart/shared';

/* Storefront browser modules, run against a minimal stubbed browser (no DOM library needed). */
const LIB = '../../../apps/20mart/src/lib';

type Browser = { url: string; consent?: 'granted' | 'denied'; gpc?: boolean; dnt?: boolean; referrer?: string; stored?: Record<string, unknown> };

function browser(b: Browser) {
  const store = new Map<string, string>();
  if (b.stored) store.set('20m_attr', JSON.stringify(b.stored));
  const u = new URL(b.url);
  const win = Object.assign(new EventTarget(), { location: { search: u.search, pathname: u.pathname, hostname: u.hostname, protocol: u.protocol } });
  const doc = { cookie: b.consent ? `20m_consent=1.${b.consent}` : '', referrer: b.referrer ?? '' };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { globalPrivacyControl: b.gpc === true, doNotTrack: b.dnt ? '1' : null });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) });
  // The consent endpoint answers with the cookie the server sets.
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const { analytics } = JSON.parse(init.body) as { analytics: boolean };
    doc.cookie = `20m_consent=1.${analytics ? 'granted' : 'denied'}`;
    return { ok: true, status: 200, json: async () => ({}) };
  });
  return { store, doc, attr: () => (store.has('20m_attr') ? JSON.parse(store.get('20m_attr')!) : null) };
}

async function load() {
  vi.resetModules();
  return { ...(await import(`${LIB}/attribution`)), ...(await import(`${LIB}/analytics`)) };
}

const CAMPAIGN = 'https://20mart.example/shop?utm_source=Instagram&utm_medium=social&utm_campaign=gota-launch&utm_content=reel-1';

afterEach(() => vi.unstubAllGlobals());

describe('campaign attribution (20m_attr) follows analytics consent', () => {
  it('analytics allowed: stores first-touch attribution and returns it for the registration', async () => {
    const b = browser({ url: CAMPAIGN, consent: 'granted', referrer: 'https://l.instagram.com/x' });
    const m = await load();
    m.captureAttribution();
    expect(b.attr()).toMatchObject({ utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'gota-launch', utmContent: 'reel-1', landingPath: '/shop', referrerHost: 'l.instagram.com' });
    expect(m.readAttribution()).toMatchObject({ utmSource: 'instagram', utmCampaign: 'gota-launch' });
    expect(m.readAttribution()).not.toHaveProperty('at');
  });

  it.each([
    ['essential only', { consent: 'denied' as const }],
    ['no choice yet', {}],
    ['Global Privacy Control', { consent: 'granted' as const, gpc: true }],
    ['Do Not Track', { consent: 'granted' as const, dnt: true }],
  ])('%s: stores nothing, removes an existing value and sends nothing', async (_label, opts) => {
    const b = browser({ url: CAMPAIGN, stored: { utmSource: 'old', at: Date.now() }, ...opts });
    const m = await load();
    m.captureAttribution();
    expect(b.store.has('20m_attr')).toBe(false);
    expect(m.readAttribution()).toBeUndefined();
  });

  it('withdrawal ("Essential only" later) erases stored attribution at once', async () => {
    const b = browser({ url: CAMPAIGN, consent: 'granted' });
    const m = await load();
    m.captureAttribution();
    expect(b.attr()).not.toBeNull();
    const pending = m.saveConsent(false);
    expect(b.store.has('20m_attr')).toBe(false); // before the server answers
    await pending;
    expect(b.store.has('20m_attr')).toBe(false);
    expect(m.readAttribution()).toBeUndefined();
  });

  it('consent given later on the same page load records only this visit', async () => {
    const b = browser({ url: CAMPAIGN });
    const m = await load();
    m.captureAttribution();
    expect(b.store.has('20m_attr')).toBe(false);
    await m.saveConsent(true);
    expect(b.attr()).toMatchObject({ utmSource: 'instagram', utmCampaign: 'gota-launch', landingPath: '/shop' });
  });

  it('keeps first touch for plain visits, replaces it on a new campaign visit, and expires after 30 days', async () => {
    const first = { utmSource: 'whatsapp', utmCampaign: 'diwali', landingPath: '/', at: Date.now() - 86_400_000 };
    let b = browser({ url: 'https://20mart.example/product/x', consent: 'granted', stored: first });
    (await load()).captureAttribution();
    expect(b.attr()).toEqual(first);

    b = browser({ url: CAMPAIGN, consent: 'granted', stored: first });
    (await load()).captureAttribution();
    expect(b.attr()).toMatchObject({ utmSource: 'instagram' });

    b = browser({ url: 'https://20mart.example/', consent: 'granted', stored: { ...first, at: Date.now() - 31 * 86_400_000 } });
    const m = await load();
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
