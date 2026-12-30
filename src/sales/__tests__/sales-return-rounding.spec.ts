import { aggregateBuilder } from '../../finance/__tests__/finance-aggregate.mock';
jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);

import { Customer } from '../../customers/customer.entity';
import { CustomerCredit } from '../../customers/customer-credit.entity';
import { CustomersService } from '../../customers/customers.service';
import { FinanceService } from '../../finance/finance.service';
import { computeOrderReceivableFromPayments } from '../../finance/order-receivable';
import { Transaction } from '../../finance/transaction.entity';
import { ProductComponent } from '../../products/product-component.entity';
import { Product } from '../../products/product.entity';
import { calculateOrderTotals } from '../sales-calculation.util';
import { SalesDelivery } from '../sales-delivery.entity';
import { SalesIssueAllocation } from '../sales-issue-allocation.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import {
  buildOrderItemPricingTargets,
  computeCumulativeReturnLinePricing,
} from '../sales-return-accounting.util';
import { SalesReturnItem } from '../sales-return-item.entity';
import { SalesReturnSettlement } from '../sales-return-settlement.entity';
import { SalesReturnSourceService } from '../sales-return-source.service';
import { SalesReturnStockLine } from '../sales-return-stock-line.entity';
import { SalesReturnVatLink } from '../sales-return-vat-link.entity';
import { SalesReturn } from '../sales-return.entity';
import { SalesReturnService } from '../sales-return.service';

function matchesWhere(row: any, where: any): boolean {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((w) => matchesWhere(row, w));
  return Object.entries(where).every(([key, val]) => {
    if (val && typeof val === 'object' && '_type' in (val as any)) {
      const op = val as any;
      if (op._type === 'in' && Array.isArray(op._value)) {
        return op._value.includes(row[key]);
      }
      if (op._type === 'not' && op._value && op._value._type === 'in') {
        return !op._value._value.includes(row[key]);
      }
      if (op._type === 'like' && typeof op._value === 'string') {
        const prefix = op._value.replace(/%$/g, '');
        return String(row[key] || '').startsWith(prefix);
      }
    }
    if (val && typeof val === 'object' && 'id' in (val as any)) {
      return row[key]?.id === (val as any).id || row[`${key}_id`] === (val as any).id;
    }
    return row[key] === val;
  });
}

