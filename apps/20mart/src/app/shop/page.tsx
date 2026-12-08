import type { Metadata } from 'next';
import { CatalogListing } from '../../components/catalog/CatalogListing';
import { PrelaunchBanner } from '../../components/PrelaunchBanner';
import { getOrderingState } from '../../lib/catalog';

export const metadata: Metadata = {
  alternates: { canonical: '/shop' },
  title: 'Shop all products – 20Mart',
  description: 'Affordable home, kitchen, stationery and daily-use essentials from ₹20 with fast delivery.',
};
export const revalidate = 60;

export default async function ShopPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [searchParams, ordering] = await Promise.all([props.searchParams, getOrderingState()]);
  const q = typeof searchParams.q === 'string' ? searchParams.q : undefined;
  return (
    <>
      {ordering.prelaunch && (
        <div className="mx-auto max-w-7xl px-4 pt-3 sm:px-6 sm:pt-4">
          <PrelaunchBanner prelaunch page="shop" />
        </div>
      )}
      <CatalogListing
      searchParams={searchParams}
      title={q ? `Search results for “${q}”` : 'All Products'}
      breadcrumb={[{ label: 'Home', href: '/' }, { label: q ? `Search: “${q}”` : 'Shop – All Products' }]}
      trackSearch
      />
    </>
  );
}
