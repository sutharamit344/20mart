import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPrelaunchAdmin, toAppError } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, PageHeader, Panel, StatusBadge, Table, TBody, Td, Th, THead } from '../../../../components/ui';
import { EraseRegistrationButton } from '../PrelaunchActions';

type Change = { productName: string; variantName: string | null; quantity?: number; from?: number; to?: number };
type Changes = { added: Change[]; removed: Change[]; quantityChanged: Change[] } | null;
type SnapItem = { productName: string; variantName: string | null; quantity: number; lineTotalPaise: number };
const label = (c: Change) => `${c.productName}${c.variantName ? ` (${c.variantName})` : ''}`;
const REASONS: Record<string, string> = {
  account_deleted: 'customer deleted their account',
  customer_request: 'customer request (self-service)',
  admin_request: 'customer request (by admin)',
  retention_expired: 'retention period expired',
};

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
        title={r.fullName ?? 'Anonymised registration'}
        description="Pre-launch shopping list. Not an order: no payment, stock or delivery is attached."
        actions={
          <Link href="/prelaunch" className="text-xs font-semibold text-brand-orange-600 hover:underline">
            ← All registrations
          </Link>
        }
      />
      {r.anonymisedAt && (
        <p className="rounded-xl bg-surface-muted px-3 py-2 text-xs text-ink-600">
          Personal data erased on {when(r.anonymisedAt)} ({REASONS[r.anonymisedReason ?? ''] ?? r.anonymisedReason}). Only anonymous demand data remains.
        </p>
      )}
      {!r.anonymisedAt && ctx.permissions.has('prelaunch.manage') && <EraseRegistrationButton id={r.id} />}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Customer" bodyClassName="p-3 sm:p-4">
          <dl className="divide-y divide-line text-xs">
            <Row label="Mobile (verified)">
              <span className="tabular-nums">{r.phoneNumber ?? '—'}</span>
            </Row>
            <Row label="PIN code">{r.pincode}</Row>
            <Row label="Area / locality">{r.locality ?? '—'}</Row>
            <Row label="Offers consent">
              {r.marketingConsent ? `Yes, since ${when(r.marketingConsentAt)}` : r.marketingConsentWithdrawnAt ? `Withdrawn ${when(r.marketingConsentWithdrawnAt)}` : 'No'}
            </Row>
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
            <Row label="Coupon">{r.reward?.coupon ? <span className="font-mono">{r.reward.coupon.code}</span> : '—'}</Row>
            <Row label="Coupon expires">{when(r.reward?.expiresAt)}</Row>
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
      {r.reward && r.reward.events.length > 0 && (
        <Panel title="Reward history" bodyClassName="p-3 sm:p-4">
          <ol className="space-y-1 text-xs text-ink-600">
            {r.reward.events.map((e) => (
              <li key={e.id}>
                {when(e.createdAt)} · {e.fromStatus ? `${e.fromStatus.toLowerCase()} → ` : ''}
                <b className="text-ink-800">{e.toStatus.toLowerCase()}</b> · {e.actorType.toLowerCase()}
                {e.note ? ` · ${e.note}` : ''}
              </li>
            ))}
          </ol>
        </Panel>
      )}
      <Panel title={`Submission history · ${r.submissions.length}`} bodyClassName="p-3 sm:p-4">
        <ol className="space-y-3 text-xs">
          {r.submissions.map((sub) => {
            const ch = sub.changes as unknown as Changes;
            const items = sub.items as unknown as SnapItem[];
            return (
              <li key={sub.id} className="rounded-lg border border-line-subtle p-2.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-ink">
                    #{sub.sequence} · {when(sub.submittedAt)}
                  </span>
                  <span className="tabular-nums text-ink-600">
                    {sub.itemCount} items · {sub.totalQuantity} units · {formatINR(sub.cartValuePaise)}
                  </span>
                </div>
                {ch ? (
                  <ul className="mt-1.5 space-y-0.5 text-ink-600">
                    {ch.added.map((c, i) => <li key={`a${i}`} className="text-success">+ Added {label(c)} × {c.quantity}</li>)}
                    {ch.removed.map((c, i) => <li key={`r${i}`} className="text-danger">− Removed {label(c)} × {c.quantity}</li>)}
                    {ch.quantityChanged.map((c, i) => <li key={`q${i}`}>~ {label(c)}: {c.from} → {c.to}</li>)}
                    {!ch.added.length && !ch.removed.length && !ch.quantityChanged.length && <li className="text-ink-400">No product changes (details or prices only)</li>}
                  </ul>
                ) : (
                  <p className="mt-1.5 text-ink-500">{items.map((i) => `${label({ ...i })} × ${i.quantity}`).join(' · ')}</p>
                )}
              </li>
            );
          })}
        </ol>
      </Panel>
    </div>
  );
}
