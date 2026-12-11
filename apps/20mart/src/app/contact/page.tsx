import { redirect } from 'next/navigation';
import { getCurrentCustomer } from '@20mart/server/next';
import ContactView from './ContactView';

export default async function ContactPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [customer, query] = await Promise.all([getCurrentCustomer(), searchParams]);
  const params = new URLSearchParams();
  for (const key of ['bulkProductId', 'bulkVariantId', 'bulkQty'] as const) {
    const value = query[key];
    if (typeof value === 'string' && /^(?:[0-9a-f-]{36}|[0-9]{1,6})$/i.test(value)) params.set(key, value);
  }
  const product = typeof query.bulkProduct === 'string' ? Array.from(query.bulkProduct.trim()).slice(0, 230) : [];
  if (product.length && params.has('bulkProductId')) {
    do {
      params.set('bulkProduct', product.join(''));
      if (params.toString().length <= 290) break;
      product.pop();
    } while (product.length);
  }
  const returnTo = params.size ? '/contact?' + params.toString() : '/contact';
  if (!customer) redirect('/auth?returnTo=' + encodeURIComponent(returnTo));
  return <ContactView verifiedPhone={customer.phoneNumber} returnTo={returnTo} />;
}
