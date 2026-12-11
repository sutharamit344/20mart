import Link from 'next/link';
import { listPublicKits } from '@20mart/server/kits';
import { getCustomKitDiscount } from '@20mart/server/admin-settings';
import { formatPaise } from '@20mart/shared';
import { ReadyKitGrid } from '../../components/KitCards';
import { pageMetadata } from '../../lib/seo';

export const revalidate = 60;
export const metadata = pageMetadata({ title: 'Ready-made Kits | 20Mart', path: '/kits' });
export default async function KitsPage() {
  const [kits, offer] = await Promise.all([
    listPublicKits().catch(() => null),
    getCustomKitDiscount().catch(() => null),
  ]);
  return <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="break-words text-2xl font-bold text-ink">Ready-made Kits</h1>
        <p className="mt-1 text-sm text-ink-500">Everyday essentials grouped together. Open a kit to see each item and price.</p>
      </div>
      <div className="space-y-2">
        <Link href="/kits/build" className="inline-flex h-10 items-center rounded-xl border border-brand-orange/40 px-3 text-sm font-semibold text-brand-orange-700 hover:bg-brand-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50">Build Your Own Kit</Link>
        {offer?.enabled && <p className="max-w-xs text-xs text-ink-600">Save {formatPaise(offer.amountPaise)} with {offer.minProducts} different products and a custom kit subtotal of {formatPaise(offer.minSubtotalPaise)} or more.</p>}
      </div>
    </header>
    {kits?.length ? <ReadyKitGrid kits={kits} /> : <p className="rounded-xl border border-line-subtle bg-surface p-4 text-sm text-ink-600">{kits ? 'No ready-made kits are available yet. You can build your own.' : 'Ready-made kits could not load. Please try again.'}</p>}
  </div>;
}
