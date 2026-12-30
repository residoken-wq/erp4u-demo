jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Transaction } from '../../finance/transaction.entity';
import { Customer } from '../../customers/customer.entity';
import { Product } from '../../products/product.entity';
import { Promotion, DiscountType } from '../promotion.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';

describe('POS Checkout GOLIVE-FIX15 (37-06, 37-07, 37-08)', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockTransRepo: any;
  let mockPromoRepo: any;
  let mockProductsService: any;
  let mockInventoryService: any;
  let mockSystemService: any;
  let mockPermCache: any;
  let mockDataSource: any;
  let savedTransactions: any[];
  let promoStore: Map<number, Promotion>;
  let promoLockQueue: Promise<void>;

  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

  beforeEach(() => {
    savedTransactions = [];
    promoStore = new Map<number, Promotion>();
    promoLockQueue = Promise.resolve();

    const savedOrders: any[] = [];
    mockOrderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o) => ({ id: savedOrders.length + 1, ...o })),
      save: jest.fn(async (o) => {
        const existingIdx = savedOrders.findIndex((x) => x.id === o.id);
        const item = { id: o.id || savedOrders.length + 1, ...o };
        if (existingIdx >= 0) savedOrders[existingIdx] = item;
        else savedOrders.push(item);
        return item;
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };

    mockItemRepo = {
      create: jest.fn((i) => ({ id: Math.floor(Math.random() * 1000), ...i })),
      save: jest.fn(async (i) => i),
    };

    mockTransRepo = {
      create: jest.fn((t) => ({ id: savedTransactions.length + 1, ...t })),
      save: jest.fn(async (t) => {
        const saved = { id: t.id || savedTransactions.length + 1, ...t };
        savedTransactions.push(saved);
        return saved;
      }),
    };

    mockPromoRepo = {
      findOne: jest.fn(async (opts: any) => {
        const id = opts?.where?.id;
        const row = promoStore.get(Number(id)) || null;
        return row ? { ...row } : null;
      }),
      save: jest.fn(async (promo: Promotion) => {
        promoStore.set(Number(promo.id), { ...promo });
        return { ...promo };
      }),
    };

    mockProductsService = {
      findOne: jest.fn(async (id) => ({
        id,
        sku: `SKU-${id}`,
        name: `Sản phẩm Demo ${id}`,
        base_price: 50000,
        cost_price: 20000,
        product_type: 'STANDARD',
      })),
      findOneBySku: jest.fn(async (sku) => ({
        id: 101,
        sku,
        name: `Sản phẩm Demo ${sku}`,
        base_price: 50000,
        cost_price: 20000,
        product_type: 'STANDARD',
      })),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };

    mockInventoryService = {
      adjustStock: jest.fn(async () => ({ id: 1 })),
      getStockQuantity: jest.fn().mockResolvedValue(100),
    };

    mockSystemService = {
      getValue: jest.fn(async (key: string) => {
        if (key === 'POS_SHIFT_REQUIRED') return 'false';
        if (key === 'ALLOW_NEGATIVE_STOCK_POS') return 'false';
        if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
        return null;
      }),
      logAction: jest.fn(async () => ({})),
    };

    mockPermCache = {
      hasAny: jest.fn().mockResolvedValue(true),
    };

    const makeManager = (acquirePromoLock: (id: number) => Promise<void>) => ({
      getRepository: jest.fn((entity: any) => {
        if (entity === Customer) return { findOne: jest.fn().mockResolvedValue({ id: 10, name: 'Khách hàng Demo 01', is_active: true }) };
        if (entity === InventoryStock) return { findOne: jest.fn().mockResolvedValue({ quantity: 100 }) };
        if (entity === Product) return { findOne: jest.fn().mockResolvedValue({ id: 101, approved_booking_stock: 0 }) };
        if (entity === SalesOrder) return mockOrderRepo;
        if (entity === SalesOrderItem) return mockItemRepo;
        if (entity === Transaction) return mockTransRepo;
        if (entity === Promotion) {
          return {
            findOne: jest.fn(async (opts: any) => {
              if (opts?.lock?.mode === 'pessimistic_write') {
                await acquirePromoLock(Number(opts?.where?.id));
              }
              return mockPromoRepo.findOne(opts);
            }),
            save: mockPromoRepo.save,
          };
        }
        return { findOne: jest.fn(), save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
      }),
      query: jest.fn(),
    });

    mockDataSource = {
      options: { type: 'better-sqlite3' },
      transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => {
        let releaseLock: (() => void) | null = null;
        const acquirePromoLock = async () => {
          const prev = promoLockQueue;
          let resolver!: () => void;
          promoLockQueue = new Promise<void>((res) => {
            resolver = res;
          });
          await prev;
          releaseLock = resolver;
        };
        try {
          return await cb(makeManager(acquirePromoLock));
        } finally {
          if (releaseLock) (releaseLock as () => void)();
        }
      }),
    };

    const mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
      create: jest.fn((c) => ({ id: 1, ...c })),
      save: jest.fn(async (c) => ({ id: 1, ...c })),
    };
    const mockChecklistItemRepo = {
      create: jest.fn((i) => ({ id: 1, ...i })),
      save: jest.fn(async (i) => i),
      find: jest.fn().mockResolvedValue([]),
    };

    service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      mockChecklistRepo as any,
      mockChecklistItemRepo as any,
      mockSystemService,
      mockTransRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      {} as any,
      mockProductsService,
      mockInventoryService,
      {} as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      mockPromoRepo as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      mockPermCache,
      mockDataSource as any,
    );
  });

  describe('37-06: Multi-payment split & tendered/change amount', () => {
    it('saves tendered_amount and change_amount for single CASH overpayment and records exact order total', async () => {
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-CASH-CHANGE',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          payments: [{ method: 'CASH', amount: 100000, tendered_amount: 150000, cash_account_id: 1 }],
        },
        { id: 5, username: 'cashier1' },
      );

      expect(order.total_amount).toBe(100000);
      expect(order.paid_amount).toBe(100000);
      expect(order.tendered_amount).toBe(150000);
      expect(order.change_amount).toBe(50000);

      const incomeTxs = savedTransactions.filter((t) => t.type === 'INCOME');
      expect(incomeTxs).toHaveLength(1);
      expect(incomeTxs[0].amount).toBe(100000);
      expect(incomeTxs[0].payment_method).toBe('CASH');
    });

    it.each(['TRANSFER', 'BANK_QR', 'VIETQR', 'CHUYEN_KHOAN'])('exports stock and defers %s until approval', async method => {
      const order = await service.posCheckout({
        client_request_id: 'REQ-BANK',
        items: [{ product_id: 101, quantity: 2 }],
        payments: [{ method, amount: 100000, cash_account_id: 2 }],
      }, { id: 5 });
      expect(order).toMatchObject({
        status: 'COMPLETED', payment_status: 'UNPAID', paid_amount: 0, pending_transfer_amount: 100000,
      });
      expect(mockInventoryService.adjustStock).toHaveBeenCalled();
      expect(savedTransactions.filter(t => t.type === 'INCOME')).toEqual([expect.objectContaining({
        status: 'DRAFT', payment_method: method, cash_account_id: 2, reference_type: 'SALES', reference_code: order.order_code,
      })]);
    });

    it('deducts change strictly from CASH line in mixed CASH + TRANSFER split', async () => {
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-SPLIT-1',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          payments: [
            { method: 'CASH', amount: 100000, cash_account_id: 1 }, // handed 100k cash
            { method: 'TRANSFER', amount: 40000, cash_account_id: 2 },
          ],
        },
        { id: 5, username: 'cashier1' },
      );

      expect(order.total_amount).toBe(100000);
      expect(order).toMatchObject({
        status: 'COMPLETED', paid_amount: 60000, payment_status: 'PARTIAL_PAID', pending_transfer_amount: 40000,
      });
      expect(order.tendered_amount).toBe(140000);
      expect(order.change_amount).toBe(40000);

      const incomeTxs = savedTransactions.filter((t) => t.type === 'INCOME');
      expect(incomeTxs).toHaveLength(2);
      const cashTx = incomeTxs.find((t) => t.payment_method === 'CASH');
      const bankTx = incomeTxs.find((t) => t.payment_method === 'TRANSFER');
      expect(cashTx).toMatchObject({ amount: 60000, status: 'COMPLETED', cash_account_id: 1 });
      expect(bankTx).toMatchObject({ amount: 40000, status: 'DRAFT', cash_account_id: 2 });
      expect((cashTx?.amount || 0) + (bankTx?.amount || 0)).toBe(100000);
    });

    it('rejects checkout when total non-CASH lines exceed order total', async () => {
      await expect(
        service.posCheckout(
          {
            client_request_id: 'REQ-NONCASH-OVER',
            items: [{ product_id: 101, quantity: 2 }], // 100,000
            payments: [
              { method: 'TRANSFER', amount: 70000 },
              { method: 'CARD', amount: 40000 },
            ],
          },
          { id: 5, username: 'cashier1' },
        ),
      ).rejects.toThrow(/không tiền mặt.*vượt quá/i);

      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('rejects tendered_amount on non-CASH line or tendered_amount < cash amount', async () => {
      await expect(
        service.posCheckout({
          client_request_id: 'REQ-BAD-TEND-1',
          items: [{ product_id: 101, quantity: 1 }],
          payments: [{ method: 'TRANSFER', amount: 50000, tendered_amount: 60000 }],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.posCheckout({
          client_request_id: 'REQ-BAD-TEND-2',
          items: [{ product_id: 101, quantity: 1 }],
          payments: [{ method: 'CASH', amount: 50000, tendered_amount: 30000 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('37-07: Promotions in POS checkout', () => {
    it('applies active promotion server-side (ignoring client discount) and increments used_count', async () => {
      promoStore.set(1, {
        id: 1,
        name: 'Giảm 20% POS',
        description: 'Demo',
        discount_type: DiscountType.PERCENTAGE,
        discount_value: 20,
        start_date: new Date(todayStr),
        end_date: new Date('2099-12-31'),
        is_active: true,
        applicable_customer_ids: [],
        applicable_product_ids: [],
        min_quantity: null as any,
        min_order_value: null as any,
        max_uses: 5,
        used_count: 1,
        created_at: new Date(),
        updated_at: new Date(),
      });

      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-PROMO-OK',
          items: [{ product_id: 101, quantity: 2 }], // 100,000 -> 20% = 20,000 -> 80,000
          promotion_id: 1,
          payments: [{ method: 'CASH', amount: 80000 }],
        },
        { id: 5, username: 'cashier1' },
      );

      expect(order.discount_amount).toBe(20000);
      expect(order.discount_rate).toBe(0); // KM => không lưu rate
      expect(order.total_amount).toBe(80000);
      expect(promoStore.get(1)?.used_count).toBe(2);
      expect(order.contract_variables?.promotion_id).toBe(1);
    });

    it('rejects expired or exhausted promotion without deducting stock', async () => {
      promoStore.set(2, {
        id: 2,
        name: 'Hết lượt',
        description: '',
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 10000,
        start_date: new Date('2025-01-01'),
        end_date: new Date('2099-12-31'),
        is_active: true,
        applicable_customer_ids: [],
        applicable_product_ids: [],
        min_quantity: null as any,
        min_order_value: null as any,
        max_uses: 3,
        used_count: 3,
        created_at: new Date(),
        updated_at: new Date(),
      });

      await expect(
        service.posCheckout({
          client_request_id: 'REQ-PROMO-EXH',
          items: [{ product_id: 101, quantity: 1 }],
          promotion_id: 2,
          payments: [{ method: 'CASH', amount: 50000 }],
        }),
      ).rejects.toThrow(/hết lượt sử dụng/i);

      promoStore.set(3, {
        id: 3,
        name: 'Hết hạn',
        description: '',
        discount_type: DiscountType.PERCENTAGE,
        discount_value: 10,
        start_date: new Date('2020-01-01'),
        end_date: new Date('2020-12-31'),
        is_active: true,
        applicable_customer_ids: [],
        applicable_product_ids: [],
        min_quantity: null as any,
        min_order_value: null as any,
        max_uses: 10,
        used_count: 0,
        created_at: new Date(),
        updated_at: new Date(),
      });

      await expect(
        service.posCheckout({
          client_request_id: 'REQ-PROMO-EXP',
          items: [{ product_id: 101, quantity: 1 }],
          promotion_id: 3,
          payments: [{ method: 'CASH', amount: 50000 }],
        }),
      ).rejects.toThrow(/hết hạn/i);

      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('prevents exceeding max_uses when two concurrent checkouts claim the last promotion slot', async () => {
      promoStore.set(4, {
        id: 4,
        name: 'Slot cuối cùng',
        description: '',
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 10000,
        start_date: new Date(todayStr),
        end_date: new Date('2099-12-31'),
        is_active: true,
        applicable_customer_ids: [],
        applicable_product_ids: [],
        min_quantity: null as any,
        min_order_value: null as any,
        max_uses: 1,
        used_count: 0,
        created_at: new Date(),
        updated_at: new Date(),
      });

      const results = await Promise.allSettled([
        service.posCheckout(
          {
            client_request_id: 'REQ-CONC-1',
            items: [{ product_id: 101, quantity: 1 }],
            promotion_id: 4,
            payments: [{ method: 'CASH', amount: 40000 }],
          },
          { id: 1, username: 'cashier1' },
        ),
        service.posCheckout(
          {
            client_request_id: 'REQ-CONC-2',
            items: [{ product_id: 101, quantity: 1 }],
            promotion_id: 4,
            payments: [{ method: 'CASH', amount: 40000 }],
          },
          { id: 2, username: 'cashier2' },
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(String(rejected[0].reason?.message || '')).toMatch(/hết lượt sử dụng/i);
      expect(promoStore.get(4)?.used_count).toBe(1);
    });

    it('increments used_count exactly once when the same client_request_id is retried', async () => {
      promoStore.set(5, {
        id: 5, name: 'Retry KM', description: '', discount_type: DiscountType.FIXED_AMOUNT, discount_value: 10000,
        start_date: new Date(todayStr), end_date: new Date('2099-12-31'), is_active: true,
        applicable_customer_ids: [], applicable_product_ids: [], min_quantity: null as any, min_order_value: null as any,
        max_uses: 5, used_count: 0, created_at: new Date(), updated_at: new Date(),
      });
      const dto = {
        client_request_id: 'REQ-RETRY-1',
        items: [{ product_id: 101, quantity: 1 }],
        promotion_id: 5,
        payments: [{ method: 'CASH', amount: 40000 }],
      };
      const first = await service.posCheckout(dto, { id: 1, username: 'cashier1' });
      mockOrderRepo.findOne.mockResolvedValueOnce(first);
      const second = await service.posCheckout(dto, { id: 1, username: 'cashier1' });
      expect(second.order_code).toBe(first.order_code);
      expect(promoStore.get(5)?.used_count).toBe(1);
    });
  });

  describe('37-08: Discount normalization & audit trail', () => {
    it('stores discount_rate = 0 when discount is by amount (amount takes precedence)', async () => {
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-NORM-1',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          discount_rate: 10,
          discount_amount: 25000, // 25% overrides rate=10
          payments: [{ method: 'CASH', amount: 75000 }],
        },
        { id: 9, groupId: 1, username: 'manager1', full_name: 'Quản lý Demo' },
      );

      expect(order.discount_amount).toBe(25000);
      expect(order.discount_rate).toBe(0);
      expect(order.total_amount).toBe(75000);
    });

    it('records discount, price overrides, and operator details via systemService.logAction', async () => {
      mockPermCache.hasAny.mockResolvedValue(true);

      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-AUDIT-1',
          items: [{ product_id: 101, quantity: 2, unit_price: 45000 }], // base 50k -> overridden to 45k (90k)
          discount_amount: 9000, // 10%
          payments: [{ method: 'CASH', amount: 81000 }],
        },
        { id: 7, groupId: 1, username: 'manager_demo', full_name: 'Nhân viên Demo' },
      );

      expect(order.discount_amount).toBe(9000);
      expect(order.discount_rate).toBe(0);
      expect(order.contract_variables?.price_overridden).toBe(true);

      expect(mockSystemService.logAction).toHaveBeenCalledTimes(1);
      const callArgs = mockSystemService.logAction.mock.calls[0];
      expect(callArgs[0]).toBe('SALES');
      expect(callArgs[1]).toBe('POS_CHECKOUT');
      expect(callArgs[2]).toContain(order.order_code);
      expect(callArgs[3]).toBe(7);
      expect(callArgs[4]).toBe('manager_demo');
      expect(callArgs[5]).toBe(order.order_code);
      expect(callArgs[6]).toMatchObject({
        order_code: order.order_code,
        operator_id: 7,
        operator_username: 'manager_demo',
        cashier_id: 7,
        discount_rate: 0,
        discount_amount: 9000,
        discount_approved_by: null,
        price_overridden: true,
        price_overrides: [
          {
            product_id: 101,
            sku: 'SKU-101',
            base_price: 50000,
            unit_price: 45000,
          },
        ],
      });
      expect(callArgs[8]).toBe('Nhân viên Demo');
    });

    it('stores discount_rate only for percent discount and records discount_approved_by when over limit by SALES:update user', async () => {
      mockPermCache.hasAny.mockResolvedValue(true);
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-APPROVE-1',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          discount_rate: 30, // > POS_MAX_DISCOUNT_RATE (10)
          payments: [{ method: 'CASH', amount: 70000 }],
        },
        { id: 9, groupId: 1, username: 'manager1' },
      );
      expect(order.discount_rate).toBe(30);
      expect(order.discount_amount).toBe(30000);
      expect(order.contract_variables?.discount_approved_by).toBe(9);
      const meta = mockSystemService.logAction.mock.calls.at(-1)[6];
      expect(meta).toMatchObject({ cashier_id: 9, discount_rate: 30, discount_approved_by: 9 });
    });

    it('does not set discount_approved_by when discount is within the limit', async () => {
      mockPermCache.hasAny.mockResolvedValue(true);
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-APPROVE-2',
          items: [{ product_id: 101, quantity: 2 }],
          discount_rate: 5,
          payments: [{ method: 'CASH', amount: 95000 }],
        },
        { id: 9, groupId: 1, username: 'manager1' },
      );
      expect(order.discount_rate).toBe(5);
      expect(order.contract_variables?.discount_approved_by).toBeUndefined();
    });

    it('does not record discount_approved_by when amount is under the limit and the ignored rate is over it', async () => {
      mockPermCache.hasAny.mockResolvedValue(true);
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-APPROVE-3',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          discount_amount: 5000, // 5% (applied)
          discount_rate: 30, // ignored because amount takes precedence
          payments: [{ method: 'CASH', amount: 95000 }],
        },
        { id: 9, groupId: 1, username: 'manager1' },
      );
      expect(order.discount_amount).toBe(5000);
      expect(order.discount_rate).toBe(0);
      expect(order.contract_variables?.discount_approved_by).toBeUndefined();
      const meta = mockSystemService.logAction.mock.calls.at(-1)[6];
      expect(meta.discount_approved_by).toBeFalsy();
    });
  });
  describe('GOLIVE-REVIEW-FIX1: expected_total_amount guard & VN promotion date', () => {
    it('accepts checkout when expected_total_amount matches the server total', async () => {
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-EXPECT-OK',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          expected_total_amount: 100000,
          payments: [{ method: 'CASH', amount: 100000, tendered_amount: 200000, cash_account_id: 1 }],
        },
        { id: 5, username: 'cashier1' },
      );
      expect(order.total_amount).toBe(100000);
      expect(order.change_amount).toBe(100000);
    });

    it('rejects with 409 POS_TOTAL_CHANGED (server total included) when the cashier saw another total', async () => {
      let caught: any;
      try {
        await service.posCheckout(
          {
            client_request_id: 'REQ-EXPECT-DIFF',
            items: [{ product_id: 101, quantity: 2 }], // server: 100,000
            expected_total_amount: 90000, // cashier saw stale price
            payments: [{ method: 'CASH', amount: 90000, tendered_amount: 200000, cash_account_id: 1 }],
          },
          { id: 5, username: 'cashier1' },
        );
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(ConflictException);
      const body = caught.getResponse();
      expect(body.code).toBe('POS_TOTAL_CHANGED');
      expect(body.server_total_amount).toBe(100000);
      expect(body.message).toMatch(/Tổng tiền đơn hàng đã thay đổi/);
      expect(savedTransactions).toHaveLength(0);
    });

    it('compares against the final total after promotion inside the transaction', async () => {
      promoStore.set(9, {
        id: 9,
        name: 'Giảm 10k',
        description: '',
        discount_type: DiscountType.FIXED_AMOUNT,
        discount_value: 10000,
        start_date: new Date('2025-01-01'),
        end_date: new Date('2099-12-31'),
        is_active: true,
        applicable_customer_ids: [],
        applicable_product_ids: [],
        min_quantity: null as any,
        min_order_value: null as any,
        max_uses: null as any,
        used_count: 0,
        created_at: new Date(),
        updated_at: new Date(),
      });
      await expect(
        service.posCheckout(
          {
            client_request_id: 'REQ-EXPECT-PROMO-DIFF',
            items: [{ product_id: 101, quantity: 2 }], // 100,000 - 10,000 = 90,000
            promotion_id: 9,
            expected_total_amount: 100000,
            payments: [{ method: 'CASH', amount: 100000, cash_account_id: 1 }],
          },
          { id: 5, username: 'cashier1' },
        ),
      ).rejects.toMatchObject({ response: { code: 'POS_TOTAL_CHANGED', server_total_amount: 90000 } });
      expect(promoStore.get(9)?.used_count).toBe(0);

      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-EXPECT-PROMO-OK',
          items: [{ product_id: 101, quantity: 2 }],
          promotion_id: 9,
          expected_total_amount: 90000,
          payments: [{ method: 'CASH', amount: 90000, cash_account_id: 1 }],
        },
        { id: 5, username: 'cashier1' },
      );
      expect(order.total_amount).toBe(90000);
    });

    it('keeps legacy behaviour when expected_total_amount is absent (cash covering a higher total)', async () => {
      const order = await service.posCheckout(
        {
          client_request_id: 'REQ-EXPECT-ABSENT',
          items: [{ product_id: 101, quantity: 2 }], // 100,000
          payments: [{ method: 'CASH', amount: 100000, tendered_amount: 120000, cash_account_id: 1 }],
        },
        { id: 5, username: 'cashier1' },
      );
      expect(order.total_amount).toBe(100000);
      expect(order.change_amount).toBe(20000);
    });

    describe('promotion dates at 2026-12-31T20:00:00Z (= 2027-01-01 03:00 VN)', () => {
      beforeEach(() => {
        jest.useFakeTimers({
          now: new Date('2026-12-31T20:00:00Z'),
          doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask'],
        });
      });
      afterEach(() => jest.useRealTimers());

      it('accepts a promotion starting 2027-01-01 at POS checkout', async () => {
        promoStore.set(11, {
          id: 11,
          name: 'KM Năm mới Test',
          description: '',
          discount_type: DiscountType.FIXED_AMOUNT,
          discount_value: 10000,
          start_date: '2027-01-01' as any,
          end_date: '2027-01-31' as any,
          is_active: true,
          applicable_customer_ids: [],
          applicable_product_ids: [],
          min_quantity: null as any,
          min_order_value: null as any,
          max_uses: null as any,
          used_count: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });
        const order = await service.posCheckout(
          {
            client_request_id: 'REQ-PROMO-VN-DATE',
            items: [{ product_id: 101, quantity: 2 }],
            promotion_id: 11,
            payments: [{ method: 'CASH', amount: 90000, cash_account_id: 1 }],
          },
          { id: 5, username: 'cashier1' },
        );
        expect(order.total_amount).toBe(90000);
      });

      it('rejects a promotion that ended 2026-12-31 (VN date already 2027-01-01)', async () => {
        promoStore.set(12, {
          id: 12,
          name: 'KM Cuối năm Test',
          description: '',
          discount_type: DiscountType.FIXED_AMOUNT,
          discount_value: 10000,
          start_date: '2026-12-01' as any,
          end_date: '2026-12-31' as any,
          is_active: true,
          applicable_customer_ids: [],
          applicable_product_ids: [],
          min_quantity: null as any,
          min_order_value: null as any,
          max_uses: null as any,
          used_count: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });
        await expect(
          service.posCheckout(
            {
              client_request_id: 'REQ-PROMO-VN-ENDED',
              items: [{ product_id: 101, quantity: 2 }],
              promotion_id: 12,
              payments: [{ method: 'CASH', amount: 90000, cash_account_id: 1 }],
            },
            { id: 5, username: 'cashier1' },
          ),
        ).rejects.toThrow(/hết hạn/);
      });

      it('getActivePromotions filters by the VN business date', async () => {
        const params: any[] = [];
        const qb: any = {
          where: jest.fn((_s: string, p?: any) => { if (p) params.push(p); return qb; }),
          andWhere: jest.fn((_s: string, p?: any) => { if (p) params.push(p); return qb; }),
          orderBy: jest.fn(() => qb),
          getMany: jest.fn().mockResolvedValue([]),
        };
        (service as any).promotionRepo = { createQueryBuilder: jest.fn(() => qb) };
        await service.getActivePromotions();
        expect(params).toContainEqual({ today: '2027-01-01' });
      });
    });

    describe('promotion dates at 2027-01-04T18:30:00Z (= 2027-01-05 01:30 VN)', () => {
      beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2027-01-04T18:30:00Z'));
      });
      afterEach(() => jest.useRealTimers());

      it('applies promotion starting 2027-01-05 and expires promotion ending 2027-01-04 in getPromotionWithProducts', async () => {
        promoStore.set(21, {
          id: 21,
          name: 'KM Bắt đầu 05/01',
          description: '',
          discount_type: DiscountType.FIXED_AMOUNT,
          discount_value: 10000,
          start_date: '2027-01-05' as any,
          end_date: '2027-01-31' as any,
          is_active: true,
          applicable_customer_ids: [],
          applicable_product_ids: [],
          min_quantity: null as any,
          min_order_value: null as any,
          max_uses: null as any,
          used_count: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });
        promoStore.set(22, {
          id: 22,
          name: 'KM Kết thúc 04/01',
          description: '',
          discount_type: DiscountType.FIXED_AMOUNT,
          discount_value: 10000,
          start_date: '2027-01-01' as any,
          end_date: '2027-01-04' as any,
          is_active: true,
          applicable_customer_ids: [],
          applicable_product_ids: [],
          min_quantity: null as any,
          min_order_value: null as any,
          max_uses: null as any,
          used_count: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });

        const active = await service.getPromotionWithProducts(21, 10);
        expect(active.promotion.id).toBe(21);

        await expect(service.getPromotionWithProducts(22, 10)).rejects.toThrow(NotFoundException);
      });

      it('applies promotion starting 2027-01-05 and rejects promotion ending 2027-01-04 in posCheckout', async () => {
        promoStore.set(23, {
          id: 23,
          name: 'KM POS 05/01',
          description: '',
          discount_type: DiscountType.FIXED_AMOUNT,
          discount_value: 10000,
          start_date: '2027-01-05' as any,
          end_date: '2027-01-31' as any,
          is_active: true,
          applicable_customer_ids: [],
          applicable_product_ids: [],
          min_quantity: null as any,
          min_order_value: null as any,
          max_uses: null as any,
          used_count: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });
        promoStore.set(24, {
          id: 24,
          name: 'KM POS 04/01',
          description: '',
          discount_type: DiscountType.FIXED_AMOUNT,
          discount_value: 10000,
          start_date: '2027-01-01' as any,
          end_date: '2027-01-04' as any,
          is_active: true,
          applicable_customer_ids: [],
          applicable_product_ids: [],
          min_quantity: null as any,
          min_order_value: null as any,
          max_uses: null as any,
          used_count: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });

        const order = await service.posCheckout(
          {
            client_request_id: 'REQ-PROMO-0105-OK',
            items: [{ product_id: 101, quantity: 2 }],
            promotion_id: 23,
            payments: [{ method: 'CASH', amount: 90000, cash_account_id: 1 }],
          },
          { id: 5, username: 'cashier1' },
        );
        expect(order.total_amount).toBe(90000);

        await expect(
          service.posCheckout(
            {
              client_request_id: 'REQ-PROMO-0104-EXPIRED',
              items: [{ product_id: 101, quantity: 2 }],
              promotion_id: 24,
              payments: [{ method: 'CASH', amount: 90000, cash_account_id: 1 }],
            },
            { id: 5, username: 'cashier1' },
          ),
        ).rejects.toThrow(/hết hạn/);
      });
    });
  });
});
