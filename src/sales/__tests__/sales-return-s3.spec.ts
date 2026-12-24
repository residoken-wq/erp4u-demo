import { aggregateBuilder } from '../../finance/__tests__/finance-aggregate.mock';
jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { RbacGuard } from '../../auth/rbac.guard';
import { Customer } from '../../customers/customer.entity';
import { CustomerCredit } from '../../customers/customer-credit.entity';
import { CustomersService } from '../../customers/customers.service';
import { FinanceController } from '../../finance/finance.controller';
import { FinanceService } from '../../finance/finance.service';
import { Transaction } from '../../finance/transaction.entity';
import { ProductComponent } from '../../products/product-component.entity';
import { Product } from '../../products/product.entity';
import { SalesDelivery } from '../sales-delivery.entity';
import { SalesIssueAllocation } from '../sales-issue-allocation.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesReturnItem } from '../sales-return-item.entity';
import { SalesReturnSettlement } from '../sales-return-settlement.entity';
import { SalesReturnSourceService } from '../sales-return-source.service';
import { SalesReturnStockLine } from '../sales-return-stock-line.entity';
import { SalesReturnVatLink } from '../sales-return-vat-link.entity';
import { SalesReturn } from '../sales-return.entity';
import { SalesReturnService } from '../sales-return.service';
import { SalesService } from '../sales.service';

function matchesWhere(row: any, where: any): boolean {
  if (!where) return true;
  if (Array.isArray(where)) {
    return where.some((w) => matchesWhere(row, w));
  }
  return Object.entries(where).every(([key, val]) => {
    if (val && typeof val === 'object' && '_type' in (val as any)) {
      const op = val as any;
      if (op._type === 'in' && Array.isArray(op._value)) {
        return op._value.includes(row[key]);
      }
      if (op._type === 'not' && op._value && op._value._type === 'in') {
        return !op._value._value.includes(row[key]);
      }
      if (op._type === 'raw' && key === 'allocations') {
        return row.allocations?.some((split: any) => op._objectLiteralParameters.orderCodes.includes(split.refCode));
      }
      if (op._type === 'like' && typeof op._value === 'string') {
        const prefix = op._value.replace(/%$/g, '');
        return String(row[key] || '').startsWith(prefix);
      }
    }
    if (val && typeof val === 'object' && 'id' in (val as any)) {
      return (
        row[key]?.id === (val as any).id ||
        row[`${key}_id`] === (val as any).id
      );
    }
    return row[key] === val;
  });
}

function createAccountingHarness() {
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
    collectionKey:
      | 'returns'
      | 'returnItems'
      | 'orders'
      | 'orderItems'
      | 'deliveries'
      | 'allocations'
      | 'stockLines'
      | 'products'
      | 'components'
      | 'customers'
      | 'customerCredits'
      | 'transactions'
      | 'settlements'
      | 'vatLinks',
    idField:
      | 'nextReturnId'
      | 'nextReturnItemId'
      | 'nextAllocId'
      | 'nextLineId'
      | 'nextTxId'
      | 'nextCreditId'
      | 'nextSettlementId'
      | 'nextVatLinkId'
      | null,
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
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...item };
          } else {
            list.push({ ...item });
          }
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
          if (collectionKey === 'orders') {
            if (opts?.relations?.includes('items')) {
              copy.items = state.orderItems
                .filter((i) => i.order_id === row.id)
                .map((i) => ({
                  ...i,
                  product: state.products.find((p) => p.id === i.product_id || p.sku === i.sku) || null,
                }));
            }
            if (opts?.relations?.includes('customer')) {
              copy.customer = state.customers.find((c) => c.id === row.customer_id) || null;
            }
          }
          return copy;
        });
    }),
    findOne: jest.fn(async (opts?: any) => {
      if (collectionKey === 'orders' && opts?.lock && opts.relations?.length) {
        throw new Error('FOR UPDATE cannot be applied to the nullable side of an outer join');
      }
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
          copy.items = state.orderItems
            .filter((i) => i.order_id === found.id)
            .map((i) => ({
              ...i,
              product: state.products.find((p) => p.id === i.product_id || p.sku === i.sku) || null,
            }));
        }
        if (opts?.relations?.includes('customer')) {
          copy.customer = state.customers.find((c) => c.id === found.customer_id) || null;
        }
      }
      return copy;
    }),
    update: jest.fn(async (idOrWhere: any, partial: any) => {
      const list = state[collectionKey] as any[];
      const id = typeof idOrWhere === 'number' ? idOrWhere : idOrWhere?.id;
      const idx = list.findIndex((r) => r.id === id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...partial };
      }
    }),
    delete: jest.fn(async (where: any) => {
      const list = state[collectionKey] as any[];
      const remaining =
        typeof where === 'number'
          ? list.filter((r) => r.id !== where)
          : list.filter((r) => !matchesWhere(r, where));
      (state[collectionKey] as any) = remaining;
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

  // Add queryBuilder support on returnRepo and orderRepo
  (returnRepo as any).createQueryBuilder = jest.fn(() => {
    let statusFilter: string | null = null;
    let soFilter: number | null = null;
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      andWhere: jest.fn((expr: string, params: any) => {
        if (expr.includes('sr.status')) statusFilter = params.status;
        if (expr.includes('sr.sales_order_id')) soFilter = params.soId;
        return qb;
      }),
      getMany: jest.fn(async () =>
        state.returns
          .filter((r) => (!statusFilter || r.status === statusFilter) && (!soFilter || r.sales_order_id === soFilter))
          .map((r) => ({
            ...r,
            items: state.returnItems.filter((i) => i.sales_return_id === r.id),
          })),
      ),
    };
    return qb;
  });

  (orderRepo as any).createQueryBuilder = jest.fn(() => {
    let orderIdFilter: number | null = null;
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn((expr: string, params: any) => {
        if (expr.includes('order.id')) orderIdFilter = params.id;
        return qb;
      }),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn(async () => {
        const found = state.orders.find((o) => o.id === orderIdFilter);
        if (!found) return null;
        return {
          ...found,
          customer: state.customers.find((c) => c.id === found.customer_id) || null,
          items: state.orderItems.filter((i) => i.order_id === found.id),
        };
      }),
    };
    return qb;
  });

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
  };
  manager.query = jest.fn(async () => []);
  manager.transaction = async (work: any) => work(manager);
  (transRepo as any).manager = (transRepo as any).manager ?? manager;

  const dataSource: any = {
    options: { type: 'postgres' },
    transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => {
      const snapshot = JSON.stringify({
        returns: state.returns,
        returnItems: state.returnItems,
        orders: state.orders,
        stockLines: state.stockLines,
        customers: state.customers,
        customerCredits: state.customerCredits,
        transactions: state.transactions,
        settlements: state.settlements,
        vatLinks: state.vatLinks,
        histories: state.histories,
        stocks: Array.from(state.stocks.entries()),
      });
      try {
        return await cb(manager);
      } catch (err) {
        const prev = JSON.parse(snapshot);
        state.returns = prev.returns;
        state.returnItems = prev.returnItems;
        state.orders = prev.orders;
        state.stockLines = prev.stockLines;
        state.customers = prev.customers;
        state.customerCredits = prev.customerCredits;
        state.transactions = prev.transactions;
        state.settlements = prev.settlements;
        state.vatLinks = prev.vatLinks;
        state.histories = prev.histories;
        state.stocks = new Map(prev.stocks);
        throw err;
      }
    }),
  };

  const inventoryService: any = {
    adjustStock: jest.fn(
      async (
        type: string,
        itemType: string,
        itemId: number,
        qty: number,
        refCode: string,
        note: string,
        wh: string,
      ) => {
        const key = `${wh}:${itemId}`;
        const cur = state.stocks.get(key) || 0;
        const next = type === 'IMPORT' ? cur + Number(qty) : cur - Number(qty);
        state.stocks.set(key, next);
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
      },
    ),
    getStockHistoriesByRefCodes: jest.fn(async () => []),
  };

  const systemService: any = {
    getValue: jest.fn(async (key: string) => state.systemConfigs.get(key) ?? null),
    logAction: jest.fn(async (...args: any[]) => state.logs.push(args)),
  };

  const notificationsService: any = {
    create: jest.fn(async (n: any) => state.notifications.push(n)),
  };

  const easyInvoiceService: any = {
    createDraftInvoice: jest.fn(async (_order: any, items: any[], ikey: string) => ({
      apiResult: { Ikey: ikey, Pattern: '1/001', Serial: 'C26TAA' },
      totalAmount: items.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0),
      vatAmount: 0,
      grandTotal: items.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0),
      items,
      ikey,
    })),
    removeDraftInvoice: jest.fn(async () => ({ Status: 2 })),
    getInvoiceInfo: jest.fn(),
    getInvoicesInfo: jest.fn(),
    publishInvoice: jest.fn(), // Should NEVER exist/be called
  };

  const customersService = new CustomersService(
    customerRepo as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    creditRepo as any,
    transRepo as any,
    { findOne: jest.fn(), save: jest.fn(), create: jest.fn() } as any,
    systemService,
  );

  const productsService: any = {
    getCostBreakdowns: jest.fn(async () => ({})),
    findOneBySku: jest.fn(async (sku: string) => state.products.find((p) => p.sku === sku) || null),
    update: jest.fn(),
    getComboComponents: jest.fn(async () => []),
  };

  const purchasingService: any = {
    getPOByCode: jest.fn(async () => null),
    getPOById: jest.fn(async () => null),
  };

  const financeService = new FinanceService(
    transRepo as any,
    { find: jest.fn().mockResolvedValue([]) } as any,
    orderRepo as any,
    deliveryRepo as any,
    purchasingService,
    { findAll: jest.fn().mockResolvedValue([]) } as any,
    productsService,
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
    easyInvoiceService,
  );

  // Wire circular ref on FinanceService
  (financeService as any).salesReturnService = returnService;

  const salesService = new SalesService(
    orderRepo as any,
    orderItemRepo as any,
    {} as any,
    deliveryRepo as any,
    { delete: jest.fn() } as any,
    { findOne: jest.fn(), create: jest.fn(), save: jest.fn(), delete: jest.fn() } as any,
    { create: jest.fn(), save: jest.fn(), delete: jest.fn(), find: jest.fn().mockResolvedValue([]) } as any,
    systemService,
    transRepo as any,
    {} as any,
    {} as any,
    {} as any,
    { delete: jest.fn() } as any,
    {} as any,
    {} as any,
    productsService,
    inventoryService,
    customersService,
    notificationsService,
    { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
    {} as any,
    easyInvoiceService,
    {} as any,
    undefined,
    undefined,
    undefined,
    undefined,
    dataSource,
    undefined,
    sourceService,
    returnService,
  );

  return {
    state,
    returnService,
    financeService,
    salesService,
    customersService,
    sourceService,
    easyInvoiceService,
    repos: { orderRepo, transRepo, settlementRepo, vatLinkRepo },
  };
}

