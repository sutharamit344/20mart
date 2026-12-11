'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { bulkUnitPrice, customKitOffer, formatPaise, type BulkPriceTier, type CustomKitDiscountRule, type StorefrontProduct } from '@20mart/shared';
import { loadKitProductOptions } from '../app/account/kits/actions';
import { storeApi, useStore } from '../lib/store';
import { KitPhoto, kitLineKey, kitLineTitle, type KitDto, type KitLine } from './KitCards';
import { useAddKit } from './KitShoppingActions';
import { AccountFormDialog } from './AccountFormDialog';

const MAX_LINES = 20;
const MAX_QUANTITY = 99;
const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50 focus-visible:ring-offset-1';
const btn = 'inline-flex h-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 ' + focus;
const primary = 'inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-brand-orange px-4 text-sm font-semibold text-white hover:bg-brand-orange-600 disabled:opacity-50 ' + focus;
const danger = 'inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-danger px-4 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50 ' + focus;
const field = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand-orange focus:outline-none';
type Draft = { id: string | null; name: string; description: string; items: KitLine[] };
type KitProduct = StorefrontProduct & { bulkPriceTiers?: BulkPriceTier[]; bulkQuoteFromQty?: number | null };
type Option = { id: string; name: string; sellingPricePaise: number; stockState: string };
const blank = (): Draft => ({ id: null, name: '', description: '', items: [] });

function SavedKit({ kit, busy, edit, requestRemove }: { kit: KitDto; busy: boolean; edit: () => void; requestRemove: () => void }) {
  const cart = useAddKit();
  const unavailable = kit.items.some((item) => !item.available);
  return <article className="section-card space-y-3">
    <div className="flex flex-wrap justify-between gap-2">
      <div className="min-w-0 flex-1 basis-48"><h2 className="break-words text-base font-semibold">{kit.name}</h2>{kit.description && <p className="whitespace-pre-line break-words text-xs text-ink-500">{kit.description}</p>}</div>
      <div className="shrink-0 text-right"><p className="text-sm font-bold tabular-nums">{formatPaise(kit.totalPaise)}</p>
        {!!kit.savingsPaise && kit.savingsPaise > 0 && <p className="text-xs text-success">Kit discount: {formatPaise(kit.savingsPaise)}</p>}
      </div>
    </div>
    <ul className="space-y-1">
      {kit.items.map((item) => <li key={kitLineKey(item)} className="flex items-center gap-2 text-sm">
        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-md"><KitPhoto item={item} /></span>
        <span className="min-w-0 flex-1 break-words">{kitLineTitle(item)} <span className="text-xs text-ink-500">× {item.quantity}</span>{!item.available && <span className="ml-2 text-xs text-danger">(unavailable)</span>}</span>
      </li>)}
    </ul>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primary} disabled={busy || cart.pending || unavailable} onClick={() => void cart.add(kit.id)}>{cart.pending ? 'Adding…' : cart.prelaunch ? 'Add to shopping list' : 'Add to cart'}</button>
      <button type="button" className={btn} disabled={busy || cart.pending} aria-haspopup="dialog" onClick={edit}>Edit kit</button>
      <button type="button" className={btn} disabled={busy || cart.pending} aria-haspopup="dialog" onClick={requestRemove}>Delete</button>
    </div>
    {unavailable && <p className="text-xs text-ink-500">Edit this kit to replace unavailable items before adding it.</p>}
    {cart.error && <p role="alert" className="text-sm text-danger">{cart.error}</p>}
    {cart.added && <p role="status" className="text-sm">Kit added. <Link href="/cart" className="font-semibold text-brand-orange-700 underline">Open {cart.prelaunch ? 'shopping list' : 'cart'}</Link></p>}
  </article>;
}

