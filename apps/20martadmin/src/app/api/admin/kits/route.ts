import { AppError } from '@20mart/server';
import { listAdminKits, saveReadyKit } from '@20mart/server/kits';
import { adminRoute, json } from '@20mart/server/next';
import { readJson } from '../../../../lib/route-helpers';

export const GET = adminRoute('products.view', async ({ req, admin }) => {
  const sp = req.nextUrl.searchParams;
  const kind = sp.get('kind') ?? 'READY_MADE';
  if (kind !== 'CUSTOM' && kind !== 'READY_MADE') throw new AppError(400, 'BAD_REQUEST', 'Choose a valid kit kind.');
  if (kind === 'CUSTOM' && !admin.permissions.has('customers.view')) throw new AppError(403, 'FORBIDDEN', 'Customer kit access is restricted.');
  const page = Number(sp.get('page') ?? '1');
  return listAdminKits(kind, sp.get('q')?.trim().slice(0, 80) || undefined, Number.isSafeInteger(page) && page > 0 ? Math.min(page, 10000) : 1);
});

export const POST = adminRoute(['products.view', 'products.create'], async ({ req, admin }) =>
  json(await saveReadyKit(admin, await readJson(req)), 201),
);
