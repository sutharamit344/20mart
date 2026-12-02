'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@20mart/ui';
import { paiseToRupeeInput, parseRupeesToPaise } from '@20mart/shared';
import { api, errMsg } from '../../../../lib/api';
import { useAdmin } from '../../../../lib/admin-store';
import { formatINR, inputCls, labelCls, Panel } from '../../../../components/ui';

type Scope = { mode: 'all' } | { mode: 'pincodes'; pincodes: string[] } | { mode: 'reward'; rewardId: string };
interface Preview {
  eligible: number;
  willActivate: number;
  outsideArea: number;
  maxBulkActivation: number;
  coupon: { discountPaise: number; minOrderPaise: number; validityDays: number };
}

const parsePins = (s: string) => [...new Set(s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];

/** Bulk activation: preview the eligible count, then confirm exactly that count (server re-checks it). */
export function BulkActivation() {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [mode, setMode] = useState<'all' | 'pincodes'>('pincodes');
  const [pins, setPins] = useState('');
  const [preview, setPreview] = useState<{ scope: Scope; data: Preview } | null>(null);
  const [busy, setBusy] = useState(false);

  const scope = (): Scope | null => {
    if (mode === 'all') return { mode: 'all' };
    const p = parsePins(pins);
    if (!p.length || p.some((x) => !/^[1-9]\d{5}$/.test(x))) return null;
    return { mode: 'pincodes', pincodes: p };
  };

  const runPreview = async () => {
    const s = scope();
    if (!s) return showToast('Enter valid 6-digit PIN codes, separated by commas');
    setBusy(true);
    try {
      setPreview({ scope: s, data: await api<Preview>('/api/admin/prelaunch/rewards/preview', { method: 'POST', body: s }) });
    } catch (e) {
      showToast(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await api<{ activated: number; remaining: number }>('/api/admin/prelaunch/rewards/activate', {
        method: 'POST',
        body: { scope: preview.scope, confirmCount: preview.data.eligible },
      });
      showToast(`${r.activated} reward(s) activated${r.remaining ? `, ${r.remaining} left for the next batch` : ''}`);
      setPreview(null);
      router.refresh();
    } catch (e) {
      showToast(errMsg(e));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Activate rewards" bodyClassName="p-3 sm:p-4">
      <div className="space-y-3 text-xs">
        <p className="text-ink-500">
          Activation creates one personal, single-use coupon per customer. Nothing is sent to customers yet; they see their code when they manage their registration.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className={labelCls}>Who</span>
            <select className={inputCls} value={mode} onChange={(e) => (setMode(e.target.value as 'all' | 'pincodes'), setPreview(null))}>
              <option value="pincodes">Customers in PIN code(s)</option>
              <option value="all">All eligible reserved rewards</option>
            </select>
          </label>
          {mode === 'pincodes' && (
            <label className="min-w-[220px] flex-1 space-y-1">
              <span className={labelCls}>PIN codes</span>
              <input className={inputCls} value={pins} placeholder="382481, 382470" onChange={(e) => (setPins(e.target.value), setPreview(null))} />
            </label>
          )}
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={runPreview}>
            Check eligible customers
          </Button>
        </div>
        {preview && (
          <div className="space-y-2 rounded-lg border border-warning/30 bg-warning-soft p-3 text-warning">
            <p>
              <b>{preview.data.eligible}</b> eligible reserved reward(s)
              {preview.data.outsideArea ? ` · ${preview.data.outsideArea} skipped (PIN code not an approved launch area)` : ''}.
              {preview.data.eligible > preview.data.maxBulkActivation ? ` This run activates the first ${preview.data.willActivate}.` : ''}
            </p>
            <p>
              Each gets a {formatINR(preview.data.coupon.discountPaise)} coupon, minimum order {formatINR(preview.data.coupon.minOrderPaise)}, valid {preview.data.coupon.validityDays} days.
            </p>
            {preview.data.eligible > 0 ? (
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={confirm}>
                  {busy ? 'Activating…' : `Activate ${preview.data.willActivate}`}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setPreview(null)}>
                  Cancel
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Panel>
  );
}

/** Row actions: activate one reserved reward, or cancel with a reason (inline, no browser dialogs). */
export function RewardRowActions({ id, status, canManage, inUse }: { id: string; status: string; canManage: boolean; inUse: boolean }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  if (!canManage || (status !== 'RESERVED' && status !== 'ACTIVATED')) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      showToast(ok);
      router.refresh();
    } catch (e) {
      showToast(errMsg(e));
    } finally {
      setBusy(false);
      setCancelling(false);
      setPreview(null);
    }
  };
  if (preview) {
    return (
      <div className="ml-auto flex w-64 flex-col items-end gap-1.5 whitespace-normal text-right text-2xs">
        {preview.eligible ? (
          <p className="text-ink-600">
            Create a {formatINR(preview.coupon.discountPaise)} coupon, min order {formatINR(preview.coupon.minOrderPaise)}, valid {preview.coupon.validityDays} days?
          </p>
        ) : (
          <p className="text-danger">Not eligible: {preview.outsideArea ? 'PIN code is not an approved launch area.' : 'no longer reserved or erased.'}</p>
        )}
        <div className="flex gap-1.5">
          {preview.eligible > 0 && (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => run(() => api('/api/admin/prelaunch/rewards/activate', { method: 'POST', body: { scope: { mode: 'reward', rewardId: id } } }), 'Reward activated')}
            >
              Confirm activation
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setPreview(null)}>
            Close
          </Button>
        </div>
      </div>
    );
  }
  if (cancelling) {
    return (
      <div className="flex min-w-[260px] items-center gap-1.5">
        <input className={`${inputCls} h-8`} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button type="button" size="sm" variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => run(() => api(`/api/admin/prelaunch/rewards/${id}/cancel`, { method: 'POST', body: { reason } }), 'Reward cancelled')}>
          Cancel reward
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setCancelling(false)}>
          Keep
        </Button>
      </div>
    );
  }
  return (
    <div className="flex gap-1.5">
      {status === 'RESERVED' && (
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setPreview(await api<Preview>('/api/admin/prelaunch/rewards/preview', { method: 'POST', body: { mode: 'reward', rewardId: id } }));
            } catch (e) {
              showToast(errMsg(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Activate…
        </Button>
      )}
      <Button type="button" size="sm" variant="ghost" disabled={busy || inUse} title={inUse ? 'Coupon is applied to an order' : undefined} onClick={() => setCancelling(true)}>
        Cancel
      </Button>
    </div>
  );
}

interface Settings {
  discountPaise: number;
  minOrderPaise: number;
  validityDays: number;
  eligiblePincodes: string[];
  requireEligibleAreaForActivation: boolean;
  firstOrderOnly: boolean;
  maxBulkActivation: number;
  /** Version the form was loaded at (optimistic concurrency). */
  version: number;
}

/** Launch-reward rules: the single place they are configured. Applies to coupons activated afterwards. */
export function RewardSettingsForm({ initial, canEdit }: { initial: Settings; canEdit: boolean }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [s, setS] = useState(initial);
  const [money, setMoney] = useState({ discountPaise: paiseToRupeeInput(initial.discountPaise), minOrderPaise: paiseToRupeeInput(initial.minOrderPaise) });
  const [pins, setPins] = useState(initial.eligiblePincodes.join(', '));
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(initial.version);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const discountPaise = parseRupeesToPaise(money.discountPaise || '0');
    const minOrderPaise = parseRupeesToPaise(money.minOrderPaise || '0');
    if (discountPaise === null || minOrderPaise === null) return showToast('Enter valid rupee amounts');
    const badPins = parsePins(pins).filter((x) => !/^[1-9]\d{5}$/.test(x));
    if (badPins.length) return showToast(`Invalid PIN code(s): ${badPins.join(', ')}. Use 6 digits, not starting with 0.`);
    setBusy(true);
    try {
      const { version: _loaded, ...rules } = s;
      const saved = await api<{ version: number }>('/api/admin/prelaunch/rewards/settings', {
        method: 'PUT',
        body: { ...rules, discountPaise, minOrderPaise, eligiblePincodes: parsePins(pins), expectedVersion: version },
      });
      setVersion(saved.version);
      showToast('Launch-reward settings saved');
      router.refresh();
    } catch (err) {
      showToast(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  const check = (k: 'requireEligibleAreaForActivation' | 'firstOrderOnly', label: string) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" className="h-4 w-4 accent-brand-green" checked={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );
  return (
    <Panel title="Launch-reward rules" bodyClassName="p-3 sm:p-4">
      <form onSubmit={save} className="text-xs">
        <fieldset disabled={!canEdit || busy} className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <label className="space-y-1">
              <span className={labelCls}>Discount (₹)</span>
              <input className={inputCls} value={money.discountPaise} onChange={(e) => setMoney({ ...money, discountPaise: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>Minimum order (₹)</span>
              <input className={inputCls} value={money.minOrderPaise} onChange={(e) => setMoney({ ...money, minOrderPaise: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>Valid for (days)</span>
              <input className={inputCls} type="number" min={1} max={365} value={s.validityDays} onChange={(e) => setS({ ...s, validityDays: Number(e.target.value) })} />
            </label>
            <label className="space-y-1">
              <span className={labelCls}>Max per bulk run</span>
              <input className={inputCls} type="number" min={1} max={5000} value={s.maxBulkActivation} onChange={(e) => setS({ ...s, maxBulkActivation: Number(e.target.value) })} />
            </label>
          </div>
          <label className="block space-y-1">
            <span className={labelCls}>Approved launch PIN codes (empty = every currently serviceable PIN code)</span>
            <input className={inputCls} value={pins} placeholder="382481, 382470" onChange={(e) => setPins(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-4">
            {check('requireEligibleAreaForActivation', 'Only activate customers in approved areas')}
            {check('firstOrderOnly', 'Valid on the customer’s first order only')}
          </div>
          <p className="text-2xs text-ink-500">Changes apply to coupons activated afterwards; the area and first-order rules are also checked when a coupon is used.</p>
          {canEdit && (
            <Button type="submit" size="sm">
              Save rules
            </Button>
          )}
          <p className="text-2xs text-ink-400">Version {version}{!canEdit ? ' · read-only (needs prelaunch.rewards.configure)' : ''}</p>
        </fieldset>
      </form>
    </Panel>
  );
}
