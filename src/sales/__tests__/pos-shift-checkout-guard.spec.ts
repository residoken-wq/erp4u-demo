import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { todayVN } from '../../common/business-date';
import { Customer } from '../../customers/customer.entity';
import { CashAccount } from '../../finance/entities/cash-account.entity';
import { Transaction } from '../../finance/transaction.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Product } from '../../products/product.entity';
import { User } from '../../users/entities/user.entity';
import { PosCheckoutDto } from '../dto/pos-checkout.dto';
import { PosShiftCashMovement } from '../pos-shifts/pos-shift-cash-movement.entity';
import { PosShift } from '../pos-shifts/pos-shift.entity';
import { PosShiftsService } from '../pos-shifts/pos-shifts.service';
import { SalesOrderItem } from '../sales-order-item.entity';
import { SalesOrder } from '../sales-order.entity';
import { SalesReturn } from '../sales-return.entity';
import {
  POS_SHIFT_REQUIRED_KEY,
  POS_SHIFT_REQUIRE_SAME_DAY_KEY,
  SalesService,
} from '../sales.service';

describe('POS Shift Checkout Guard (TASK POSSHIFT-CHECKOUT-GUARD)', () => {
  function createHarness(options?: {
    configs?: Record<string, string | null>;
    shifts?: Partial<PosShift>[];
    existingOrders?: any[];
  }) {
    const configs: Record<string, string | null> = {
      ALLOW_NEGATIVE_STOCK_POS: 'false',
      POS_MAX_DISCOUNT_RATE: '10',
      ...(options?.configs || {}),
    };
    const shifts: any[] = (options?.shifts || []).map((s, idx) => ({
      id: s.id ?? idx + 1,
      shift_code: s.shift_code ?? `SHIFT-TEST-${idx + 1}`,
      register_code: s.register_code ?? 'QUAY-01',
      cashier_id: s.cashier_id ?? 1,
      cash_account_id: s.cash_account_id ?? 10,
      business_date: s.business_date ?? todayVN(),
      status: s.status ?? 'OPEN',
      opening_cash: s.opening_cash ?? 500000,
      cash_in_total: s.cash_in_total ?? 0,
      cash_out_total: s.cash_out_total ?? 0,
      opened_at: s.opened_at ?? new Date(),
      ...s,
    }));
    const savedOrders: any[] = [...(options?.existingOrders || [])];
    const savedItems: any[] = [];
    const savedTransactions: any[] = [];
    const lockEvents: string[] = [];

    const matchesWhere = (row: any, where: any): boolean => {
      if (!where || typeof where !== 'object') return true;
      return Object.entries(where).every(([k, v]) => {
        if (v && typeof v === 'object' && '_type' in v) return true;
        return row[k] === v;
      });
    };

    const mockShiftRepo: any = {
      findOne: jest.fn(async (opts: any) => {
        if (opts?.lock?.mode) {
          lockEvents.push(`pos_shifts:${opts.lock.mode}`);
        }
        const where = opts?.where;
        if (!where) return shifts[0] ?? null;
        return shifts.find((s) => matchesWhere(s, where)) ?? null;
      }),
      find: jest.fn(async (opts?: any) => {
        if (!opts?.where) return [...shifts];
        return shifts.filter((s) => matchesWhere(s, opts.where));
      }),
    };

    const mockOrderRepo: any = {
      findOne: jest.fn(async (opts: any) => {
        const where = opts?.where;
        if (Array.isArray(where)) {
          // Idempotency check by payment_note LIKE %[client_request_id:...]%
          const pattern: string | undefined =
            where?.[0]?.payment_note?._objectLiteralParameters?.clientRequestPattern;
          if (pattern) {
            const inner = pattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');
            return savedOrders.find((o) => String(o.payment_note || '').includes(inner)) ?? null;
          }
        }
        return null;
      }),
      find: jest.fn(async (opts: any) => {
        if (opts?.where?.pos_shift_id !== undefined) {
          return savedOrders.filter((o) => o.pos_shift_id === opts.where.pos_shift_id);
        }
        return [...savedOrders];
      }),
      create: jest.fn((o: any) => ({ id: savedOrders.length + 100, ...o })),
      save: jest.fn(async (o: any) => {
        const idx = savedOrders.findIndex((x) => x.id === o.id);
        const stored = { id: o.id || savedOrders.length + 100, ...o };
        if (idx >= 0) savedOrders[idx] = stored;
        else savedOrders.push(stored);
        return stored;
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };

    const mockItemRepo: any = {
      create: jest.fn((i: any) => ({ id: savedItems.length + 1, ...i })),
      save: jest.fn(async (items: any) => {
        const arr = Array.isArray(items) ? items : [items];
        savedItems.push(...arr);
        return items;
      }),
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };

    const mockTransRepo: any = {
      create: jest.fn((t: any) => ({ id: savedTransactions.length + 500, ...t })),
      save: jest.fn(async (t: any) => {
        const stored = { id: t.id || savedTransactions.length + 500, ...t };
        savedTransactions.push(stored);
        return stored;
      }),
      find: jest.fn(async (opts: any) => {
        if (opts?.where?.pos_shift_id !== undefined) {
          return savedTransactions.filter((t) => t.pos_shift_id === opts.where.pos_shift_id);
        }
        return [...savedTransactions];
      }),
    };

    const cashAccounts: Record<number, any> = {
      10: { id: 10, code: 'TM-Q1', name: 'Quỹ tiền mặt Quầy 01', type: 'CASH' },
      20: { id: 20, code: 'NH-VCB', name: 'Ngân hàng VCB', type: 'BANK' },
    };

    const mockCashAccountRepo: any = {
      findOne: jest.fn(async ({ where }: any) => cashAccounts[where?.id] ?? null),
      find: jest.fn(async () => Object.values(cashAccounts)),
    };

    const mockProductRepo: any = {
      findOne: jest.fn(async (opts: any) => {
        if (opts?.lock?.mode) {
          lockEvents.push(`products:${opts.lock.mode}`);
        }
        return {
          id: opts?.where?.id ?? 101,
          sku: `SKU-${opts?.where?.id ?? 101}`,
          name: 'Sản phẩm test',
          base_price: 50000,
          cost_price: 20000,
          approved_booking_stock: 0,
          product_type: 'STANDARD',
        };
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        setLock: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => {
          lockEvents.push('products:pessimistic_write');
          return [];
        }),
      })),
    };

    const mockManager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PosShift) return mockShiftRepo;
        if (entity === SalesOrder) return mockOrderRepo;
        if (entity === SalesOrderItem) return mockItemRepo;
        if (entity === Transaction || entity === 'Transaction') return mockTransRepo;
        if (entity === Product) return mockProductRepo;
        if (entity === Customer) return { findOne: jest.fn().mockResolvedValue(null) };
        if (entity === InventoryStock) return { findOne: jest.fn().mockResolvedValue({ quantity: 100 }) };
        if (entity === CashAccount || entity === 'CashAccount') return mockCashAccountRepo;
        if (entity === PosShiftCashMovement) return { find: jest.fn().mockResolvedValue([]) };
        if (entity === SalesReturn) return { find: jest.fn().mockResolvedValue([]) };
        if (entity === User) return { findOne: jest.fn().mockResolvedValue({ id: 1, username: 'cashier1', full_name: 'Thu ngân 1' }) };
        return { findOne: jest.fn(), save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
      }),
      query: jest.fn(),
    };

    const mockDataSource: any = {
      options: { type: 'postgres' },
      transaction: jest.fn(async (cb: any) => cb(mockManager)),
      getRepository: (entity: any) => mockManager.getRepository(entity),
    };

    const mockSystemService: any = {
      getValue: jest.fn(async (key: string) =>
        Object.prototype.hasOwnProperty.call(configs, key) ? configs[key] : null,
      ),
      logAction: jest.fn().mockResolvedValue({}),
    };

    const mockInventoryService: any = {
      assertWarehouseInTx: jest.fn(async () => {
        lockEvents.push('warehouse:pessimistic_write');
      }),
      lockStocksInOrder: jest.fn(async () => {
        lockEvents.push('inventory_stocks:pessimistic_write');
      }),
      adjustStock: jest.fn(async () => ({ id: 901 })),
      getStockQuantity: jest.fn().mockResolvedValue(100),
    };

    const mockProductsService: any = {
      findOne: jest.fn(async (id: number) => ({
        id,
        sku: `SKU-${id}`,
        name: `SP ${id}`,
        base_price: 50000,
        cost_price: 0,
        product_type: 'STANDARD',
      })),
      findOneBySku: jest.fn(),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };

    const mockFinanceService: any = {
      assertPeriodOpenForDate: jest.fn().mockResolvedValue(undefined),
      resolvePosAccountId: jest.fn(async (rawId?: number, method?: string) => {
        if (rawId) return rawId;
        return String(method || '').toUpperCase().includes('TRANSFER') ? 20 : 10;
      }),
    };

    const salesService = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }), save: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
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
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      mockDataSource,
      mockFinanceService,
      undefined,
      undefined,
      mockShiftRepo,
    );

    const posShiftsService = new PosShiftsService(
      mockShiftRepo,
      { find: jest.fn().mockResolvedValue([]) } as any,
      mockOrderRepo,
      { find: jest.fn().mockResolvedValue([]) } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, username: 'cashier1', full_name: 'Thu ngân 1' }) } as any,
      mockDataSource,
      mockFinanceService,
    );

    return {
      salesService,
      posShiftsService,
      mockShiftRepo,
      mockOrderRepo,
      mockTransRepo,
      savedOrders,
      savedTransactions,
      lockEvents,
    };
  }

  const baseDto = (overrides: Partial<PosCheckoutDto> = {}): PosCheckoutDto => ({
    client_request_id: 'REQ-SHIFT-BASE',
    items: [{ product_id: 101, sku: 'SKU-101', quantity: 2 }],
    payments: [{ method: 'CASH', amount: 100000 }],
    ...overrides,
  });

  describe('PosCheckoutDto validation', () => {
    it('accepts omitted or positive integer pos_shift_id and rejects non-positive/float', async () => {
      const validOmitted = plainToInstance(PosCheckoutDto, baseDto());
      expect(await validate(validOmitted)).toHaveLength(0);

      const validId = plainToInstance(PosCheckoutDto, baseDto({ pos_shift_id: 5 }));
      expect(await validate(validId)).toHaveLength(0);

      for (const badVal of [0, -2, 1.5]) {
        const invalid = plainToInstance(PosCheckoutDto, baseDto({ pos_shift_id: badVal }));
        const errs = await validate(invalid);
        expect(errs.some((e) => e.property === 'pos_shift_id')).toBe(true);
      }
    });
  });

  describe('POS_SHIFT_REQUIRED enabled (default when unset)', () => {
    it('blocks checkout when cashier has no OPEN shift', async () => {
      const { salesService, savedOrders, savedTransactions } = createHarness({
        shifts: [],
      });

      await expect(
        salesService.posCheckout(baseDto(), { id: 1, username: 'cashier1' }),
      ).rejects.toThrow(/Chưa mở ca thu ngân/i);
      expect(savedOrders).toHaveLength(0);
      expect(savedTransactions).toHaveLength(0);
    });

    it('blocks checkout when actor id is missing', async () => {
      const { salesService } = createHarness({
        shifts: [{ id: 7, cashier_id: 1, status: 'OPEN' }],
      });

      await expect(
        salesService.posCheckout(baseDto(), { username: 'cashier1' }),
      ).rejects.toThrow(/Chưa mở ca thu ngân/i);
    });

    it('blocks checkout when pos_shift_id belongs to another cashier', async () => {
      const { salesService } = createHarness({
        shifts: [
          { id: 11, cashier_id: 2, status: 'OPEN', register_code: 'QUAY-02' },
          { id: 12, cashier_id: 1, status: 'OPEN', register_code: 'QUAY-01' },
        ],
      });

      await expect(
        salesService.posCheckout(baseDto({ pos_shift_id: 11 }), { id: 1, username: 'cashier1' }),
      ).rejects.toThrow(/thuộc người khác/i);
    });

    it('blocks checkout when specified pos_shift_id is already CLOSED', async () => {
      const { salesService } = createHarness({
        shifts: [{ id: 15, cashier_id: 1, status: 'CLOSED' }],
      });

      await expect(
        salesService.posCheckout(baseDto({ pos_shift_id: 15 }), { id: 1, username: 'cashier1' }),
      ).rejects.toThrow(/đã đóng/i);
    });

    it('blocks old-day OPEN shift when POS_SHIFT_REQUIRE_SAME_DAY is enabled (default)', async () => {
      const { salesService } = createHarness({
        shifts: [{ id: 21, cashier_id: 1, status: 'OPEN', business_date: '2026-01-01' }],
      });

      await expect(
        salesService.posCheckout(baseDto(), { id: 1, username: 'cashier1' }),
      ).rejects.toThrow(/đóng ca cũ/i);
    });

    it('allows old-day OPEN shift when POS_SHIFT_REQUIRE_SAME_DAY is disabled', async () => {
      const { salesService, savedOrders, savedTransactions } = createHarness({
        configs: { [POS_SHIFT_REQUIRE_SAME_DAY_KEY]: 'false' },
        shifts: [{ id: 22, cashier_id: 1, status: 'OPEN', business_date: '2026-01-01' }],
      });

      const order = await salesService.posCheckout(baseDto(), { id: 1, username: 'cashier1' });
      expect(order.pos_shift_id).toBe(22);
      expect(savedOrders[0].pos_shift_id).toBe(22);
      expect(savedTransactions[0].pos_shift_id).toBe(22);
    });

    it('locks pos_shifts with pessimistic_write BEFORE Warehouse -> Product -> InventoryStock and attaches pos_shift_id', async () => {
      const { salesService, mockShiftRepo, savedOrders, savedTransactions, lockEvents } = createHarness({
        shifts: [{ id: 31, cashier_id: 1, status: 'OPEN', business_date: todayVN() }],
      });

      const order = await salesService.posCheckout(
        baseDto({ pos_shift_id: 31 }),
        { id: 1, username: 'cashier1' },
      );

      expect(mockShiftRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 31 },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(lockEvents).toEqual([
        'pos_shifts:pessimistic_write',
        'warehouse:pessimistic_write',
        'products:pessimistic_write',
        'inventory_stocks:pessimistic_write',
      ]);
      expect(order.pos_shift_id).toBe(31);
      expect(savedOrders[0].pos_shift_id).toBe(31);
      expect(savedTransactions[0].pos_shift_id).toBe(31);
    });
  });

  describe('POS_SHIFT_REQUIRED disabled', () => {
    it('behaves as before (allows without shift, pos_shift_id = null)', async () => {
      const { salesService, savedOrders, savedTransactions } = createHarness({
        configs: { [POS_SHIFT_REQUIRED_KEY]: 'false' },
        shifts: [],
      });

      const order = await salesService.posCheckout(baseDto(), { id: 1, username: 'cashier1' });
      expect(order.pos_shift_id).toBeNull();
      expect(savedOrders[0].pos_shift_id).toBeNull();
      expect(savedTransactions[0].pos_shift_id).toBeNull();
    });

    it('attaches OPEN shift id when cashier has an OPEN shift even if flag is off', async () => {
      const { salesService, savedOrders, savedTransactions } = createHarness({
        configs: { [POS_SHIFT_REQUIRED_KEY]: 'false' },
        shifts: [{ id: 41, cashier_id: 1, status: 'OPEN', business_date: '2026-01-01' }],
      });

      const order = await salesService.posCheckout(baseDto(), { id: 1, username: 'cashier1' });
      expect(order.pos_shift_id).toBe(41);
      expect(savedOrders[0].pos_shift_id).toBe(41);
      expect(savedTransactions[0].pos_shift_id).toBe(41);
    });
  });

  describe('Idempotency with client_request_id does not re-check shift', () => {
    it('returns the pending transfer on retry after closing without creating another receipt', async () => {
      const shifts: Partial<PosShift>[] = [
        { id: 51, cashier_id: 1, status: 'OPEN', business_date: todayVN() },
      ];
      const { salesService, mockShiftRepo, savedOrders, savedTransactions } = createHarness({ shifts });

      const dto = baseDto({
        client_request_id: 'SHIFT-IDEMP-01',
        payments: [{ method: 'TRANSFER', amount: 100000, cash_account_id: 20 }],
      });
      const first = await salesService.posCheckout(dto, { id: 1, username: 'cashier1' });
      expect(first.pos_shift_id).toBe(51);

      // Shift closes before retry arrives
      shifts[0].status = 'CLOSED';
      mockShiftRepo.findOne.mockClear();

      const retry = await salesService.posCheckout(dto, { id: 1, username: 'cashier1' });
      expect(retry.id).toBe(first.id);
      expect(retry.pos_shift_id).toBe(51);
      expect(retry).toMatchObject({ pending_transfer_amount: 100000, paid_amount: 0 });
      expect(savedTransactions.filter(t => t.type === 'INCOME')).toEqual([expect.objectContaining({
        status: 'DRAFT', payment_method: 'TRANSFER', cash_account_id: 20, pos_shift_id: 51,
      })]);
      expect(mockShiftRepo.findOne).not.toHaveBeenCalled();
      expect(savedOrders).toHaveLength(1);
    });

    it('returns existing DB order on repeat when in-memory cache is absent without checking shift', async () => {
      const { salesService, mockShiftRepo } = createHarness({
        shifts: [], // no open shift anymore
        existingOrders: [
          {
            id: 999,
            order_code: 'SO-2612-0999',
            payment_note: '[client_request_id:SHIFT-DB-RETRY-01] ',
            pos_shift_id: 52,
            items: [],
          },
        ],
      });

      const retry = await salesService.posCheckout(
        baseDto({ client_request_id: 'SHIFT-DB-RETRY-01' }),
        { id: 1, username: 'cashier1' },
      );
      expect(retry.id).toBe(999);
      expect(retry.pos_shift_id).toBe(52);
      expect(mockShiftRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('Alignment with PosShiftsService.getSummary', () => {
    it('counts orders, cash/transfer revenue and expected_cash accurately from posCheckout', async () => {
      const { salesService, posShiftsService } = createHarness({
        shifts: [
          {
            id: 61,
            cashier_id: 1,
            cash_account_id: 10,
            opening_cash: 300000,
            status: 'OPEN',
            business_date: todayVN(),
          },
        ],
      });

      // Order 1: 100,000 CASH (customer gives 150,000, change 50,000 -> recorded tx is 100,000)
      await salesService.posCheckout(
        {
          client_request_id: 'REQ-SHIFT-SUMMARY-1',
          items: [{ product_id: 101, sku: 'SKU-101', quantity: 2 }],
          payments: [{ method: 'CASH', amount: 150000 }],
        },
        { id: 1, username: 'cashier1' },
      );

      // Order 2: 50,000 split 20,000 CASH + 30,000 TRANSFER
      await salesService.posCheckout(
        {
          client_request_id: 'REQ-SHIFT-SUMMARY-2',
          items: [{ product_id: 102, sku: 'SKU-102', quantity: 1 }],
          payments: [
            { method: 'CASH', amount: 20000 },
            { method: 'TRANSFER', amount: 30000 },
          ],
        },
        { id: 1, username: 'cashier1' },
      );

      const summary = await posShiftsService.getSummary(61, { id: 1, username: 'cashier1' });
      expect(summary.orders_count).toBe(2);
      expect(summary.sales_total).toBe(150000);
      expect(summary.revenue_by_method).toEqual({
        cash: 120000,
        transfer: 0,
        pending_transfer: 30000,
        other: 0,
        total: 120000,
      });
      expect(summary.cash_sales_total).toBe(120000);
      expect(summary.expected_cash).toBe(420000); // 300,000 opening + 120,000 cash sales
    });
  });
});