describe('RETURN-IMPL-S3: Accounting Settlement, COGS Reversal, VAT & R1 Foundation', () => {
  it('shows allocated receipts, return refunds and signed credit entries through the portal DTO', async () => {
    const h = createAccountingHarness();
    h.state.orders.push({ id: 1, uuid: 'portal-demo', order_code: 'SO-DEMO', items: [], total_amount: 100 });
    const entry = { status: 'COMPLETED', date: '2026-12-02', description: 'Demo internal note', cash_account_id: 7 };
    h.state.transactions.push(
      { ...entry, id: 1, type: 'INCOME', reference_type: 'SALES', reference_code: 'SO-OTHER', amount: 110,
        allocations: [{ refCode: 'SO-OTHER', amount: 10 }, { refCode: 'SO-DEMO', amount: 100 }] },
      { ...entry, id: 2, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-DEMO', amount: 20 },
      { ...entry, id: 3, type: 'INCOME', reference_type: 'CUSTOMER_CREDIT_OFFSET', reference_code: 'SO-DEMO', amount: 10 },
      { ...entry, id: 4, type: 'INCOME', reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL', reference_code: 'SO-DEMO', amount: -10 },
      { ...entry, id: 5, type: 'INCOME', reference_type: 'SALES_RETURN_COGS_REVERSAL', reference_code: 'SO-DEMO', amount: 9 },
    );

    const { payments } = await h.salesService.getQuoteByUuid('portal-demo');
    expect(payments.map(({ id, amount, payment_kind }) => ({ id, amount, payment_kind })))
      .toEqual([
        { id: 1, amount: 100, payment_kind: 'PAYMENT' },
        { id: 2, amount: 20, payment_kind: 'REFUND' },
        { id: 3, amount: 10, payment_kind: 'PAYMENT' },
        { id: 4, amount: -10, payment_kind: 'PAYMENT' },
      ]);
    for (const payment of payments) {
      expect(payment).not.toHaveProperty('description');
      expect(payment).not.toHaveProperty('cash_account_id');
      expect(payment).not.toHaveProperty('allocations');
    }
  });

  it('allocates discount & VAT proportionally with cumulative remainder on final return (no rounding drift)', async () => {
    const h = createAccountingHarness();
    h.state.customers.push({ id: 10, name: 'Khách hàng Demo 01', credit_balance: 0 });
    h.state.products.push({ id: 101, sku: 'AO-ROUND', name: 'Áo Sơ Mi', cost_price: 50000 });
    h.state.orders.push({
      id: 1,
      order_code: 'SO-ROUND-01',
      customer_id: 10,
      customer_name: 'Khách hàng Demo 01',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.PAID,
      discount_amount: 10000, // odd discount across 3 qty -> 3333.33 + 3333.33 + 3333.34
      vat_rate: 10, // taxable = 290,000, vat = 29,000, total = 319,000
      total_amount: 319000,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 11,
      order_id: 1,
      sku: 'AO-ROUND',
      product_id: 101,
      quantity: 3,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 1,
      allocation_key: 'G1',
      issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11',
      sales_order_id: 1,
      sales_order_item_id: 11,
      source_type: 'DELIVERY',
      sold_sku: 'AO-ROUND',
      sold_product_id: 101,
      component_product_id: 101,
      component_sku: 'AO-ROUND',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 3,
      component_quantity: 3,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 150000,
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push({
      id: 501,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-ROUND-01',
      reference_type: 'SALES',
      amount: 319000,
      date: '2026-12-01',
      description: '[TẤT TOÁN] Thu tiền (TRANSFER)',
    });

    const receivedTotals: number[] = [];
    const receivedDiscounts: number[] = [];
    const receivedVats: number[] = [];

    for (let i = 1; i <= 3; i++) {
      const draft = await h.returnService.createDraft(1, {
        request_key: `rk-s3-vat-${i}`,
        reason: `Trả lần ${i}`,
        submit: true,
        items: [{ issue_group_key: 'DELIVERY:1:ITEM:1:SOI:11', requested_quantity: 1 }],
      });
      await h.returnService.approveReturn(1, draft.id, {});
      const recv = await h.returnService.receiveReturn(draft.id, {});
      receivedTotals.push(Number(recv.total_received_amount));
      receivedDiscounts.push(Number(recv.items[0].discount_amount));
      receivedVats.push(Number(recv.items[0].vat_amount));
    }

    // Return 1 & 2: 3333.33 discount, 9666.67 VAT, 106333.34 total
    // Return 3 (last): 3333.34 discount, 9666.66 VAT, 106333.32 total -> exact sum = 319,000!
    expect(receivedDiscounts).toEqual([3333.33, 3333.33, 3333.34]);
    expect(receivedVats).toEqual([9666.67, 9666.67, 9666.66]);
    const sumTotal = receivedTotals.reduce((a, b) => a + b, 0);
    expect(Math.round(sumTotal * 100) / 100).toBe(319000);
  });

  it('supports partial payment (reduces receivable first) and enforces max refundable cap', async () => {
    const h = createAccountingHarness();
    h.state.customers.push({ id: 10, name: 'Khách hàng Demo 01', credit_balance: 0 });
    h.state.products.push({ id: 101, sku: 'SKU-P', name: 'SP Partial', cost_price: 40000 });
    h.state.orders.push({
      id: 2,
      order_code: 'SO-PARTIAL-01',
      customer_id: 10,
      customer_name: 'Khách hàng Demo 01',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.PARTIAL_PAID,
      total_amount: 1000000,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 21,
      order_id: 2,
      sku: 'SKU-P',
      product_id: 101,
      quantity: 10,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 2,
      allocation_key: 'G2',
      issue_group_key: 'DELIVERY:2:ITEM:1:SOI:21',
      sales_order_id: 2,
      sales_order_item_id: 21,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-P',
      sold_product_id: 101,
      component_product_id: 101,
      component_sku: 'SKU-P',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 10,
      component_quantity: 10,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 400000,
      reconciliation_status: 'MATCHED',
    });
    // Customer paid 400,000 out of 1,000,000 (unpaid receivable = 600,000)
    h.state.transactions.push({
      id: 502,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-PARTIAL-01',
      reference_type: 'SALES',
      amount: 400000,
      date: '2026-12-01',
      description: '[ĐẶT CỌC] (TRANSFER)',
    });

    // Return 1: 3 units = 300,000 -> reduces unpaid receivable (600k -> 300k), refundable = 0
    const r1 = await h.returnService.createDraft(2, {
      request_key: 'rk-s3-partial-1',
      reason: 'Trả 3 sp',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:2:ITEM:1:SOI:21', requested_quantity: 3 }],
    });
    await h.returnService.approveReturn(2, r1.id, {});
    await h.returnService.receiveReturn(r1.id, {});

    const sum1 = await h.returnService.getAccountingSummary(r1.id);
    expect(sum1.receivable_offset_amount).toBe(300000);
    expect(sum1.max_refundable_amount).toBe(0);

    // Attempting to refund cash > 0 fails
    await expect(
      h.returnService.settleReturn(r1.id, { settlement_type: 'REFUND', amount: 100000 }),
    ).rejects.toThrow(BadRequestException);

    const settled1 = await h.returnService.settleReturn(r1.id, {
      settlement_type: 'RECEIVABLE_OFFSET',
    });
    expect(settled1.status).toBe('COMPLETED');
    expect(settled1.settled_amount).toBe(0);

    // Return 2: 5 units = 500,000 -> reduces remaining receivable 300,000, excess refundable = 200,000!
    const r2 = await h.returnService.createDraft(2, {
      request_key: 'rk-s3-partial-2',
      reason: 'Trả thêm 5 sp',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:2:ITEM:1:SOI:21', requested_quantity: 5 }],
    });
    await h.returnService.approveReturn(2, r2.id, {});
    const receivePeriodLock = jest.spyOn(h.financeService, 'lockTransactionPeriod');
    h.repos.orderRepo.findOne.mockClear();
    await h.returnService.receiveReturn(r2.id, {});
    // Nhận hàng (đảo giá vốn) cũng khoá kỳ trước SO
    const receiveOrderLock = h.repos.orderRepo.findOne.mock.calls.findIndex(([query]) => query?.lock);
    expect(receiveOrderLock).toBeGreaterThanOrEqual(0);
    expect(receivePeriodLock.mock.invocationCallOrder[0]).toBeLessThan(
      h.repos.orderRepo.findOne.mock.invocationCallOrder[receiveOrderLock],
    );
    receivePeriodLock.mockRestore();

    const sum2 = await h.returnService.getAccountingSummary(r2.id);
    expect(sum2.receivable_offset_amount).toBe(300000);
    expect(sum2.max_refundable_amount).toBe(200000);

    await expect(
      h.returnService.settleReturn(r2.id, { settlement_type: 'REFUND', amount: 250000 }),
    ).rejects.toThrow(BadRequestException);

    const periodLock = jest.spyOn(h.financeService, 'lockTransactionPeriod');
    h.repos.orderRepo.findOne.mockClear();
    const settled2 = await h.returnService.settleReturn(r2.id, {
      settlement_type: 'REFUND',
      amount: 200000,
    });
    expect(settled2.status).toBe('COMPLETED');
    expect(settled2.settled_amount).toBe(200000);

    // Order net paid is now 400k - 200k = 200k; net order total = 1,000k - 800k = 200k -> PAID!
    const orderLock = h.repos.orderRepo.findOne.mock.calls.findIndex(([query]) => query?.lock);
    expect(orderLock).toBeGreaterThanOrEqual(0);
    expect(periodLock.mock.invocationCallOrder[0]).toBeLessThan(
      h.repos.orderRepo.findOne.mock.invocationCallOrder[orderLock],
    );
    expect(h.state.orders[0].payment_status).toBe(PaymentStatus.PAID);
  });

  it('handles multi-method POS refund creating new immutable vouchers, blocks credit for walk-in POS, and allows credit for identified agreed customer', async () => {
    const h = createAccountingHarness();
    h.state.products.push({ id: 201, sku: 'POS-SKU-1', name: 'Áo POS', cost_price: 50000 });

    // 1. Walk-in POS order (customer_id: null) with CASH 300k + BANK_TRANSFER 200k = 500k
    h.state.orders.push({
      id: 3,
      order_code: 'SO-POS-WALKIN',
      customer_id: null,
      customer_name: 'Khách lẻ',
      order_source: 'POS',
      status: SalesOrderStatus.COMPLETED,
      payment_status: PaymentStatus.PAID,
      total_amount: 500000,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 31,
      order_id: 3,
      sku: 'POS-SKU-1',
      product_id: 201,
      quantity: 5,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 3,
      allocation_key: 'POS3',
      issue_group_key: 'POS:3:SOI:31',
      sales_order_id: 3,
      sales_order_item_id: 31,
      source_type: 'POS',
      sold_sku: 'POS-SKU-1',
      sold_product_id: 201,
      component_product_id: 201,
      component_sku: 'POS-SKU-1',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 5,
      component_quantity: 5,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 250000,
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push(
      {
        id: 601,
        type: 'INCOME',
        status: 'COMPLETED',
        reference_code: 'SO-POS-WALKIN',
        reference_type: 'SALES',
        amount: 300000,
        date: '2026-12-01',
        description: 'Thanh toán POS đơn SO-POS-WALKIN (CASH)',
      },
      {
        id: 602,
        type: 'INCOME',
        status: 'COMPLETED',
        reference_code: 'SO-POS-WALKIN',
        reference_type: 'SALES',
        amount: 200000,
        date: '2026-12-01',
        description: 'Thanh toán POS đơn SO-POS-WALKIN (BANK_TRANSFER)',
      },
    );

    const retWalkin = await h.returnService.createDraft(3, {
      request_key: 'rk-s3-walkin',
      reason: 'Đổi trả POS',
      submit: true,
      items: [{ issue_group_key: 'POS:3:SOI:31', requested_quantity: 4 }], // 400,000
    });
    await h.returnService.approveReturn(3, retWalkin.id, {});
    await h.returnService.receiveReturn(retWalkin.id, {});

    // Walk-in POS cannot use CREDIT
    await expect(
      h.returnService.settleReturn(retWalkin.id, {
        settlement_type: 'CREDIT',
        amount: 400000,
        customer_agreed: true,
      }),
    ).rejects.toThrow(/khách lẻ/i);

    // Refund by original methods: splits 300k CASH + 100k BANK_TRANSFER, idempotent on retry
    const settledPos = await h.returnService.settleReturn(retWalkin.id, {
      settlement_type: 'REFUND',
      amount: 400000,
      request_key: 'SETTLE-POS-1',
    });
    expect(settledPos.status).toBe('COMPLETED');
    expect(settledPos.settlements).toHaveLength(2);
    expect(settledPos.settlements.map((s: any) => [s.payment_method, Number(s.amount)])).toEqual([
      ['CASH', 300000],
      ['BANK_TRANSFER', 100000],
    ]);

    // Original receipts 601 & 602 untouched!
    expect(h.state.transactions.find((t) => t.id === 601).amount).toBe(300000);
    expect(h.state.transactions.find((t) => t.id === 602).amount).toBe(200000);

    // New refund EXPENSE transactions created and immutable via assertTransactionWritable
    const refundTxs = h.state.transactions.filter(
      (t) => t.reference_type === 'SALES_RETURN_REFUND',
    );
    expect(refundTxs).toHaveLength(2);
    await expect(
      h.financeService.updateTransaction(refundTxs[0].id, { amount: 1 }),
    ).rejects.toThrow(BadRequestException);

    // Idempotent retry returns same summary without creating duplicate refunds
    await h.returnService.settleReturn(retWalkin.id, {
      settlement_type: 'REFUND',
      amount: 400000,
      request_key: 'SETTLE-POS-1',
    });
    expect(
      h.state.transactions.filter((t) => t.reference_type === 'SALES_RETURN_REFUND'),
    ).toHaveLength(2);

    // 2. Identified customer order -> CREDIT requires customer_agreed=true and updates customer_credits + credit_balance
    h.state.customers.push({ id: 22, name: 'Khách hàng Demo 02', credit_balance: 50000 });
    h.state.orders.push({
      id: 4,
      order_code: 'SO-CUST-02',
      customer_id: 22,
      customer_name: 'Khách hàng Demo 02',
      order_source: 'ERP',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.PAID,
      total_amount: 200000,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 41,
      order_id: 4,
      sku: 'POS-SKU-1',
      product_id: 201,
      quantity: 2,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 4,
      allocation_key: 'DEL4',
      issue_group_key: 'DELIVERY:4:ITEM:1:SOI:41',
      sales_order_id: 4,
      sales_order_item_id: 41,
      source_type: 'DELIVERY',
      sold_sku: 'POS-SKU-1',
      sold_product_id: 201,
      component_product_id: 201,
      component_sku: 'POS-SKU-1',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 100000,
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push({
      id: 603,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-CUST-02',
      reference_type: 'SALES',
      amount: 200000,
      date: '2026-12-01',
      description: '[TẤT TOÁN]',
    });

    const retCust = await h.returnService.createDraft(4, {
      request_key: 'rk-s3-cust',
      reason: 'Ghi có',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:4:ITEM:1:SOI:41', requested_quantity: 1 }],
    });
    await h.returnService.approveReturn(4, retCust.id, {});
    await h.returnService.receiveReturn(retCust.id, {});

    await expect(
      h.returnService.settleReturn(retCust.id, {
        settlement_type: 'CREDIT',
        amount: 100000,
        customer_agreed: false,
      }),
    ).rejects.toThrow(/đồng ý/);

    const settledCredit = await h.returnService.settleReturn(retCust.id, {
      settlement_type: 'CREDIT',
      amount: 100000,
      customer_agreed: true,
    });
    expect(settledCredit.status).toBe('COMPLETED');
    expect(h.state.customers.find((c) => c.id === 22).credit_balance).toBe(150000);
    expect(h.state.customerCredits).toHaveLength(1);
    expect(h.state.customerCredits[0]).toMatchObject({
      customer_id: 22,
      type: 'ADD',
      amount: 100000,
    });
  });

  it('reverses exact COGS snapshot on warehouse receive and updates SO profit accurately', async () => {
    const h = createAccountingHarness();
    // Current cost_price changed to 999999; historical snapshot is 60,000/unit!
    h.state.products.push({ id: 301, sku: 'COGS-SKU', name: 'SP Giá Vốn', cost_price: 999999 });
    h.state.customers.push({ id: 30, name: 'Khách hàng Demo 03', credit_balance: 0 });
    h.state.orders.push({
      id: 5,
      order_code: 'SO-PROFIT-01',
      customer_id: 30,
      customer_name: 'Khách hàng Demo 03',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.PAID,
      total_amount: 400000,
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 51,
      order_id: 5,
      sku: 'COGS-SKU',
      product_id: 301,
      quantity: 2,
      unit_price: 200000,
    });
    h.state.allocations.push({
      id: 5,
      allocation_key: 'DEL5',
      issue_group_key: 'DELIVERY:5:ITEM:1:SOI:51',
      sales_order_id: 5,
      sales_order_item_id: 51,
      source_type: 'DELIVERY',
      sold_sku: 'COGS-SKU',
      sold_product_id: 301,
      component_product_id: 301,
      component_sku: 'COGS-SKU',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 120000, // 60,000 x 2
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push(
      {
        id: 701,
        type: 'INCOME',
        status: 'COMPLETED',
        reference_code: 'SO-PROFIT-01',
        reference_type: 'SALES',
        amount: 400000,
        date: '2026-12-01',
        description: 'Thu tiền SO-PROFIT-01',
      },
      {
        id: 702,
        type: 'EXPENSE',
        status: 'COMPLETED',
        reference_code: 'DO-5',
        reference_type: 'GOODS_ISSUE_PRODUCT',
        amount: 120000,
        date: '2026-12-01',
        allocations: [{ refCode: 'SO-PROFIT-01', amount: 120000 }],
        description: 'Giá vốn xuất kho',
      },
    );

    const ret = await h.returnService.createDraft(5, {
      request_key: 'rk-s3-cogs',
      reason: 'Trả 1 sản phẩm',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:5:ITEM:1:SOI:51', requested_quantity: 1 }],
    });
    await h.returnService.approveReturn(5, ret.id, {});
    const received = await h.returnService.receiveReturn(ret.id, {});

    // Snapshot COGS reversal = 60,000 (NOT 999,999!)
    expect(received.total_reversed_cost).toBe(60000);
    const cogsRevTx = h.state.transactions.find(
      (t) => t.reference_type === 'SALES_RETURN_COGS_REVERSAL',
    );
    expect(cogsRevTx).toBeDefined();
    expect(cogsRevTx.amount).toBe(60000);
    expect(cogsRevTx.allocations[0].refCode).toBe('SO-PROFIT-01');

    // Settle refund 200,000
    await h.returnService.settleReturn(ret.id, {
      settlement_type: 'REFUND',
      amount: 200000,
    });

    // Check SO profit: net income = 400k - 200k = 200k; net expense (COGS) = 120k - 60k = 60k; profit = 140k!
    Object.assign(h.repos.transRepo, { createQueryBuilder: aggregateBuilder(h.state.transactions) });
    const profits = await h.financeService.getSOProfitList();
    const row = profits.find((p) => p.order_code === 'SO-PROFIT-01');
    expect(row).toBeDefined();
    expect(row.real_income).toBe(200000);
    expect(row.real_expense).toBe(60000);
    expect(row.profit).toBe(140000);
    expect(row.reversed_cogs).toBe(60000);
    expect(row.returned_amount).toBe(200000);
  });

  it('flags issued VAT invoices as NEEDS_ACTION without auto-publishing, keeps RECEIVED until VAT handled, and handles draft VAT deletion/recreation', async () => {
    const h = createAccountingHarness();
    h.state.products.push({ id: 401, sku: 'VAT-SKU', name: 'SP VAT', cost_price: 50000 });
    h.state.customers.push({ id: 40, name: 'Công ty Demo VAT', credit_balance: 0 });

    // Order with 1 issued VAT invoice (invoiceStatus = 1)
    h.state.orders.push({
      id: 6,
      order_code: 'SO-VAT-ISSUED',
      customer_id: 40,
      customer_name: 'Công ty Demo VAT',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.PAID,
      vat_rate: 10,
      total_amount: 220000,
      vat_invoice_data: [
        {
          ikey: 'SO-VAT-ISSUED',
          invoiceNo: '0000888',
          invoiceStatus: 1, // Issued!
          items: [{ sku: 'VAT-SKU', quantity: 2 }],
        },
      ],
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 61,
      order_id: 6,
      sku: 'VAT-SKU',
      product_id: 401,
      quantity: 2,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 6,
      allocation_key: 'DEL6',
      issue_group_key: 'DELIVERY:6:ITEM:1:SOI:61',
      sales_order_id: 6,
      sales_order_item_id: 61,
      source_type: 'DELIVERY',
      sold_sku: 'VAT-SKU',
      sold_product_id: 401,
      component_product_id: 401,
      component_sku: 'VAT-SKU',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 100000,
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push({
      id: 710,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-VAT-ISSUED',
      reference_type: 'SALES',
      amount: 220000,
      date: '2026-12-01',
      description: 'Thu VAT',
    });

    const retVat = await h.returnService.createDraft(6, {
      request_key: 'rk-s3-vat-issued',
      reason: 'Trả hàng có HĐ VAT',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:6:ITEM:1:SOI:61', requested_quantity: 1 }],
    });
    await h.returnService.approveReturn(6, retVat.id, {});
    await h.returnService.receiveReturn(retVat.id, {});

    // Never auto-calls EasyInvoice publish or createDraft on issued VAT
    expect(h.easyInvoiceService.publishInvoice).not.toHaveBeenCalled();
    expect(h.easyInvoiceService.createDraftInvoice).not.toHaveBeenCalled();

    const summaryBefore = await h.returnService.getAccountingSummary(retVat.id);
    expect(summaryBefore.has_pending_vat).toBe(true);
    expect(summaryBefore.vat_links[0]).toMatchObject({
      original_ikey: 'SO-VAT-ISSUED',
      link_type: 'ISSUED',
      handling_status: 'NEEDS_ACTION',
      returned_pre_tax_amount: 100000,
      returned_vat_amount: 10000,
    });

    // Settling money keeps status RECEIVED because VAT is still pending
    const afterSettle = await h.returnService.settleReturn(retVat.id, {
      settlement_type: 'REFUND',
      amount: 110000,
    });
    expect(afterSettle.status).toBe('RECEIVED');

    // Sync failure on EasyInvoice keeps WAITING_SYNC and RECEIVED
    h.easyInvoiceService.getInvoiceInfo.mockRejectedValueOnce(new Error('EasyInvoice timeout'));
    const afterFailedSync = await h.returnService.handleReturnVat(retVat.id, {
      action_type: 'ADJUSTMENT',
      adjustment_ikey: 'SO-VAT-ISSUED-ADJ',
      sync_easyinvoice: true,
    });
    expect(afterFailedSync.status).toBe('RECEIVED');
    expect(afterFailedSync.vat_links[0].handling_status).toBe('WAITING_SYNC');

    // Manual/confirmed adjustment invoice resolves VAT and transitions RECEIVED -> COMPLETED!
    const afterVatResolved = await h.returnService.handleReturnVat(retVat.id, {
      action_type: 'ADJUSTMENT',
      adjustment_ikey: 'SO-VAT-ISSUED-ADJ',
      adjustment_invoice_no: '0000999',
      note: 'Đã xuất HĐ điều chỉnh giảm',
    });
    expect(afterVatResolved.status).toBe('COMPLETED');
    expect(afterVatResolved.has_pending_vat).toBe(false);

    // Order with Draft VAT invoice (invoiceStatus = 0) -> RECREATE_DRAFT updates draft via existing flow
    h.state.orders.push({
      id: 7,
      order_code: 'SO-VAT-DRAFT',
      customer_id: 40,
      customer_name: 'Công ty Demo VAT',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.UNPAID,
      vat_rate: 0,
      total_amount: 200000,
      vat_invoice_data: [
        {
          ikey: 'SO-VAT-DRAFT',
          invoiceNo: '',
          invoiceStatus: 0,
          items: [{ sku: 'VAT-SKU', quantity: 2 }],
        },
      ],
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 71,
      order_id: 7,
      sku: 'VAT-SKU',
      product_id: 401,
      quantity: 2,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 7,
      allocation_key: 'DEL7',
      issue_group_key: 'DELIVERY:7:ITEM:1:SOI:71',
      sales_order_id: 7,
      sales_order_item_id: 71,
      source_type: 'DELIVERY',
      sold_sku: 'VAT-SKU',
      sold_product_id: 401,
      component_product_id: 401,
      component_sku: 'VAT-SKU',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 100000,
      reconciliation_status: 'MATCHED',
    });

    const retDraftVat = await h.returnService.createDraft(7, {
      request_key: 'rk-s3-vat-draft',
      reason: 'Trả 1 SP còn 1 SP',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:7:ITEM:1:SOI:71', requested_quantity: 1 }],
    });
    await h.returnService.approveReturn(7, retDraftVat.id, {});
    await h.returnService.receiveReturn(retDraftVat.id, {});

    await h.returnService.handleReturnVat(retDraftVat.id, {
      action_type: 'RECREATE_DRAFT',
    });
    expect(h.easyInvoiceService.removeDraftInvoice).toHaveBeenCalledWith('SO-VAT-DRAFT', undefined, undefined);
    expect(h.easyInvoiceService.createDraftInvoice).toHaveBeenCalledTimes(1);
    const updatedOrder7 = h.state.orders.find((o) => o.id === 7);
    expect(updatedOrder7.vat_invoice_data).toHaveLength(1);
    expect(updatedOrder7.vat_invoice_data[0].ikey).toBe('SO-VAT-DRAFT-2');
    expect(updatedOrder7.vat_invoice_data[0].items[0].quantity).toBe(1);
  });

  it('enforces cancellation reversal balances for stock, payments and VAT regardless of SALES_CANCEL_REQUIRE_REVERSAL', async () => {
    const h = createAccountingHarness();
    h.state.products.push({ id: 501, sku: 'R1-SKU', name: 'SP R1', cost_price: 40000 });
    h.state.customers.push({ id: 50, name: 'Khách R1', credit_balance: 0 });
    h.state.orders.push({
      id: 8,
      order_code: 'SO-R1-TEST',
      customer_id: 50,
      customer_name: 'Khách R1',
      status: SalesOrderStatus.PARTIAL_DELIVERY,
      payment_status: PaymentStatus.PARTIAL_PAID,
      total_amount: 200000,
      vat_invoice_data: [{ ikey: 'SO-R1-TEST', invoiceNo: '0000100', invoiceStatus: 1 }],
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 81,
      order_id: 8,
      sku: 'R1-SKU',
      product_id: 501,
      quantity: 2,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 8,
      allocation_key: 'DEL8',
      issue_group_key: 'DELIVERY:8:ITEM:1:SOI:81',
      sales_order_id: 8,
      sales_order_item_id: 81,
      source_type: 'DELIVERY',
      sold_sku: 'R1-SKU',
      sold_product_id: 501,
      component_product_id: 501,
      component_sku: 'R1-SKU',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 80000,
      reconciliation_status: 'MATCHED',
    });
    h.state.transactions.push({
      id: 801,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-R1-TEST',
      reference_type: 'SALES',
      amount: 150000,
      date: '2026-12-01',
      description: 'Đặt cọc',
    });

    const bal1 = await h.returnService.getSalesReversalBalance(8);
    expect(bal1.total_issued_quantity).toBe(2);
    expect(bal1.total_returned_quantity).toBe(0);
    expect(bal1.total_unreturned_quantity).toBe(2);
    expect(bal1.net_collected_amount).toBe(150000);
    expect(bal1.unresolved_vat_count).toBe(1);
    expect(bal1.can_cancel_after_reversal).toBe(false);

    // When flag is NOT set (default true), cancelOrder MUST block!
    h.state.systemConfigs.delete('SALES_CANCEL_REQUIRE_REVERSAL');
    await expect(h.salesService.cancelOrder(8, 'Hủy thử mặc định')).rejects.toThrow(
      BadRequestException,
    );

    // When flag is explicitly enabled ('true'), cancelOrder also blocks!
    h.state.systemConfigs.set('SALES_CANCEL_REQUIRE_REVERSAL', 'true');
    await expect(h.salesService.cancelOrder(8, 'Hủy thử')).rejects.toThrow(
      BadRequestException,
    );

    // Reverse everything: return 2, refund 150k, resolve VAT
    const r = await h.returnService.createDraft(8, {
      request_key: 'rk-s3-r1',
      reason: 'Trả hết để hủy',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:8:ITEM:1:SOI:81', requested_quantity: 2 }],
    });
    await h.returnService.approveReturn(8, r.id, {});
    await h.returnService.receiveReturn(r.id, {});
    await h.returnService.settleReturn(r.id, { settlement_type: 'REFUND', amount: 150000 });
    await h.returnService.handleReturnVat(r.id, {
      action_type: 'ADJUSTMENT',
      adjustment_invoice_no: '0000101',
    });

    const bal2 = await h.returnService.getSalesReversalBalance(8);
    expect(bal2.total_unreturned_quantity).toBe(0);
    expect(bal2.net_collected_amount).toBe(0);
    expect(bal2.unresolved_vat_count).toBe(0);
    expect(bal2.can_cancel_after_reversal).toBe(true);

    // Now cancelOrder passes even with guard enabled!
    const cancelledOrder = await h.salesService.cancelOrder(8, 'Đã đảo đủ chứng từ');
    expect(cancelledOrder.status).toBe(SalesOrderStatus.CANCELLED);

    // Paid-only SO (no delivery, no VAT) is ALSO blocked when flag is unset, and allowed when set to 'false'
    h.state.systemConfigs.delete('SALES_CANCEL_REQUIRE_REVERSAL');
    h.state.orders.push({
      id: 9,
      order_code: 'SO-PAID-DEFAULT',
      status: SalesOrderStatus.PARTIAL_DELIVERY,
      total_amount: 200000,
      order_date: new Date(),
    });
    h.state.transactions.push({
      id: 901,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-PAID-DEFAULT',
      reference_type: 'SALES',
      amount: 100000,
      date: '2026-12-01',
    });
    await expect(h.salesService.cancelOrder(9, 'Default blocks paid SO')).rejects.toThrow(
      BadRequestException,
    );

    for (const flagValue of ['false', '0']) {
      h.state.systemConfigs.set('SALES_CANCEL_REQUIRE_REVERSAL', flagValue);
      await expect(h.salesService.cancelOrder(9, 'Tenant disabled guard')).rejects.toThrow(
        /tiền đã thu chưa hoàn tiền hoặc ghi có/,
      );
    }
  });

  it('enforces FINANCE:update RBAC on settle and vat endpoints', async () => {
    const reflector = new Reflector();
    const makeGuard = (perms: any[]) => {
      const permRepo = {
        find: jest.fn(async () => perms.map((p) => ({ group_id: 2, ...p }))),
        findOne: jest.fn(async ({ where }: any) => {
          const found = perms.find((p) => p.module_code === where.module_code);
          return found ? { group_id: 2, ...found } : null;
        }),
      } as any;
      const permCache = new PermissionCacheService(permRepo);

      const user = { id: 2, username: 'actor', groupId: 2 };
      const rbac = new RbacGuard(
        reflector,
        { verify: () => ({ sub: 2 }) } as any,
        { get: async () => 'ENFORCE' } as any,
        { record: async () => undefined } as any,
        permCache,
        { validate: async () => user } as any,
      );
      return { rbac, user };
    };

    const makeCtx = (handler: Function, user: any): ExecutionContext =>
      ({
        getClass: () => FinanceController,
        getHandler: () => handler,
        switchToHttp: () => ({
          getRequest: () => ({
            user,
            headers: { authorization: 'Bearer tok' },
            method: 'POST',
            originalUrl: '/api/finance/sales-returns/1/settle',
            route: { path: '/finance/sales-returns/:id/settle' },
          }),
          getResponse: jest.fn(),
          getNext: jest.fn(),
        }),
      }) as any;

    const salesOnly = makeGuard([
      { module_code: 'SALES', can_view: true, can_create: true, can_update: true, can_delete: true },
    ]);
    await expect(
      salesOnly.rbac.canActivate(makeCtx(FinanceController.prototype.settleSalesReturn, salesOnly.user)),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      salesOnly.rbac.canActivate(makeCtx(FinanceController.prototype.handleSalesReturnVat, salesOnly.user)),
    ).rejects.toThrow(ForbiddenException);

    const financeUser = makeGuard([
      { module_code: 'FINANCE', can_view: true, can_create: true, can_update: true, can_delete: true },
    ]);
    await expect(
      financeUser.rbac.canActivate(makeCtx(FinanceController.prototype.settleSalesReturn, financeUser.user)),
    ).resolves.toBe(true);
    await expect(
      financeUser.rbac.canActivate(makeCtx(FinanceController.prototype.handleSalesReturnVat, financeUser.user)),
    ).resolves.toBe(true);
  });

  it('blocks DELETE_DRAFT and RECREATE_DRAFT when accounting period is locked before calling EasyInvoice (RET-FIX2b)', async () => {
    const h = createAccountingHarness();
    h.state.products.push({ id: 601, sku: 'VAT-LOCK-SKU', name: 'SP VAT Lock', cost_price: 50000 });
    h.state.customers.push({ id: 60, name: 'Khách VAT Lock', credit_balance: 0 });
    h.state.orders.push({
      id: 60,
      order_code: 'SO-VAT-LOCK',
      customer_id: 60,
      customer_name: 'Khách VAT Lock',
      status: SalesOrderStatus.DELIVERED,
      payment_status: PaymentStatus.UNPAID,
      vat_rate: 0,
      total_amount: 200000,
      vat_invoice_data: [
        {
          ikey: 'SO-VAT-LOCK',
          invoiceNo: '',
          invoiceStatus: 0,
          issueDate: '2026-11-15',
          items: [{ sku: 'VAT-LOCK-SKU', quantity: 2 }],
        },
      ],
      order_date: new Date('2026-11-15'),
    });
    h.state.orderItems.push({
      id: 601,
      order_id: 60,
      sku: 'VAT-LOCK-SKU',
      product_id: 601,
      quantity: 2,
      unit_price: 100000,
    });
    h.state.allocations.push({
      id: 60,
      allocation_key: 'DEL60',
      issue_group_key: 'DELIVERY:60:ITEM:1:SOI:601',
      sales_order_id: 60,
      sales_order_item_id: 601,
      source_type: 'DELIVERY',
      sold_sku: 'VAT-LOCK-SKU',
      sold_product_id: 601,
      component_product_id: 601,
      component_sku: 'VAT-LOCK-SKU',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 100000,
      reconciliation_status: 'MATCHED',
    });

    const ret = await h.returnService.createDraft(60, {
      request_key: 'rk-s3-vat-lock',
      reason: 'Trả 1 SP trong kỳ đã khóa',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:60:ITEM:1:SOI:601', requested_quantity: 1 }],
    });
    // Đơn cố định ngày 2026-11-15: sau 30 ngày sẽ quá hạn trả, nên luôn kèm lý do ngoại lệ
    // để test chỉ kiểm khóa kỳ, không phụ thuộc ngày chạy.
    await h.returnService.approveReturn(60, ret.id, { overdue_exception_reason: 'Ngoại lệ kiểm thử khóa kỳ' });
    await h.returnService.receiveReturn(ret.id, {});

    jest.spyOn(h.financeService, 'assertPeriodOpenForDate').mockImplementation(async (dateInput) => {
      const dateStr = String(dateInput || '').split('T')[0];
      if (dateStr.startsWith('2026-11')) {
        throw new BadRequestException(`Kỳ kế toán 2026-11 đã khóa — không thể xử lý ngày ${dateStr}`);
      }
      return dateStr;
    });

    await expect(
      h.returnService.handleReturnVat(ret.id, { action_type: 'DELETE_DRAFT' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      h.returnService.handleReturnVat(ret.id, { action_type: 'RECREATE_DRAFT' }),
    ).rejects.toThrow(BadRequestException);

    expect(h.easyInvoiceService.removeDraftInvoice).not.toHaveBeenCalled();
    expect(h.easyInvoiceService.createDraftInvoice).not.toHaveBeenCalled();
  });

  it('caps max_refundable_amount and reversal balance to the order allocated portion of a grouped receipt', async () => {
    const h = createAccountingHarness();
    h.state.products.push({ id: 701, sku: 'GRP-SKU-01', name: 'SP Nhóm', cost_price: 40000 });
    h.state.customers.push({ id: 70, name: 'Khách hàng Demo 02', credit_balance: 0 });
    h.state.orders.push(
      {
        id: 71,
        order_code: 'SO-GRP-01',
        customer_id: 70,
        customer_name: 'Khách hàng Demo 02',
        status: SalesOrderStatus.DELIVERED,
        payment_status: PaymentStatus.PARTIAL_PAID,
        total_amount: 1000000,
        vat_invoice_data: [],
        order_date: new Date(),
      },
      {
        id: 72,
        order_code: 'SO-GRP-02',
        customer_id: 70,
        customer_name: 'Khách hàng Demo 02',
        status: SalesOrderStatus.DELIVERED,
        payment_status: PaymentStatus.PAID,
        total_amount: 700000,
        vat_invoice_data: [],
        order_date: new Date(),
      },
    );
    h.state.orderItems.push(
      {
        id: 711,
        order_id: 71,
        sku: 'GRP-SKU-01',
        product_id: 701,
        quantity: 10,
        unit_price: 100000,
      },
      {
        id: 721,
        order_id: 72,
        sku: 'GRP-SKU-01',
        product_id: 701,
        quantity: 7,
        unit_price: 100000,
      },
    );
    h.state.allocations.push(
      {
        id: 71,
        allocation_key: 'DEL71',
        issue_group_key: 'DELIVERY:71:ITEM:1:SOI:711',
        sales_order_id: 71,
        sales_order_item_id: 711,
        source_type: 'DELIVERY',
        sold_sku: 'GRP-SKU-01',
        sold_product_id: 701,
        component_product_id: 701,
        component_sku: 'GRP-SKU-01',
        is_combo_component: false,
        combo_ratio: 1,
        sold_quantity: 10,
        component_quantity: 10,
        warehouse_code: 'KHO_TP',
        allocated_cost_total: 400000,
        reconciliation_status: 'MATCHED',
      },
      {
        id: 72,
        allocation_key: 'DEL72',
        issue_group_key: 'DELIVERY:72:ITEM:1:SOI:721',
        sales_order_id: 72,
        sales_order_item_id: 721,
        source_type: 'DELIVERY',
        sold_sku: 'GRP-SKU-01',
        sold_product_id: 701,
        component_product_id: 701,
        component_sku: 'GRP-SKU-01',
        is_combo_component: false,
        combo_ratio: 1,
        sold_quantity: 7,
        component_quantity: 7,
        warehouse_code: 'KHO_TP',
        allocated_cost_total: 280000,
        reconciliation_status: 'MATCHED',
      },
    );

    // One grouped receipt totaling 1,000,000: 300,000 for SO-GRP-01 and 700,000 for SO-GRP-02
    h.state.transactions.push({
      id: 7001,
      type: 'INCOME',
      status: 'COMPLETED',
      reference_code: 'SO-GRP-01',
      reference_type: 'SALES',
      amount: 1000000,
      allocations: [
        { refCode: 'SO-GRP-01', amount: 300000 },
        { refCode: 'SO-GRP-02', amount: 700000 },
      ],
      date: '2026-12-01',
      description: 'Thu gộp 2 đơn (TRANSFER)',
    });

    // SO-GRP-01 returns 10 units (1,000,000). Since only 300,000 was allocated to SO-GRP-01,
    // receivable_offset_amount = 700,000 and max_refundable_amount MUST be 300,000 (not 1,000,000).
    const r1 = await h.returnService.createDraft(71, {
      request_key: 'rk-s3-grp-1',
      reason: 'Trả toàn bộ đơn 1',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:71:ITEM:1:SOI:711', requested_quantity: 10 }],
    });
    await h.returnService.approveReturn(71, r1.id, {});
    await h.returnService.receiveReturn(r1.id, {});

    const sum1 = await h.returnService.getAccountingSummary(r1.id);
    expect(sum1.order_gross_paid).toBe(300000);
    expect(sum1.receivable_offset_amount).toBe(700000);
    expect(sum1.max_refundable_amount).toBe(300000);
    expect(sum1.original_receipts).toHaveLength(1);
    expect(sum1.original_receipts[0].amount).toBe(300000);
    expect(sum1.original_receipts[0].remaining_refundable_amount).toBe(300000);

    const bal1 = await h.returnService.getSalesReversalBalance(71);
    expect(bal1.gross_collected_amount).toBe(300000);
    expect(bal1.net_collected_amount).toBe(300000);

    await expect(
      h.returnService.settleReturn(r1.id, { settlement_type: 'REFUND', amount: 500000 }),
    ).rejects.toThrow(BadRequestException);

    const settled1 = await h.returnService.settleReturn(r1.id, {
      settlement_type: 'REFUND',
      amount: 300000,
    });
    expect(settled1.settled_amount).toBe(300000);

    // SO-GRP-02 (second order in allocations) must also see its 700,000 allocated amount
    const r2 = await h.returnService.createDraft(72, {
      request_key: 'rk-s3-grp-2',
      reason: 'Trả toàn bộ đơn 2',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:72:ITEM:1:SOI:721', requested_quantity: 7 }],
    });
    await h.returnService.approveReturn(72, r2.id, {});
    await h.returnService.receiveReturn(r2.id, {});

    const sum2 = await h.returnService.getAccountingSummary(r2.id);
    expect(sum2.order_gross_paid).toBe(700000);
    expect(sum2.max_refundable_amount).toBe(700000);
    expect(sum2.original_receipts).toHaveLength(1);
    expect(sum2.original_receipts[0].amount).toBe(700000);
    expect(sum2.original_receipts[0].remaining_refundable_amount).toBe(700000);
  });
});
