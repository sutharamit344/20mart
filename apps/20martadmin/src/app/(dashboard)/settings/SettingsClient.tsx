'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy } from 'lucide-react';
import { Button } from '@20mart/ui';
import { api, errMsg } from '../../../lib/api';
import { useAdmin } from '../../../lib/admin-store';
import { inputCls, labelCls, Panel } from '../../../components/ui';

const parsePins = (s: string) => [...new Set(s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
const PIN = /^[1-9]\d{5}$/;

/** Pre-launch mode switch (the same store setting as Delivery & payments). */
export function PrelaunchModeToggle({ initial, canEdit, orderingOpen = true }: { initial: boolean; canEdit: boolean; orderingOpen?: boolean }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async (next: boolean) => {
    setBusy(true);
    try {
      const r = await api<{ prelaunchMode: boolean }>('/api/admin/settings/prelaunch-mode', { method: 'PATCH', body: { prelaunchMode: next } });
      setOn(r.prelaunchMode);
      showToast(r.prelaunchMode ? 'Pre-launch mode is ON' : 'Pre-launch mode is OFF');
      router.refresh();
    } catch (e) {
      showToast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Pre-launch mode" bodyClassName="p-3 sm:p-4">
      <label className={`flex items-start gap-2.5 text-xs ${!canEdit ? 'opacity-70' : ''}`}>
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-green" checked={on} disabled={!canEdit || busy} onChange={(e) => save(e.target.checked)} />
        <span>
          <span className="block font-semibold text-ink">{on
              ? 'ON — customers save shopping lists; real ordering is refused'
              : orderingOpen
                ? 'OFF — normal ordering'
                : 'OFF — ordering is currently closed (delivery or payment is off under Delivery & payments)'}</span>
          <span className="text-2xs text-ink-500">Takes effect immediately. Product pages may take up to a minute to refresh.</span>
        </span>
      </label>
    </Panel>
  );
}

interface Target {
  areaName: string;
  targetPincodes: string[];
  goalRegistrations: number;
}

/** Launch target used by the pre-launch demand dashboard (versioned, with change notes). */
export function LaunchTargetForm({ initial, version, canEdit }: { initial: Target; version: number; canEdit: boolean }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [area, setArea] = useState(initial.areaName);
  const [pins, setPins] = useState(initial.targetPincodes.join(', '));
  const [goal, setGoal] = useState(String(initial.goalRegistrations));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const list = parsePins(pins);
    const bad = list.filter((p) => !PIN.test(p));
    if (!list.length) return showToast('Add at least one PIN code');
    if (bad.length) return showToast(`Invalid PIN code(s): ${bad.join(', ')}`);
    setBusy(true);
    try {
      await api('/api/admin/settings/prelaunch_target', { method: 'PUT', body: { values: { areaName: area, targetPincodes: list, goalRegistrations: Number(goal) }, expectedVersion: version, note } });
      showToast('Launch target saved');
      setNote('');
      router.refresh();
    } catch (err) {
      showToast(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Launch target" bodyClassName="p-3 sm:p-4">
      <form onSubmit={save} className="text-xs">
        <fieldset disabled={!canEdit || busy} className="space-y-3">
          <p className="text-ink-500">Shown as the progress bar on Analytics → Pre-launch demand. Registrations from any of these PIN codes count toward the goal.</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="space-y-1">
              <span className={labelCls}>Launch area name</span>
              <input className={inputCls} value={area} maxLength={80} onChange={(e) => setArea(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>Target PIN codes</span>
              <input className={inputCls} value={pins} placeholder="382481" onChange={(e) => setPins(e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>Goal (unique registrations)</span>
              <input className={inputCls} type="number" min={1} value={goal} onChange={(e) => setGoal(e.target.value)} />
            </label>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[220px] flex-1 space-y-1">
                <span className={labelCls}>Change note (optional)</span>
                <input className={inputCls} value={note} maxLength={200} placeholder="Why is this changing?" onChange={(e) => setNote(e.target.value)} />
              </label>
              <Button type="submit" size="sm">
                Save target
              </Button>
            </div>
          )}
          <p className="text-2xs text-ink-400">Version {version || 'default'}{!canEdit ? ' · read-only (needs settings.update)' : ''}</p>
        </fieldset>
      </form>
    </Panel>
  );
}

interface AnalyticsSettings {
  behavioralRetentionDays: number;
  operationalRetentionDays: number;
  cartAbandonmentHours: number;
  sessionIdleMinutes: number;
  consentVersion: number;
}

/** Analytics & privacy settings (existing AnalyticsSettings; edits need analytics.manage). */
export function AnalyticsSettingsForm({ initial, version: initialVersion, canEdit }: { initial: AnalyticsSettings; version: number; canEdit: boolean }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(initialVersion);
  const field = (k: keyof AnalyticsSettings, label: string, hint: string, min: number, max: number) => (
    <label className="space-y-1">
      <span className={labelCls}>{label}</span>
      <input className={inputCls} type="number" min={min} max={max} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} />
      <span className="block text-2xs text-ink-400">{hint}</span>
    </label>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const saved = await api<{ version: number }>('/api/admin/analytics/settings', { method: 'PUT', body: { ...s, expectedVersion: version } });
      setVersion(saved.version);
      showToast('Analytics settings saved');
      router.refresh();
    } catch (err) {
      showToast(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Analytics & privacy" bodyClassName="p-3 sm:p-4">
      <form onSubmit={save} className="text-xs">
        <fieldset disabled={!canEdit || busy} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {field('behavioralRetentionDays', 'Browsing data kept (days)', 'Consent-only events (views, impressions). 30–730.', 30, 730)}
            {field('operationalRetentionDays', 'Shopping events kept (days)', 'Cart, checkout and order events. 30–3650.', 30, 3650)}
            {field('cartAbandonmentHours', 'Cart abandoned after (hours)', 'For abandoned-cart reports. 1–720.', 1, 720)}
            {field('sessionIdleMinutes', 'Session idle timeout (minutes)', '5–240.', 5, 240)}
            {field('consentVersion', 'Consent version', 'Increase to ask every visitor for consent again.', 1, 9999)}
          </div>
          {canEdit ? (
            <Button type="submit" size="sm">
              Save analytics settings
            </Button>
          ) : (
            <p className="text-2xs text-ink-400">Read-only (needs analytics.manage).</p>
          )}
          <p className="text-2xs text-ink-400">Version {version}</p>
        </fieldset>
      </form>
    </Panel>
  );
}

const slug = (v: string) => v.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_.-]/g, '').slice(0, 64);

/** Builds correctly tagged campaign links (e.g. for Instagram) so registrations are attributed. */
export function CampaignLinkBuilder({ storeUrl }: { storeUrl: string }) {
  const { showToast } = useAdmin();
  const [f, setF] = useState({ path: '/shop', source: 'instagram', medium: 'social', campaign: 'gota-launch', content: '' });
  const url = useMemo(() => {
    const u = new URL(f.path.startsWith('/') ? f.path : `/${f.path}`, storeUrl);
    const set = (k: string, v: string) => (slug(v) ? u.searchParams.set(k, slug(v)) : u.searchParams.delete(k));
    set('utm_source', f.source);
    set('utm_medium', f.medium);
    set('utm_campaign', f.campaign);
    set('utm_content', f.content);
    return u.toString();
  }, [f, storeUrl]);
  const field = (k: keyof typeof f, label: string, placeholder: string) => (
    <label className="space-y-1">
      <span className={labelCls}>{label}</span>
      <input className={inputCls} value={f[k]} placeholder={placeholder} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <Panel title="Campaign link builder" bodyClassName="p-3 sm:p-4">
      <div className="space-y-3 text-xs">
        <p className="text-ink-500">
          Use these links in posts, stories and ads. The first campaign a visitor arrives from is saved for 30 days and attached to their pre-launch registration. Use the same source and campaign when you record spend.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {field('path', 'Page', '/shop')}
          {field('source', 'Source (utm_source)', 'instagram')}
          {field('medium', 'Medium (utm_medium)', 'social')}
          {field('campaign', 'Campaign (utm_campaign)', 'gota-launch')}
          {field('content', 'Content (utm_content)', 'reel-1')}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line-subtle bg-surface-page p-2">
          <code className="min-w-0 flex-1 break-all text-2xs text-ink-700">{url}</code>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                showToast('Link copied');
              } catch {
                showToast('Copy failed — select the link and copy it manually');
              }
            }}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden /> Copy
          </Button>
        </div>
      </div>
    </Panel>
  );
}
