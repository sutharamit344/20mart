'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button, Modal } from '@20mart/ui';
import { bulkUnitPrice, paiseToRupeeInput, parseRupeesToPaise, type BulkPriceTier } from '@20mart/shared';
import { Trash2 } from 'lucide-react';
import { inputCls, labelCls, textareaCls, formatINR } from '../../../components/ui';
import { useAdmin } from '../../../lib/admin-store';
import { api, errMsg } from '../../../lib/api';
import { SkuSearch, type SkuPick } from '../inventory/AddStockButton';
import type { AdminKit, ReadyKitStatus } from './types';

type DraftLine = {
  productId: string;
  variantId: string | null;
  label: string;
  quantity: string;
  available?: boolean;
  baseUnitPricePaise?: number | null;
  bulkPriceTiers?: BulkPriceTier[];
  savedQuantity?: number;
  savedLineTotalPaise?: number;
};
const keyOf = (line: { productId: string; variantId?: string | null }) => line.productId + ':' + (line.variantId ?? '');

/** A titled group inside the kit dialog (lighter than a Panel, which would nest cards in the modal). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 text-xs">
      <h4 className="text-sm font-semibold text-ink">{title}</h4>
      {children}
    </section>
  );
}

/** Create / edit a ready-made kit in a dialog. Closing (X, Cancel, Escape, backdrop) discards unsaved changes. */
export function ReadyKitEditor({ kit, onClose }: { kit?: AdminKit; onClose: () => void }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [name, setName] = useState(kit?.name ?? '');
  const [description, setDescription] = useState(kit?.description ?? '');
  const [status, setStatus] = useState<ReadyKitStatus>(kit?.status === 'ACTIVE' || kit?.status === 'HIDDEN' ? kit.status : 'DRAFT');
  const [featured, setFeatured] = useState(kit?.featured ?? false);
  const [sellingInput, setSellingInput] = useState(kit?.sellingPricePaise == null ? '' : paiseToRupeeInput(kit.sellingPricePaise));
  const [items, setItems] = useState<DraftLine[]>(() =>
    (kit?.items ?? []).map((item) => ({
      productId: item.productId,
      variantId: item.variantId ?? null,
      label: item.variantName ? (item.productName ?? item.name) + ' / ' + item.variantName : item.name,
      quantity: String(item.quantity),
      available: item.available,
      baseUnitPricePaise: item.baseUnitPricePaise,
      bulkPriceTiers: item.bulkPriceTiers,
      savedQuantity: item.quantity,
      savedLineTotalPaise: item.lineTotalPaise,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);


  const sellingPricePaise = sellingInput.trim() ? parseRupeesToPaise(sellingInput) : null;
  const sellingError = !!sellingInput.trim() && (sellingPricePaise === null || sellingPricePaise < 1);
  const previewLines = items.map((item) => {
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return null;
    return item.baseUnitPricePaise == null
      ? qty === item.savedQuantity ? item.savedLineTotalPaise ?? null : null
      : bulkUnitPrice(item.baseUnitPricePaise, item.bulkPriceTiers ?? [], qty) * qty;
  });
  const itemTotal = previewLines.length && previewLines.every((price) => price !== null)
    ? previewLines.reduce<number>((total, price) => total + (price ?? 0), 0)
    : null;
  const kitTotal = sellingError ? null : sellingPricePaise ?? itemTotal;
  const savings = itemTotal !== null && kitTotal !== null ? itemTotal - kitTotal : null;

  function add(pick: SkuPick) {
    if (items.length >= 20) return setError('A kit can contain up to 20 different product options.');
    if (items.some((item) => keyOf(item) === keyOf(pick))) return setError('That option is already in this kit. Change its quantity below.');
    setError(null);
    setItems((current) => [...current, { productId: pick.productId, variantId: pick.variantId, label: pick.label, quantity: '1', baseUnitPricePaise: pick.baseUnitPricePaise, bulkPriceTiers: pick.bulkPriceTiers }]);
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    if (name.trim().length < 2 || name.trim().length > 80) return setError('Enter a kit name of 2 to 80 characters.');
    if (sellingError) return setError('Enter a valid kit selling price greater than zero, or leave it blank.');
    if (items.length < 2 || items.length > 20) return setError('Choose between 2 and 20 distinct product options.');
    const lines = items.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity: Number(quantity) }));
    if (lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99)) {
      return setError('Each quantity must be a whole number between 1 and 99.');
    }
    setSaving(true);
    try {
      await api<{ id: string }>(kit ? '/api/admin/kits/' + kit.id : '/api/admin/kits', {
        method: kit ? 'PATCH' : 'POST',
        body: { name: name.trim(), description: description.trim(), status, featured, items: lines, sellingPricePaise },
      });
      showToast(status === 'ACTIVE' ? 'Kit published' : status === 'HIDDEN' ? 'Kit hidden' : 'Kit draft saved');
      onClose();
      router.refresh();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  }

  const formId = kit ? 'kit-editor-' + kit.id : 'kit-editor-new';
  return (
    <Modal
      isOpen
      onClose={onClose}
      dismissible={!saving}
      maxWidth="3xl"
      title={kit ? 'Edit kit: ' + kit.name : 'Create ready-made kit'}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
          <p className="min-w-0 text-ink-600">
            Kit price <strong className="tabular-nums text-ink">{kitTotal === null ? '—' : formatINR(kitTotal)}</strong>
            {savings !== null && savings !== 0 && <> · {savings > 0 ? 'saves' : 'costs extra'} <strong className="tabular-nums">{formatINR(Math.abs(savings))}</strong></>}
          </p>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" size="md" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="submit" form={formId} variant="brand" size="md" isLoading={saving}>
              {status === 'ACTIVE' ? 'Save and publish' : status === 'HIDDEN' ? 'Save and hide' : 'Save draft'}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={save} className="space-y-5">
        <p className="text-xs text-ink-600">Select product options and quantities. Prices come from the catalog. The cart checks stock and quantity limits.</p>
        {error && <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft p-2.5 text-xs text-danger">{error}</p>}
        <fieldset disabled={saving} className="space-y-5">
          <Section title="Kit details">
            <label className={labelCls}>Kit name<input className={inputCls} required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className={labelCls}>Description<textarea className={textareaCls} rows={3} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
              <label className={labelCls + ' min-w-[10rem]'}>
                Storefront status
                <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as ReadyKitStatus)}>
                  <option value="DRAFT">Draft</option>
                  <option value="ACTIVE">Published</option>
                  <option value="HIDDEN">Hidden</option>
                </select>
              </label>
              <label className="flex min-h-9 items-center gap-2 font-semibold text-ink-700">
                <input type="checkbox" className="h-4 w-4 accent-brand-orange" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
                Feature on homepage when published
              </label>
            </div>
          </Section>

          <Section title="Kit pricing">
            <label className={labelCls}>
              Kit selling price (₹, optional)
              <input className={inputCls + ' max-w-xs'} inputMode="decimal" placeholder="Use item total" value={sellingInput} onChange={(e) => setSellingInput(e.target.value)} aria-invalid={sellingError || undefined} aria-describedby="kit-price-help" />
            </label>
            {sellingError && <p className="text-danger">Enter a positive amount in rupees, e.g. 49.50.</p>}
            <p id="kit-price-help" className="text-ink-600">Leave blank to use the sum of the products. A set kit price can be lower or higher than that sum.</p>
            <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-4 gap-y-2 rounded-lg bg-surface-muted p-2.5">
              <dt>Buying items separately</dt><dd className="text-right font-semibold tabular-nums">{itemTotal === null ? '—' : formatINR(itemTotal)}</dd>
              <dt>Kit price</dt><dd className="text-right font-semibold tabular-nums">{kitTotal === null ? '—' : formatINR(kitTotal)}</dd>
              {savings !== null && savings !== 0 && <>
                <dt>{savings > 0 ? 'Customer saves' : 'Kit costs extra'}</dt>
                <dd className="text-right font-semibold tabular-nums">{formatINR(Math.abs(savings))}</dd>
              </>}
            </dl>
          </Section>

          <Section title={'Products in this kit (' + items.length + '/20)'}>
            <p className="text-ink-600">Choose 2 to 20 different products or options. Set 1 to 99 pieces per option, subject to cart quantity limits.</p>
            {items.length < 20 && <SkuSearch onPick={add} activeOnly />}
            {items.length > 0 ? (
              <ul className="divide-y divide-line-subtle rounded-lg border border-line-subtle">
                {items.map((item) => (
                  <li key={keyOf(item)} className="flex flex-wrap items-center gap-3 p-2.5">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="break-words font-semibold text-ink">{item.label}</p>
                      {item.available === false && <p className="mt-0.5 text-danger">Currently unavailable</p>}
                    </div>
                    <label className="flex items-center gap-2 text-2xs font-semibold text-ink-700">
                      Qty
                      <input aria-label={'Quantity for ' + item.label} className={inputCls + ' w-20'} type="number" min={1} max={99} step={1} required value={item.quantity} onChange={(e) => {
                        const quantity = e.target.value;
                        setItems((current) => current.map((line) => keyOf(line) === keyOf(item) ? { ...line, quantity } : line));
                      }} />
                    </label>
                    <button type="button" aria-label={'Remove ' + item.label} className="rounded-lg p-2 text-ink-600 hover:bg-surface-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50" onClick={() => setItems((current) => current.filter((line) => keyOf(line) !== keyOf(item)))}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-lg border border-dashed border-line p-3 text-center text-ink-500">No products yet. Search above to add at least two.</p>}
          </Section>
        </fieldset>
      </form>
    </Modal>
  );
}
