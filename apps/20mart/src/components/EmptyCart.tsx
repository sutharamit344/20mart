import Link from 'next/link';
import { ArrowRight, Loader2, ShoppingBag } from 'lucide-react';

/** Empty-cart message. `loading` renders the identical layout with a spinner and invisible actions. */
export function EmptyCart({ loading = false }: { loading?: boolean }) {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center" aria-busy={loading || undefined}>
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-orange-50 text-brand-orange">
        {loading ? <Loader2 className="h-7 w-7 animate-spin" aria-hidden /> : <ShoppingBag className="h-7 w-7" aria-hidden />}
      </div>
      <h1 className="text-lg font-semibold text-ink">{loading ? 'Loading your cart…' : 'Your cart is empty'}</h1>
      <p className={`mt-1 text-sm text-ink-500 ${loading ? 'invisible' : ''}`} aria-hidden={loading || undefined}>
        Everyday essentials from ₹20 are waiting for you.
      </p>
      <div className={`mt-5 flex flex-wrap justify-center gap-2 ${loading ? 'invisible' : ''}`} aria-hidden={loading || undefined}>
        <Link
          href="/shop"
          tabIndex={loading ? -1 : undefined}
          className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-brand-orange px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-orange-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/40 focus-visible:ring-offset-2"
        >
          Start shopping <ArrowRight className="h-4 w-4" />
        </Link>
        <Link
          href="/deals"
          tabIndex={loading ? -1 : undefined}
          className="inline-flex h-11 items-center rounded-xl border border-line-strong bg-surface px-5 text-sm font-semibold text-ink-700 hover:bg-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
        >
          Daily deals
        </Link>
      </div>
    </div>
  );
}