export function MyKits({ startBuilder, offer }: { startBuilder: boolean; offer: CustomKitDiscountRule }) {
  const [kits, setKits] = useState<KitDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(startBuilder ? blank : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const { showToast } = useStore();
  const load = async () => {
    setLoading(true); setLoadError('');
    try { setKits((await storeApi<{ items: KitDto[] }>('/api/account/kits')).items); }
    catch (e) { setLoadError(e instanceof Error ? e.message : 'Could not load your kits.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const begin = (value: Draft) => { setDraft(value); setError(''); setNotice(''); setRemoveId(null); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || busy) return;
    const name = draft.name.trim();
    if (name.length < 2 || draft.items.length < 2) { setError('Name your kit and add at least two different items.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const { kit } = await storeApi<{ kit: KitDto }>(draft.id ? '/api/account/kits/' + encodeURIComponent(draft.id) : '/api/account/kits', {
        method: draft.id ? 'PATCH' : 'POST',
        body: { name, description: draft.description.trim(), items: draft.items.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity })) },
      });
      setKits((current) => [kit, ...current.filter((k) => k.id !== kit.id)]);
      setDraft(null); setNotice('Kit saved. Only you can see it in your account.'); showToast('Kit saved');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this kit.'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!removeId || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await storeApi('/api/account/kits/' + encodeURIComponent(removeId), { method: 'DELETE' });
      setKits((current) => current.filter((k) => k.id !== removeId)); setRemoveId(null); setNotice('Kit deleted.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not delete this kit.'); }
    finally { setBusy(false); }
  };
  const addProduct = (product: KitProduct, option?: Option) => {
    if (!draft) return;
    const item: KitLine = {
      productId: product.id, variantId: option?.id ?? null, name: product.name, slug: product.slug,
      variantName: option?.name ?? null, imageUrl: product.image?.url ?? null, quantity: 1,
      unitPricePaise: option?.sellingPricePaise ?? product.sellingPricePaise, lineTotalPaise: option?.sellingPricePaise ?? product.sellingPricePaise,
      baseUnitPricePaise: option?.sellingPricePaise ?? product.sellingPricePaise,
      bulkPriceTiers: product.bulkPriceTiers, bulkQuoteFromQty: product.bulkQuoteFromQty,
      available: (option?.stockState ?? product.stockState) !== 'OUT',
    };
    const key = kitLineKey(item);
    if (draft.items.some((i) => kitLineKey(i) === key)) { setError('This item is already in your kit. Change its quantity below.'); return; }
    if (draft.items.length >= MAX_LINES) { setError('A kit can have at most 20 different items.'); return; }
    setError(''); setDraft({ ...draft, items: [...draft.items, item] });
  };
  const draftLines = (draft?.items ?? []).map(item => ({
    ...item, unitPricePaise:bulkUnitPrice(item.baseUnitPricePaise ?? item.unitPricePaise,item.bulkPriceTiers ?? [],item.quantity),
  }));
  const available = draftLines.every(item => item.available && (!item.bulkQuoteFromQty || item.quantity < item.bulkQuoteFromQty));
  const estimate = customKitOffer(offer,draftLines,available);
  const closeBuilder = () => { if (!busy) { setDraft(null); setError(''); } };
  const offerDetails = offer.enabled && <div className="rounded-xl border border-line bg-surface-muted px-4 py-3 text-sm">
    <p className="font-semibold">Build a kit and save {formatPaise(offer.amountPaise)}</p>
    <p>Choose {offer.minProducts} different products and reach {formatPaise(offer.minSubtotalPaise)} in one custom kit.</p>
  </div>;
  return <div className="space-y-4">
    {offerDetails}
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-haspopup="dialog" className={primary} disabled={busy || loading} onClick={() => begin(blank())}>Build Your Own Kit</button>
      <Link href="/kits" className={btn}>Browse ready-made kits</Link>
    </div>
    {notice && <p role="status" className="text-sm font-semibold text-success">{notice}</p>}
    {loadError && <p role="alert" className="text-sm text-danger">{loadError} <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
    {!draft && !removeId && error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {draft && <AccountFormDialog title={draft.id ? 'Edit kit' : 'Build Your Own Kit'} onDismiss={closeBuilder} saving={busy} footer={<div className="space-y-2">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 text-sm">
          {estimate.savingsPaise > 0 && <p className="text-xs text-ink-600">Items {formatPaise(estimate.subtotalPaise)} · <span className="text-success">Kit discount −{formatPaise(estimate.savingsPaise)}</span></p>}
          <p className="font-semibold tabular-nums">Estimated total {formatPaise(estimate.totalPaise)}</p>
        </div>
        <div className="ml-auto flex gap-2"><button type="button" className={btn} disabled={busy} onClick={closeBuilder}>Cancel</button><button type="submit" form="kit-builder-form" disabled={busy || draft.items.length < 2 || draft.name.trim().length < 2} className={primary}>{busy ? 'Saving…' : 'Save kit'}</button></div>
      </div>
    </div>}>
    <div className="space-y-4">
      {offerDetails}
      {offer.enabled && <p aria-live="polite" className="text-xs font-medium">
        {estimate.savingsPaise ? 'Discount unlocked.' : !available ? 'Check unavailable items or quote quantities.' :
          [estimate.productsRemaining ? 'Add ' + estimate.productsRemaining + ' more different product(s)' : '',
            estimate.subtotalRemainingPaise ? 'Add ' + formatPaise(estimate.subtotalRemainingPaise) + ' more in kit value' : ''].filter(Boolean).join(' and ') + '.'}
      </p>}
      <form id="kit-builder-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium">Kit name<input required minLength={2} maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} /></label>
        <label className="space-y-1 text-sm font-medium">Notes (optional)<input maxLength={500} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={field} /></label>
      </form>
      <KitPicker onAdd={addProduct} />
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Your items</h3>
        {draft.items.length < 2 && <p className="text-xs text-ink-500">Pick at least two different products or options to save.</p>}
        <ul className="divide-y divide-line-subtle">
          {draftLines.map((item) => <li key={kitLineKey(item)} className="flex flex-wrap items-center gap-2 py-2">
            <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg"><KitPhoto item={item} /></span>
            <div className="min-w-0 flex-1 basis-40"><p className="break-words text-sm font-medium">{kitLineTitle(item)}</p><p className="text-xs text-ink-500">{formatPaise(item.unitPricePaise)} each</p></div>
            <input aria-label={'Quantity for ' + kitLineTitle(item)} type="number" min={1} max={MAX_QUANTITY} value={item.quantity} onChange={(e) => {
              const quantity = Math.min(MAX_QUANTITY, Math.max(1, Math.floor(Number(e.target.value) || 1)));
              setDraft({ ...draft, items: draft.items.map((x) => kitLineKey(x) === kitLineKey(item) ? { ...x, quantity } : x) });
            }} className="h-10 w-16 rounded-lg border border-line bg-surface px-2 text-sm tabular-nums focus:border-brand-orange focus:outline-none" />
            <button type="button" aria-label={'Remove ' + kitLineTitle(item)} className="inline-flex h-10 items-center px-1 text-xs font-semibold text-danger underline" onClick={() => setDraft({ ...draft, items: draft.items.filter((x) => kitLineKey(x) !== kitLineKey(item)) })}>Remove</button>
          </li>)}
        </ul>
      </div>
      <p className="text-xs text-ink-500">This is a private saved kit, not an order. Prices and availability are checked in the cart.</p>
    </div>
    </AccountFormDialog>}
    {removeId && <AccountFormDialog title="Delete kit?" onDismiss={() => { setRemoveId(null); setError(''); }} saving={busy} footer={
      <div className="flex justify-end gap-2"><button className={btn} type="button" disabled={busy} onClick={() => { setRemoveId(null); setError(''); }}>Keep kit</button><button className={danger} type="button" disabled={busy} onClick={() => void remove()}>{busy ? 'Deleting…' : 'Delete kit'}</button></div>
    }>
    <div className="space-y-2">
      <p className="break-words text-sm font-semibold">Delete {kits.find((kit) => kit.id === removeId)?.name ?? 'this kit'}?</p>
      <p className="text-xs text-ink-500">This removes the saved kit, not items already in your cart.</p>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
    </AccountFormDialog>}
    {loading ? <p role="status" className="text-sm text-ink-500">Loading your kits…</p> : !kits.length && !draft && !loadError ? <p className="section-card text-sm text-ink-500">You have no saved kits yet.</p> : null}
    {kits.map((kit) => <SavedKit key={kit.id} kit={kit} busy={busy} edit={() => begin({ id: kit.id, name: kit.name, description: kit.description ?? '', items: kit.items })} requestRemove={() => { setRemoveId(kit.id); setDraft(null); setError(''); setNotice(''); }} />)}
  </div>;
}

