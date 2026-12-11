import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MessageSquare } from 'lucide-react';
import { getCurrentCustomer } from '@20mart/server/next';
import { listCustomerInquiries } from '@20mart/server';
import { AccountLayout } from '../../../components/AccountLayout';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My Inquiries - 20Mart', robots: { index: false, follow: false } };
const statuses = { NEW: 'Received', IN_PROGRESS: 'In progress', RESOLVED: 'Resolved', CLOSED: 'Closed' } as const;

export default async function MyInquiriesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const customer = await getCurrentCustomer();
  if (!customer) redirect('/auth?returnTo=%2Faccount%2Finquiries');
  const { page: queryPage } = await searchParams;
  const { items, total, page, pageSize } = await listCustomerInquiries(customer.id, Number(queryPage ?? 1));
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (page > pages) redirect("/account/inquiries?page=" + pages);
  return (
    <AccountLayout title="My Inquiries" subtitle="Find your ticket numbers and follow the status of your requests." activeKey="inquiries">
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-8 text-center">
          <MessageSquare aria-hidden className="mx-auto mb-2 h-8 w-8 text-ink-400" />
          <p className="text-sm font-bold text-ink">No inquiries yet</p>
          <p className="mt-1 text-xs text-ink-500">Requests sent while signed in will appear here.</p>
          <Link href="/contact" className="mt-3 inline-flex h-9 items-center rounded-xl bg-brand-orange px-4 text-xs font-bold text-white">Contact support</Link>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {items.map((i) => (
            <li key={i.ticketNumber} className="rounded-2xl border border-line-subtle bg-surface">
              <details className="group">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3 rounded-2xl p-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-orange [&::-webkit-details-marker]:hidden">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink">{i.ticketNumber}</p>
                    <p className="mt-1 break-words text-sm font-semibold text-ink">{i.subject}</p>
                    {i.quoteProductName && <p className="mt-1 break-words text-xs text-ink-600">{i.quoteProductName}{i.quoteQuantity ? " (" + i.quoteQuantity + " pieces)" : ""}</p>}
                    <time className="mt-1 block text-2xs text-ink-500" dateTime={i.createdAt.toISOString()}>{i.createdAt.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}</time>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <span className="rounded-full bg-brand-orange-50 px-2 py-0.5 text-2xs font-bold text-brand-orange-700">{statuses[i.status]}</span>
                    <span className="text-2xs font-semibold text-brand-orange group-open:hidden">View details</span>
                    <span className="hidden text-2xs font-semibold text-brand-orange group-open:inline">Hide details</span>
                  </div>
                </summary>
                <div className="space-y-3 border-t border-line-subtle px-3 py-3 text-xs text-ink-600">
                  {i.quoteProductName && <dl className="grid gap-2 sm:grid-cols-3">
                    <div><dt className="font-semibold text-ink">Product</dt><dd className="break-words">{i.quoteProductName}</dd></div>
                    {i.quoteQuantity !== null && <div><dt className="font-semibold text-ink">Quantity</dt><dd>{i.quoteQuantity}</dd></div>}
                    {i.quotePincode && <div><dt className="font-semibold text-ink">Delivery PIN</dt><dd>{i.quotePincode}</dd></div>}
                  </dl>}
                  <div>
                    <p className="font-semibold text-ink">Your message</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{i.message || "No message added."}</p>
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && <nav aria-label="Inquiry pages" className="mt-3 flex justify-between text-xs">
        {page > 1 ? <Link href={"/account/inquiries?page=" + (page - 1)} className="font-semibold text-brand-orange">Newer</Link> : <span />}
        <span className="text-ink-500">Page {page} of {pages}</span>
        {page < pages ? <Link href={"/account/inquiries?page=" + (page + 1)} className="font-semibold text-brand-orange">Older</Link> : <span />}
      </nav>}
    </AccountLayout>
  );
}