function createHarness() {
  const state = {
    nextReturnId: 1,
    nextReturnItemId: 1,
    nextAllocId: 1,
    nextLineId: 1,
    nextHistoryId: 1000,
    nextTxId: 500,
    nextCreditId: 800,
    nextSettlementId: 1,
    nextVatLinkId: 1,
    returns: [] as any[],
    returnItems: [] as any[],
    orders: [] as any[],
    orderItems: [] as any[],
    deliveries: [] as any[],
    allocations: [] as any[],
    stockLines: [] as any[],
    products: [] as any[],
    components: [] as any[],
    customers: [] as any[],
    customerCredits: [] as any[],
    transactions: [] as any[],
    settlements: [] as any[],
    vatLinks: [] as any[],
    stocks: new Map<string, number>(),
    histories: [] as any[],
    systemConfigs: new Map<string, string>(),
    notifications: [] as any[],
    logs: [] as any[],
  };

  const makeRepo = (
    collectionKey: keyof typeof state,
    idField: keyof typeof state | null,
  ) => ({
    create: jest.fn((d: any) =>
      Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d },
    ),
    save: jest.fn(async (d: any) => {
      const arr = Array.isArray(d) ? d : [d];
      const list = state[collectionKey] as any[];
      const saved = arr.map((item) => {
        if (!item.id) {
          item.id = idField ? (state[idField] as number)++ : list.length + 1;
          item.created_at = item.created_at || new Date();
          list.push({ ...item });
        } else {
          const idx = list.findIndex((x) => x.id === item.id);
          if (idx >= 0) list[idx] = { ...list[idx], ...item };
          else list.push({ ...item });
        }
        return item;
      });
      return Array.isArray(d) ? saved : saved[0];
    }),
    find: jest.fn(async (opts?: any) => {
      const list = state[collectionKey] as any[];
      return list
        .filter((row) => matchesWhere(row, opts?.where))
        .map((row) => {
          const copy = { ...row };
          if (collectionKey === 'returns' && opts?.relations?.includes('items')) {
            copy.items = state.returnItems
              .filter((i) => i.sales_return_id === row.id)
              .map((i) => ({ ...i }));
          }
          if (collectionKey === 'orders' && opts?.relations?.includes('items')) {
            copy.items = state.orderItems.filter((i) => i.order_id === row.id);
          }
          return copy;
        });
    }),
    findOne: jest.fn(async (opts?: any) => {
      const list = state[collectionKey] as any[];
      const found = list.find((row) => matchesWhere(row, opts?.where));
      if (!found) return null;
      const copy = { ...found };
      if (collectionKey === 'returns') {
        if (opts?.relations?.includes('items')) {
          copy.items = state.returnItems
            .filter((i) => i.sales_return_id === found.id)
            .map((i) => ({ ...i }));
        }
        if (opts?.relations?.includes('sales_order')) {
          copy.sales_order = state.orders.find((o) => o.id === found.sales_order_id) || null;
        }
      }
      if (collectionKey === 'orders') {
        if (opts?.relations?.includes('items')) {
          copy.items = state.orderItems.filter((i) => i.order_id === found.id);
        }
        if (opts?.relations?.includes('customer')) {
          copy.customer = state.customers.find((c) => c.id === found.customer_id) || null;
        }
      }
      return copy;
    }),
    delete: jest.fn(async (where: any) => {
      const list = state[collectionKey] as any[];
      (state[collectionKey] as any) = list.filter((r) => !matchesWhere(r, where));
    }),
  });

  const returnRepo = makeRepo('returns', 'nextReturnId');
  const returnItemRepo = makeRepo('returnItems', 'nextReturnItemId');
  const orderRepo = makeRepo('orders', null);
  const orderItemRepo = makeRepo('orderItems', null);
  const deliveryRepo = makeRepo('deliveries', null);
  const allocRepo = makeRepo('allocations', 'nextAllocId');
  const lineRepo = makeRepo('stockLines', 'nextLineId');
  const productRepo = makeRepo('products', null);
  const componentRepo = makeRepo('components', null);
  const customerRepo = makeRepo('customers', null);
  const creditRepo = makeRepo('customerCredits', 'nextCreditId');
  const transRepo = makeRepo('transactions', 'nextTxId');
  const settlementRepo = makeRepo('settlements', 'nextSettlementId');
  const vatLinkRepo = makeRepo('vatLinks', 'nextVatLinkId');

  (transRepo as any).createQueryBuilder = aggregateBuilder(state.transactions);

  const manager: any = {
    getRepository: (entity: any) => {
      if (entity === SalesReturn) return returnRepo;
      if (entity === SalesReturnItem) return returnItemRepo;
      if (entity === SalesOrder) return orderRepo;
      if (entity === SalesOrderItem) return orderItemRepo;
      if (entity === SalesDelivery) return deliveryRepo;
      if (entity === SalesIssueAllocation) return allocRepo;
      if (entity === SalesReturnStockLine) return lineRepo;
      if (entity === Product) return productRepo;
      if (entity === ProductComponent) return componentRepo;
      if (entity === Customer) return customerRepo;
      if (entity === CustomerCredit) return creditRepo;
      if (entity === Transaction) return transRepo;
      if (entity === SalesReturnSettlement) return settlementRepo;
      if (entity === SalesReturnVatLink) return vatLinkRepo;
      return undefined;
    },
    query: jest.fn(async () => []),
  };
  manager.transaction = async (work: any) => work(manager);
  (transRepo as any).manager = manager;

  const dataSource: any = {
    options: { type: 'postgres' },
    transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(manager)),
  };

  const inventoryService: any = {
    adjustStock: jest.fn(async (type, itemType, itemId, qty, refCode, note, wh) => {
      const key = `${wh}:${itemId}`;
      const cur = state.stocks.get(key) || 0;
      state.stocks.set(key, type === 'IMPORT' ? cur + Number(qty) : cur - Number(qty));
      const h = {
        id: state.nextHistoryId++,
        type,
        item_type: itemType,
        item_id: itemId,
        quantity: qty,
        reference_code: refCode,
        warehouse_code: wh,
        note,
      };
      state.histories.push(h);
      return h;
    }),
    getStockHistoriesByRefCodes: jest.fn(async () => []),
  };

  const systemService: any = {
    getValue: jest.fn(async (key: string) => state.systemConfigs.get(key) ?? null),
    logAction: jest.fn(async (...args: any[]) => state.logs.push(args)),
  };
  const notificationsService: any = { create: jest.fn(async () => {}) };
  const customersService = new CustomersService(
    customerRepo as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    creditRepo as any,
    transRepo as any,
    { findOne: jest.fn(), save: jest.fn(), create: jest.fn() } as any,
    systemService,
  );
  const financeService = new FinanceService(
    transRepo as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    orderRepo as any,
    deliveryRepo as any,
    { getPOByCode: jest.fn(), getPOById: jest.fn() } as any,
    { findAll: jest.fn().mockResolvedValue([]) } as any,
    { getCostBreakdowns: jest.fn(async () => ({})) } as any,
  );
  const sourceService = new SalesReturnSourceService(
    allocRepo as any,
    lineRepo as any,
    orderRepo as any,
    orderItemRepo as any,
    deliveryRepo as any,
    productRepo as any,
    componentRepo as any,
    inventoryService,
    financeService,
  );
  const returnService = new SalesReturnService(
    returnRepo as any,
    returnItemRepo as any,
    orderRepo as any,
    orderItemRepo as any,
    deliveryRepo as any,
    allocRepo as any,
    lineRepo as any,
    productRepo as any,
    sourceService,
    inventoryService,
    systemService,
    notificationsService,
    undefined,
    undefined,
    undefined,
    dataSource,
    settlementRepo as any,
    vatLinkRepo as any,
    financeService,
    customersService,
  );
  (financeService as any).salesReturnService = returnService;

  return { state, returnService, financeService };
}

