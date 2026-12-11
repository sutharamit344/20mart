import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AppError } from '@20mart/server';
import { getAdminKit } from '@20mart/server/kits';
import { requireAdminPage } from '@20mart/server/next';
import { AccessDenied, formatINR, PageHeader, Panel, Table, TBody, Td, Th, THead } from '../../../../components/ui';
import type { AdminKit } from '../types';

export const dynamic = 'force-dynamic';

export default async function KitPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const [{ id }, search, ctx] = await Promise.all([params, searchParams, requireAdminPage()]);
  if (!ctx.permissions.has('products.view')) return <AccessDenied permission="products.view" />;
  const customer = search.view === 'custom';
  if (customer && !ctx.permissions.has('customers.view')) return <AccessDenied permission="customers.view" />;
  const kind = customer ? 'CUSTOM' : 'READY_MADE';
  const kit: AdminKit | null = await getAdminKit(id, kind).catch((err: unknown) => {
    if ((err instanceof AppError && [400, 404].includes(err.status)) || (err as Error)?.name === 'ZodError') return null;
    throw err;
  });
  if (!kit || kit.kind !== kind) notFound();
  // Editable ready-made kits open in the editor dialog on the Kits list.
  if (!customer && ctx.permissions.has('products.update')) redirect('/kits?edit=' + encodeURIComponent(kit.id));

  return (
    <div className="space-y-4">
      <Link href={customer ? '/kits?view=custom' : '/kits'} className="text-xs font-semibold text-brand-orange-700 hover:underline">Back to Kits</Link>
      <PageHeader title={kit.name} description={customer ? 'Customer-saved kit. Read only.' : 'Ready-made kit. Read only.'} />
      <Panel title="Kit details" bodyClassName="p-4 space-y-2 text-xs">
        {customer && kit.customer && (
          <p><strong>Customer:</strong> {kit.customer.name || 'Unnamed customer'}{kit.customer.email ? ' (' + kit.customer.email + ')' : ''}</p>
        )}
        {kit.description && <p className="whitespace-pre-line">{kit.description}</p>}
        {!customer && <p>Status: {kit.status === 'ACTIVE' ? 'Published' : kit.status === 'HIDDEN' ? 'Hidden' : 'Draft'}</p>}
        <p><strong>{kit.pieceCount} pieces</strong> · Item total <strong>{formatINR(kit.itemsTotalPaise)}</strong></p>
        {!customer && <p>Kit price <strong>{formatINR(kit.totalPaise)}</strong>
          {kit.savingsPaise > 0 ? ' · Customer saves ' + formatINR(kit.savingsPaise) : kit.savingsPaise < 0 ? ' · Kit costs ' + formatINR(-kit.savingsPaise) + ' extra' : ''}
        </p>}
      </Panel>
      <Panel title="Products in this kit">
        <Table minWidth={540}>
          <THead><Th>Product</Th><Th>Quantity</Th><Th>Unit price</Th><Th>Line total</Th><Th>Availability</Th></THead>
          <TBody>
            {kit.items.map((item) => (
              <tr key={item.productId + ':' + (item.variantId ?? '')}>
                <Td>{item.variantName ? (item.productName ?? item.name) + ' / ' + item.variantName : item.name}</Td>
                <Td>{item.quantity}</Td>
                <Td>{formatINR(item.unitPricePaise)}</Td>
                <Td>{formatINR(item.lineTotalPaise)}</Td>
                <Td>{item.available ? 'Available' : 'Unavailable'}</Td>
              </tr>
            ))}
          </TBody>
        </Table>
      </Panel>
    </div>
  );
}
