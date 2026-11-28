import { NextResponse } from 'next/server';
import { z } from 'zod';
import { customerRoute, parseJson } from '@20mart/server/next';
import { customerSessionCookie, deleteCustomerAccount } from '@20mart/server';

export const dynamic = 'force-dynamic';

const Body = z.object({ confirm: z.literal('DELETE') });

/** Customer deletes their own account: personal data and sign-in methods are wiped, orders are kept. */
export const DELETE = customerRoute({ auth: 'required', rateLimit: { key: 'account-delete', limit: 5, windowMs: 60_000 } }, async ({ req, customer }) => {
  await parseJson(req, Body);
  await deleteCustomerAccount(customer!.id);
  const res = NextResponse.json({ ok: true });
  const c = customerSessionCookie();
  res.cookies.set(c.name, '', { ...c.options, maxAge: 0 });
  res.headers.set('cache-control', 'no-store');
  return res;
});
