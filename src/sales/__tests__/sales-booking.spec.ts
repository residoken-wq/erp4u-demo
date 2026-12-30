import { NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { BookingStatus } from '../sales-order-item.entity';

describe('SalesService.bookItems (TEST-COV3)', () => {
  function createHarness(overrides?: {
    order?: any;
    stocks?: any[];
    productsById?: Record<number, any>;
    comboComponents?: any[];
  }) {
    const order =
      overrides && 'order' in overrides
        ? overrides.order
        : {
            id: 1,
            order_code: 'SO-TEST-01',
            items: [],
          };

    const productsById = overrides?.productsById ?? {};
    const stocks = overrides?.stocks ?? [];

    const qbUpdate = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const txOrderRepo = {
      findOne: jest.fn(async () => order),
    };
    const txItemRepo = {
      save: jest.fn(async (item) => item),
    };
    const txProductRepo = {
      findOne: jest.fn(async ({ where }: any) => productsById[where.id] ?? null),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name;
        if (name === 'SalesOrder') return txOrderRepo;
        if (name === 'SalesOrderItem') return txItemRepo;
        if (name === 'Product') return txProductRepo;
        return {};
      }),
      createQueryBuilder: jest.fn(() => qbUpdate),
    };

    const dataSource: any = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };

    const inventoryService: any = {
      getProductStocks: jest.fn(async () => stocks),
      getAllStocks: jest.fn(async () => stocks),
    };

    const productsService: any = {
      findOneBySku: jest.fn(),
      getComboComponents: jest.fn(async () => overrides?.comboComponents ?? []),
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

    return {
      service,
      txOrderRepo,
      txItemRepo,
      qbUpdate,
      inventoryService,
      productsService,
    };
  }

  it.each(['CANCELLED', 'COMPLETED'])('rejects %s on the read after locking', async status => {
    const { service, txOrderRepo, txItemRepo } = createHarness({ order: { id: 1, status, items: [] } });
    txOrderRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'CONFIRMED' });
    await expect(service.bookItems(1, [])).rejects.toMatchObject({
      status: 400, message: 'Đơn hàng đã huỷ/hoàn thành, không thể giữ kho',
    });
    expect(txItemRepo.save).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when order does not exist', async () => {
    const { service } = createHarness({ order: null });
    await expect(service.bookItems(999, [{ itemId: 1, quantity: 2 }])).rejects.toThrow(NotFoundException);
  });

  it('books standard product clamping to remaining unbooked quantity and excludes KHO_MAU stock', async () => {
    const prod = { id: 10, sku: 'SP-BOOK-01', product_type: 'STANDARD', booking_stock: 2, approved_booking_stock: 3 };
    const orderItem = {
      id: 101,
      quantity: 10,
      booked_quantity: 4,
      booking_status: BookingStatus.NONE,
      booking_expires_at: null,
      product: prod,
    };

    // Real stock excluding KHO_MAU = 12; approved = 3 -> available = 9.
    // Remaining to book = 10 - 4 = 6. Requested = 99 -> clamped to 6.
    const { service, txItemRepo, qbUpdate } = createHarness({
      order: { id: 1, order_code: 'SO-01', items: [orderItem] },
      productsById: { 10: prod },
      stocks: [
        { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 12 },
        { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 40 },
      ],
    });

    const res = await service.bookItems(1, [{ itemId: 101, quantity: 99 }]);

    expect(res.success).toBe(true);
    expect(orderItem.booked_quantity).toBe(10);
    expect(orderItem.booking_status).toBe(BookingStatus.TEMPORARY);
    expect(orderItem.booking_expires_at).toBeInstanceOf(Date);
    expect(txItemRepo.save).toHaveBeenCalledWith(orderItem);
    expect(qbUpdate.where).toHaveBeenCalledWith('id = :id', { id: 10, quantity: 6 });
  });

  it('returns failure when available stock is less than requested quantity', async () => {
    const prod = { id: 11, sku: 'SP-LOW-01', product_type: 'STANDARD', booking_stock: 0, approved_booking_stock: 8 };
    const orderItem = {
      id: 102,
      quantity: 5,
      booked_quantity: 0,
      booking_status: BookingStatus.NONE,
      product: prod,
    };

    // Stock = 10, approved = 8 -> available = 2 < needed 5
    const { service, txItemRepo, qbUpdate } = createHarness({
      order: { id: 2, order_code: 'SO-02', items: [orderItem] },
      productsById: { 11: prod },
      stocks: [{ item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 10 }],
    });

    const res = await service.bookItems(2, []);

    expect(res.success).toBe(false);
    expect(res.errors).toHaveLength(1);
    expect(res.errors![0]).toContain('SP-LOW-01');
    expect(txItemRepo.save).not.toHaveBeenCalled();
    expect(qbUpdate.execute).not.toHaveBeenCalled();
  });

  it('ignores non-positive quantities and books valid items when partial errors occur', async () => {
    const prodOk = { id: 12, sku: 'SP-OK', product_type: 'STANDARD', booking_stock: 0, approved_booking_stock: 0 };
    const prodBad = { id: 13, sku: 'SP-EMPTY', product_type: 'STANDARD', booking_stock: 0, approved_booking_stock: 0 };

    const itemZero = { id: 201, quantity: 5, booked_quantity: 0, product: prodOk };
    const itemOk = { id: 202, quantity: 3, booked_quantity: 0, product: prodOk };
    const itemBad = { id: 203, quantity: 4, booked_quantity: 0, product: prodBad };

    const { service, txItemRepo } = createHarness({
      order: { id: 3, order_code: 'SO-03', items: [itemZero, itemOk, itemBad] },
      productsById: { 12: prodOk, 13: prodBad },
      stocks: [{ item_type: 'PRODUCT', item_id: 12, warehouse_code: 'KHO_TP', quantity: 5 }],
    });

    const res = await service.bookItems(3, [
      { itemId: 201, quantity: 0 },
      { itemId: 202, quantity: 3 },
      { itemId: 203, quantity: 4 },
    ]);

    expect(res.success).toBe(true);
    expect(res.errors).toHaveLength(1);
    expect(txItemRepo.save).toHaveBeenCalledTimes(1);
    expect(itemOk.booked_quantity).toBe(3);
  });

  it('books COMBO product across component stocks and fails cleanly if any component lacks stock', async () => {
    const child1 = { id: 51, sku: 'C-01', booking_stock: 0, approved_booking_stock: 0 };
    const child2 = { id: 52, sku: 'C-02', booking_stock: 0, approved_booking_stock: 2 };
    const combo = {
      id: 50,
      sku: 'COMBO-01',
      product_type: 'COMBO',
      components: [
        { child_product: child1, quantity: 2 },
        { child_product: child2, quantity: 3 },
      ],
    };
    const item = { id: 301, quantity: 2, booked_quantity: 0, product: combo };

    // Need: child1 = 4, child2 = 6.
    // child2 stock = 7, approved = 2 -> avail = 5 < 6 -> fail!
    const failHarness = createHarness({
      order: { id: 4, order_code: 'SO-04', items: [item] },
      productsById: { 51: child1, 52: child2 },
      stocks: [
        { item_type: 'PRODUCT', item_id: 51, warehouse_code: 'KHO_TP', quantity: 10 },
        { item_type: 'PRODUCT', item_id: 52, warehouse_code: 'KHO_TP', quantity: 7 },
      ],
    });
    const failRes = await failHarness.service.bookItems(4, [{ itemId: 301, quantity: 2 }]);
    expect(failRes.success).toBe(false);
    expect(failRes.errors![0]).toContain('C-02');
    expect(failHarness.qbUpdate.execute).not.toHaveBeenCalled();

    // Now give child2 stock = 8 -> avail = 6 >= 6 -> succeed and lock in ascending id order (51 then 52).
    const okHarness = createHarness({
      order: { id: 4, order_code: 'SO-04', items: [{ ...item }] },
      productsById: { 51: { ...child1 }, 52: { ...child2 } },
      stocks: [
        { item_type: 'PRODUCT', item_id: 51, warehouse_code: 'KHO_TP', quantity: 10 },
        { item_type: 'PRODUCT', item_id: 52, warehouse_code: 'KHO_TP', quantity: 8 },
      ],
    });
    const okRes = await okHarness.service.bookItems(4, [{ itemId: 301, quantity: 2 }]);
    expect(okRes.success).toBe(true);
    expect(okHarness.qbUpdate.where.mock.calls.map((c: any) => c[1])).toEqual([
      { id: 51, quantity: 4 },
      { id: 52, quantity: 6 },
    ]);
  });

  it('blocks second line of the same product in one request when cumulative quantity exceeds stock', async () => {
    const prod = { id: 14, sku: 'SP-SAME-REQ', product_type: 'STANDARD', booking_stock: 0, approved_booking_stock: 0 };
    const item1 = { id: 401, quantity: 3, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };
    const item2 = { id: 402, quantity: 3, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };

    const { service, txItemRepo, qbUpdate } = createHarness({
      order: { id: 5, order_code: 'SO-05', items: [item1, item2] },
      productsById: { 14: prod },
      stocks: [{ item_type: 'PRODUCT', item_id: 14, warehouse_code: 'KHO_TP', quantity: 5 }],
    });

    const res = await service.bookItems(5, [
      { itemId: 401, quantity: 3 },
      { itemId: 402, quantity: 3 },
    ]);

    expect(res.success).toBe(true);
    expect(res.errors).toHaveLength(1);
    expect(res.errors![0]).toContain('SP-SAME-REQ');
    expect(res.errors![0]).toContain('Avail: 2');
    expect(item1.booked_quantity).toBe(3);
    expect(item2.booked_quantity).toBe(0);
    expect(txItemRepo.save).toHaveBeenCalledTimes(1);
    expect(qbUpdate.execute).toHaveBeenCalledTimes(1);
    expect(qbUpdate.where).toHaveBeenCalledWith('id = :id', { id: 14, quantity: 3 });
  });

  it('reduces available stock by temporary bookings from other orders', async () => {
    const prod = { id: 15, sku: 'SP-TEMP-OTHER', product_type: 'STANDARD', booking_stock: 6, approved_booking_stock: 0 };
    const item = { id: 403, quantity: 5, booked_quantity: 0, booking_status: BookingStatus.NONE, product: prod };

    const { service, txItemRepo, qbUpdate } = createHarness({
      order: { id: 6, order_code: 'SO-06', items: [item] },
      productsById: { 15: prod },
      stocks: [{ item_type: 'PRODUCT', item_id: 15, warehouse_code: 'KHO_TP', quantity: 10 }],
    });

    const res = await service.bookItems(6, [{ itemId: 403, quantity: 5 }]);

    expect(res.success).toBe(false);
    expect(res.errors).toHaveLength(1);
    expect(res.errors![0]).toContain('Avail: 4');
    expect(item.booked_quantity).toBe(0);
    expect(txItemRepo.save).not.toHaveBeenCalled();
    expect(qbUpdate.execute).not.toHaveBeenCalled();
  });

  it('deducts combo component bookings across lines in the same request and checks component temporary bookings', async () => {
    const child1 = { id: 61, sku: 'C-SHARED', product_type: 'STANDARD', booking_stock: 1, approved_booking_stock: 0 };
    const child2 = { id: 62, sku: 'C-OTHER', product_type: 'STANDARD', booking_stock: 0, approved_booking_stock: 0 };
    const combo = {
      id: 60,
      sku: 'COMBO-SHARED',
      product_type: 'COMBO',
      components: [
        { child_product: child1, quantity: 2 },
        { child_product: child2, quantity: 1 },
      ],
    };
    const comboItem = { id: 501, quantity: 2, booked_quantity: 0, booking_status: BookingStatus.NONE, product: combo };
    const stdItem = { id: 502, quantity: 2, booked_quantity: 0, booking_status: BookingStatus.NONE, product: child1 };

    // child1 realStock = 6, existing temp booking = 1 -> avail = 5.
    // comboItem books 2 combos -> consumes 4 of child1 -> remaining avail for child1 = 1.
    // stdItem needs 2 of child1 -> blocked!
    const { service, txItemRepo, qbUpdate } = createHarness({
      order: { id: 7, order_code: 'SO-07', items: [comboItem, stdItem] },
      productsById: { 61: child1, 62: child2 },
      stocks: [
        { item_type: 'PRODUCT', item_id: 61, warehouse_code: 'KHO_TP', quantity: 6 },
        { item_type: 'PRODUCT', item_id: 62, warehouse_code: 'KHO_TP', quantity: 10 },
      ],
    });

    const res = await service.bookItems(7, [
      { itemId: 501, quantity: 2 },
      { itemId: 502, quantity: 2 },
    ]);

    expect(res.success).toBe(true);
    expect(res.errors).toHaveLength(1);
    expect(res.errors![0]).toContain('C-SHARED');
    expect(res.errors![0]).toContain('Avail: 1');
    expect(comboItem.booked_quantity).toBe(2);
    expect(stdItem.booked_quantity).toBe(0);
    expect(txItemRepo.save).toHaveBeenCalledTimes(1);
    expect(qbUpdate.execute).toHaveBeenCalledTimes(2);
  });
});
