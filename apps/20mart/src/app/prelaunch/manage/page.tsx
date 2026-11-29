import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumb } from '@20mart/ui';
import { PrelaunchManage } from '../../../components/PrelaunchManage';

export const metadata: Metadata = { title: 'Manage your pre-launch registration – 20Mart', robots: { index: false, follow: false } };

/** Works whether or not pre-launch mode is on, so customers can always withdraw consent or erase their data. */
export default function PrelaunchManagePage() {
  return (
    <div className="mx-auto max-w-lg px-4 pb-16 pt-3 sm:pt-4">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Pre-launch registration' }]} className="mb-3" />
      <h1 className="mb-1 text-lg font-semibold text-ink">Your pre-launch registration</h1>
      <p className="mb-4 text-xs text-ink-500">
        View your saved shopping list, change offers consent, or delete your details. See our{' '}
        <Link href="/privacy" className="underline">
          privacy policy
        </Link>
        .
      </p>
      <PrelaunchManage />
    </div>
  );
}
