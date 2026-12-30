import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrderStatus } from '../sales-order.entity';
import { BookingStatus } from '../sales-order-item.entity';

describe('SalesService.createDelivery stock & guard logic', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockDeliveryRepo: any;
  let mockInventoryService: any;
  let lockedOrderStatus: SalesOrderStatus;

  beforeEach(() => {
    lockedOrderStatus = SalesOrderStatus.PLANNED;
    mockOrderRepo = {
      findOne: jest.fn(),
    };
    mockDeliveryRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (d) => ({ id: 99, ...d })),
    };
    mockInventoryService = {
      getAllStocks: jest.fn().mockResolvedValue([]),
    };

    const mockManager = {
      getRepository: jest.fn((entity: any) => {
        if (entity?.name === 'SalesOrder') {
          return {
            findOne: jest.fn().mockResolvedValue({ id: 1, status: lockedOrderStatus }),
          };
        }
        return mockDeliveryRepo;
      }),
    };
    const mockDataSource = {
      transaction: jest.fn(async (cb) => cb(mockManager)),
    };

    service = new SalesService(
      mockOrderRepo,
      {} as any,
      {} as any,
      mockDeliveryRepo,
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
      { findOneBySku: jest.fn(), getComboComponents: jest.fn().mockResolvedValue([]) } as any,
      mockInventoryService,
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
      mockDataSource as any,
    );
  });

  it('throws NotFoundException when SalesOrder is missing', async () => {
    mockOrderRepo.findOne.mockResolvedValue(null);

    await expect(
      service.createDelivery(999, { code: 'PXK-01', status: 'PENDING_EXPORT', items: [] }),
    ).rejects.toThrow(NotFoundException);
  });

  it('excludes KHO_MAU and deducts approved_booking_stock when checking available stock', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [
        {
          sku: 'SKU-A',
          booking_status: BookingStatus.TEMPORARY,
          product: { id: 10, approved_booking_stock: 8 },
        },
      ],
    });
    // Real stock excluding KHO_MAU = 10, approved booking = 8 -> available = 2 (< 3 requested)
    mockInventoryService.getAllStocks.mockResolvedValue([
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 50 },
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 6 },
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_PHU', quantity: 4 },
    ]);

    await expect(
      service.createDelivery(1, {
        code: 'PXK-02',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-A', quantity: 3 }],
      }),
    ).rejects.toThrow(/TK khả dụng = 2.*cần 3/);
  });

  it('computes COMBO available stock bottleneck via Math.floor and rejects when insufficient', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [
        {
          sku: 'COMBO-A',
          booking_status: BookingStatus.NONE,
          product: {
            id: 20,
            product_type: 'COMBO',
            components: [
              { quantity: 2, child_product: { id: 21, approved_booking_stock: 2 } }, // avail 8/2 = 4
              { quantity: 3, child_product: { id: 22, approved_booking_stock: 1 } }, // avail 7/3 = 2
            ],
          },
        },
      ],
    });
    mockInventoryService.getAllStocks.mockResolvedValue([
      { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_TP', quantity: 10 },
      { item_type: 'PRODUCT', item_id: 22, warehouse_code: 'KHO_TP', quantity: 8 },
    ]);

    await expect(
      service.createDelivery(1, {
        code: 'PXK-COMBO',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'COMBO-A', quantity: 3 }],
      }),
    ).rejects.toThrow(/TK khả dụng = 2.*cần 3/);
  });

  it('allows DRAFT delivery without stock check and rounds quantities', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [{ sku: 'SKU-ZERO', booking_status: BookingStatus.NONE, product: null }],
    });
    mockInventoryService.getAllStocks.mockResolvedValue([]);

    const saved = await service.createDelivery(1, {
      code: 'PXK-DRAFT',
      status: 'DRAFT',
      items: [{ sku: 'SKU-ZERO', quantity: 4.6 }],
    });

    expect(saved).toMatchObject({
      code: 'PXK-DRAFT',
      status: 'DRAFT',
      items: [{ sku: 'SKU-ZERO', quantity: 5 }],
    });
  });

  it('allows PENDING_EXPORT when booking_status is CONFIRMED even with zero stock, and deduplicates existing code', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [{ sku: 'SKU-BOOKED', booking_status: BookingStatus.CONFIRMED, product: { id: 30 } }],
    });
    mockDeliveryRepo.findOne.mockResolvedValue({ id: 5, code: 'PXK-DUP' });

    const saved = await service.createDelivery(1, {
      code: 'PXK-DUP',
      status: 'PENDING_EXPORT',
      items: [{ sku: 'SKU-BOOKED', quantity: 2 }],
    });

    expect(saved.code).toMatch(/^PXK-DUP-\d+$/);
    expect(mockDeliveryRepo.save).toHaveBeenCalled();
  });

  it('rejects inside transaction if the locked order is CANCELLED', async () => {
    lockedOrderStatus = SalesOrderStatus.CANCELLED;
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [{ sku: 'SKU-1', booking_status: BookingStatus.CONFIRMED, product: { id: 31 } }],
    });

    await expect(
      service.createDelivery(1, {
        code: 'PXK-CANCEL',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-1', quantity: 1 }],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('chặn khi đơn có dòng CONFIRMED (5) + NONE (3) cùng SKU xin giao 8 nhưng tồn khả dụng không đủ cho phần chưa giữ', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [
        {
          id: 101,
          sku: 'SKU-DUP',
          quantity: 5,
          booked_quantity: 5,
          booking_status: BookingStatus.CONFIRMED,
          product: { id: 40, approved_booking_stock: 5 },
        },
        {
          id: 102,
          sku: 'SKU-DUP',
          quantity: 3,
          booked_quantity: 0,
          booking_status: BookingStatus.NONE,
          product: { id: 40, approved_booking_stock: 5 },
        },
      ],
    });
    // Thực tế 7, đã duyệt booking 5 -> khả dụng = 2 (< 3 chưa giữ)
    mockInventoryService.getAllStocks.mockResolvedValue([
      { item_type: 'PRODUCT', item_id: 40, warehouse_code: 'KHO_TP', quantity: 7 },
    ]);

    await expect(
      service.createDelivery(1, {
        code: 'PXK-DUP-MIX-FAIL',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-DUP', quantity: 8 }],
      }),
    ).rejects.toThrow(/SKU-DUP: TK khả dụng = 2.*cần 3/);
  });

  it('cho qua khi đơn có dòng CONFIRMED (5) + NONE (3) cùng SKU xin giao 8 và tồn khả dụng đủ cho phần chưa giữ', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [
        {
          id: 101,
          sku: 'SKU-DUP',
          quantity: 5,
          booked_quantity: 5,
          booking_status: BookingStatus.CONFIRMED,
          product: { id: 40, approved_booking_stock: 5 },
        },
        {
          id: 102,
          sku: 'SKU-DUP',
          quantity: 3,
          booked_quantity: 0,
          booking_status: BookingStatus.NONE,
          product: { id: 40, approved_booking_stock: 5 },
        },
      ],
    });
    // Thực tế 8, đã duyệt booking 5 -> khả dụng = 3 (= 3 chưa giữ)
    mockInventoryService.getAllStocks.mockResolvedValue([
      { item_type: 'PRODUCT', item_id: 40, warehouse_code: 'KHO_TP', quantity: 8 },
    ]);

    const saved = await service.createDelivery(1, {
      code: 'PXK-DUP-MIX-OK',
      status: 'PENDING_EXPORT',
      items: [{ sku: 'SKU-DUP', quantity: 8 }],
    });

    expect(saved.code).toBe('PXK-DUP-MIX-OK');
    expect(mockDeliveryRepo.save).toHaveBeenCalled();
  });

  it('gộp SL khi yêu cầu gửi 2 dòng cùng SKU (3+3): tồn 4 thì chặn, tồn 6 thì qua', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: 1,
      items: [
        {
          id: 201,
          sku: 'SKU-SPLIT',
          quantity: 3,
          booked_quantity: 0,
          booking_status: BookingStatus.NONE,
          product: { id: 41, approved_booking_stock: 0 },
        },
        {
          id: 202,
          sku: 'SKU-SPLIT',
          quantity: 3,
          booked_quantity: 0,
          booking_status: BookingStatus.NONE,
          product: { id: 41, approved_booking_stock: 0 },
        },
      ],
    });

    mockInventoryService.getAllStocks.mockResolvedValue([
      { item_type: 'PRODUCT', item_id: 41, warehouse_code: 'KHO_TP', quantity: 4 },
    ]);
    await expect(
      service.createDelivery(1, {
        code: 'PXK-SPLIT-FAIL',
        status: 'PENDING_EXPORT',
        items: [
          { sku: 'SKU-SPLIT', quantity: 3 },
          { sku: 'SKU-SPLIT', quantity: 3 },
        ],
      }),
    ).rejects.toThrow(/SKU-SPLIT: TK khả dụng = 4.*cần 6/);

    mockInventoryService.getAllStocks.mockResolvedValue([
      { item_type: 'PRODUCT', item_id: 41, warehouse_code: 'KHO_TP', quantity: 6 },
    ]);
    const saved = await service.createDelivery(1, {
      code: 'PXK-SPLIT-OK',
      status: 'PENDING_EXPORT',
      items: [
        { sku: 'SKU-SPLIT', quantity: 3 },
        { sku: 'SKU-SPLIT', quantity: 3 },
      ],
    });
    expect(saved.code).toBe('PXK-SPLIT-OK');
    expect(mockDeliveryRepo.save).toHaveBeenCalled();
  });
});
