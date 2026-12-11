import { AppError } from '@20mart/server';
import { getAdminKit, saveReadyKit } from '@20mart/server/kits';
import { adminRoute } from '@20mart/server/next';
import { readJson } from '../../../../../lib/route-helpers';

export const GET = adminRoute('products.view', async ({ req, admin, params }) => {
  const kind = req.nextUrl.searchParams.get('kind') ?? 'READY_MADE';
  if (kind !== 'CUSTOM' && kind !== 'READY_MADE') throw new AppError(400, 'BAD_REQUEST', 'Choose a valid kit kind.');
  if (kind === 'CUSTOM' && !admin.permissions.has('customers.view')) throw new AppError(403, 'FORBIDDEN', 'Customer kit access is restricted.');
  const kit = await getAdminKit(params.id, kind);
  if (!kit || kit.kind !== kind) throw new AppError(404, 'NOT_FOUND', 'Kit not found.');
  return kit;
});

export const PATCH = adminRoute(['products.view', 'products.update'], async ({ req, admin, params }) =>
  saveReadyKit(admin, await readJson(req), params.id),
);
