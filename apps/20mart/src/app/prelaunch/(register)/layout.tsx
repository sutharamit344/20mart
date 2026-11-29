import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getStoreSettings } from '@20mart/server';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Save your shopping list – 20Mart', robots: { index: false, follow: false } };

/** Pre-launch registration is only open while the store is in pre-launch mode. */
export default async function PrelaunchLayout({ children }: { children: ReactNode }) {
  if (!(await getStoreSettings()).prelaunchMode) redirect('/cart');
  return <>{children}</>;
}
