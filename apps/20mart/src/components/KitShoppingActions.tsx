'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { formatPaise } from '@20mart/shared';
import { storeApi, useStore } from '../lib/store';
import { useLocation } from '../lib/location';
import { KitPhoto, KitPrice, kitLineKey, kitLineTitle, type KitDto } from './KitCards';

export function useAddKit() {
  const [pending, setPending] = useState(false);
  const adding = useRef(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);
  const { refreshCart, showToast } = useStore();
  const { prelaunch } = useLocation();
  async function add(kitId: string, items?: { productId: string; variantId: string | null; quantity: number }[]) {
    if (adding.current) return;
    adding.current = true;
    setPending(true); setError(''); setAdded(false);
    try {
      await storeApi('/api/cart/kits', { method: 'POST', body: { kitId, ...(items ? { items } : {}) } });
      await refreshCart();
      setAdded(true);
      showToast(prelaunch ? 'Kit added to your shopping list' : 'Kit added to cart');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not add this kit. Please try again.'); }
    finally { adding.current = false; setPending(false); }
  }
  return { pending, error, added, add, prelaunch };
}

export function ReadyKitContents({ kit, orderingPaused = false }: { kit: KitDto; orderingPaused?: boolean }) {
  const [adjust, setAdjust] = useState(false);
  const [quantities, setQuantities] = useState<Record<string,number>>({});
  const cart = useAddKit();
  const { cart: currentCart, cartReady } = useStore();
  const linesById = new Map(currentCart.lines.map((line) => [line.id, line]));
  const inCart = (currentCart.kitGroups ?? []).some((group) => {
    if (group.kitId) return group.kitId === kit.id;
    // Older carts lacked a kit ID. Match a grouped kit, never loose products.
    if (group.name !== kit.name || !group.lines.length) return false;
    return group.lines.every(({ lineId, quantity }) => {
      const line = linesById.get(lineId);
      return !!line && kit.items.some((item) =>
        item.productId === line.productId && item.variantId === line.variantId && item.quantity >= quantity
      );
    });
  });
  const isList = cart.prelaunch || orderingPaused;
  const quantityFor = (key: string, original: number) => quantities[key] ?? original;
  const picked = kit.items.map((item) => ({ ...item, quantity: quantityFor(kitLineKey(item), item.quantity) })).filter((item) => item.quantity > 0);
  const total = picked.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0);
  const modified = picked.length !== kit.items.length || picked.some((item, index) => item.quantity !== kit.items[index]?.quantity);
  const unavailable = picked.some((item) => !item.available);
  const [addSource, setAddSource] = useState<'banner' | 'footer'>('footer');
  function renderAdd(source: 'banner' | 'footer') {
    if (inCart) return <Link href="/cart" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 bg-brand-green text-white hover:bg-brand-green-hover focus-visible:ring-brand-green/40"><ShoppingCart className="h-4 w-4 shrink-0" aria-hidden="true" />{isList ? 'Go to shopping list' : 'Go to cart'}</Link>;
    return <div className="space-y-2">
      <button type="button" disabled={!cartReady || cart.pending || !picked.length || unavailable} onClick={() => {
        setAddSource(source);
        void cart.add(kit.id, modified ? picked.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity })) : undefined);
      }} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 bg-brand-orange text-white hover:bg-brand-orange-600 focus-visible:ring-brand-orange/40 disabled:opacity-50">
        {cart.pending ? 'Adding...' : isList ? 'Add kit to shopping list' : 'Add kit to cart'}
      </button>
      {addSource === source && cart.error && <p role="alert" className="text-sm text-danger">{cart.error}</p>}
      {addSource === source && cart.added && <p role="status" className="text-sm font-semibold">Kit added. <Link href="/cart" className="text-brand-orange-700 underline">{isList ? 'Open shopping list' : 'View cart'}</Link></p>}
    </div>;
  }
  return (
    <>
    <header className="grid overflow-hidden rounded-3xl border border-line-subtle bg-[#f7f4e9] md:grid-cols-[0.9fr_1.1fr]">
      <div className="flex min-w-0 flex-col justify-center gap-4 p-5 sm:p-9 lg:p-12">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#43604d]">Ready-made kit</p>
        <h1 className="break-words text-2xl font-bold leading-tight text-ink sm:text-4xl">{kit.name}</h1>
        {kit.description && <p className="whitespace-pre-line break-words text-sm text-ink-600">{kit.description}</p>}
        <p className="text-sm font-medium text-ink-600">{kit.pieceCount} pieces / {kit.items.length} products</p>
        <div className="border-t border-[#dedccf] pt-4"><KitPrice kit={kit} large /></div>
        <div className="w-fit" data-kit-add="banner">{renderAdd("banner")}</div>
        <a href="#kit-whats-included" className="w-fit text-sm font-semibold text-brand-orange-700 underline underline-offset-4">See what&apos;s inside</a>
      </div>
      <div aria-hidden="true" className="relative isolate min-h-56 overflow-hidden bg-[#ced9c9] sm:min-h-72">
        <div className="absolute inset-0 bg-[linear-gradient(150deg,#e6eee1_6%,#b9c9b5_66%,#d9c8ad_67%,#efdfc3_100%)]" />
        <div className="absolute inset-x-0 top-0 h-2/3 opacity-30 [background-image:linear-gradient(to_right,#839785_1px,transparent_1px),linear-gradient(to_bottom,#839785_1px,transparent_1px)] [background-size:64px_42px]" />
        <div className="relative flex h-full min-h-56 items-end justify-center gap-0 px-3 pb-5 pt-10 sm:min-h-72 sm:px-5 sm:pb-8">
          {kit.items.filter((item) => item.imageUrl).slice(0, 4).map((item, index) => (
            <div key={kitLineKey(item)} className="relative h-32 w-1/4 max-w-40 mix-blend-multiply drop-shadow-sm sm:h-48" style={{ transform: 'translateY(' + [1,-12,-4,6][index] + 'px) rotate(' + [-10,-3,5,11][index] + 'deg)' }}>
              <KitPhoto item={item} contain />
            </div>
          ))}
        </div>
      </div>
    </header>
    <section className="space-y-4" aria-labelledby="kit-whats-included">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="kit-whats-included" className="scroll-mt-24 text-xl font-bold text-ink">What's included</h2>
        <button type="button" className="text-sm font-semibold text-brand-orange-700 underline" onClick={() => { if (adjust) setQuantities({}); setAdjust(!adjust); }}>
          {adjust ? 'Use original kit' : 'Adjust items'}
        </button>
      </div>
      {adjust && <p className="text-xs text-ink-500">Reduce quantities or set them to zero to remove items. Keep at least one item. Changed kits use individual item prices, not the original kit price. The cart checks your final total.</p>}
      <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {kit.items.map((item) => {
          const key = kitLineKey(item);
          return <li key={key} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line-subtle bg-surface shadow-sm">
            <div className="aspect-square w-full overflow-hidden bg-surface-muted"><KitPhoto item={item} /></div>
            <div className="min-w-0 flex-1 space-y-1 p-3">
              {item.slug ? <Link href={'/product/' + encodeURIComponent(item.slug)} className="line-clamp-3 break-words text-sm font-semibold hover:underline" title={kitLineTitle(item)}>{kitLineTitle(item)}</Link> :
                <span className="line-clamp-3 break-words text-sm font-semibold" title={kitLineTitle(item)}>{kitLineTitle(item)}</span>}
              <p className="text-xs text-ink-500">Qty in kit: {item.quantity} · {formatPaise(item.unitPricePaise)} per piece</p>
              {!item.available && <p className="text-xs font-medium text-danger">Currently unavailable</p>}
            </div>
            {adjust
              ? <input aria-label={'Quantity for ' + kitLineTitle(item)} type="number" min={0} max={item.quantity} value={quantityFor(key,item.quantity)} onChange={(e) => setQuantities((q) => ({ ...q, [key]: Math.max(0, Math.min(item.quantity, Math.floor(Number(e.target.value) || 0))) }))} className="mx-3 mb-3 h-10 w-20 rounded-lg border border-line bg-surface px-2 text-sm tabular-nums focus:border-brand-orange focus:outline-none" />
              : <span className="mx-3 mb-3 text-sm font-bold tabular-nums">{formatPaise(item.lineTotalPaise)}</span>}
          </li>;
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-subtle bg-surface p-3">
        {modified
          ? <div><p className="text-xs text-ink-500">Estimated item total</p><p className="text-lg font-bold tabular-nums">{formatPaise(total)}</p></div>
          : <KitPrice kit={kit} />}
        <div data-kit-add="footer">{renderAdd("footer")}</div>
      </div>
      {unavailable && <p className="text-xs text-ink-500">Remove unavailable items before adding this kit.</p>}
      {isList && <p className="text-xs text-ink-500">Ordering is not open yet. No payment is taken when you add a kit to your shopping list.</p>}
    </section>
    </>
  );
}
