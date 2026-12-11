import Link from 'next/link';
import { Plus } from 'lucide-react';
import { AppError } from '@20mart/server';
import { getAdminKit, listAdminKits } from '@20mart/server/kits';
import { getConfigSection } from '@20mart/server/admin-settings';
import { CustomKitDiscountForm } from './CustomKitDiscountForm';
import { KitEditorDialog } from './KitEditorDialog';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, inputCls, PageHeader, Pagination, Panel, StatusBadge, Table, TableEmpty, TBody, Td, Th, THead } from '../../../components/ui';
import type { AdminKit } from './types';

export const dynamic = 'force-dynamic';

export default async function KitsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const ctx = await requireAdminPage();
  if (!ctx.permissions.has('products.view')) return <AccessDenied permission="products.view" />;
  const customer = params.view === 'custom';
  const canViewCustomers = ctx.permissions.has('customers.view');
  if (customer && !canViewCustomers) return <AccessDenied permission="customers.view" />;
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, 80) : '';
  const pageArg = Number(params.page ?? 1);
  const page = Number.isSafeInteger(pageArg) && pageArg > 0 ? Math.min(pageArg, 10000) : 1;
  const canCreate = ctx.permissions.has('products.create');
  const canEdit = ctx.permissions.has('products.update');
  const edit = !customer && typeof params.edit === 'string' ? params.edit.slice(0, 64) : '';
  const [data, offer, editing] = await Promise.all([
    listAdminKits(customer ? 'CUSTOM' : 'READY_MADE', q || undefined, page),
    customer && ctx.permissions.has('settings.view') ? getConfigSection('custom_kit_discount') : null,
    edit && edit !== 'new' && canEdit
      ? getAdminKit(edit, 'READY_MADE').catch((err: unknown) => {
          if ((err instanceof AppError && [400, 404].includes(err.status)) || (err as Error)?.name === 'ZodError') return null;
          throw err;
        })
      : null,
  ]);
  const listHref = (extra: Record<string, string> = {}) => {
    const sp = new URLSearchParams();
    if (customer) sp.set('view', 'custom');
    if (q) sp.set('q', q);
    if (page > 1) sp.set('page', String(page));
    for (const [k, v] of Object.entries(extra)) sp.set(k, v);
    const s = sp.toString();
    return '/kits' + (s ? '?' + s : '');
  };
  const editorOpen = (edit === 'new' && canCreate) || (!!editing && editing.kind === 'READY_MADE');
  const tab = (active: boolean) => 'rounded-lg px-3 py-2 text-xs font-semibold ' + (active ? 'bg-brand-orange-50 text-brand-orange-700' : 'text-ink-600 hover:bg-surface-muted');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Kits"
        description="Manage ready-made product kits and review kits saved by customers."
        actions={!customer && canCreate && (
          <Link href={listHref({ edit: 'new' })} scroll={false} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-orange px-3 text-xs font-semibold text-white hover:bg-brand-orange-600">
            <Plus className="h-3.5 w-3.5" aria-hidden /> Create ready-made kit
          </Link>
        )}
      />
      <nav aria-label="Kit views" className="flex gap-1">
        <Link href="/kits" className={tab(!customer)} aria-current={!customer ? 'page' : undefined}>Ready-made Kits</Link>
        {canViewCustomers && <Link href="/kits?view=custom" className={tab(customer)} aria-current={customer ? 'page' : undefined}>Customer Kits</Link>}
      </nav>
      {editorOpen && <KitEditorDialog key={edit} kit={editing ?? undefined} closeHref={listHref()} />}
      {edit && !editorOpen && <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft p-2.5 text-xs text-danger">That kit could not be opened for editing. It may have been removed, or you may not have permission.</p>}
      {offer && <CustomKitDiscountForm initial={{ values:offer.values,version:offer.version }} canEdit={ctx.permissions.has('settings.update')} />}
      <form action="/kits" className="flex max-w-lg items-center gap-2">
        {customer && <input type="hidden" name="view" value="custom" />}
        <input key={customer ? 'custom' : 'ready'} name="q" type="search" defaultValue={q} maxLength={80} className={inputCls} aria-label="Search kits" placeholder={customer ? 'Search kit or customer' : 'Search kit name'} />
        <button type="submit" className="h-9 rounded-lg border border-line px-3 text-xs font-semibold">Search</button>
      </form>
      <Panel>
        <Table minWidth={600}>
          <THead>
            <Th>Name</Th>
            <Th>{customer ? 'Customer' : 'Status'}</Th>
            <Th className="text-right">Pieces</Th>
            <Th className="text-right">Item total</Th>
            <Th className="text-right">Kit price</Th>
            <Th>{customer ? 'Last updated' : 'Homepage'}</Th>
          </THead>
          <TBody>
            {data.items.length === 0 && <TableEmpty colSpan={6} title={q ? 'No kits match' : customer ? 'No saved customer kits' : 'No ready-made kits yet'} />}
            {data.items.map((kit: AdminKit) => (
              <tr key={kit.id} className="hover:bg-surface-muted/60">
                <Td className="min-w-[12rem] max-w-[20rem]">
                  <Link
                    href={!customer && canEdit ? listHref({ edit: kit.id }) : '/kits/' + kit.id + (customer ? '?view=custom' : '')}
                    scroll={false}
                    className="line-clamp-2 break-words font-semibold text-ink hover:text-brand-orange-600"
                  >
                    {kit.name}
                  </Link>
                </Td>
                <Td className="max-w-[14rem] break-words">{customer ? (kit.customer?.name || kit.customer?.email || 'Customer') : <StatusBadge status={kit.status === 'HIDDEN' ? 'INACTIVE' : kit.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT'} label={kit.status === 'ACTIVE' ? 'Published' : kit.status === 'HIDDEN' ? 'Hidden' : 'Draft'} />}</Td>
                <Td className="text-right tabular-nums">{kit.pieceCount}</Td>
                <Td className="text-right tabular-nums">{formatINR(kit.itemsTotalPaise)}</Td>
                <Td className="text-right tabular-nums">
                  <strong>{formatINR(kit.totalPaise)}</strong>
                  {kit.savingsPaise !== 0 && <p className="text-2xs text-ink-600">{formatINR(Math.abs(kit.savingsPaise))} {kit.savingsPaise > 0 ? 'less' : 'extra'}</p>}
                </Td>
                <Td className="whitespace-nowrap">{customer ? new Date(kit.updatedAt).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) : kit.featured ? kit.status === 'ACTIVE' ? 'Featured' : 'Feature when published' : 'Not featured'}</Td>
              </tr>
            ))}
          </TBody>
        </Table>
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} basePath="/kits" params={{ q, view: customer ? 'custom' : undefined }} />
      </Panel>
    </div>
  );
}
