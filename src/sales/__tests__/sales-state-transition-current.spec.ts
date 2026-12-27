import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrderStatus } from '../sales-order.entity';

describe('SalesService order status', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockChecklistRepo: any;
  let mockChecklistItemRepo: any;
  let mockSystemService: any;
  let mockTransRepo: any;
  let mockNotificationsService: any;

  const makeOrder = (overrides: Partial<any> = {}) => ({
    id: 1,
    order_code: 'SO-TEST-01',
    status: SalesOrderStatus.SO_PENDING,
    customer_name: 'Khách hàng Test 01',
    vat_email: 'khachhang01@example.com',
    vat_rate: 0,
    shipping_fee: 0,
    discount_rate: 0,
    discount_amount: 0,
    total_amount: 1000000,
    items: [],
    assigned_to: null,
    ...overrides,
  });

  beforeEach(() => {
    let currentOrder: any = null;
    mockOrderRepo = {
      findOne: jest.fn(async () => currentOrder),
      save: jest.fn(async (o) => {
        currentOrder = { ...o };
        return currentOrder;
      }),
      update: jest.fn(async () => ({ affected: 1 })),
      create: jest.fn((o) => ({ ...o })),
      manager: {
        create: jest.fn((_, item) => ({ ...item })),
      },
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => currentOrder),
      })),
    };

    mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 10, order_id: 1, items: [] }),
      create: jest.fn((c) => ({ id: 10, ...c })),
      save: jest.fn(async (c) => ({ id: 10, ...c })),
    };

    mockChecklistItemRepo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((i) => ({ id: 100, ...i })),
      save: jest.fn(async (i) => i),
    };

    mockSystemService = {
      logAction: jest.fn(async () => ({})),
    };

    mockTransRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };

    mockNotificationsService = {
      create: jest.fn(async () => ({})),
    };

    service = new SalesService(
      mockOrderRepo,
      { delete: jest.fn(), create: jest.fn(), save: jest.fn() } as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue(null) } as any,
      { delete: jest.fn() } as any,
      mockChecklistRepo,
      mockChecklistItemRepo,
      mockSystemService,
      mockTransRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      {} as any,
      { findOneBySku: jest.fn() } as any,
      { adjustStock: jest.fn(), getAllStocks: jest.fn().mockResolvedValue([]) } as any,
      { convertToCustomer: jest.fn() } as any,
      mockNotificationsService,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      { removeDraftInvoice: jest.fn() } as any,
      {} as any,
    );
  });

  it.each([SalesOrderStatus.COMPLETED, SalesOrderStatus.CANCELLED, SalesOrderStatus.DELIVERED])(
    'rejects changing order status to %s in a general update',
    async status => {
      mockOrderRepo.findOne.mockResolvedValue(makeOrder());
      await expect(service.update(1, { status, note: 'Demo' })).rejects.toThrow(BadRequestException);
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
    },
  );

  it('rejects changing quotation status in a general update', async () => {
    mockOrderRepo.findOne.mockResolvedValue(makeOrder({ status: SalesOrderStatus.QUOTATION }));
    await expect(service.updateQuote(1, { status: SalesOrderStatus.SO_PENDING })).rejects.toThrow(BadRequestException);
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
  });

  it('requires the production sample approval action', async () => {
    mockOrderRepo.findOne.mockResolvedValue(makeOrder({ is_production_sample_approved: false }));
    await expect(service.update(1, { is_production_sample_approved: true })).rejects.toThrow(BadRequestException);
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
    await expect(service.setProductionSampleApproval(1, true))
      .resolves.toMatchObject({ is_production_sample_approved: true });
  });

  it('rejects completing an order before it is delivered', async () => {
    mockOrderRepo.findOne.mockResolvedValue(makeOrder());
    await expect(service.completeOrder(1)).rejects.toThrow(BadRequestException);
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
  });

  it('completes a delivered order through the completion action', async () => {
    mockOrderRepo.findOne.mockResolvedValue(makeOrder({ status: SalesOrderStatus.DELIVERED }));
    await expect(service.completeOrder(1)).resolves.toMatchObject({ status: SalesOrderStatus.COMPLETED });
  });

  it('starts production from SO_PENDING when the production sample is approved', async () => {
    mockOrderRepo.findOne.mockResolvedValue(
      makeOrder({ status: SalesOrderStatus.SO_PENDING, is_production_sample_approved: true }),
    );
    await expect(service.startOrderProduction(1)).resolves.toMatchObject({ status: SalesOrderStatus.IN_PRODUCTION });
  });

  it('rejects starting production from SO_PENDING without production sample approval', async () => {
    mockOrderRepo.findOne.mockResolvedValue(
      makeOrder({ status: SalesOrderStatus.SO_PENDING, is_production_sample_approved: false }),
    );
    await expect(service.startOrderProduction(1)).rejects.toThrow(BadRequestException);
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
  });

  it('allows sample approval, deposit marking, and production start from SO_CONFIRMED', async () => {
    mockOrderRepo.findOne.mockResolvedValue(
      makeOrder({ status: SalesOrderStatus.SO_CONFIRMED, is_production_sample_approved: false }),
    );
    await expect(service.setProductionSampleApproval(1, true))
      .resolves.toMatchObject({ status: SalesOrderStatus.SO_CONFIRMED, is_production_sample_approved: true });

    mockOrderRepo.findOne.mockResolvedValue(
      makeOrder({ status: SalesOrderStatus.SO_CONFIRMED, payment_status: 'PARTIAL_PAID' }),
    );
    await expect(service.markOrderDeposited(1))
      .resolves.toMatchObject({ status: SalesOrderStatus.DEPOSITED });

    mockOrderRepo.findOne.mockResolvedValue(
      makeOrder({ status: SalesOrderStatus.SO_CONFIRMED, is_production_sample_approved: true }),
    );
    await expect(service.startOrderProduction(1))
      .resolves.toMatchObject({ status: SalesOrderStatus.IN_PRODUCTION });
  });
});
