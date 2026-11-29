import Link from 'next/link';
import { listPrelaunchAdmin } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, PageHeader, Pagination, Panel, StatusBadge, Table, TableEmpty, TBody, Td, Th, THead } from '../../../components/ui';
import { FilterBar } from '../../../components/FilterBar';
import { PurgeExpiredButton } from './PrelaunchActions';

export const dynamic = 'force-dynamic';

const when = (d: Date) => d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const STATUSES = ['SUBMITTED', 'CONTACTED', 'CONVERTED', 'CANCELLED'];

export default async function PrelaunchPage(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const ctx = await requireAdminPage();
  if (!ctx.permissions.has('prelaunch.view')) return <AccessDenied permission="prelaunch.view" />;
  const data = await listPrelaunchAdmin(searchParams);
  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Pre-launch registrations"
        description={`Shopping lists saved before launch · ${data.total} unique customer${data.total === 1 ? '' : 's'} · ${data.submissions} submission${data.submissions === 1 ? '' : 's'} · ${formatINR(data.totalCartValuePaise)} listed. These are not orders and are never counted as sales.`}
        actions={ctx.permissions.has('prelaunch.manage') ? <PurgeExpiredButton eligible={data.purgeEligible} months={data.retentionMonths} /> : undefined}
      />
      <FilterBar
        placeholder="Name, area or mobile…"
        selects={[{ name: 'status', label: 'Any status', options: STATUSES.map((s) => ({ value: s, label: s.charAt(0) + s.slice(1).toLowerCase() })) }]}
      />
      <Panel>
        <Table minWidth={960}>
          <THead>
            <Th>Customer</Th>
            <Th>Mobile</Th>
            <Th>PIN / area</Th>
            <Th className="text-right">Items</Th>
            <Th className="text-right">List value</Th>
            <Th>Reward</Th>
            <Th>Status</Th>
            <Th>Last submitted</Th>
          </THead>
          <TBody>
            {data.items.length === 0 && <TableEmpty colSpan={8} title="No registrations yet" />}
            {data.items.map((r) => (
              <tr key={r.id} className="hover:bg-surface-muted/60">
                <Td>
                  <Link href={`/prelaunch/${r.id}`} className="font-semibold text-ink hover:text-brand-orange-600">
                    {r.fullName ?? 'Anonymised'}
                  </Link>
                  <p className="text-2xs text-ink-400">
                    {r.anonymisedAt ? 'Personal data erased' : r.userId ? 'Signed-in customer' : 'Guest'}
                    {r.submitCount > 1 ? ` · ${r.submitCount} submissions` : ''}
                    {r.marketingConsent ? ' · offers opt-in' : ''}
                  </p>
                </Td>
                <Td className="whitespace-nowrap text-ink-600 tabular-nums">{r.phone}</Td>
                <Td>
                  <span className="tabular-nums">{r.pincode}</span>
                  <p className="text-2xs text-ink-400">{r.locality ?? '—'}</p>
                </Td>
                <Td className="text-right tabular-nums">
                  {r.itemCount}
                  <span className="ml-1 text-2xs text-ink-400">({r.totalQuantity} u)</span>
                </Td>
                <Td className="text-right tabular-nums">{formatINR(r.cartValuePaise)}</Td>
                <Td className="whitespace-nowrap">
                  {r.reward ? <StatusBadge status={r.reward.status} label={`${formatINR(r.reward.amountPaise)} ${r.reward.status.toLowerCase()}`} /> : '—'}
                </Td>
                <Td>
                  <StatusBadge status={r.status} />
                </Td>
                <Td className="whitespace-nowrap text-ink-500">{when(r.lastSubmittedAt)}</Td>
              </tr>
            ))}
          </TBody>
        </Table>
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} basePath="/prelaunch" params={searchParams} />
      </Panel>
    </div>
  );
}
