import type { Metadata } from 'next';
import Link from 'next/link';
import { Flame } from 'lucide-react';
import { Breadcrumb } from '@20mart/ui';

export const metadata: Metadata = {
  alternates: { canonical: '/deals' },
  title: 'Daily Deals - 20Mart',
  description: 'See what is available in Daily Deals on 20Mart.',
};

export default function DealsPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 pb-8 pt-3 sm:px-6 sm:pt-4">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Daily Deals' }]} className="mb-3" />
      <h1 className="mb-4 text-lg font-semibold text-ink sm:text-xl">Daily Deals</h1>
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-line-subtle bg-surface px-4 py-8 text-center">
        <Flame className="h-6 w-6 text-brand-orange" aria-hidden="true" />
        <p className="font-semibold text-ink">No daily deals right now.</p>
        <Link href="/#20-picks" className="mt-1 rounded-lg px-3 py-2 text-sm font-semibold text-brand-orange-700 hover:underline">
          Explore ₹20 Picks
        </Link>
      </div>
    </div>
  );
}
