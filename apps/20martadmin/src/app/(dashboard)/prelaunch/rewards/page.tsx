import Link from 'next/link';
import { getRewardSettings, listRewardsAdmin } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, PageHeader, Pagination, Panel, StatusBadge, Table, TableEmpty, TBody, Td, Th, THead } from '../../../../components/ui';
import { FilterBar } from '../../../../components/FilterBar';
import { BulkActivation, RewardRowActions } from './RewardsClient';

export const dynamic = 'force-dynamic';

const day = (d: Date | null) => (d ? d.toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) : '—');
const STATUSES = ['RESERVED', 'ACTIVATED', 'REDEEMED', 'EXPIRED', 'CANCELLED'] as const;

export default async function LaunchRewardsPage(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const ctx = await requireAdminPage();
  if (!ctx.permissions.has('prelaunch.view')) return <AccessDenied permission="prelaunch.view" />;
  const canManage = ctx.permissions.has('prelaunch.rewards.manage');
  const [data, settings] = await Promise.all([listRewardsAdmin(searchParams), getRewardSettings()]);
  const { id: _id, updatedAt: _u, updatedById: _b, ...editable } = settings;
  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Launch rewards"
        description={`Personal launch coupons for pre-launch registrations · ${STATUSES.map((s) => `${data.counts[s]} ${s.toLowerCase()}`).join(' · ')}. Rewards are only activated by an admin.`}
        actions={
          <Link href="/prelaunch" className="text-xs font-semibold text-brand-orange-600 hover:underline">
            Registrations →
          </Link>
        }
      />
      {canManage && <BulkActivation />}
      <FilterBar
        placeholder="Name, area, PIN code, coupon or mobile…"
        selects={[{ name: 'status', label: 'Any status', options: STATUSES.map((s) => ({ value: s, label: s.charAt(0) + s.slice(1).toLowerCase() })) }]}
      />
      <Panel>
        <Table minWidth={1180}>
          <THead>
            <Th>Customer</Th>
            <Th>Mobile</Th>
            <Th>PIN / area</Th>
            <Th>Registered</Th>
            <Th>Reward</Th>
            <Th>Coupon</Th>
            <Th>Activated</Th>
            <Th>Expires</Th>
            <Th>Redemption</Th>
            <Th className="text-right">Actions</Th>
          </THead>
          <TBody>
            {data.items.length === 0 && <TableEmpty colSpan={10} title="No rewards found" />}
            {data.items.map((r) => (
              <tr key={r.id} className="hover:bg-surface-muted/60">
                <Td>
                  <Link href={`/prelaunch/${r.registrationId}`} className="font-semibold text-ink hover:text-brand-orange-600">
                    {r.fullName}
                  </Link>
                  {r.cancelReason && <p className="text-2xs text-ink-400">Cancelled: {r.cancelReason}</p>}
                </Td>
                <Td className="whitespace-nowrap tabular-nums text-ink-600">{r.phone}</Td>
                <Td>
                  <span className="tabular-nums">{r.pincode}</span>
                  <p className="text-2xs text-ink-400">{r.locality ?? '—'}</p>
                </Td>
                <Td className="whitespace-nowrap text-ink-500">{day(r.registeredAt)}</Td>
                <Td className="whitespace-nowrap">
                  <StatusBadge status={r.status} label={`${formatINR(r.amountPaise)} ${r.status.toLowerCase()}`} />
                </Td>
                <Td className="whitespace-nowrap font-mono text-2xs">{r.couponCode ?? '—'}</Td>
                <Td className="whitespace-nowrap text-ink-500">{day(r.activatedAt)}</Td>
                <Td className="whitespace-nowrap text-ink-500">{day(r.expiresAt)}</Td>
                <Td className="whitespace-nowrap text-ink-600">
                  {r.redemption === 'REDEEMED' ? `Redeemed ${day(r.redeemedAt)}` : r.redemption === 'IN_USE' ? `On order ${r.orderNumber} (awaiting payment)` : 'Not used'}
                </Td>
                <Td className="text-right">
                  <RewardRowActions id={r.id} status={r.status} canManage={canManage} inUse={r.redemption === 'IN_USE'} />
                </Td>
              </tr>
            ))}
          </TBody>
        </Table>
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} basePath="/prelaunch/rewards" params={searchParams} />
      </Panel>
      <Panel title="Launch-reward rules" bodyClassName="p-3 text-xs text-ink-600 sm:p-4">
        <p>
          {formatINR(editable.discountPaise)} off · minimum order {formatINR(editable.minOrderPaise)} · valid {editable.validityDays} days · approved PIN codes:{' '}
          {editable.eligiblePincodes.length ? editable.eligiblePincodes.join(', ') : 'all serviceable'} · {editable.firstOrderOnly ? 'first order only' : 'any order'} · up to{' '}
          {editable.maxBulkActivation} per bulk run.
        </p>
        {ctx.permissions.has('settings.view') && (
          <Link href="/settings?tab=rewards" className="mt-1 inline-block font-semibold text-brand-orange-600 hover:underline">
            Change in Settings →
          </Link>
        )}
      </Panel>
    </div>
  );
}
