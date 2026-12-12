jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { BookingStatus } from '../sales-order-item.entity';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Product } from '../../products/product.entity';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Transaction } from '../../finance/transaction.entity';

describe('TEST-COV11: Hành vi giữ chỗ (bookItems) và kiểm khả dụng POS hiện tại', () => {
  describe('SalesService.bookItems', () => {
    function createBookHarness(state: {
      orders: any[];
      products: Record<number, any>;
      stocks: any[];
    }) {
      let pendingInc: { id: number; quantity: number } | null = null;
      const qbUpdate = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn((_cond: string, params: { id: number; quantity: number }) => {
          pendingInc = params;
          return qbUpdate;
        }),
        execute: jest.fn(async () => {
          if (pendingInc && state.products[pendingInc.id]) {
            state.products[pendingInc.id].booking_stock =
              Number(state.products[pendingInc.id].booking_stock || 0) + Number(pendingInc.quantity || 0);
          }
          pendingInc = null;
          return { affected: 1 };
        }),
      };

      const txOrderRepo = {
        findOne: jest.fn(async ({ where }: any) => state.orders.find((o) => Number(o.id) === Number(where.id)) ?? null),
      };
      const txItemRepo = {
        save: jest.fn(async (item: any) => item),
      };
      const txProductRepo = {
        findOne: jest.fn(async ({ where }: any) => {
          const found = state.products[Number(where.id)];
          return found ? { ...found } : null;
        }),
      };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === SalesOrder || entity?.name === 'SalesOrder') return txOrderRepo;
          if (entity === SalesOrderItem || entity?.name === 'SalesOrderItem') return txItemRepo;
          if (entity === Product || entity?.name === 'Product') return txProductRepo;
          return {};
        }),
        createQueryBuilder: jest.fn(() => qbUpdate),
      };

      const dataSource: any = {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      };

      const inventoryService: any = {
        getProductStocks: jest.fn(async (ids: number[]) =>
          state.stocks.filter((s) => ids.includes(Number(s.item_id))),
        ),
        getAllStocks: jest.fn(async () => state.stocks),
      };

      const productsService: any = {
        getComboComponents: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      };

      const service = new SalesService(
        txOrderRepo as any,
        {} as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        { findOne: jest.fn(), create: jest.fn(), save: jest.fn() } as any,
        { create: jest.fn(), save: jest.fn(), find: jest.fn().mockResolvedValue([]) } as any,
        { logAction: jest.fn() } as any,
        { create: jest.fn(), save: jest.fn(), find: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue(null) } as any,
        {} as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        {} as any,
        {} as any,
        productsService,
        inventoryService,
        { convertToCustomer: jest.fn() } as any,
        { create: jest.fn() } as any,
        { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        undefined,
        dataSource,
      );

      return { service, state };
    }

    it('cho phép 2 SO cùng giữ tạm 5 sản phẩm trên tổng tồn 5 vì chỉ trừ approved_booking_stock, không trừ booking_stock tạm', async () => {
      const prod = {
        id: 10,
        sku: 'SP-BOOK-DUP',
        product_type: 'STANDARD',
        booking_stock: 0,
        approved_booking_stock: 0,
      };
      const item1 = { id: 101, quantity: 5, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };
      const item2 = { id: 102, quantity: 5, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };

      const { service, state } = createBookHarness({
        orders: [
          { id: 1, order_code: 'SO-TEST-01', items: [item1] },
          { id: 2, order_code: 'SO-TEST-02', items: [item2] },
        ],
        products: { 10: prod },
        stocks: [{ item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 5 }],
      });

      const res1 = await service.bookItems(1, [{ itemId: 101, quantity: 5 }]);
      const res2 = await service.bookItems(2, [{ itemId: 102, quantity: 5 }]);

      expect(res1.success).toBe(true);
      expect(res2.success).toBe(true);
      expect(item1.booking_status).toBe(BookingStatus.TEMPORARY);
      expect(item2.booking_status).toBe(BookingStatus.TEMPORARY);
      expect(state.products[10].booking_stock).toBe(10);
    });

    it('tính tồn khả dụng từ tổng mọi kho khác KHO_MAU nên vẫn cho giữ tạm dù KHO_TP bằng 0', async () => {
      const prod = {
        id: 11,
        sku: 'SP-BOOK-WH',
        product_type: 'STANDARD',
        booking_stock: 0,
        approved_booking_stock: 0,
      };
      const item = { id: 103, quantity: 5, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };

      const { service } = createBookHarness({
        orders: [{ id: 3, order_code: 'SO-TEST-03', items: [item] }],
        products: { 11: prod },
        stocks: [
          { item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 0 },
          { item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_PHU', quantity: 5 },
        ],
      });

      const res = await service.bookItems(3, [{ itemId: 103, quantity: 5 }]);

      expect(res.success).toBe(true);
      expect(item.booked_quantity).toBe(5);
      expect(item.booking_status).toBe(BookingStatus.TEMPORARY);
    });

    it.skip('BUG: bookItems phải trừ cả lượng giữ tạm còn hạn (hoặc kiểm theo kho giao) để hai SO không giữ tạm vượt tổng tồn', async () => {
      const prod = {
        id: 10,
        sku: 'SP-BOOK-DUP',
        product_type: 'STANDARD',
        booking_stock: 0,
        approved_booking_stock: 0,
      };
      const item1 = { id: 101, quantity: 5, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };
      const item2 = { id: 102, quantity: 5, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };

      const { service } = createBookHarness({
        orders: [
          { id: 1, order_code: 'SO-TEST-01', items: [item1] },
          { id: 2, order_code: 'SO-TEST-02', items: [item2] },
        ],
        products: { 10: prod },
        stocks: [{ item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 5 }],
      });

      await service.bookItems(1, [{ itemId: 101, quantity: 5 }]);
      const res2 = await service.bookItems(2, [{ itemId: 102, quantity: 5 }]);
      expect(res2.success).toBe(false);
    });
  });

  describe('SalesService.posCheckout — cờ ALLOW_NEGATIVE_STOCK_POS', () => {
    function createPosHarness(opts: {
      allowNegativeFlag: string;
      physicalQty: number;
      approvedBooking?: number;
      activeTempBookings?: any[];
    }) {
      const product = {
        id: 201,
        sku: 'SP-POS-01',
        name: 'Sản phẩm Test POS 01',
        base_price: 50000,
        cost_price: 20000,
        product_type: 'STANDARD',
        approved_booking_stock: opts.approvedBooking ?? 0,
      };

      const orderRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((o: any) => ({ id: 1, ...o })),
        save: jest.fn(async (o: any) => ({ id: 1, ...o })),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        })),
      };

      const itemRepo = {
        create: jest.fn((i: any) => ({ id: 501, ...i })),
        save: jest.fn(async (items: any) => items),
        find: jest.fn().mockResolvedValue(opts.activeTempBookings ?? []),
      };

      const transRepo = {
        create: jest.fn((t: any) => ({ id: 1, ...t })),
        save: jest.fn(async (t: any) => ({ id: 1, ...t })),
        find: jest.fn().mockResolvedValue([]),
      };

      const productRepo = {
        findOne: jest.fn().mockResolvedValue(product),
      };

      const customerRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Test 01' }),
      };

      const stockRepo = {
        findOne: jest.fn().mockResolvedValue({ quantity: opts.physicalQty }),
      };

      const repos = new Map<any, any>([
        [SalesOrder, orderRepo],
        [SalesOrderItem, itemRepo],
        [Transaction, transRepo],
        [Product, productRepo],
        [Customer, customerRepo],
        [InventoryStock, stockRepo],
      ]);

      const manager = {
        getRepository: jest.fn((entity: any) => repos.get(entity) ?? { findOne: jest.fn(), create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) }),
        query: jest.fn(),
      };

      const dataSource: any = {
        options: { type: 'better-sqlite3' },
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      };

      const inventoryService: any = {
        getStockQuantity: jest.fn().mockResolvedValue(opts.physicalQty),
        adjustStock: jest.fn(async () => ({ id: 901 })),
        assertWarehouseInTx: jest.fn(),
        lockStocksInOrder: jest.fn(),
      };

      const productsService: any = {
        findOne: jest.fn().mockResolvedValue(product),
        findOneBySku: jest.fn().mockResolvedValue(product),
        getComboComponents: jest.fn().mockResolvedValue([]),
      };

      const systemService: any = {
        getValue: jest.fn(async (key: string) => {
          if (key === 'POS_SHIFT_REQUIRED') return 'false';
          if (key === 'ALLOW_NEGATIVE_STOCK_POS') return opts.allowNegativeFlag;
          if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
          return null;
        }),
        logAction: jest.fn(),
      };

      const service = new SalesService(
        orderRepo as any,
        itemRepo as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        { findOne: jest.fn(), create: jest.fn(), save: jest.fn() } as any,
        { create: jest.fn(), save: jest.fn(), find: jest.fn().mockResolvedValue([]) } as any,
        systemService,
        transRepo as any,
        {} as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        {} as any,
        customerRepo as any,
        productsService,
        inventoryService,
        { convertToCustomer: jest.fn() } as any,
        { create: jest.fn() } as any,
        { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        { hasAny: jest.fn().mockResolvedValue(false) } as any,
        dataSource,
      );

      return { service, inventoryService };
    }

    it('POS chặn khi tồn khả dụng thiếu và cờ ALLOW_NEGATIVE_STOCK_POS tắt', async () => {
      const { service, inventoryService } = createPosHarness({
        allowNegativeFlag: 'false',
        physicalQty: 5,
        approvedBooking: 3,
      });

      // Khả dụng = 5 - 3 = 2, cần 3 -> bị chặn
      await expect(
        service.posCheckout({
          customer_name: 'Khách hàng Test 01',
          items: [{ product_id: 201, sku: 'SP-POS-01', quantity: 3 }],
          payments: [{ method: 'CASH', amount: 150000 }],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('POS cho phép checkout khi tồn khả dụng đúng bằng lượng cần và cờ ALLOW_NEGATIVE_STOCK_POS tắt', async () => {
      const futureDate = new Date(Date.now() + 86400_000);
      const { service, inventoryService } = createPosHarness({
        allowNegativeFlag: 'false',
        physicalQty: 6,
        approvedBooking: 2,
        activeTempBookings: [
          {
            id: 1,
            product_id: 201,
            booking_status: BookingStatus.TEMPORARY,
            booked_quantity: 1,
            booking_expires_at: futureDate,
            order: { id: 99, status: SalesOrderStatus.SO_PENDING },
          },
        ],
      });

      // Khả dụng = 6 - 2 - 1 = 3, cần đúng 3 -> thành công
      const order = await service.posCheckout({
        customer_name: 'Khách hàng Test 01',
        items: [{ product_id: 201, sku: 'SP-POS-01', quantity: 3 }],
        payments: [{ method: 'CASH', amount: 150000 }],
      });

      expect(order.status).toBe(SalesOrderStatus.COMPLETED);
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        201,
        3,
        'POS-CHECKOUT',
        'Bán lẻ POS',
        'KHO_TP',
        'POS',
        expect.anything(),
      );
    });

    it('POS bỏ qua kiểm tra khả dụng khi cờ ALLOW_NEGATIVE_STOCK_POS = true, cho phép trừ tồn dù tồn 0 hoặc có booking đã duyệt', async () => {
      const { service, inventoryService } = createPosHarness({
        allowNegativeFlag: 'true',
        physicalQty: 2,
        approvedBooking: 2,
      });

      const order = await service.posCheckout({
        customer_name: 'Khách hàng Test 01',
        items: [{ product_id: 201, sku: 'SP-POS-01', quantity: 5 }],
        payments: [{ method: 'CASH', amount: 250000 }],
      });

      expect(order.status).toBe(SalesOrderStatus.COMPLETED);
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        201,
        5,
        'POS-CHECKOUT',
        'Bán lẻ POS',
        'KHO_TP',
        'POS',
        expect.anything(),
      );
    });

    it.skip('BUG: khi bật ALLOW_NEGATIVE_STOCK_POS vẫn không được tiêu vào phần tồn đã giữ chỗ (approved/temporary) của SO khác', async () => {
      const { service } = createPosHarness({
        allowNegativeFlag: 'true',
        physicalQty: 2,
        approvedBooking: 2,
      });

      await expect(
        service.posCheckout({
          customer_name: 'Khách hàng Test 01',
          items: [{ product_id: 201, sku: 'SP-POS-01', quantity: 1 }],
          payments: [{ method: 'CASH', amount: 50000 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
