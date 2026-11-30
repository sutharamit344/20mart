'use client';

import React, { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ProductCard } from '@20mart/ui';
import type { StorefrontProduct } from '@20mart/shared';
import { useStore } from '../lib/store';
import { useProductAvailability } from '../lib/location';
import { analyticsAllowed, track } from '../lib/analytics';

/** Products already counted as seen on the current page view (reset when the path changes). */
const seen = { path: '', ids: new Set<string>() };

/**
 * PRODUCT_IMPRESSION: the card was at least half visible for a moment. Once per product per page view,
 * only with analytics consent (track() also checks), never on the server.
 */
function useImpression(productId: string) {
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined' || !analyticsAllowed()) return;
    if (seen.path !== pathname) {
      seen.path = pathname;
      seen.ids = new Set();
    }
    if (seen.ids.has(productId)) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          timer ??= setTimeout(() => {
            if (seen.ids.has(productId)) return;
            seen.ids.add(productId);
            track('PRODUCT_IMPRESSION', { productId }); // category is looked up on the server
            io.disconnect();
          }, 500);
        } else if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.5 }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [productId, pathname]);
  return ref;
}

/** ProductCard wired to the client cart/wishlist. Safe to render from Server Components. */
export function StoreProductCard({ product, compact, priority }: { product: StorefrontProduct; compact?: boolean; priority?: boolean }) {
  const router = useRouter();
  const { getItemQuantity, updateItemQuantity, isWishlisted, toggleWishlist } = useStore();
  // At a served delivery location, show that location's stock instead of the cached global state.
  const avail = useProductAvailability(product.id);
  const shown = avail && avail.state !== product.stockState ? { ...product, stockState: avail.state } : product;
  const ref = useImpression(product.id);
  return (
    <div ref={ref} className="h-full min-w-0">
    <ProductCard
      product={shown}
      compact={compact}
      priority={priority}
      quantity={product.hasVariants ? 0 : getItemQuantity(product.id)}
      isWishlisted={isWishlisted(product.id)}
      onClick={(p) => router.push(`/product/${p.slug}`)}
      onAddToCart={(p) => (p.hasVariants ? router.push(`/product/${p.slug}`) : updateItemQuantity(p, 1))}
      onIncrement={(p) => updateItemQuantity(p, 1)}
      onDecrement={(p) => updateItemQuantity(p, -1)}
      onToggleWishlist={(p) => toggleWishlist(p.id)}
    />
    </div>
  );
}

export function ProductGrid({
  products,
  compact,
  priorityCount = 0,
  className = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-3',
}: {
  products: StorefrontProduct[];
  compact?: boolean;
  priorityCount?: number;
  className?: string;
}) {
  return (
    <div className={className}>
      {products.map((p, i) => (
        <StoreProductCard key={p.id} product={p} compact={compact} priority={i < priorityCount} />
      ))}
    </div>
  );
}
