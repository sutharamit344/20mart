'use client';

import React, { useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Trash2 } from 'lucide-react';
import { Button } from '@20mart/ui';
import { paiseToRupeeInput, parseRupeesToPaise } from '@20mart/shared';
import { api, errMsg } from '../../../../lib/api';
import { useAdmin } from '../../../../lib/admin-store';
import { formatINR, inputCls, labelCls, Panel } from '../../../../components/ui';

type Opt = { value: string; label: string };

/** PIN / source / campaign / category / product filters. Kept in the URL so views can be shared and reloaded. */
export function PrelaunchFilters({ options }: { options: { pincodes: Opt[]; sources: Opt[]; campaigns: Opt[]; categories: Opt[]; products: Opt[] } }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (k: string, v: string) => {
    const sp = new URLSearchParams(params.toString());
    if (v) sp.set(k, v);
    else sp.delete(k);
    start(() => router.replace(`${pathname}?${sp.toString()}`, { scroll: false }));
  };
  const select = (k: string, label: string, opts: Opt[]) => (
    <label className="min-w-[140px] flex-1 space-y-1">
      <span className={labelCls}>{label}</span>
      <select className={inputCls} value={params.get(k) ?? ''} onChange={(e) => set(k, e.target.value)} disabled={pending}>
        <option value="">All</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  const active = ['pincode', 'source', 'campaign', 'category', 'product'].some((k) => params.get(k));
  return (
    <div className="flex flex-wrap items-end gap-2" aria-busy={pending}>
      {select('pincode', 'PIN code', options.pincodes)}
      {select('source', 'Source', options.sources)}
      {select('campaign', 'Campaign', options.campaigns)}
      {select('category', 'Category', options.categories)}
      {select('product', 'Product', options.products)}
      {active && (
        <button
          type="button"
          className="h-9 rounded-lg px-2.5 text-2xs font-bold text-ink-600 hover:bg-surface-muted"
          onClick={() => {
            const sp = new URLSearchParams(params.toString());
            ['pincode', 'source', 'campaign', 'category', 'product'].forEach((k) => sp.delete(k));
            start(() => router.replace(`${pathname}?${sp.toString()}`, { scroll: false }));
          }}
        >
          Clear filters
        </button>
      )}
      {pending && <Loader2 className="mb-2 h-4 w-4 animate-spin text-brand-green" aria-label="Updating" />}
    </div>
  );
}

interface SpendRow {
  id: string;
  utmSource: string;
  utmCampaign: string | null;
  amountPaise: number;
  startDate: string;
  endDate: string;
  note: string | null;
  inRangePaise: number;
}

/** Admin-entered campaign spend (marketing cost only; never revenue). */
export function SpendPanel({ rows, canManage }: { rows: SpendRow[]; canManage: boolean }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const [f, setF] = useState({ utmSource: 'instagram', utmCampaign: '', amount: '', startDate: today, endDate: today, note: '' });
  const [busy, setBusy] = useState(false);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountPaise = parseRupeesToPaise(f.amount || '0');
    if (!amountPaise) return showToast('Enter the amount spent');
    setBusy(true);
    try {
      await api('/api/admin/analytics/prelaunch/spend', { method: 'POST', body: { utmSource: f.utmSource, utmCampaign: f.utmCampaign, amountPaise, startDate: f.startDate, endDate: f.endDate, note: f.note } });
      showToast('Spend added');
      setF({ ...f, amount: '', note: '' });
      router.refresh();
    } catch (err) {
      showToast(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    setBusy(true);
    try {
      await api(`/api/admin/analytics/prelaunch/spend/${id}`, { method: 'DELETE' });
      showToast('Spend removed');
      router.refresh();
    } catch (err) {
      showToast(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Campaign spend" bodyClassName="p-3 sm:p-4">
      <div className="space-y-3 text-xs">
        <p className="text-ink-500">
          Used only for cost per unique registration. Match the UTM source and campaign of your links (e.g. instagram / gota-launch). Amounts are spread evenly across their dates.
        </p>
        {rows.length ? (
          <ul className="divide-y divide-line-subtle rounded-lg border border-line-subtle">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2">
                <span>
                  <b className="text-ink-800">{r.utmSource}</b> / {r.utmCampaign ?? 'all campaigns'} · {formatINR(r.amountPaise)} · {r.startDate} → {r.endDate}
                  <span className="text-ink-400"> · {formatINR(r.inRangePaise)} in this range</span>
                  {r.note ? <span className="text-ink-400"> · {r.note}</span> : null}
                </span>
                {canManage && (
                  <button type="button" disabled={busy} onClick={() => remove(r.id)} className="inline-flex items-center gap-1 text-2xs font-semibold text-danger hover:underline disabled:opacity-50">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-ink-500">No spend recorded for this range, so cost per registration is not shown.</p>
        )}
        {canManage && (
          <form onSubmit={add} className="grid grid-cols-2 gap-2 md:grid-cols-6">
            <label className="space-y-1">
              <span className={labelCls}>UTM source</span>
              <input className={inputCls} required value={f.utmSource} onChange={(e) => setF({ ...f, utmSource: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>UTM campaign (optional)</span>
              <input className={inputCls} value={f.utmCampaign} placeholder="all" onChange={(e) => setF({ ...f, utmCampaign: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>Amount (₹)</span>
              <input className={inputCls} inputMode="decimal" required value={f.amount} placeholder={paiseToRupeeInput(50000)} onChange={(e) => setF({ ...f, amount: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>From</span>
              <input className={inputCls} type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>To</span>
              <input className={inputCls} type="date" required value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
            </label>
            <div className="flex items-end">
              <Button type="submit" size="sm" disabled={busy}>
                Add spend
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}