describe('SalesReturn rounding (Mục 3 — Phương án A)', () => {
  it('document example: 1 × 10.005 đ with 10% VAT (total 11.006 đ) returns full 11.006 đ and leaves 0 đ debt', async () => {
    const h = createHarness();
    const totals = calculateOrderTotals({
      items: [{ quantity: 1, unit_price: 10005 }],
      vat_rate: 10,
    });
    expect(totals.totalAmount).toBe(11006);

    h.state.customers.push({ id: 1, name: 'Khách hàng Demo 01', credit_balance: 0 });
    h.state.products.push({ id: 101, sku: 'SKU-DEMO-01', name: 'Sản phẩm Demo 01', cost_price: 5000 });
    h.state.orders.push({
      id: 1,
      order_code: 'SO-DEMO-10005',
      customer_id: 1,
      customer_name: 'Khách hàng Demo 01',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.UNPAID,
      vat_rate: 10,
      discount_rate: 0,
      discount_amount: 0,
      shipping_fee: 0,
      total_amount: totals.totalAmount,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 11,
      order_id: 1,
      sku: 'SKU-DEMO-01',
      product_id: 101,
      quantity: 1,
      unit_price: 10005,
    });
    h.state.allocations.push({
      id: 1,
      allocation_key: 'G1',
      issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11',
      sales_order_id: 1,
      sales_order_item_id: 11,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-DEMO-01',
      sold_product_id: 101,
      component_product_id: 101,
      component_sku: 'SKU-DEMO-01',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 1,
      component_quantity: 1,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 5000,
      reconciliation_status: 'MATCHED',
    });

    const draft = await h.returnService.createDraft(1, {
      request_key: 'rk-doc-ex-1',
      reason: 'Khách trả hàng',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11', requested_quantity: 1 }],
    });
    await h.returnService.approveReturn(1, draft.id, {});
    const recv = await h.returnService.receiveReturn(draft.id, {});

    expect(Number(recv.total_received_amount)).toBe(11006);
    expect(Number(recv.items[0].vat_amount)).toBe(1001);

    await h.returnService.settleReturn(recv.id, {
      settlement_type: 'RECEIVABLE_OFFSET',
      request_key: 'sk-doc-ex-1',
    });

    const summary = await h.returnService.getOrderReturnFinancialSummaryWithLinks(1);
    const rec = computeOrderReceivableFromPayments(h.state.orders[0], [], summary);
    expect(rec.netAmount).toBe(0);
    expect(rec.remaining).toBe(0);
  });

  it('odd case: multi-round return + cancel return + discount_rate + shipping_fee hits exact 0 receivable', async () => {
    const h = createHarness();
    const totals = calculateOrderTotals({
      items: [{ quantity: 3, unit_price: 10005 }],
      discount_rate: 5,
      vat_rate: 10,
      shipping_fee: 25000,
    });
    // 30.015 - round(1.500,75)=1.501 = 28.514; VAT = round(2.851,4)=2.851; + 25.000 ship = 56.365
    expect(totals).toEqual({
      itemsSubtotal: 30015,
      discountAmount: 1501,
      taxableAmount: 28514,
      vatAmount: 2851,
      shippingFee: 25000,
      totalAmount: 56365,
    });

    h.state.customers.push({ id: 1, name: 'Khách hàng Demo 01', credit_balance: 0 });
    h.state.products.push({ id: 101, sku: 'SKU-DEMO-02', name: 'Sản phẩm Demo 02', cost_price: 5000 });
    h.state.orders.push({
      id: 1,
      order_code: 'SO-DEMO-MULTI',
      customer_id: 1,
      customer_name: 'Khách hàng Demo 01',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.PAID,
      discount_rate: 5,
      discount_amount: 0,
      vat_rate: 10,
      shipping_fee: 25000,
      total_amount: totals.totalAmount,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 11,
      order_id: 1,
      sku: 'SKU-DEMO-02',
      product_id: 101,
      quantity: 3,
      unit_price: 10005,
    });
    h.state.allocations.push({
      id: 1,
      allocation_key: 'G1',
      issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11',
      sales_order_id: 1,
      sales_order_item_id: 11,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-DEMO-02',
      sold_product_id: 101,
      component_product_id: 101,
      component_sku: 'SKU-DEMO-02',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 3,
      component_quantity: 3,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 15000,
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push({
      id: 501,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-DEMO-MULTI',
      reference_type: 'SALES',
      amount: 56365,
      date: '2026-12-01',
      description: '[TẤT TOÁN] Thu đủ (CASH)',
    });

    // Round 1 (partial 1 of 3): keeps current partial calculation
    const r1 = await h.returnService.createDraft(1, {
      request_key: 'rk-multi-1',
      reason: 'Trả đợt 1',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11', requested_quantity: 1 }],
    });
    await h.returnService.approveReturn(1, r1.id, {});
    const recv1 = await h.returnService.receiveReturn(r1.id, {});
    expect(Number(recv1.items[0].discount_amount)).toBe(500.33);
    expect(Number(recv1.items[0].pre_tax_amount)).toBe(9504.67);
    expect(Number(recv1.items[0].vat_amount)).toBe(950.47);
    expect(Number(recv1.total_received_amount)).toBe(10455.14);
    await h.returnService.settleReturn(recv1.id, {
      settlement_type: 'REFUND',
      request_key: 'sk-multi-1',
    });

    // Round 2 created & approved then CANCELLED — must not corrupt final round
    const rCancelled = await h.returnService.createDraft(1, {
      request_key: 'rk-multi-cancel',
      reason: 'Trả nhầm',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11', requested_quantity: 2 }],
    });
    await h.returnService.approveReturn(1, rCancelled.id, {});
    await h.returnService.cancelReturn(1, rCancelled.id, { cancel_reason: 'Huỷ phiếu nhầm' });

    // Round 3 (final 2 of 3): takes exact remaining goods + VAT (31.365 - 10.455,14 = 20.909,86)
    const r3 = await h.returnService.createDraft(1, {
      request_key: 'rk-multi-3',
      reason: 'Trả đợt cuối',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11', requested_quantity: 2 }],
    });
    await h.returnService.approveReturn(1, r3.id, {});
    const recv3 = await h.returnService.receiveReturn(r3.id, {});
    expect(Number(recv3.items[0].discount_amount)).toBe(1000.67);
    expect(Number(recv3.items[0].pre_tax_amount)).toBe(19009.33);
    expect(Number(recv3.items[0].vat_amount)).toBe(1900.53);
    expect(Number(recv3.total_received_amount)).toBe(20909.86);
    await h.returnService.settleReturn(recv3.id, {
      settlement_type: 'REFUND',
      request_key: 'sk-multi-3',
    });

    const summary = await h.returnService.getOrderReturnFinancialSummaryWithLinks(1);
    expect(summary.returned_amount).toBe(31365); // 56.365 total - 25.000 shipping
    expect(summary.refunded_amount).toBe(31365);
    const rec = computeOrderReceivableFromPayments(
      h.state.orders[0],
      h.state.transactions.filter((t) => t.reference_code === 'SO-DEMO-MULTI'),
      summary,
    );
    expect(rec.netAmount).toBe(25000);
    expect(rec.paidAmount).toBe(25000);
    expect(rec.remaining).toBe(0);
  });

  it('odd multi-line order (1 × 10.005 + 1 × 10.000, VAT 10% -> 22.006 đ) closes to exact 0', () => {
    const order = { discount_amount: 0, discount_rate: 0, vat_rate: 10 };
    const orderItems = [
      { id: 1, sku: 'SKU-1', quantity: 1, unit_price: 10005 },
      { id: 2, sku: 'SKU-2', quantity: 1, unit_price: 10000 },
    ];
    const targets = buildOrderItemPricingTargets(order, orderItems);
    const line1 = computeCumulativeReturnLinePricing({
      order,
      target: targets.get(1)!,
      soItemUnitPrice: 10005,
      soItemQuantity: 1,
      quantity: 1,
    });
    const line2 = computeCumulativeReturnLinePricing({
      order,
      target: targets.get(2)!,
      soItemUnitPrice: 10000,
      soItemQuantity: 1,
      quantity: 1,
    });
    expect(Math.round((line1.line_total + line2.line_total) * 100) / 100).toBe(22006);
  });

  describe('targets always add up to the stored order total', () => {
    const sum = (order: any, items: any[]) => {
      const targets = [...buildOrderItemPricingTargets(order, items).values()];
      expect(targets.every((t) => t.target_vat >= 0 && t.target_pre_tax >= 0)).toBe(true);
      return Math.round(targets.reduce((s, t) => s + t.target_line_total, 0) * 100) / 100;
    };
    const items = (...prices: number[]) =>
      prices.map((unit_price, i) => ({ id: i + 1, sku: `SKU-${i + 1}`, quantity: 1, unit_price }));

    it('old order stored in cents keeps the old amount', () => {
      expect(sum({ vat_rate: 10, total_amount: '11005.50' }, items(10005))).toBe(11005.5);
      expect(sum({ vat_rate: 10, total_amount: '11006.00' }, items(10005))).toBe(11006);
      expect(sum({ vat_rate: 10, total_amount: '31006.00', shipping_fee: 20000 }, items(10005))).toBe(11006);
    });

    it('does not exceed the order when many equal lines end with a free line', () => {
      expect(sum({ vat_rate: 10, total_amount: 6607 }, items(1001, 1001, 1001, 1001, 1001, 1001, 0))).toBe(6607);
    });

    it('spreads the discount exactly', () => {
      expect(sum({ vat_rate: 8, discount_amount: 100, total_amount: 7460 }, items(1001, 1001, 1001, 1001, 1001, 1001, 1001, 0))).toBe(7460);
    });
  });

  it('even-number case stays unchanged (2 × 50.000 đ, VAT 10% -> 55.000 + 55.000 = 110.000 đ)', () => {
    const order = { discount_amount: 0, discount_rate: 0, vat_rate: 10 };
    const orderItems = [{ id: 1, sku: 'SKU-EVEN', quantity: 2, unit_price: 50000 }];
    const targets = buildOrderItemPricingTargets(order, orderItems);
    const first = computeCumulativeReturnLinePricing({
      order,
      target: targets.get(1)!,
      soItemUnitPrice: 50000,
      soItemQuantity: 2,
      quantity: 1,
    });
    const second = computeCumulativeReturnLinePricing({
      order,
      target: targets.get(1)!,
      soItemUnitPrice: 50000,
      soItemQuantity: 2,
      quantity: 1,
      previousTotals: {
        qty: 1,
        discount_amount: first.discount_amount,
        pre_tax_amount: first.pre_tax_amount,
        vat_amount: first.vat_amount,
        line_total: first.line_total,
      },
    });
    expect(first.line_total).toBe(55000);
    expect(second.line_total).toBe(55000);
  });

  it('legacy completed SalesReturn keeps stored total_received_amount unchanged', async () => {
    const h = createHarness();
    h.state.orders.push({
      id: 1,
      order_code: 'SO-LEGACY-1',
      total_amount: 11006,
      vat_rate: 10,
    });
    h.state.returns.push({
      id: 99,
      return_code: 'RET-LEGACY-99',
      sales_order_id: 1,
      order_code: 'SO-LEGACY-1',
      status: 'COMPLETED',
      total_received_amount: 11005.5,
      total_reversed_cost: 0,
    });
    const summary = await h.returnService.getOrderReturnFinancialSummaryWithLinks(1);
    expect(summary.returned_amount).toBe(11005.5);
    const rec = computeOrderReceivableFromPayments(h.state.orders[0], [], summary);
    expect(rec.remaining).toBe(0.5);
  });
});
