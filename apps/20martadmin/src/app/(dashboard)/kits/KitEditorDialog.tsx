'use client';

import { useRouter } from 'next/navigation';
import { ReadyKitEditor } from './ReadyKitEditor';
import type { AdminKit } from './types';

/** Opens the ready-made kit editor over the Kits list; closing returns to the list without saving. */
export function KitEditorDialog({ kit, closeHref }: { kit?: AdminKit; closeHref: string }) {
  const router = useRouter();
  return <ReadyKitEditor kit={kit} onClose={() => router.replace(closeHref, { scroll: false })} />;
}
