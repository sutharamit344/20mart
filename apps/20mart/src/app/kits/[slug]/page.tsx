import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicKit } from '@20mart/server/kits';
import { ReadyKitContents } from '../../../components/KitShoppingActions';
import { getOrderingState } from '../../../lib/catalog';

export const revalidate = 60;
export default async function KitPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [kit, ordering] = await Promise.all([getPublicKit(slug), getOrderingState()]);
  if (!kit) notFound();
  return <div className="mx-auto max-w-6xl space-y-7 px-4 py-6 sm:px-6">
    <Link href="/kits" className="text-sm font-semibold text-brand-orange-700 hover:underline">All ready-made kits</Link>
    <ReadyKitContents kit={kit} orderingPaused={ordering.paused} />
  </div>;
}
