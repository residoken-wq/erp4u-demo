jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { ORDER_CODE_LOCK_NAMESPACE, POS_CHECKOUT_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';
import { Customer } from '../../customers/customer.entity';
import { Transaction } from '../../finance/transaction.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { SalesOrder } from '../sales-order.entity';
import { SalesService } from '../sales.service';

describe('SalesService.generateOrderCode concurrency lock & formatting (FIX-POS2)', () => {
  const createHarness = (dbType: string | undefined = 'postgres') => {
    const events: string[] = [];

    const makeQb = (sourceLabel: string, getOneImpl: () => Promise<any>) => ({
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn(async () => {
        events.push(`read:${sourceLabel}`);
        return getOneImpl();
      }),
    });

    let repoLastOrder: any = null;
    let txLastOrder: any = null;

    const mockOrderRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o: any) => ({ id: 1, ...o })),
      save: jest.fn(async (o: any) => {
        events.push('save:repoOrderRepo');
        return { id: 1, ...o };
      }),
      createQueryBuilder: jest.fn(() => makeQb('this.orderRepo', async () => repoLastOrder)),
      manager: {
        create: jest.fn((_entity: any, item: any) => ({ ...item })),
      },
    };

    const mockTxOrderRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o: any) => ({ id: 1, ...o })),
      save: jest.fn(async (o: any) => {
        events.push('save:txOrderRepo');
        return { id: 1, ...o };
      }),
      createQueryBuilder: jest.fn(() => makeQb('manager.orderRepo', async () => txLastOrder)),
    };

    const mockItemRepo: any = {
      create: jest.fn((i: any) => ({ id: 1, ...i })),
      save: jest.fn(async (i: any) => i),
    };
    const mockTransRepo: any = {
      create: jest.fn((t: any) => ({ id: 1, ...t })),
      save: jest.fn(async (t: any) => ({ id: 1, ...t })),
      find: jest.fn().mockResolvedValue([]),
    };
    const mockCustomerRepo: any = {
      findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01' }),
    };
    const mockStockRepo: any = {
      findOne: jest.fn().mockResolvedValue({ quantity: 100 }),
    };

    const mockManager: any = {
      query: jest.fn(async (_sql: string, params?: any[]) => {
        events.push(`lock:${params?.[0]}:${params?.[1]}`);
        return [];
      }),
      create: jest.fn((_entity: any, item: any) => ({ ...item })),
      getRepository: jest.fn((entity: any) => {
        if (entity === SalesOrder) return mockTxOrderRepo;
        if (entity === SalesOrderItem) return mockItemRepo;
        if (entity === Transaction) return mockTransRepo;
        if (entity === Customer) return mockCustomerRepo;
        if (entity === InventoryStock) return mockStockRepo;
        return {
          findOne: jest.fn().mockResolvedValue(null),
          create: jest.fn((x: any) => x),
          save: jest.fn(async (x: any) => x),
        };
      }),
    };

    const mockDataSource: any = dbType
      ? {
          options: { type: dbType },
          transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(mockManager)),
        }
      : undefined;

    const mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
      create: jest.fn((c: any) => ({ id: 1, ...c })),
      save: jest.fn(async (c: any) => ({ id: 1, ...c })),
    };
    const mockChecklistItemRepo = {
      create: jest.fn((i: any) => ({ id: 1, ...i })),
      save: jest.fn(async (i: any) => i),
      find: jest.fn().mockResolvedValue([]),
    };

    const service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      mockChecklistRepo as any,
      mockChecklistItemRepo as any,
      {
        getValue: jest.fn(async (k: string) =>
          k === 'POS_MAX_DISCOUNT_RATE' ? '10' : k === 'ALLOW_NEGATIVE_STOCK_POS' ? 'false' : k === 'POS_SHIFT_REQUIRED' ? 'false' : null,
        ),
        logAction: jest.fn().mockResolvedValue({}),
      } as any,
      mockTransRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      mockCustomerRepo,
      {
        findOne: jest.fn(async (id: number) => ({
          id,
          sku: `SKU-${id}`,
          name: `Sản phẩm ${id}`,
          base_price: 50000,
          product_type: 'STANDARD',
        })),
        findOneBySku: jest.fn(async (sku: string) => ({
          id: 101,
          sku,
          name: `Sản phẩm ${sku}`,
          base_price: 50000,
          product_type: 'STANDARD',
        })),
        getComboComponents: jest.fn().mockResolvedValue([]),
      } as any,
      {
        adjustStock: jest.fn().mockResolvedValue({ id: 1 }),
        getStockQuantity: jest.fn().mockResolvedValue(100),
      } as any,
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
    );

    return {
      service,
      events,
      mockManager,
      mockOrderRepo,
      mockTxOrderRepo,
      setRepoLastOrder: (v: any) => {
        repoLastOrder = v;
      },
      setTxLastOrder: (v: any) => {
        txLastOrder = v;
      },
    };
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it('acquires pg_advisory_xact_lock via manager.query before reading max code through manager', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T04:00:00Z'));
    const h = createHarness('postgres');
    h.setRepoLastOrder({ order_code: 'SO-2612-0099' });
    h.setTxLastOrder({ order_code: 'SO-2612-0007' });

    const code = await h.service.generateOrderCode('SO', h.mockManager);

    expect(code).toBe('SO-2612-0008');
    expect(h.mockManager.query).toHaveBeenCalledWith(
      "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
      [ORDER_CODE_LOCK_NAMESPACE, 'SO-2612-'],
    );
    expect(h.mockOrderRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(h.mockTxOrderRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
    expect(h.events).toEqual([
      `lock:${ORDER_CODE_LOCK_NAMESPACE}:SO-2612-`,
      'read:manager.orderRepo',
    ]);
  });

  it('keeps SO, QUOTE and SO_WEB formatting unchanged when reading via manager', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T04:00:00Z'));
    const h = createHarness('postgres');

    expect(await h.service.generateOrderCode('SO', h.mockManager)).toBe('SO-2612-0001');
    expect(await h.service.generateOrderCode('QUOTE', h.mockManager)).toBe('BG-2612-0001');
    expect(await h.service.generateOrderCode('SO_WEB', h.mockManager)).toBe('SO_Web_0001');

    h.setTxLastOrder({ order_code: 'BG-2612-0014' });
    expect(await h.service.generateOrderCode('QUOTE', h.mockManager)).toBe('BG-2612-0015');

    h.setTxLastOrder({ order_code: 'SO_Web_0042' });
    expect(await h.service.generateOrderCode('SO_WEB', h.mockManager)).toBe('SO_Web_0043');
  });

  it('falls back to this.orderRepo without calling manager.query when manager is omitted', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T04:00:00Z'));
    const h = createHarness('postgres');
    h.setRepoLastOrder({ order_code: 'SO-2612-0003' });

    const code = await h.service.generateOrderCode('SO');

    expect(code).toBe('SO-2612-0004');
    expect(h.mockManager.query).not.toHaveBeenCalled();
    expect(h.mockOrderRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
  });

  it('skips pg_advisory_xact_lock on sqlite while still reading max code through manager', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T04:00:00Z'));
    const h = createHarness('better-sqlite3');
    h.setTxLastOrder({ order_code: 'SO-2612-0005' });

    const code = await h.service.generateOrderCode('SO', h.mockManager);

    expect(code).toBe('SO-2612-0006');
    expect(h.mockManager.query).not.toHaveBeenCalled();
    expect(h.mockOrderRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(h.mockTxOrderRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
  });

  it('createOrder runs inside transaction and passes manager to generateOrderCode before saving', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T04:00:00Z'));
    const h = createHarness('postgres');
    h.setTxLastOrder({ order_code: 'SO-2612-0010' });

    const saved = await h.service.createOrder({
      customer_name: 'Khách hàng Demo 01',
      items: [{ sku: 'SKU-101', quantity: 2, unit_price: 50000 }],
    });

    expect(saved.order_code).toBe('SO-2612-0011');
    expect(h.mockOrderRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(h.events).toEqual([
      `lock:${ORDER_CODE_LOCK_NAMESPACE}:SO-2612-`,
      'read:manager.orderRepo',
      'save:txOrderRepo',
    ]);
  });

  it('posCheckout passes transaction manager to generateOrderCode and locks before reading max code', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-09T04:00:00Z'));
    const h = createHarness('postgres');
    h.setTxLastOrder({ order_code: 'SO-2612-0020' });

    const saved = await h.service.posCheckout(
      {
        customer_name: 'Khách hàng Demo 01',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: 'REQ-CODE-01',
      },
      { id: 1, username: 'cashier1' },
    );

    expect(saved.order_code).toBe('SO-2612-0021');
    expect(h.mockOrderRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(h.events).toEqual([
      `lock:${POS_CHECKOUT_LOCK_NAMESPACE}:REQ-CODE-01`,
      `lock:${ORDER_CODE_LOCK_NAMESPACE}:SO-2612-`,
      'read:manager.orderRepo',
      'save:txOrderRepo',
    ]);
  });
});
