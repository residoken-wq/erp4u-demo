import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { todayVN } from '../../common/business-date';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { ProductsService } from '../../products/products.service';
import { SalesReturnService } from '../../sales/sales-return.service';
import { SalesService } from '../../sales/sales.service';
import { SystemService } from '../../system/system.service';
import { PortalController } from '../portal.controller';
import { PublicController } from '../public.controller';

describe('Luồng cổng khách trên Postgres', () => {
  jest.setTimeout(120_000);
  const schema = `portal_flows_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let portal: PortalController;
  let quotes: PublicController;
  let customerId: number, otherId: number, productId: number;
  let slug: string, bearer: string;
  const sku = 'TEST-01';
  const repo = (name: string) => ds.getRepository<any>(name);
  const save = (name: string, data: Record<string, unknown>) => repo(name).save(repo(name).create(data));
  const quote = (uuid: string) => quotes.getPortalQuote(uuid, { headers: {}, ip: '127.0.0.1' });

  beforeAll(async () => {
    ds = new DataSource(buildDataSourceOptions(process.env, {
      schema, synchronize: false, migrationsRun: false,
      extra: { options: `-c search_path=${schema},public` },
    }));
    await ds.initialize();
    await ds.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
    await ds.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await TenantContext.run({ tenantId: schema, schema }, () => ds.runMigrations());

    // Các phụ thuộc không dùng trong các luồng này để trống như bài đăng nhập.
    const unused = null as any;
    const system = new SystemService(repo('SystemConfig'), unused, repo('ActivityLog'), unused, unused, unused, unused);
    const products = new ProductsService(
      repo('Product'), repo('BOM'), repo('ProductComponent'), repo('ProductRouting'), repo('ProductLogistics'),
      repo('ProductPattern'), repo('Supplier'), repo('SupplierMaterial'), repo('ProductPackingSpec'), unused,
    );
    const returns = new SalesReturnService(
      repo('SalesReturn'), repo('SalesReturnItem'), repo('SalesOrder'), repo('SalesOrderItem'), repo('SalesDelivery'),
      repo('SalesIssueAllocation'), repo('SalesReturnStockLine'), repo('Product'), unused,
      undefined, system, undefined, undefined, undefined, undefined, ds, repo('SalesReturnSettlement'),
    );
    const sales = new SalesService(
      repo('SalesOrder'), repo('SalesOrderItem'), repo('ProductSample'), repo('SalesDelivery'), repo('SalesComment'),
      repo('SalesChecklist'), repo('SalesChecklistItem'), system, repo('Transaction'), repo('PriceList'),
      repo('PriceListRule'), repo('User'), repo('SalesOrderVersion'), repo('SalesTarget'), repo('Customer'),
      products, unused, unused, { create: jest.fn() } as any, unused, repo('Promotion'), unused, unused,
      undefined, undefined, undefined, undefined, ds, undefined, undefined, returns,
    );
    portal = new PortalController(
      repo('Customer'), repo('CustomerContact'), repo('PortalOtp'), repo('PortalSession'),
      repo('SalesOrder'), repo('SystemConfig'), unused, sales, unused,
    );
    quotes = new PublicController(repo('SystemConfig'), sales, system, unused, undefined, unused);
    otherId = (await save('Customer', { code: 'KH-TEST-02', name: 'Khách hàng Test 02' })).id;
    productId = (await save('Product', { sku, name: 'Sản phẩm Test 01', base_price: 12000 })).id;
    await save('Product', { sku: 'TEST-02', name: 'Sản phẩm Test 02', base_price: 20000 });
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  let sequence = 0;
  beforeEach(async () => {
    slug = `kh-test-01-${++sequence}`;
    customerId = (await save('Customer', {
      code: slug, name: 'Khách hàng Test 01', email: `${slug}@example.com`,
    })).id;
    const session = await save('PortalSession', {
      slug, customer_id: customerId, token: randomUUID(), expires_at: new Date(Date.now() + 3600000),
    });
    bearer = `Bearer ${session.token}`;
  });

  const order = (suffix: string, owner = customerId, status = 'DELIVERED') => save('SalesOrder', {
    customer_id: owner, order_code: `SO-TEST-${sequence}-${suffix}`, status, total_amount: 100000,
    items: [
      { sku, product_id: productId, quantity: 6, unit_price: 10000, subtotal: 60000 },
      { sku: 'TEST-02', quantity: 2, unit_price: 20000, subtotal: 40000 },
    ],
  });
  async function newQuote(code: string, source: string) {
    const row = await repo('SalesOrder').findOneOrFail({ where: { order_code: code }, relations: ['items'] });
    expect(row).toMatchObject({ customer_id: customerId, status: 'QUOTATION', order_source: source });
    return row;
  }
  const lines = (row: any) => row.items.map((i: any) => [i.sku, Number(i.quantity), Number(i.unit_price)]);

  it('dashboard chỉ có đơn của khách, trừ hàng trả và chỉ tính tiền đã xác nhận', async () => {
    const own = await order('A');
    await order('B', otherId);
    await save('SalesReturn', {
      return_code: 'RT-TEST-01', sales_order_id: own.id, order_code: own.order_code, customer_id: customerId,
      reason: 'Trả hàng Test', status: 'RECEIVED', total_requested_amount: 20000, total_received_amount: 20000,
    });
    const receipt = { date: todayVN(), type: 'INCOME', reference_type: 'SALES', reference_code: own.order_code };
    await save('Transaction', { ...receipt, status: 'COMPLETED', amount: 30000 });
    const draft = await save('Transaction', { ...receipt, status: 'DRAFT', amount: 7000 });
    const dashboard = await portal.getDashboard(slug, bearer);
    expect(dashboard.customer.id).toBe(customerId);
    expect(dashboard.orders).toMatchObject([{
      id: own.id, total_amount: 100000, returned_amount: 20000, net_order_amount: 80000,
      paid_amount: 30000, remaining_amount: 50000,
    }]);
    // Danh sách phiếu thu được trả ở chi tiết đơn mở từ dashboard.
    const detail = await quote(dashboard.orders[0].uuid);
    expect(detail).toMatchObject({ paid_amount: 30000, remaining_amount: 50000 });
    expect(detail.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: draft.id, status: 'DRAFT', amount: 7000 }),
      expect.objectContaining({ status: 'COMPLETED', amount: 30000 }),
    ]));
  });

  it('tổng trên dashboard tính mọi đơn, danh sách đơn tải tiếp theo trang', async () => {
    for (let i = 0; i < 22; i++) await order(`P${i}`, customerId, i === 0 ? 'CANCELLED' : i < 3 ? 'IN_PRODUCTION' : 'DELIVERED');
    await order('B', otherId);
    const first = await portal.getDashboard(slug, bearer);
    expect(first.stats).toEqual({ total_orders: 22, total_revenue: 2100000, active_orders: 2 });
    expect(first.orders).toHaveLength(20);
    expect(first.orders_has_more).toBe(true);
    const next = await portal.getDashboard(slug, bearer, '20');
    expect(next.stats).toEqual(first.stats);
    expect(next.orders_has_more).toBe(false);
    expect(new Set([...first.orders, ...next.orders].map((o) => o.id)).size).toBe(22);
  });

  it('đặt lại cả hai dòng với giá hiện tại', async () => {
    const original = await order('A');
    const result = await portal.reorder(slug, bearer, { order_id: original.id });
    const row = await newQuote(result.order_code, 'B2B_PORTAL');
    expect(row.id).not.toBe(original.id);
    expect(lines(row).sort()).toEqual([[sku, 6, 12000], ['TEST-02', 2, 20000]]);
    expect(Number(row.total_amount)).toBe(112000);
  });

  it('không đặt lại được đơn khách khác', async () => {
    const other = await order('B', otherId);
    const count = await repo('SalesOrder').count();
    await expect(portal.reorder(slug, bearer, { order_id: other.id })).rejects.toMatchObject({ status: 404 });
    expect(await repo('SalesOrder').count()).toBe(count);
  });

  const promotion = (end_date = '2099-12-31') => save('Promotion', {
    name: 'Khuyến mãi Test', start_date: '2000-01-01', end_date, is_active: true,
    applicable_product_ids: [productId], applicable_customer_ids: [customerId],
    discount_type: 'PERCENTAGE', discount_value: 10, min_quantity: 3,
  });
  const redeem = (id: number, quantity: number) => portal.orderFromPromotion(slug, String(id), bearer, {
    items: [{ sku, quantity, unit_price: 1 }],
  });

  it('xem khuyến mãi còn hạn, mua đúng mức tối thiểu và giảm 10% theo giá danh mục', async () => {
    const { id } = await promotion();
    const detail = await portal.getPromotionDetail(slug, String(id), bearer);
    expect(detail.promotion).toMatchObject({ id, min_quantity: 3 });
    expect(detail.products).toMatchObject([{ id: productId, sku, base_price: 12000 }]);
    const result = await redeem(id, 3);
    const row = await newQuote(result.order_code, 'B2B_PORTAL_PROMO');
    expect(lines(row)).toEqual([[sku, 3, 12000]]);
    expect(Number(row.total_amount)).toBe(32400);
    expect(row.contract_variables.promotion_id).toBe(id);
    expect((await repo('Promotion').findOneByOrFail({ id })).used_count).toBe(1);
  });

  it.each([
    ['hết hạn', '2000-01-02', 3, 404],
    ['dưới mức tối thiểu', '2099-12-31', 2, 400],
  ] as const)('từ chối khuyến mãi %s, không tạo đơn hay mất lượt', async (_, end, qty, status) => {
    const { id } = await promotion(end);
    if (status === 404) {
      await expect(portal.getPromotionDetail(slug, String(id), bearer)).rejects.toMatchObject({ status });
    }
    const count = await repo('SalesOrder').count();
    await expect(redeem(id, qty)).rejects.toMatchObject({ status });
    expect(await repo('SalesOrder').count()).toBe(count);
    expect((await repo('Promotion').findOneByOrFail({ id })).used_count).toBe(0);
  });

  it('đơn tự thiết kế chưa có cấu hình giá chờ báo giá, bỏ qua giá khách gửi', async () => {
    const result = await portal.createCustomOrder(slug, bearer, {
      category: 'Danh mục Test', quantity: 12, total_price: 99999, notes: 'Mẫu Test 01',
    });
    const row = await newQuote(result.order_code, 'B2B_PORTAL_CUSTOM');
    expect(lines(row)).toEqual([['CUSTOM-B2B', 12, 0]]);
    expect(Number(row.total_amount)).toBe(0);
    expect(row.note).toContain('Mẫu Test 01');
  });

  it('thống kê cộng theo SKU, loại đơn hủy và đơn khách khác', async () => {
    await order('A');
    await order('B');
    await order('C', customerId, 'CANCELLED');
    await order('D', otherId);
    expect((await portal.getProductStats(slug, bearer)).data).toMatchObject([
      { sku, total_quantity: 12, total_value: 120000 },
      { sku: 'TEST-02', total_quantity: 4, total_value: 80000 },
    ]);
  });

  it('thêm, thu hồi và thu hồi lại bình luận không làm thay đổi lần thu hồi đầu', async () => {
    const { uuid } = await order('A');
    const content = 'Bình luận Test 01';
    const comment = await quotes.portalAddComment(uuid, { content });
    expect(comment).toMatchObject({ content, sender_type: 'CUSTOMER' });
    const { id } = comment;
    expect((await quote(uuid)).comments).toMatchObject([{ id, content }]);
    const withdraw = () => quotes.portalDeleteComment(uuid, id);
    await expect(withdraw()).resolves.toEqual({ success: true });
    const first = await repo('SalesComment').findOneByOrFail({ id });
    expect(first.deleted_at).toBeInstanceOf(Date);
    expect((await quote(uuid)).comments).toEqual([]);
    await expect(withdraw()).resolves.toEqual({ success: true });
    expect(await repo('SalesComment').findOneByOrFail({ id })).toEqual(first);
  });
});
