import Link from 'next/link';
import { PackageOpen } from 'lucide-react';
import { formatPaise, type BulkPriceTier } from '@20mart/shared';

export interface KitLine {
  productId: string;
  variantId: string | null;
  quantity: number;
  name: string;
  variantName: string | null;
  slug: string | null;
  imageUrl: string | null;
  unitPricePaise: number;
  baseUnitPricePaise?: number;
  bulkPriceTiers?: BulkPriceTier[];
  bulkQuoteFromQty?: number | null;
  lineTotalPaise: number;
  available: boolean;
}
export interface KitDto {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  totalPaise: number;
  itemsTotalPaise?: number;
  sellingPricePaise?: number | null;
  savingsPaise?: number;
  pieceCount: number;
  items: KitLine[];
}

export const kitLineKey = (item: Pick<KitLine, 'productId' | 'variantId'>) => item.productId + ':' + (item.variantId ?? '');
export const kitLineTitle = (item: KitLine) => item.name + (item.variantName ? ' · ' + item.variantName : '');

export function KitPhoto({ item, contain = false }: { item: Pick<KitLine, 'imageUrl' | 'name'>; contain?: boolean }) {
  if (!item.imageUrl) return <span className="flex h-full w-full items-center justify-center bg-surface-muted text-ink-400"><PackageOpen className="h-6 w-6" aria-hidden /></span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={item.imageUrl} alt={item.name} loading="lazy" decoding="async" className={contain ? 'h-full w-full object-contain' : 'h-full w-full object-cover'} />;
}

/** Do not claim a saving if the fixed kit price equals or exceeds the item total. */
export function KitPrice({ kit, large = false }: { kit: KitDto; large?: boolean }) {
  const itemsTotal = kit.itemsTotalPaise ?? kit.totalPaise;
  const saving = itemsTotal - kit.totalPaise;
  return (
    <div className="space-y-0.5">
      <p className={large ? 'text-2xl font-bold tabular-nums text-ink sm:text-3xl' : 'text-base font-bold tabular-nums text-ink'}>{formatPaise(kit.totalPaise)} <span className="text-xs font-normal text-ink-500">kit price</span></p>
      {saving > 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
          <span>Items separately <s>{formatPaise(itemsTotal)}</s></span>
          <span className="font-semibold text-success">Save {formatPaise(saving)}</span>
        </p>
      ) : saving < 0 ? (
        <p className="text-xs text-ink-500">Items separately: {formatPaise(itemsTotal)}</p>
      ) : null}
    </div>
  );
}

/** One whole card links to one kit; the four photos never become separate links. */
export function ReadyKitCard({ kit }: { kit: KitDto }) {
  return (
    <Link href={'/kits/' + encodeURIComponent(kit.slug ?? '')} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line-subtle bg-surface p-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/60 hover:border-brand-orange/40 sm:p-3">
      <div className="grid grid-cols-2 gap-1 overflow-hidden rounded-xl" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => {
          const item = kit.items[i];
          return <div key={i} className="aspect-square overflow-hidden bg-surface-muted">{item ? <KitPhoto item={item} /> : <span className="flex h-full items-center justify-center text-ink-400"><PackageOpen className="h-5 w-5" aria-hidden /></span>}</div>;
        })}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-1 pb-1 pt-2">
        <h3 className="line-clamp-2 break-words text-sm font-semibold leading-tight text-ink" title={kit.name}>{kit.name}</h3>
        <p className="text-xs text-ink-500">{kit.pieceCount} pieces · {kit.items.length} products</p>
        <KitPrice kit={kit} />
        <span className="mt-auto inline-block pt-1 text-xs font-semibold text-brand-orange-700 group-hover:underline">View kit</span>
      </div>
    </Link>
  );
}

export function ReadyKitGrid({ kits }: { kits: KitDto[] }) {
  return <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">{kits.map((kit) => <ReadyKitCard key={kit.id} kit={kit} />)}</div>;
}
