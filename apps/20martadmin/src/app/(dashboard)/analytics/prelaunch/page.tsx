import { AppError, getPrelaunchAnalytics, getPrelaunchFilterOptions, NONE } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, PageHeader, Panel, StatCard, Table, TableEmpty, TBody, Td, Th, THead } from '../../../../components/ui';
import { BarList, ColumnChart } from '../../../../components/charts';
import { RangePicker } from '../RangePicker';
import { AnalyticsTabs } from '../AnalyticsTabs';
import { PrelaunchFilters, SpendPanel } from './PrelaunchClient';

export const dynamic = 'force-dynamic';

const int = (n: number) => n.toLocaleString('en-IN');

export default async function PrelaunchDemandPage(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const ctx = await requireAdminPage();
  if (!ctx.permissions.has('analytics.view')) return <AccessDenied permission="analytics.view" />;
  let error: string | null = null;
  let r: Awaited<ReturnType<typeof getPrelaunchAnalytics>>;
  try {
    r = await getPrelaunchAnalytics(searchParams);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    error = e.message;
    r = await getPrelaunchAnalytics({ ...searchParams, range: '30d', from: undefined, to: undefined });
  }
  const opts = await getPrelaunchFilterOptions();
  const k = r.kpis;
  const empty = k.uniqueCustomers === 0;
  const label = (v: string) => (v === NONE ? 'None / direct' : v);
  const canSettings = ctx.permissions.has('settings.view');

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Analytics"
        description={`Pre-launch demand · ${r.range.label} (IST). Interest only: no orders, payments or revenue are included here.`}
      />
      <AnalyticsTabs active="prelaunch" />
      <RangePicker range={r.range.range} from={r.range.fromDate} to={r.range.toDate} />
      <PrelaunchFilters
        options={{
          pincodes: opts.pincodes.map((p) => ({ value: p, label: r.target.pincodes.includes(p) ? `${p} (target area)` : p })),
          sources: opts.sources.map((s) => ({ value: s, label: label(s) })),
          campaigns: opts.campaigns.map((s) => ({ value: s, label: label(s) })),
          categories: opts.categories.map((c) => ({ value: c.id, label: c.name })),
          products: opts.products.map((p) => ({ value: p.id, label: p.name })),
        }}
      />
      {error && (
        <p role="alert" className="rounded-lg bg-warning-soft p-2 text-xs font-semibold text-warning">
          {error} — showing the last 30 days.
        </p>
      )}

      <section aria-labelledby="target-h" className="rounded-2xl border border-line-subtle bg-surface p-3 sm:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="target-h" className="text-sm font-bold text-ink">
            Launch target: {r.target.registrations} unique registrations in {r.target.area}
          </h2>
          <span className="text-sm font-bold tabular-nums text-ink">
            {int(r.target.current)} / {r.target.registrations}
          </span>
        </div>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.target.percent} aria-label="Progress to launch target">
          <div className="h-full rounded-full bg-brand-green" style={{ width: `${r.target.percent}%` }} />
        </div>
        <p className="mt-1 text-2xs text-ink-500">
          All time, PIN {r.target.pincodes.join(', ')}; not affected by the filters above. One per verified mobile number.
          {canSettings ? (
            <>
              {' '}
              <a href="/settings?tab=prelaunch" className="font-semibold text-brand-orange-600 hover:underline">
                Change target
              </a>
            </>
          ) : null}
        </p>
      </section>

      <section aria-labelledby="kpi-h" className="space-y-2">
        <h2 id="kpi-h" className="text-xs font-bold uppercase tracking-wider text-ink-500">
          Demand in this range
        </h2>
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <StatCard label="Unique verified customers" value={int(k.uniqueCustomers)} hint={`${int(k.newCustomers)} new in this range · one per mobile number`} tone="green" />
          <StatCard label="Shopping-list submissions" value={int(k.submissions)} hint={`Includes ${int(Math.max(0, k.submissions - k.uniqueCustomers))} updates by the same customers`} />
          <StatCard label="Returning customers" value={int(k.returningCustomers)} hint="Saved their list 2+ times" />
          <StatCard label="Average intended cart" value={formatINR(k.averageCartValuePaise)} hint={`Latest list per customer · ${formatINR(k.totalIntendedValuePaise)} in total (not revenue)`} />
          <StatCard label="Products requested" value={int(k.unitsRequested)} hint={`Units across ${int(k.distinctProducts)} different products`} />
          <StatCard label="PIN codes represented" value={int(k.pincodes)} />
          <StatCard label="Rewards activated" value={int(k.rewardsActivated)} hint="Activated in this range (coupons, not sales)" />
          <StatCard label={`${r.target.area.split(',')[0]} progress`} value={`${r.target.percent}%`} hint={`${int(r.target.current)} of ${r.target.registrations} registrations`} tone={r.target.percent >= 100 ? 'green' : 'neutral'} />
        </div>
        {empty && (
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-ink-500">
            No shopping lists were submitted in this range{Object.values(r.filters).some(Boolean) ? ' for these filters' : ''}. Try a longer range or clear the filters.
          </p>
        )}
      </section>

      <Panel title="Unique customers per day" bodyClassName="p-3">
        <ColumnChart
          ariaLabel="Unique customers submitting per day"
          valueLabel="Customers"
          points={r.series.map((d) => ({ label: d.day, value: d.customers, note: `${d.submissions} submission${d.submissions === 1 ? '' : 's'}` }))}
        />
      </Panel>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Demand by PIN code" bodyClassName="p-3">
          <BarList
            valueLabel="Customers"
            empty="No registrations in this range"
            points={r.pincodes.map((p) => ({ label: p.isTarget ? `${p.pincode} · ${r.target.area} (target)` : p.pincode, value: p.customers, note: `${int(p.units)} units · ${formatINR(p.valuePaise)} intended` }))}
          />
        </Panel>
        <Panel title="Demand by category" bodyClassName="p-3">
          <BarList valueLabel="Units" empty="No products requested" points={r.categories.map((c) => ({ label: c.name, value: c.units, note: `${c.customers} customer${c.customers === 1 ? '' : 's'}` }))} />
        </Panel>
      </div>

      <Panel title="Most requested products">
        <Table minWidth={560}>
          <THead>
            <Th>Product</Th>
            <Th className="text-right">Customers</Th>
            <Th className="text-right">Units</Th>
            <Th className="text-right">Intended value</Th>
          </THead>
          <TBody>
            {r.products.length === 0 && <TableEmpty colSpan={4} title="No products requested in this range" />}
            {r.products.map((p) => (
              <tr key={p.productId}>
                <Td className="font-semibold text-ink">{p.name}</Td>
                <Td className="text-right tabular-nums">{int(p.customers)}</Td>
                <Td className="text-right tabular-nums">{int(p.units)}</Td>
                <Td className="text-right tabular-nums">{formatINR(p.valuePaise)}</Td>
              </tr>
            ))}
          </TBody>
        </Table>
      </Panel>

      <section aria-labelledby="attr-h" className="space-y-2">
        <h2 id="attr-h" className="text-xs font-bold uppercase tracking-wider text-ink-500">
          Marketing attribution (first touch)
        </h2>
        <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
          <Panel title="Unique customers by source" bodyClassName="p-3">
            <BarList valueLabel="Customers" empty="No registrations in this range" points={r.sources.map((s) => ({ label: label(s.source), value: s.customers, note: `${s.submissions} submissions` }))} />
          </Panel>
          <Panel title="Landing pages and referrers" bodyClassName="p-3 space-y-3">
            <BarList valueLabel="Customers" empty="No landing pages recorded" points={r.landingPages.map((p) => ({ label: label(p.label), value: p.customers }))} />
            <BarList valueLabel="Customers" empty="No referrers recorded" points={r.referrers.map((p) => ({ label: label(p.label), value: p.customers }))} />
          </Panel>
        </div>
        <Panel title="Campaigns">
          <Table minWidth={720}>
            <THead>
              <Th>Source</Th>
              <Th>Campaign</Th>
              <Th className="text-right">Unique customers</Th>
              <Th className="text-right">Submissions</Th>
              <Th className="text-right">Spend in range</Th>
              <Th className="text-right">Cost per customer</Th>
            </THead>
            <TBody>
              {r.campaigns.length === 0 && <TableEmpty colSpan={6} title="No registrations in this range" />}
              {r.campaigns.map((c) => (
                <tr key={`${c.source}/${c.campaign}`}>
                  <Td className="font-semibold text-ink">{label(c.source)}</Td>
                  <Td>{label(c.campaign)}</Td>
                  <Td className="text-right tabular-nums">{int(c.customers)}</Td>
                  <Td className="text-right tabular-nums">{int(c.submissions)}</Td>
                  <Td className="text-right tabular-nums">{c.spendPaise ? formatINR(c.spendPaise) : '—'}</Td>
                  <Td className="text-right tabular-nums">{c.costPerCustomerPaise != null ? formatINR(c.costPerCustomerPaise) : <span className="text-ink-400">No spend</span>}</Td>
                </tr>
              ))}
            </TBody>
          </Table>
        </Panel>
        <SpendPanel rows={r.spend} canManage={ctx.permissions.has('prelaunch.analytics.manage')} />
      </section>

      <Panel title="Customer funnel">
        <Table minWidth={640}>
          <THead>
            <Th>Stage</Th>
            <Th className="text-right">Count</Th>
            <Th>Counted as</Th>
            <Th>Definition</Th>
          </THead>
          <TBody>
            {r.funnel.stages.map((s) => (
              <tr key={s.key}>
                <Td className="font-semibold text-ink">{s.label}</Td>
                <Td className="text-right tabular-nums">{s.value == null ? <span className="text-ink-400">—</span> : int(s.value)}</Td>
                <Td className="whitespace-nowrap text-ink-500">{s.unit}</Td>
                <Td className="text-2xs text-ink-500">{s.note}</Td>
              </tr>
            ))}
          </TBody>
        </Table>
        <ul className="space-y-1 border-t border-line-subtle p-3 text-2xs text-ink-600">
          {r.funnel.conversions.map((c) => {
            const name = (key: string) => r.funnel.stages.find((s) => s.key === key)?.label ?? key;
            return (
              <li key={`${c.from}-${c.to}`}>
                <b className="text-ink-800">
                  {name(c.from)} → {name(c.to)}:
                </b>{' '}
                {c.percent == null ? <span className="text-ink-400">not calculated</span> : `${c.percent}%`} · {c.reason}
              </li>
            );
          })}
          <li className="text-ink-400">Filters: product/category apply to product events; PIN to events with a delivery PIN; source/campaign via the visitor&apos;s analytics session (consenting visitors). Submissions and registrations always use the registration&apos;s own data.</li>
        </ul>
      </Panel>

      <section aria-labelledby="rewards-h" className="space-y-2">
        <h2 id="rewards-h" className="text-xs font-bold uppercase tracking-wider text-ink-500">
          Launch rewards (current status, not money)
        </h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <StatCard label="Reserved" value={int(r.rewards.reserved)} />
          <StatCard label="Activated" value={int(r.rewards.activated)} hint="Unused coupons" />
          <StatCard label="Held by orders" value={int(r.rewards.heldByOrders)} hint="Awaiting payment" />
          <StatCard label="Redeemed" value={int(r.rewards.redeemed)} tone="green" />
          <StatCard label="Expired" value={int(r.rewards.expired)} />
          <StatCard label="Cancelled" value={int(r.rewards.cancelled)} />
        </div>
      </section>

      <details className="rounded-2xl border border-line-subtle bg-surface p-3 text-2xs text-ink-600 sm:p-4">
        <summary className="cursor-pointer text-xs font-bold text-ink-700">How these numbers are counted</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>Unique customer = one pre-launch registration (one verified mobile number) that saved a list in the range. Submissions count every save, including updates.</li>
          <li>Product, unit and cart-value demand use each customer&apos;s latest list saved in the range, so updates never double-count a customer.</li>
          <li>Product and category filters keep customers whose latest list contains that product or category.</li>
          <li>Attribution is the first campaign touch saved with the registration (UTM source, medium, campaign, content; landing page; referrer). Missing = None / direct.</li>
          <li>Customers who erased their details are still counted as anonymous demand; no names or mobile numbers are shown anywhere on this page.</li>
          <li>Categories are taken from the list as submitted (lists saved before this was recorded use the product&apos;s current category).</li>
          <li>Impressions: a product card at least half visible, once per product per page view, only for visitors who allowed analytics.</li>
          <li>The launch target (area, PIN codes, goal) is set in Settings → Pre-launch.</li>
          <li>Dates are IST (Asia/Kolkata) calendar days.</li>
        </ul>
      </details>
    </div>
  );
}
