'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Breadcrumb, resolveImageSrc } from '@20mart/ui';
import { formatPaise, isOrderingPaused, type CartLine } from '@20mart/shared';
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronDown, ClipboardList, MapPin, Minus, Plus, ShieldCheck, Trash2, Truck } from 'lucide-react';
import { storeApi, useStore } from '../../lib/store';
import { useLocation } from '../../lib/location';
import { ServiceabilityNote } from '../../components/LocationPicker';
import { launchPinView, PrelaunchBanner } from '../../components/PrelaunchBanner';
import { CouponBox } from '../../components/CouponBox';
import { track } from '../../lib/analytics';
import { EmptyCart } from '../../components/EmptyCart';
import { LaunchRewardProgress } from '../../components/LaunchRewardProgress';

interface StoreInfo {
  deliveryEnabled: boolean;
  deliveryFeePaise: number;
  freeDeliveryThresholdPaise: number;
  minOrderPaise: number;
  paymentMethods: string[];
  prelaunchMode?: boolean;
}

const panel = 'rounded-2xl border border-line-subtle bg-surface';

/** Where this cart is being checked for; availability below is for this location. */
function CartLocation() {
  const { ready, pincode, serviceability, label, openPicker } = useLocation();
  if (!ready) return null;
  return (
    <div className={`${panel} space-y-2 p-3`}>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-2 text-ink-600">
          <MapPin className="h-4 w-4 shrink-0 text-brand-orange" aria-hidden />
          {pincode ? (
            <span className="truncate">
              Delivering to <b className="font-semibold text-ink">{label}</b>
            </span>
          ) : (
            <span>Select your delivery location to check availability</span>
          )}
        </span>
        <button
          type="button"
          onClick={openPicker}
          className="shrink-0 rounded-md text-sm font-semibold text-brand-orange-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
        >
          {pincode ? 'Change' : 'Select'}
        </button>
      </div>
      {serviceability && <ServiceabilityNote s={serviceability} compact />}
    </div>
  );
}

