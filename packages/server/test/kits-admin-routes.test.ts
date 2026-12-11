import { beforeEach, describe, expect, it } from 'vitest';
import * as list from '../../../apps/20martadmin/src/app/api/admin/kits/route';
import * as detail from '../../../apps/20martadmin/src/app/api/admin/kits/[id]/route';
import { saveCustomerKit } from '../src/kits';
import { adminRequest, adminSession, createCustomer, ctxParams, makeSellable, resetDb } from './helpers';

beforeEach(resetDb);

const basePath = '/api/admin/kits';
const items = async () => {
  const a = await makeSellable({ sku: 'ADMIN-KIT-A', pricePaise: 2000, stock: 10 });
  const b = await makeSellable({ sku: 'ADMIN-KIT-B', pricePaise: 3000, stock: 10 });
  return [
    { productId: a.product.id, variantId: null, quantity: 2 },
    { productId: b.product.id, variantId: null, quantity: 1 },
  ];
};

describe('Admin Kits route permissions and pricing', () => {
  it('lets catalogue managers publish, quote the real comparison, and hide', async () => {
    const admin = await adminSession('catalog-kit', ['PRODUCT_MANAGER']);
    const body = { name: 'Lunch kit', status: 'ACTIVE', featured: true, sellingPricePaise: 5500, items: await items() };
    const create = await list.POST(adminRequest(basePath, { method: 'POST', token: admin.token, body }), ctxParams());
    expect(create.status).toBe(201);
    const kit = await create.json();
    expect(kit).toMatchObject({ status: 'ACTIVE', featured: true, itemsTotalPaise: 7000, totalPaise: 5500, savingsPaise: 1500 });
    const response = await list.GET(adminRequest(basePath, { token: admin.token }), ctxParams());
    expect(response.status).toBe(200);
    expect((await response.json()).items).toEqual([expect.objectContaining({ id: kit.id })]);
    const path = basePath + '/' + kit.id;
    const update = await detail.PATCH(adminRequest(path, { method: 'PATCH', token: admin.token, body: { ...body, sellingPricePaise: 8200, status: 'HIDDEN' } }), ctxParams({ id: kit.id }));
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({ status: 'HIDDEN', itemsTotalPaise: 7000, totalPaise: 8200, savingsPaise: -1200 });
  });

  it('requires customers.view on top of catalog access for the Customer Kits list and detail', async () => {
    const productManager = await adminSession('product-kit', ['PRODUCT_MANAGER']);
    const orderManager = await adminSession('order-kit', ['ORDER_MANAGER']);
    const customer = await createCustomer('kit');
    const kit = await saveCustomerKit(customer.user.id, { name: 'Customer kit', items: await items() });
    const custom = basePath + '?kind=CUSTOM';
    const customDetail = basePath + '/' + kit.id + '?kind=CUSTOM';
    const id = ctxParams({ id: kit.id });
    expect((await list.GET(adminRequest(custom), ctxParams())).status).toBe(401);
    expect((await list.GET(adminRequest(custom, { token: productManager.token }), ctxParams())).status).toBe(403);
    expect((await detail.GET(adminRequest(customDetail, { token: productManager.token }), id)).status).toBe(403);
    expect((await detail.GET(adminRequest(basePath + '/' + kit.id, { token: productManager.token }), id)).status).toBe(404);
    const listed = await list.GET(adminRequest(custom, { token: orderManager.token }), ctxParams());
    expect(listed.status).toBe(200);
    expect((await listed.json()).items).toEqual([expect.objectContaining({ id: kit.id, customer: expect.objectContaining({ email: customer.user.email }) })]);
    const loaded = await detail.GET(adminRequest(customDetail, { token: orderManager.token }), id);
    expect(loaded.status).toBe(200);
    expect(await loaded.json()).toMatchObject({ id: kit.id, sellingPricePaise: null, itemsTotalPaise: 7000, totalPaise: 7000 });
    expect((await detail.PATCH(adminRequest(customDetail, { method: 'PATCH', token: orderManager.token, body: {} }), id)).status).toBe(403);
  });
});
