'use client';

import { useState, type FormEvent } from 'react';
import { formatPaise, type CustomKitDiscountRule } from '@20mart/shared';
import { Button } from '@20mart/ui';
import { api, errMsg } from '../../../lib/api';
import { inputCls, labelCls, Panel } from '../../../components/ui';

const toPaise = (s: string) => /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;

export function CustomKitDiscountForm({ initial, canEdit }: {
  initial: {values: CustomKitDiscountRule; version: number};
  canEdit: boolean;
}) {
  const [version, setVersion] = useState(initial.version);
  const [enabled, setEnabled] = useState(initial.values.enabled);
  const [products, setProducts] = useState(String(initial.values.minProducts));
  const [minimum, setMinimum] = useState(String(initial.values.minSubtotalPaise / 100));
  const [amount, setAmount] = useState(String(initial.values.amountPaise / 100));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const minSubtotalPaise = toPaise(minimum);
  const amountPaise = toPaise(amount);
  const minProducts = Number(products);
  const valid = Number.isInteger(minProducts) && minProducts >= 2 && minProducts <= 20 &&
    Number.isSafeInteger(minSubtotalPaise) && minSubtotalPaise <= 10_000_000 &&
    Number.isSafeInteger(amountPaise) && amountPaise >= 1 && amountPaise < minSubtotalPaise;
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canEdit || busy || !valid) return;
    setBusy(true); setError(''); setSaved('');
    try {
      const result = await api<{ version:number }>('/api/admin/settings/custom_kit_discount', {
        method:'PUT', body:{ expectedVersion:version, values:{ enabled, minProducts, minSubtotalPaise, amountPaise } },
      });
      setVersion(result.version);
      setSaved(enabled ? 'Custom kit discount enabled.' : 'Settings saved. Custom kit discount is off.');
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  }
  return <Panel title="Custom Kit Discount" bodyClassName="p-4">
    <form onSubmit={save} className="space-y-3 text-sm">
      <p className="text-xs text-ink-600">Applies to Build Your Own Kit only. Ready-made kit prices are unchanged.</p>
      <fieldset disabled={!canEdit || busy} className="space-y-3" onChange={()=>{setError('');setSaved('');}}>
        <label className="inline-flex min-h-9 items-center gap-2 font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-orange" checked={enabled} onChange={e=>setEnabled(e.target.checked)} /> Enable custom kit discount</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={labelCls}>Minimum distinct products<input className={inputCls + ' mt-1'} type="number" inputMode="numeric" min="2" max="20" step="1" value={products} onChange={e=>setProducts(e.target.value)} required /></label>
          <label className={labelCls}>Minimum kit subtotal (₹)<input className={inputCls + ' mt-1'} type="number" inputMode="decimal" min="0.02" max="100000" step="0.01" value={minimum} onChange={e=>setMinimum(e.target.value)} required /></label>
          <label className={labelCls}>Fixed discount per kit (₹)<input className={inputCls + ' mt-1'} type="number" inputMode="decimal" min="0.01" max="99999.99" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} required /></label>
        </div>
        <p aria-live="polite" className={'text-xs ' + (valid ? 'text-ink-600' : 'text-danger')}>{valid ? (enabled ? 'Customer sees: ' : 'Preview (offer off): ') + 'Choose ' + minProducts + ' different products and spend ' + formatPaise(minSubtotalPaise) + ' to save ' + formatPaise(amountPaise) + '.' : 'Enter 2–20 different products and a discount below the minimum kit subtotal.'}</p>
        {canEdit && <Button type="submit" variant="brand" size="md" disabled={!valid} isLoading={busy}>Save discount settings</Button>}
      </fieldset>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {saved && <p role="status" className="text-success">{saved}</p>}
    </form>
  </Panel>;
}
