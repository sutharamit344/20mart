import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { prisma } from '@20mart/database';
import { customerPaymentLabel, displayPaymentStatus, isOrderingPaused, PAYMENT_STATUS_LABEL } from '@20mart/shared';
import { addItem } from '../src/cart';
import { createAddress } from '../src/addresses';
import { cancelOrderCore, placeOrder } from '../src/orders';
import { listAdminOrders } from '../src/admin-orders';
import { createCustomer, makeSellable, resetDb, setupDelivery, VALID_ADDRESS } from './helpers';

/* Fixes for the 2026-12-03 production QA findings (docs/release/production-readiness-2026-12.md). */

const STOREFRONT = path.resolve(__dirname, '../../../apps/20mart/src');

describe('order payment status shown to admins and customers', () => {
  it('a cancelled order whose payment was never collected is shown as FAILED / "Not charged"', () => {
    expect(displayPaymentStatus({ status: 'CANCELLED', paymentStatus: 'PENDING' })).toBe('FAILED');
    expect(customerPaymentLabel({ status: 'CANCELLED', paymentStatus: 'PENDING' })).toBe('Not charged');
    expect(customerPaymentLabel({ status: 'CANCELLED', paymentStatus: 'FAILED' })).toBe('Not charged');
  });

  it('leaves every other combination untouched', () => {
    expect(displayPaymentStatus({ status: 'PENDING', paymentStatus: 'PENDING' })).toBe('PENDING');
    expect(displayPaymentStatus({ status: 'CANCELLED', paymentStatus: 'REFUND_PENDING' })).toBe('REFUND_PENDING');
    expect(displayPaymentStatus({ status: 'CANCELLED', paymentStatus: 'REFUNDED' })).toBe('REFUNDED');
    expect(displayPaymentStatus({ status: 'DELIVERED', paymentStatus: 'PAID' })).toBe('PAID');
    expect(customerPaymentLabel({ status: 'PENDING', paymentStatus: 'PENDING' })).toBe('Payment pending');
    expect(customerPaymentLabel({ status: 'CANCELLED', paymentStatus: 'REFUNDED' })).toBe('Refunded');
  });

  it('a failed online payment on a live order stays distinguishable from a cancelled, never-collected COD order', () => {
    const failedOnline = { status: 'PENDING', paymentStatus: 'FAILED' as const }; // retryable attempt failed
    const cancelledCod = { status: 'CANCELLED', paymentStatus: 'PENDING' as const }; // obligation dropped
    expect(customerPaymentLabel(failedOnline)).toBe(PAYMENT_STATUS_LABEL.FAILED);
    expect(customerPaymentLabel(cancelledCod)).toBe('Not charged');
    expect(customerPaymentLabel(failedOnline)).not.toBe(customerPaymentLabel(cancelledCod));
    // Neither is ever shown as paid.
    expect(displayPaymentStatus(failedOnline)).not.toBe('PAID');
    expect(displayPaymentStatus(cancelledCod)).not.toBe('PAID');
  });
});

describe('admin order list payment filter matches the displayed status', () => {
  beforeEach(async () => {
    await resetDb();
    await setupDelivery();
  });

  async function codOrder() {
    const { product } = await makeSellable({ sku: `ZM-QA-${randomUUID().slice(0, 5)}`.toUpperCase(), pricePaise: 5000, stock: 5 });
    const c = await createCustomer();
    const address = await createAddress(c.user.id, VALID_ADDRESS);
    await addItem({ userId: c.user.id }, { productId: product.id, quantity: 2 });
    const res = await placeOrder(c.user.id, { addressId: address.id, paymentMethod: 'CASH_ON_DELIVERY', idempotencyKey: randomUUID() });
    return { user: c.user, order: await prisma.order.findUniqueOrThrow({ where: { orderNumber: res.orderNumber } }) };
  }

  it('cancelled COD orders appear under FAILED (not PENDING); stored values are not rewritten', async () => {
    const cancelled = await codOrder();
    const open = await codOrder();
    await cancelOrderCore(cancelled.order.id, { by: 'customer', reason: 'QA', actorLabel: 'customer', userId: cancelled.user.id });

    const stored = await prisma.order.findUniqueOrThrow({ where: { id: cancelled.order.id }, include: { payments: true } });
    expect(stored.paymentStatus).toBe('PENDING'); // historical summary field untouched (display-only fix)
    expect(stored.payments.map((p) => p.status)).toEqual(['FAILED']); // the source of truth

    const numbers = (r: Awaited<ReturnType<typeof listAdminOrders>>) => r.items.map((o: { orderNumber: string }) => o.orderNumber).sort();
    expect(numbers(await listAdminOrders({ paymentStatus: 'FAILED' }))).toEqual([cancelled.order.orderNumber]);
    expect(numbers(await listAdminOrders({ paymentStatus: 'PENDING' }))).toEqual([open.order.orderNumber]);
    // Combined with the order-status filter it still narrows correctly.
    expect(numbers(await listAdminOrders({ status: 'CANCELLED', paymentStatus: 'FAILED' }))).toEqual([cancelled.order.orderNumber]);
    expect(numbers(await listAdminOrders({ status: 'CANCELLED', paymentStatus: 'PENDING' }))).toEqual([]);
    expect(numbers(await listAdminOrders({}))).toEqual([cancelled.order.orderNumber, open.order.orderNumber].sort());
  });
});