export default function CartPage() {
  const { cart, cartReady, cartBusy, setLineQuantity, removeLine, clearCart, authStatus, refreshCart, showToast } = useStore();
  const { pincode, serviceability, status, prelaunch: livePrelaunch, openPicker } = useLocation();
  const [info, setInfo] = useState<StoreInfo | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [updatingLineId, setUpdatingLineId] = useState<string | null>(null);
  const [removingKit, setRemovingKit] = useState<string | null>(null);
  const [expandedKits, setExpandedKits] = useState<Record<string, boolean>>({});
  const mobileBarRef = useRef<HTMLDivElement>(null);
  const [mobileBarHeight, setMobileBarHeight] = useState(0);
  const kitGroups = cart.kitGroups ?? [];
  const kitSavings = cart.customKitSavingsPaise ?? 0;
  const kitQuantities = new Map<string,number>();
  for (const g of kitGroups) for (const l of g.lines) kitQuantities.set(l.lineId,(kitQuantities.get(l.lineId)??0)+l.quantity);
  async function removeKit(id:string) {
    setRemovingKit(id);
    try { await storeApi('/api/cart/kits/'+id,{method:'DELETE'}); await refreshCart(); showToast('Kit removed'); }
    catch (err) { showToast(err instanceof Error?err.message:'Could not remove kit'); await refreshCart(); }
    finally { setRemovingKit(null); }
  }


  useEffect(() => {
    storeApi<StoreInfo>('/api/store-info').then(setInfo).catch(() => undefined);
  }, []);

  // CART_VIEWED once per visit to this page, after the cart has loaded (a no-op without consent).
  const viewed = useRef(false);
  useEffect(() => {
    if (!cartReady || viewed.current) return;
    viewed.current = true;
    track('CART_VIEWED');
  }, [cartReady]);

  useEffect(() => {
    const el = mobileBarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setMobileBarHeight(Math.ceil(el.getBoundingClientRect().height));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cartReady, cart.lines.length, livePrelaunch, pincode, serviceability, status, info]);

  // Loading and empty use the SAME layout (EmptyCart), so the page height does not change when an empty
  // cart finishes loading — the footer used to jump down (CLS 0.267 on desktop).
  if (!cartReady) return <EmptyCart loading />;
  if (!cart.lines.length) return (
    <>
      {launchPinView(pincode, serviceability, status) === 'outside' && livePrelaunch && (
        <div className="mx-auto max-w-7xl px-4 pt-4"><PrelaunchBanner prelaunch page="cart" /></div>
      )}
      <EmptyCart />
    </>
  );

  const freeAt = info?.freeDeliveryThresholdPaise ?? 0;
  const toFree = Math.max(0, freeAt - cart.subtotalPaise);
  // Pre-launch: the cart is a shopping list (no delivery, minimum order or coupons yet).
  const mode = livePrelaunch ?? (info ? !!info.prelaunchMode : null);
  const prelaunch = mode === true;
  const pinEligible = launchPinView(pincode, serviceability, status) === 'eligible';
  const showCheckoutAction = mode === false || (prelaunch && pinEligible);
  const belowMin = info && !prelaunch ? cart.subtotalPaise < info.minOrderPaise : false;
  const progress = freeAt ? Math.min(100, Math.round((cart.subtotalPaise / freeAt) * 100)) : 100;
  // Ordering closed store-wide (delivery switched off or no payment method enabled). The server refuses
  // such orders anyway; this only tells the shopper before they reach checkout.
  const orderingPaused = isOrderingPaused(info);
  const canCheckout = !cart.hasIssues && !belowMin && cart.subtotalPaise > 0 && (prelaunch || !orderingPaused);
  const guest = authStatus !== 'authenticated';
  const discount = mode === false ? cart.discountPaise : 0;

  return (
    <div
      className="mx-auto max-w-7xl px-4 pb-32 pt-3 sm:px-6 sm:pt-4 md:pb-10"
      style={mobileBarHeight ? { paddingBottom: `${mobileBarHeight + 16}px` } : undefined}
    >
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Cart' }]} className="mb-3" />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-ink sm:text-xl">Shopping cart</h1>
          <p className="mt-0.5 text-xs text-ink-500">
            {cart.totalQuantity} item{cart.totalQuantity === 1 ? '' : 's'} · prices are always checked against our latest catalog
          </p>
        </div>
        {confirmClear ? (
          <div className="ml-auto flex shrink-0 items-center gap-2 text-sm" role="group" aria-label="Confirm clearing the cart">
            <span className="text-ink-500">Clear cart?</span>
            <button
              type="button"
              onClick={() => clearCart().then(() => setConfirmClear(false))}
              className="h-8 rounded-lg bg-danger-soft px-2.5 font-semibold text-danger hover:bg-danger/10"
            >
              Yes, clear
            </button>
            <button type="button" onClick={() => setConfirmClear(false)} className="h-8 rounded-lg px-2.5 font-medium text-ink-600 hover:bg-surface-muted">
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="ml-auto h-8 shrink-0 rounded-lg px-2.5 text-sm font-medium text-ink-500 hover:bg-surface-muted hover:text-danger"
          >
            Clear cart
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12 lg:gap-6">
        <div className="space-y-3 lg:col-span-8">
          {prelaunch && !pinEligible ? (
            <PrelaunchBanner prelaunch page="cart" />
          ) : prelaunch ? (
            <div className={`${panel} flex flex-col gap-2 p-3 text-sm text-ink-700 sm:flex-row sm:items-start sm:justify-between sm:gap-3`}>
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-brand-green" aria-hidden />
                <div className="min-w-0 flex-1 space-y-1">
                  <p><b className="font-semibold text-ink">20Mart is launching soon in your area.</b> We are not taking orders yet.</p>
                  <LaunchRewardProgress lines={cart.lines} valid={!cart.hasIssues} />
                </div>
              </div>
              <button
                type="button"
                onClick={openPicker}
                className="self-start pl-6 text-xs font-semibold text-brand-orange-700 hover:underline sm:shrink-0 sm:pl-0 sm:text-sm"
              >
                Change PIN code
              </button>
            </div>
          ) : (
            <CartLocation />
          )}
          {orderingPaused && (
            <div role="status" data-testid="ordering-paused" className={`${panel} flex items-start gap-2 p-3 text-sm text-ink-700`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              <span>
                <b className="font-semibold text-ink">Ordering is temporarily paused.</b> Your cart is saved — you can check out as soon as ordering reopens.
              </span>
            </div>
          )}
          {/* No free-delivery progress while paused: nothing can be delivered, so the target would mislead. */}
          {freeAt > 0 && mode === false && !orderingPaused && (
            <div className={`${panel} p-3`}>
              <div className="flex items-center gap-2 text-sm text-ink-700">
                <Truck className="h-4 w-4 shrink-0 text-brand-green" aria-hidden />
                {toFree > 0 ? (
                  <span>
                    Add <b className="font-semibold text-ink">{formatPaise(toFree)}</b> more for free delivery
                  </span>
                ) : (
                  <span className="font-semibold text-success">You&apos;ve unlocked free delivery</span>
                )}
              </div>
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted"
                role="progressbar"
                aria-label="Progress to free delivery"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-full rounded-full bg-brand-green transition-[width]" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
          {cart.hasIssues && (
            <div role="alert" className="flex items-start gap-2 rounded-2xl border border-warning-line bg-warning-soft p-3 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>Some items changed or are not available for your delivery location. Update or remove them, or change the location, to continue.</span>
            </div>
          )}
          <ul className={`${panel} divide-y divide-line-subtle`} aria-busy={cartBusy}>
            {kitGroups.map((g) => {
              const parts=g.lines.flatMap(l=>{const row=cart.lines.find(r=>r.id===l.lineId);return row?[{row,quantity:l.quantity}]:[];});
              const separate=parts.reduce((n,l)=>n+(l.row.state==='ok'?l.row.unitPricePaise*l.quantity:0),0);
              const priced=g.sellingPricePaise!=null && parts.every(l=>l.row.state==='ok');
              const expanded = !!expandedKits[g.id];
              const photos = parts.filter(({ row }) => row.imageUrl).slice(0, 4);
              const kitHref = g.kitSlug ? "/kits/" + encodeURIComponent(g.kitSlug) : null;
              return <li key={g.id} data-kit-cart-row className="p-3 sm:p-4">
                <div className="flex items-center gap-3">
                  <div aria-hidden="true" className={`grid h-16 w-16 relative shrink-0 overflow-hidden rounded-xl bg-surface-sunken p-1 sm:h-20 sm:w-20 ${photos.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {photos.map(({ row }) => <div key={row.id} className="relative min-h-0 min-w-0">
                      <Image src={resolveImageSrc(row.imageUrl!)} alt="" fill sizes="80px" className="object-contain p-0.5 mix-blend-multiply" />
                    </div>)}
                    {kitHref && <Link href={kitHref} tabIndex={-1} className="absolute inset-0 z-10" aria-hidden="true" />}
                    {!photos.length && <ClipboardList className="m-auto h-6 w-6 text-ink-400" />}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      {kitHref ? <Link href={kitHref} className="line-clamp-2 min-w-0 break-words rounded text-sm font-medium text-ink-800 hover:underline focus-visible:ring-2 focus-visible:ring-brand-orange/50">{g.name}</Link> : <p className="line-clamp-2 min-w-0 text-sm font-medium text-ink-800">{g.name}</p>}
                      <button type="button" aria-label={`Remove kit: ${g.name}`} disabled={cartBusy || !!removingKit} onClick={() => void removeKit(g.id)} className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-400 hover:bg-danger-soft hover:text-danger disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span data-kit-price className="text-sm font-bold tabular-nums text-ink">
                        {formatPaise(priced ? g.sellingPricePaise! : separate)}
                        {g.customOffer && priced && separate > g.sellingPricePaise! && <span className="ml-2 whitespace-nowrap text-xs text-success">Save {formatPaise(separate - g.sellingPricePaise!)}</span>}
                      </span>
                      <button type="button" aria-expanded={expanded} aria-controls={'kit-cart-items-' + g.id} data-kit-toggle
                        onClick={() => setExpandedKits((current) => ({ ...current, [g.id]: !current[g.id] }))}
                        className="-mr-1 inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-ink-600 hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-orange/50">
                        {expanded ? 'Hide items' : 'View items'}
                        <ChevronDown className={expanded ? 'h-4 w-4 rotate-180' : 'h-4 w-4'} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
                <div id={'kit-cart-items-' + g.id} hidden={!expanded} className="mt-2 pl-2 sm:pl-[92px]">
                  {priced && <p className="mt-1 text-xs text-ink-600">Items separately: {separate > g.sellingPricePaise! ? <><del>{formatPaise(separate)}</del> / Save {formatPaise(separate-g.sellingPricePaise!)}</> : formatPaise(separate)}</p>}
                  <ul className="my-2 space-y-2">
                    {parts.map(({ row, quantity }) => <li key={row.id} className="flex items-center gap-2 text-xs">
                      {row.imageUrl && <Image src={resolveImageSrc(row.imageUrl)} alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-md object-contain" />}
                      <div className="min-w-0 flex-1 break-words"><Link href={'/product/' + encodeURIComponent(row.slug)} className="rounded font-medium text-ink-800 hover:underline focus-visible:ring-2 focus-visible:ring-brand-orange/50">{row.name}{row.variantName ? ' ('+row.variantName+')' : ''}</Link><div className="text-ink-500">{quantity} x {formatPaise(row.unitPricePaise)}{row.state !== 'ok' ? ' / '+(row.message??'Unavailable') : ''}</div></div>
                    </li>)}
                  </ul>
                </div>
              </li>;
            })}
            {cart.lines.filter(l=>l.quantity>(kitQuantities.get(l.id)??0)).map((l) => (
              <CartRow
                key={l.id}
                line={{...l,quantity:l.quantity-(kitQuantities.get(l.id)??0),maxQty:Math.max(0,l.maxQty-(kitQuantities.get(l.id)??0)),lineTotalPaise:(l.quantity-(kitQuantities.get(l.id)??0))*l.unitPricePaise}}
                busy={cartBusy}
                updating={updatingLineId === l.id}
                onQty={async (q) => {
                  setUpdatingLineId(l.id);
                  try {
                    await setLineQuantity(l.id, q+(kitQuantities.get(l.id)??0));
                  } finally {
                    setUpdatingLineId(null);
                  }
                }}
                onRemove={async () => {
                  setUpdatingLineId(l.id);
                  try {
                    const kept=kitQuantities.get(l.id)??0;
                    if(kept) await setLineQuantity(l.id,kept);
                    else await removeLine(l.id);
                  } finally {
                    setUpdatingLineId(null);
                  }
                }}
              />
            ))}
          </ul>
          <Link
            href="/shop"
            className="inline-flex items-center gap-1 rounded-md text-sm font-semibold text-brand-orange-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> Continue shopping
          </Link>
        </div>

        <aside className={`${panel} space-y-3 p-4 lg:sticky lg:top-24 lg:col-span-4`} aria-labelledby="summary-title">
          <h2 id="summary-title" className="text-sm font-semibold text-ink">
            {prelaunch ? 'Shopping list summary' : 'Order summary'}
          </h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-500">Subtotal</dt>
              <dd className="font-medium tabular-nums text-ink">{formatPaise(cart.subtotalPaise + kitSavings)}</dd>
            </div>
            {kitSavings > 0 && <div className="flex justify-between">
              <dt className="text-ink-500">Custom kit discount</dt>
              <dd className="font-medium tabular-nums text-success">−{formatPaise(kitSavings)}</dd>
            </div>}
            {discount > 0 && (
              <div className="flex justify-between">
                <dt className="text-ink-500">Coupon {cart.coupon?.code}</dt>
                <dd className="font-medium tabular-nums text-success">−{formatPaise(discount)}</dd>
              </div>
            )}
            {mode === false && !orderingPaused && (
              <div className="flex justify-between">
                <dt className="text-ink-500">Delivery</dt>
                <dd className="text-ink-700">{info && toFree === 0 ? <span className="font-medium text-success">Free</span> : 'Calculated at checkout'}</dd>
              </div>
            )}
          </dl>
          {mode === false && <CouponBox />}
          {belowMin && info && !orderingPaused && (
            <p role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
              Minimum order value is {formatPaise(info.minOrderPaise)}.
            </p>
          )}
          <div className="flex items-baseline justify-between border-t border-line-subtle pt-3">
            <span className="text-sm font-semibold text-ink">{prelaunch ? 'List value' : orderingPaused ? 'Items total' : 'Estimated total'}</span>
            <span className="text-lg font-bold tabular-nums text-ink">{formatPaise(cart.subtotalPaise - discount)}</span>
          </div>
          <div className="hidden md:block">
            {showCheckoutAction && <CheckoutButton enabled={canCheckout} guest={guest} prelaunch={prelaunch} paused={orderingPaused} />}
          </div>
          <p className="flex items-start gap-1.5 text-2xs text-ink-500">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand-green" aria-hidden />{' '}
            {mode !== false
              ? 'No payment is collected and no order is placed.'
              : orderingPaused
                ? 'No order can be placed right now.'
                : 'Final prices and delivery charges are confirmed at checkout.'}
          </p>
        </aside>
      </div>

      {/* Mobile sticky checkout bar (above the bottom navigation) */}
      <div
        ref={mobileBarRef}
        data-mobile-action-bar
        className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 px-3 py-2 backdrop-blur supports-[backdrop-filter]:bg-surface/90 sm:px-4 md:hidden"
      >
        <div className="mx-auto flex max-w-md flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 leading-tight">
            <p className="text-2xs text-ink-500">{discount > 0 ? 'After coupon' : 'Subtotal'}</p>
            <p className="text-base font-bold tabular-nums text-ink">{formatPaise(cart.subtotalPaise - discount)}</p>
          </div>
          {showCheckoutAction && (
            <div className="min-w-[185px] flex-1 basis-[185px] sm:max-w-[230px]">
              <CheckoutButton enabled={canCheckout} guest={guest} prelaunch={prelaunch} paused={orderingPaused} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CheckoutButton({ enabled, guest, prelaunch = false, paused = false }: { enabled: boolean; guest: boolean; prelaunch?: boolean; paused?: boolean }) {
  const href = prelaunch ? '/prelaunch' : guest ? '/auth?returnTo=/checkout' : '/checkout';
  const cls = 'flex h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-semibold transition-colors';
  if (!enabled) {
    return (
      <span className={`${cls} cursor-not-allowed bg-surface-muted text-ink-400`} aria-disabled="true">
        {prelaunch ? 'Save my shopping list' : paused ? 'Ordering paused' : 'Checkout'}
      </span>
    );
  }
  return (
    <Link
      href={href}
      className={`${cls} bg-brand-orange text-white shadow-sm hover:bg-brand-orange-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/40 focus-visible:ring-offset-2`}
    >
      {prelaunch ? 'Save my shopping list' : guest ? 'Sign in to checkout' : 'Proceed to checkout'} <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

function CartRow({
  line,
  busy,
  updating,
  onQty,
  onRemove,
}: {
  line: CartLine;
  busy: boolean;
  updating: boolean;
  onQty: (q: number) => void;
  onRemove: () => void;
}) {
  const blocked = line.state === 'unavailable' || line.state === 'out_of_stock';
  const warn = line.state !== 'ok' || line.priceChanged;
  const stepBtn =
    'flex h-full w-9 items-center justify-center text-ink-600 hover:bg-surface-muted disabled:opacity-40 disabled:hover:bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-orange/50';
  return (
    <li className={`flex items-center gap-3 p-3 sm:p-4 transition-opacity ${updating ? 'opacity-70' : ''} ${line.state !== 'ok' ? 'bg-warning-soft/50' : ''}`}>
      <Link
        href={`/product/${line.slug}`}
        className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-surface-sunken sm:h-20 sm:w-20 ${blocked ? 'opacity-50 grayscale' : ''}`}
        tabIndex={-1}
        aria-hidden
      >
        {line.imageUrl ? <Image src={resolveImageSrc(line.imageUrl)} alt="" fill sizes="80px" className="object-contain p-1.5 mix-blend-multiply" /> : null}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {line.brandName && <p className="text-2xs font-medium text-ink-500">{line.brandName}</p>}
            <Link
              href={`/product/${line.slug}`}
              className="line-clamp-2 break-words rounded text-sm font-medium text-ink-800 hover:text-ink hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
            >
              {line.name}
            </Link>
            {line.variantName && <p className="text-xs text-ink-500">{line.variantName}</p>}
          </div>
          <button
            type="button"
            onClick={onRemove}
            disabled={busy}
            aria-label={`Remove ${line.name}`}
            className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-400 hover:bg-danger-soft hover:text-danger disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 leading-tight">
            <span className="block text-sm font-bold tabular-nums text-ink">{formatPaise(line.unitPricePaise)}</span>
            {line.mrpPaise > line.unitPricePaise && (
              <span className="block text-2xs tabular-nums text-ink-400">
                MRP <span className="line-through">{formatPaise(line.mrpPaise)}</span>
              </span>
            )}
          </div>
          {!blocked && (
            <div className="flex h-9 shrink-0 items-center overflow-hidden rounded-lg border border-line bg-surface">
              <button
                type="button"
                aria-label={`Decrease quantity of ${line.name}`}
                disabled={busy || line.quantity <= 1}
                onClick={() => onQty(line.quantity - 1)}
                className={stepBtn}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-8 text-center text-sm font-semibold tabular-nums text-ink" aria-live="polite">
                {line.quantity}
              </span>
              <button
                type="button"
                aria-label={`Increase quantity of ${line.name}`}
                disabled={busy || line.quantity >= line.maxQty}
                onClick={() => onQty(line.quantity + 1)}
                className={stepBtn}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
        {warn && line.message && (
          <p className={`mt-1.5 text-xs font-medium ${line.state !== 'ok' ? 'text-warning' : 'text-info'}`}>
            {line.message}
            {line.state === 'insufficient' && line.maxQty > 0 && (
              <button type="button" onClick={() => onQty(line.maxQty)} className="ml-1.5 font-semibold underline">
                Set to {line.maxQty}
              </button>
            )}
          </p>
        )}
      </div>
    </li>
  );
}
