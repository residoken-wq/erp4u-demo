jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { HttpStatus } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder } from '../sales-order.entity';
import { BookingStatus } from '../sales-order-item.entity';
import { Product } from '../../products/product.entity';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';

describe('SalesService online order stock check & atomic booking (38-07)', () => {
  function createHarness(opts?: {
    products?: Record<string, any>;
    stocks?: Array<{ item_type: string; item_id: number; warehouse_code: string; quantity: number }>;
    comboComponents?: Record<string, any[]>;
    serializeProductLocks?: boolean;
    requireStock?: boolean;
  }) {
    const productsBySku: Record<string, any> = opts?.products ?? {
      'SP-WEB-01': {
        id: 101,
        sku: 'SP-WEB-01',
        name: 'Áo Demo 01',
        product_type: 'STANDARD',
        base_price: 150000,
        website_price: 120000,
        booking_stock: 0,
        approved_booking_stock: 0,
        is_active: true,
      },
    };
    const productsById = new Map<number, any>(
      Object.values(productsBySku).filter((p) => p?.id).map((p) => [Number(p.id), p]),
    );
    const stocks = opts?.stocks ?? [
      { item_type: 'PRODUCT', item_id: 101, warehouse_code: 'KHO_TP', quantity: 10 },
    ];
    const savedOrders: any[] = [];
    const lockEvents: string[] = [];

    // Mô phỏng hàng đợi khoá dòng Product (FOR UPDATE) khi serializeProductLocks = true
    let lockQueue: Promise<void> = Promise.resolve();
    const withSerializedTx = async <T>(fn: (m: any) => Promise<T>): Promise<T> => {
      if (!opts?.serializeProductLocks) {
        return fn(makeTxManager());
      }
      let release!: () => void;
      const prev = lockQueue;
      lockQueue = new Promise<void>((res) => {
        release = res;
      });
      await prev;
      try {
        return await fn(makeTxManager());
      } finally {
        release();
      }
    };

    let nextOrderId = 1;
    const makeTxManager = () => {
      const txOrderRepo: any = {
        create: jest.fn((o: any) => ({ ...o })),
        save: jest.fn(async (o: any) => {
          const saved = { id: nextOrderId++, ...o };
          savedOrders.push(saved);
          return saved;
        }),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        })),
      };
      const txCustomerRepo: any = {
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', is_active: true }),
      };
      const txProductRepo: any = {
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (lock?.mode === 'pessimistic_write') {
            lockEvents.push(`lockProduct:${where?.id}`);
          }
          const found = productsById.get(Number(where?.id));
          return found ? { ...found } : null;
        }),
      };
      const txStockRepo: any = {
        find: jest.fn(async ({ where, lock }: any) => {
          if (lock?.mode === 'pessimistic_write') {
            lockEvents.push('lockInventoryStock');
          }
          const ids: number[] = where?.item_id?._value ?? [];
          return stocks.filter((s) => ids.includes(Number(s.item_id))).map((s) => ({ ...s }));
        }),
      };

      let pendingParams: { id?: number; quantity?: number } = {};
      const qbUpdate: any = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn((_cond: string, params: any) => {
          pendingParams = params || {};
          return qbUpdate;
        }),
        execute: jest.fn(async () => {
          const target = productsById.get(Number(pendingParams.id));
          if (target) {
            target.booking_stock = Number(target.booking_stock || 0) + Number(pendingParams.quantity || 0);
          }
          return { affected: 1 };
        }),
      };

      return {
        getRepository: jest.fn((entity: any) => {
          if (entity === SalesOrder || entity?.name === 'SalesOrder') return txOrderRepo;
          if (entity === Customer || entity?.name === 'Customer') return txCustomerRepo;
          if (entity === Product || entity?.name === 'Product') return txProductRepo;
          if (entity === InventoryStock || entity?.name === 'InventoryStock') return txStockRepo;
          return {};
        }),
        create: jest.fn((_e: any, data: any) => ({ ...data })),
        createQueryBuilder: jest.fn(() => qbUpdate),
      };
    };

    const dataSource: any = {
      transaction: jest.fn((cb: (m: any) => Promise<any>) => withSerializedTx(cb)),
    };

    const inventoryService: any = {
      getProductStocks: jest.fn(async (ids: number[], manager: any, options?: { lock?: boolean }) => {
        if (options?.lock) {
          lockEvents.push('getProductStocks:lock');
        }
        return manager.getRepository(InventoryStock).find({
          where: { item_type: 'PRODUCT', item_id: { _value: ids } },
          ...(options?.lock ? { lock: { mode: 'pessimistic_write' } } : {}),
        });
      }),
      getAllStocks: jest.fn(async () => stocks),
    };

    const productsService: any = {
      findOneBySku: jest.fn(async (sku: string) => productsBySku[sku] ?? null),
      getComboComponents: jest.fn(async (sku: string) => opts?.comboComponents?.[sku] ?? []),
      update: jest.fn(),
    };

    const orderRepoFallback: any = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { create: jest.fn((_e: any, data: any) => ({ ...data })) },
    };

    const service = new SalesService(
      orderRepoFallback,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }) } as any,
      { find: jest.fn().mockResolvedValue([]), create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) } as any,
      {
        logAction: jest.fn().mockResolvedValue({}),
        getValue: jest.fn(async (key: string) => (key === 'ONLINE_ORDER_REQUIRE_STOCK' ? (opts?.requireStock === false ? 'false' : 'true') : null)),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', is_active: true }) } as any,
      productsService,
      inventoryService,
      {} as any,
      { create: jest.fn().mockResolvedValue({}) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      dataSource,
    );

    return { service, productsById, savedOrders, lockEvents, inventoryService };
  }

  it('cho phép đặt đơn online khi đủ tồn khả dụng, khoá dòng tồn (FOR UPDATE) và giữ chỗ TEMPORARY 5 ngày', async () => {
    const h = createHarness({
      products: {
        'SP-WEB-01': {
          id: 101,
          sku: 'SP-WEB-01',
          name: 'Áo Demo 01',
          product_type: 'STANDARD',
          base_price: 150000,
          website_price: 120000,
          booking_stock: 2,
          approved_booking_stock: 0,
          is_active: true,
        },
      },
      stocks: [
        { item_type: 'PRODUCT', item_id: 101, warehouse_code: 'KHO_TP', quantity: 5 },
        { item_type: 'PRODUCT', item_id: 101, warehouse_code: 'KHO_MAU', quantity: 50 }, // KHO_MAU không tính khả dụng
      ],
    });

    const saved: any = await h.service.createOrder({
      customer_id: 1,
      order_source: 'WEBSITE',
      items: [{ sku: 'SP-WEB-01', quantity: 3 }],
    });

    expect(saved.id).toBe(1);
    expect(saved.items[0].booking_status).toBe(BookingStatus.TEMPORARY);
    expect(saved.items[0].booked_quantity).toBe(3);
    expect(saved.items[0].booking_expires_at).toBeInstanceOf(Date);
    expect(h.productsById.get(101).booking_stock).toBe(5);
    expect(h.lockEvents).toEqual(['lockProduct:101', 'getProductStocks:lock', 'lockInventoryStock']);
  });

  it('trả về 400 tiếng Việt nêu tên/mã sản phẩm thiếu khi tồn khả dụng không đủ và không lưu đơn hay giữ chỗ', async () => {
    const h = createHarness({
      products: {
        'SP-LOW-01': {
          id: 202,
          sku: 'SP-LOW-01',
          name: 'Quần Tây Demo',
          product_type: 'STANDARD',
          base_price: 250000,
          booking_stock: 4,
          approved_booking_stock: 0,
          is_active: true,
        },
      },
      stocks: [
        { item_type: 'PRODUCT', item_id: 202, warehouse_code: 'KHO_TP', quantity: 5 },
      ],
    });

    await expect(
      h.service.createOrder({
        customer_id: 1,
        order_source: 'WEBSITE',
        items: [{ sku: 'SP-LOW-01', quantity: 2 }],
      }),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: expect.stringContaining('Quần Tây Demo'),
    });

    expect(h.savedOrders).toHaveLength(0);
    expect(h.productsById.get(202).booking_stock).toBe(4);
  });

  it('cài đặt ONLINE_ORDER_REQUIRE_STOCK tắt (mặc định): đơn online thiếu tồn vẫn tạo được, không giữ chỗ', async () => {
    const h = createHarness({
      requireStock: false,
      products: {
        'SP-LOW-01': {
          id: 202,
          sku: 'SP-LOW-01',
          name: 'Quần Tây Demo',
          product_type: 'STANDARD',
          base_price: 250000,
          booking_stock: 4,
          approved_booking_stock: 0,
          is_active: true,
        },
      },
      stocks: [
        { item_type: 'PRODUCT', item_id: 202, warehouse_code: 'KHO_TP', quantity: 0 },
      ],
    });

    await h.service.createOrder({
      customer_id: 1,
      order_source: 'WEBSITE',
      items: [{ sku: 'SP-LOW-01', quantity: 2 }],
    });

    expect(h.savedOrders.length).toBeGreaterThan(0);
    expect(h.productsById.get(202).booking_stock).toBe(4);
  });

  it('hai đơn online đồng thời (mô phỏng khoá FOR UPDATE): đơn 1 giữ chỗ thành công, đơn 2 bị chặn 400 không vượt tồn', async () => {
    const h = createHarness({
      serializeProductLocks: true,
      products: {
        'SP-HOT-01': {
          id: 303,
          sku: 'SP-HOT-01',
          name: 'Áo Khoác Hot',
          product_type: 'STANDARD',
          base_price: 300000,
          booking_stock: 0,
          approved_booking_stock: 0,
          is_active: true,
        },
      },
      stocks: [
        { item_type: 'PRODUCT', item_id: 303, warehouse_code: 'KHO_TP', quantity: 5 },
      ],
    });

    const [r1, r2] = await Promise.allSettled([
      h.service.createOrder({
        customer_id: 1,
        order_source: 'WEBSITE',
        items: [{ sku: 'SP-HOT-01', quantity: 4 }],
      }),
      h.service.createOrder({
        customer_id: 1,
        order_source: 'WEBSITE',
        items: [{ sku: 'SP-HOT-01', quantity: 3 }],
      }),
    ]);

    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected');
    if (r2.status === 'rejected') {
      expect(r2.reason?.status).toBe(HttpStatus.BAD_REQUEST);
      expect(r2.reason?.message).toContain('SP-HOT-01');
    }
    expect(h.savedOrders).toHaveLength(1);
    expect(h.productsById.get(303).booking_stock).toBe(4);
  });

  it('bỏ qua kiểm tồn và giữ chỗ cho sản phẩm không quản lý tồn / đặt may (B2B_PORTAL_CUSTOM, MADE_TO_ORDER, SERVICE)', async () => {
    const h = createHarness({
      products: {
        'SP-MAYDO': {
          id: 404,
          sku: 'SP-MAYDO',
          name: 'Đồng phục đặt may theo số đo',
          product_type: 'MADE_TO_ORDER',
          base_price: 450000,
          booking_stock: 0,
          is_active: true,
        },
        'SP-SERVICE': {
          id: 405,
          sku: 'SP-SERVICE',
          name: 'Dịch vụ thêu logo',
          product_type: 'SERVICE',
          base_price: 50000,
          booking_stock: 0,
          is_active: true,
        },
      },
      stocks: [],
    });

    const customOrder: any = await h.service.createOrder({
      customer_id: 1,
      order_source: 'B2B_PORTAL_CUSTOM',
      is_quotation: true,
      items: [{ sku: 'CUSTOM-B2B', quantity: 50, unit_price: 200000 }],
    });
    const mtoOrder: any = await h.service.createOrder({
      customer_id: 1,
      order_source: 'WEBSITE',
      items: [
        { sku: 'SP-MAYDO', quantity: 20 },
        { sku: 'SP-SERVICE', quantity: 20 },
      ],
    });

    expect(customOrder.id).toBe(1);
    expect(mtoOrder.id).toBe(2);
    expect(mtoOrder.items[0].booking_status).not.toBe(BookingStatus.TEMPORARY);
    expect(mtoOrder.items[1].booking_status).not.toBe(BookingStatus.TEMPORARY);
    expect(h.inventoryService.getProductStocks).not.toHaveBeenCalled();
  });

  it('áp dụng kiểm tồn và giữ chỗ cho B2B_PORTAL / B2B_PORTAL_PROMO nhưng không áp dụng cho đơn ERP thủ công', async () => {
    const h = createHarness({
      products: {
        'SP-B2B-01': {
          id: 601,
          sku: 'SP-B2B-01',
          name: 'Áo B2B Demo',
          product_type: 'STANDARD',
          base_price: 100000,
          booking_stock: 0,
          approved_booking_stock: 0,
          is_active: true,
        },
      },
      stocks: [
        { item_type: 'PRODUCT', item_id: 601, warehouse_code: 'KHO_TP', quantity: 4 },
      ],
    });

    const portalOrder: any = await h.service.createOrder({
      customer_id: 1,
      order_source: 'B2B_PORTAL',
      is_quotation: true,
      items: [{ sku: 'SP-B2B-01', quantity: 3 }],
    });
    expect(portalOrder.items[0].booking_status).toBe(BookingStatus.TEMPORARY);
    expect(h.productsById.get(601).booking_stock).toBe(3);

    // Portal vượt tồn khả dụng (chỉ còn 1) -> 400
    await expect(
      h.service.createOrder({
        customer_id: 1,
        order_source: 'B2B_PORTAL_PROMO',
        is_quotation: true,
        items: [{ sku: 'SP-B2B-01', quantity: 2 }],
      }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

    // Đơn ERP thủ công không tự kiểm/giữ chỗ ở bước tạo (dùng bookItems riêng)
    const erpOrder: any = await h.service.createOrder({
      customer_id: 1,
      order_source: 'ERP',
      items: [{ sku: 'SP-B2B-01', quantity: 10, unit_price: 100000 }],
    });
    expect(erpOrder.items[0].booking_status).not.toBe(BookingStatus.TEMPORARY);
    expect(h.productsById.get(601).booking_stock).toBe(3);
  });

  it('kiểm tồn và giữ chỗ thành phần cho COMBO khi đặt online', async () => {
    const child = {
      id: 501,
      sku: 'CHILD-01',
      name: 'Áo lẻ thành phần',
      product_type: 'STANDARD',
      booking_stock: 1,
      approved_booking_stock: 0,
      is_active: true,
    };
    const h = createHarness({
      products: {
        'COMBO-WEB': {
          id: 500,
          sku: 'COMBO-WEB',
          name: 'Bộ Combo Demo',
          product_type: 'COMBO',
          base_price: 500000,
          is_active: true,
        },
        'CHILD-01': child,
      },
      comboComponents: {
        'COMBO-WEB': [{ child_product: child, quantity: 2 }],
      },
      stocks: [
        { item_type: 'PRODUCT', item_id: 501, warehouse_code: 'KHO_TP', quantity: 5 },
      ],
    });

    // Cần 2 combo * 2 = 4 áo; khả dụng = 5 - 1 = 4 -> đủ
    const okOrder: any = await h.service.createOrder({
      customer_id: 1,
      order_source: 'WEBSITE',
      items: [{ sku: 'COMBO-WEB', quantity: 2 }],
    });
    expect(okOrder.items[0].booking_status).toBe(BookingStatus.TEMPORARY);
    expect(h.productsById.get(501).booking_stock).toBe(5);

    // Đặt thêm 1 combo nữa -> thiếu
    await expect(
      h.service.createOrder({
        customer_id: 1,
        order_source: 'WEBSITE',
        items: [{ sku: 'COMBO-WEB', quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: expect.stringContaining('CHILD-01'),
    });
  });
});