describe('checkout-unavailable messaging', () => {
  it('ordering is paused when delivery is off or no payment method is enabled, never in pre-launch', () => {
    expect(isOrderingPaused({ deliveryEnabled: false, paymentMethods: ['CASH_ON_DELIVERY'], prelaunchMode: false })).toBe(true);
    expect(isOrderingPaused({ deliveryEnabled: true, paymentMethods: [], prelaunchMode: false })).toBe(true);
    expect(isOrderingPaused({ deliveryEnabled: false, paymentMethods: [], prelaunchMode: false })).toBe(true); // production today
    expect(isOrderingPaused({ deliveryEnabled: true, paymentMethods: ['CASH_ON_DELIVERY'], prelaunchMode: false })).toBe(false);
    expect(isOrderingPaused({ deliveryEnabled: false, paymentMethods: [], prelaunchMode: true })).toBe(false); // shopping-list mode
    expect(isOrderingPaused(null)).toBe(false); // settings not loaded yet: no message flash
  });

  it('the cart shows the paused notice and a disabled "Ordering paused" button; header/catalog stop promising delivery', () => {
    const cart = readFileSync(path.join(STOREFRONT, 'app/cart/page.tsx'), 'utf8');
    expect(cart).toContain('const orderingPaused = isOrderingPaused(info);');
    expect(cart).toContain('(prelaunch || !orderingPaused);'); // part of canCheckout
    expect(cart).toContain('Ordering is temporarily paused.');
    expect(cart).toMatch(/paused \? 'Ordering paused'/);
    const picker = readFileSync(path.join(STOREFRONT, 'components/LocationPicker.tsx'), 'utf8');
    expect(picker).toMatch(/serviceability\.code === 'DISABLED'[\s\S]{0,400}Ordering paused/);
    // Catalog subtitle and header strip use one cached ordering state built on the shared rule.
    const catalogLib = readFileSync(path.join(STOREFRONT, 'lib/catalog.ts'), 'utf8');
    expect(catalogLib).toMatch(/export const getOrderingState = unstable_cache\([\s\S]{0,300}isOrderingPaused\(/);
    const listing = readFileSync(path.join(STOREFRONT, 'components/catalog/CatalogListing.tsx'), 'utf8');
    expect(listing).toContain('await getOrderingState()');
    expect(listing).toMatch(/ordering\.paused \? ' · ordering is temporarily paused' : ordering\.delivery \? ' available for doorstep delivery'/);
    const layout = readFileSync(path.join(STOREFRONT, 'app/layout.tsx'), 'utf8');
    expect(layout).toContain('orderingPaused={ordering.paused}');
    expect(layout.match(/<Footer\b/g) ?? []).toHaveLength(1);
    const header = readFileSync(path.join(STOREFRONT, 'components/Header.tsx'), 'utf8');
    expect(header).toMatch(/orderingPaused \? \([\s\S]{0,80}Ordering is temporarily paused[\s\S]{0,200}Free delivery on orders above/);
    const footer = readFileSync(path.join(STOREFRONT, 'components/Footer.tsx'), 'utf8');
    expect(footer).toContain('orderingPaused');
    expect(footer).toContain('Ordering is temporarily paused');
    expect(footer).toContain('Direct to your doorstep');
  });

  it('narrow cart layout stacks Change PIN code below the launch message and reserves sticky bar height', () => {
    const cart = readFileSync(path.join(STOREFRONT, 'app/cart/page.tsx'), 'utf8');
    expect(cart).toContain('flex-col gap-2 p-3 text-sm text-ink-700 sm:flex-row');
    expect(cart).toContain('ResizeObserver');
    expect(cart).toContain('paddingBottom');
    expect(cart).toContain('flex-wrap items-center justify-between gap-x-3 gap-y-2');
    const banner = readFileSync(path.join(STOREFRONT, 'components/PrelaunchBanner.tsx'), 'utf8');
    expect(banner).toContain('whitespace-nowrap');
    expect(banner).toContain('flex-1');
  });

  it('while paused the cart drops delivery, free-delivery and minimum-order messaging', () => {
    const cart = readFileSync(path.join(STOREFRONT, 'app/cart/page.tsx'), 'utf8');
    expect(cart).toContain('{freeAt > 0 && mode === false && !orderingPaused && ('); // "Add ₹X more for free delivery"
    expect(cart).toMatch(/\{mode === false && !orderingPaused && \([\s\S]{0,120}>Delivery</); // "Calculated at checkout"
    expect(cart).toContain('{belowMin && info && !orderingPaused && (');
    expect(cart).toContain("orderingPaused ? 'Items total' : 'Estimated total'");
    expect(cart).toContain("'No order can be placed right now.'");
  });
});

describe('cart loading state has the same layout as the empty cart (no layout shift)', () => {
  // Element skeleton: tag names + classes, with the loading-only 'invisible' and the icon (spinner vs bag) normalised.
  const skeleton = (html: string) =>
    [...html.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').matchAll(/<([a-z0-9]+)([^>]*)>/g)]
      .map(([, tag, attrs]) => `${tag}.${(/class="([^"]*)"/.exec(attrs)?.[1] ?? '').replace(/\binvisible\b/, '').replace(/\s+/g, ' ').trim()}`)
      .join('|');

  it('renders identical element structure and classes in both states', async () => {
    // This package's test transform compiles JSX in classic mode (React.createElement); Next uses the automatic runtime.
    (globalThis as { React?: typeof React }).React = React;
    const { EmptyCart } = await import(path.join(STOREFRONT, 'components/EmptyCart.tsx'));
    const loading = renderToStaticMarkup(createElement(EmptyCart, { loading: true }));
    const empty = renderToStaticMarkup(createElement(EmptyCart));
    expect(skeleton(loading)).toBe(skeleton(empty));
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('Loading your cart…');
    expect(loading).toMatch(/class="[^"]*invisible[^"]*" aria-hidden="true"/); // actions keep their space but are hidden
    expect(loading).toContain('tabindex="-1"'); // and not focusable while loading
    expect(empty).not.toContain('invisible');
    expect(empty).toContain('Your cart is empty');
  });
});

describe('consent banner: compact on phones, accessible, two equal choices', () => {
  const src = readFileSync(path.join(STOREFRONT, 'components/ConsentBanner.tsx'), 'utf8');

  it('is described for assistive technology and keeps the full consent text', () => {
    expect(src).toContain('aria-labelledby="consent-title" aria-describedby="consent-desc"');
    expect(src).toContain('id="consent-desc"');
    for (const phrase of ['which products and categories you view', 'which campaign link brought you here (kept for 30 days)', 'We never sell this data', 'Learn more']) {
      expect(src).toContain(phrase);
    }
  });

  it('keeps "Essential only" and "Allow analytics" the same size, and Escape closes a reopened banner only', () => {
    const buttons = [...src.matchAll(/className="(inline-flex h-10 items-center justify-center rounded-xl[^"]*)"/g)].map((m) => m[1]);
    expect(buttons).toHaveLength(2);
    expect(src).toContain('grid grid-cols-2');
    expect(src).toMatch(/if \(!open \|\| !manual\) return;[\s\S]{0,160}e\.key === 'Escape'/);
  });

  it('sits bottom-left on desktop, clear of the right-hand order summary and toasts; phones unchanged', () => {
    expect(src).toContain('md:inset-x-auto md:bottom-4 md:left-4 md:w-[380px]');
    expect(src).not.toContain('md:right-4');
    expect(src).toContain('[body:has([data-mobile-action-bar])_&]:bottom-[calc(7rem+env(safe-area-inset-bottom)+0.5rem)]');
  });

  it('hides only the decorative icon on phones and tightens spacing (text size unchanged)', () => {
    expect(src).toMatch(/hidden h-8 w-8[^"]*sm:flex/);
    expect(src).toContain('p-3 shadow-pop sm:p-4');
    expect(src).toContain('text-xs leading-snug');
  });
});