function KitPicker({ onAdd }: { onAdd: (product: KitProduct, option?: Option) => void }) {
  const [query, setQuery] = useState('');
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [variantProduct, setVariantProduct] = useState<KitProduct | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [optionId, setOptionId] = useState('');
  const [optionBusy, setOptionBusy] = useState(false);
  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim() || searchBusy) return;
    setSearchBusy(true); setMessage(''); setVariantProduct(null);
    try {
      const result = await storeApi<{ items: StorefrontProduct[] }>('/api/catalog/products?pageSize=8&q=' + encodeURIComponent(query.trim()));
      setProducts(result.items);
      if (!result.items.length) setMessage('No products matched your search.');
    } catch (e) { setProducts([]); setMessage(e instanceof Error ? e.message : 'Could not search products.'); }
    finally { setSearchBusy(false); }
  };
  const choose = async (product: StorefrontProduct) => {
    setOptionBusy(true); setVariantProduct(null); setMessage('');
    try {
      const result = await loadKitProductOptions(product.slug);
      if (!result || result.id !== product.id) throw new Error('This product could not load.');
      const selected = { ...product, bulkPriceTiers:result.bulkPriceTiers, bulkQuoteFromQty:result.bulkQuoteFromQty };
      if (!product.hasVariants) { onAdd(selected); return; }
      if (!result.options.length) throw new Error('Options are unavailable for this product.');
      setOptions(result.options); setOptionId(result.options.find((o) => o.stockState !== 'OUT')?.id ?? ''); setVariantProduct(selected);
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not load product options.'); }
    finally { setOptionBusy(false); }
  };
  return <div className="space-y-2 rounded-xl border border-line-subtle bg-surface-muted p-3">
    <form onSubmit={search} className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">Find products<input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={120} placeholder="Search the catalogue" className={field} /></label>
      <button type="submit" className={btn} disabled={searchBusy || !query.trim()}>{searchBusy ? 'Searching…' : 'Search'}</button>
    </form>
    {message && <p role="status" className="text-xs text-ink-500">{message}</p>}
    <ul className="divide-y divide-line-subtle">
      {products.map((product) => <li key={product.id} className="flex items-center gap-2 py-2">
        <span className="h-10 w-10 shrink-0 self-start overflow-hidden rounded-lg"><KitPhoto item={{ name: product.name, imageUrl: product.image?.url ?? null }} /></span>
        <span className="min-w-0 flex-1 break-words text-sm">{product.name} <span className="text-xs text-ink-500">{formatPaise(product.sellingPricePaise)}</span></span>
        <button type="button" className={btn} disabled={optionBusy || (!product.hasVariants && product.stockState === 'OUT')} onClick={() => void choose(product)}>{product.hasVariants ? 'Choose option' : 'Add'}</button>
      </li>)}
    </ul>
    {variantProduct && <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">Option for {variantProduct.name}<select className={field} value={optionId} onChange={(e) => setOptionId(e.target.value)}>{options.map((option) => <option key={option.id} value={option.id} disabled={option.stockState === 'OUT'}>{option.name} · {formatPaise(option.sellingPricePaise)}{option.stockState === 'OUT' ? ' · unavailable' : ''}</option>)}</select></label>
      <button type="button" className={btn} disabled={!options.some((o) => o.id === optionId && o.stockState !== 'OUT')} onClick={() => { const option = options.find((o) => o.id === optionId); if (option && option.stockState !== 'OUT') { onAdd(variantProduct, option); setVariantProduct(null); } }}>Add option</button>
    </div>}
  </div>;
}
