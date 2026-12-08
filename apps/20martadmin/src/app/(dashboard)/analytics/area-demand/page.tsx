import { getAreaDemand } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, PageHeader } from '../../../../components/ui';
import { AnalyticsTabs } from '../AnalyticsTabs';

export const dynamic = 'force-dynamic';
const number = (n: number) => n.toLocaleString('en-IN');

export default async function AreaDemandPage({ searchParams }: { searchParams: Promise<{ pincode?: string }> }) {
  const admin = await requireAdminPage();
  if (!admin.permissions.has('analytics.view')) return <AccessDenied permission="analytics.view" />;
  const data = await getAreaDemand(await searchParams);

  return (
    <div className="space-y-4">
      <PageHeader title="Area demand" description="Last 30 days (IST). Interest outside the launch area, not orders or revenue." />
      <AnalyticsTabs active="area-demand" />
      <form action="/analytics/area-demand" className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs font-semibold text-ink">
          PIN code
          <input name="pincode" defaultValue={data.pincode} placeholder="All PIN codes" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6}
            className="min-h-10 rounded-lg border border-line bg-surface px-3 text-sm" />
        </label>
        <button className="min-h-10 rounded-lg bg-brand-orange px-4 text-sm font-bold text-white" type="submit">Filter</button>
        {data.pincode && <a href="/analytics/area-demand" className="px-2 py-2 text-sm underline">Clear</a>}
      </form>
      <p className="text-xs text-ink-600">
        PIN checks show area interest only. Cart and wishlist counts represent distinct carts or accounts with analytics consent.
        Anonymous interest is reported as days with at least one pick per product, not as people. Repeat adds do not inflate those counts.
      </p>
      {!data.areas.length && <p className="rounded-xl border border-line bg-surface p-4 text-sm text-ink-600">No area interest recorded for this selection.</p>}
      <div className="grid gap-3 xl:grid-cols-2">
        {data.areas.map((area) => (
          <section key={area.pincode} className="min-w-0 rounded-xl border border-line bg-surface p-3 sm:p-4">
            <h2 className="text-sm font-bold text-ink">PIN {area.pincode}</h2>
            <dl className="my-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div><dt>PIN checks</dt><dd className="font-bold">{number(area.checks)}</dd></div>
              <div><dt>Distinct carts</dt><dd className="font-bold">{number(area.carts)}</dd></div>
              <div><dt>Wishlist accounts</dt><dd className="font-bold">{number(area.wishlistShoppers)}</dd></div>
              <div><dt>Products picked</dt><dd className="font-bold">{number(area.products)}</dd></div>
            </dl>
            {area.top.length ? <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption className="mb-1 text-left font-semibold">Top products</caption>
                <thead><tr className="border-b border-line"><th scope="col" className="p-2">Product</th><th scope="col" className="p-2">Carts</th><th scope="col" className="p-2">Wishlists</th><th scope="col" className="p-2">Anonymous days</th></tr></thead>
                <tbody>{area.top.map((p, i) => <tr key={i} className="border-b border-line"><td className="p-2">{p.name}</td><td className="p-2">{number(p.cartPicks)}</td><td className="p-2">{number(p.wishlistPicks)}</td><td className="p-2">{number(p.anonymousDays)}</td></tr>)}</tbody>
              </table>
            </div> : <p className="text-xs text-ink-600">No products picked yet.</p>}
          </section>
        ))}
      </div>
    </div>
  );
}
