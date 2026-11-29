import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPrelaunchAdmin, toAppError } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, PageHeader, Panel, StatusBadge, Table, TBody, Td, Th, THead } from '../../../../components/ui';

export const dynamic = 'force-dynamic';

const when = (d: Date | null | undefined) => (d ? d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : '—');

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1.5">
      <dt className="text-ink-500">{label}</dt>
      <dd className="text-right font-medium text-ink-800">{children}</dd>
    </div>
  );
}

export default async function PrelaunchDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const ctx = await requireAdminPage();
  if (!ctx.permissions.has('prelaunch.view')) return <AccessDenied permission="prelaunch.view" />;
  const r = await getPrelaunchAdmin(id).catch((e: unknown) => {
    if (toAppError(e).status === 404) notFound();
    throw e;
  });
  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title={r.fullName}
        description="Pre-launch shopping list. Not an order: no payment, stock or delivery is attached."
        actions={
          <Link href="/prelaunch" className="text-xs font-semibold text-brand-orange-600 hover:underline">
            ← All registrations
          </Link>
        }
      />
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Customer" bodyClassName="p-3 sm:p-4">
          <dl className="divide-y divide-line text-xs">
            <Row label="Mobile (verified)">
              <span className="tabular-nums">{r.phoneNumber}</span>
            </Row>
            <Row label="PIN code">{r.pincode}</Row>
            <Row label="Area / locality">{r.locality}</Row>
            <Row label="Account">
              {r.user ? (
                <Link href={`/customers/${r.user.id}`} className="text-brand-orange-600 hover:underline">
                  {r.user.name ?? 'Customer'}
                </Link>
              ) : (
                'Guest'
              )}
            </Row>
            <Row label="Status">
              <StatusBadge status={r.status} />
            </Row>
            <Row label="First submitted">{when(r.firstSubmittedAt)}</Row>
            <Row label="Last submitted">
              {when(r.lastSubmittedAt)}
              {r.submitCount > 1 ? ` (${r.submitCount} submissions)` : ''}
            </Row>
          </dl>
        </Panel>
        <Panel title="Reward & attribution" bodyClassName="p-3 sm:p-4">
          <dl className="divide-y divide-line text-xs">
            <Row label="Launch reward">{r.reward ? `${formatINR(r.reward.amountPaise)} · ${r.reward.status.toLowerCase()}` : '—'}</Row>
            <Row label="Reserved">{when(r.reward?.reservedAt)}</Row>
            <Row label="Terms">{r.reward?.termsVersion ?? '—'}</Row>
            <Row label="Source">{r.source}</Row>
            <Row label="UTM">{[r.utmSource, r.utmMedium, r.utmCampaign].filter(Boolean).join(' / ') || '—'}</Row>
            <Row label="Campaign">{r.campaign?.name ?? '—'}</Row>
            <Row label="Landing page">{r.landingPath ?? '—'}</Row>
            <Row label="Referrer">{r.referrerHost ?? '—'}</Row>
          </dl>
        </Panel>
      </div>
      <Panel title={`Shopping list · ${r.itemCount} item${r.itemCount === 1 ? '' : 's'} · ${formatINR(r.cartValuePaise)}`}>
        <Table minWidth={720}>
          <THead>
            <Th>Product</Th>
            <Th>SKU</Th>
            <Th className="text-right">Qty</Th>
            <Th className="text-right">Unit price</Th>
            <Th className="text-right">MRP</Th>
            <Th className="text-right">Line total</Th>
          </THead>
          <TBody>
            {r.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <span className="font-semibold text-ink">{i.productName}</span>
                  {i.variantName && <p className="text-2xs text-ink-400">{i.variantName}</p>}
                  {i.addedPricePaise !== i.unitPricePaise && <p className="text-2xs text-ink-400">Price when added: {formatINR(i.addedPricePaise)}</p>}
                </Td>
                <Td className="text-ink-500">{i.productSku}</Td>
                <Td className="text-right tabular-nums">{i.quantity}</Td>
                <Td className="text-right tabular-nums">{formatINR(i.unitPricePaise)}</Td>
                <Td className="text-right tabular-nums text-ink-500">{formatINR(i.mrpPaise)}</Td>
                <Td className="text-right font-semibold tabular-nums">{formatINR(i.lineTotalPaise)}</Td>
              </tr>
            ))}
          </TBody>
        </Table>
      </Panel>
    </div>
  );
}
