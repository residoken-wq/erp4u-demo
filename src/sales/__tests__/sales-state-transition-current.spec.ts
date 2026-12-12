import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrderStatus } from '../sales-order.entity';

describe('SalesService — Hành vi chuyển trạng thái hiện tại qua PUT / update (TEST-COV14)', () => {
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

  it('PUT đơn bán nhận status từ payload và chuyển SO_PENDING sang COMPLETED dù chưa giao hàng', async () => {
    const order = makeOrder({ status: SalesOrderStatus.SO_PENDING });
    mockOrderRepo.findOne.mockResolvedValue(order);

    const res = await service.update(1, { status: SalesOrderStatus.COMPLETED, user_id: 2, username: 'tester01' });

    expect(res.status).toBe(SalesOrderStatus.COMPLETED);
    expect(mockOrderRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: SalesOrderStatus.COMPLETED }));
  });

  it('POST completeOrder gọi update chuyển thẳng đơn từ QUOTATION sang COMPLETED', async () => {
    const order = makeOrder({ status: SalesOrderStatus.QUOTATION });
    mockOrderRepo.findOne.mockResolvedValue(order);

    const res = await service.completeOrder(1);

    expect(res.status).toBe(SalesOrderStatus.COMPLETED);
    expect(mockOrderRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: SalesOrderStatus.COMPLETED }));
  });

  it('PUT đơn bán cho phép lùi trạng thái từ COMPLETED về SO_PENDING', async () => {
    const order = makeOrder({ status: SalesOrderStatus.COMPLETED });
    mockOrderRepo.findOne.mockResolvedValue(order);

    const res = await service.update(1, { status: SalesOrderStatus.SO_PENDING });

    expect(res.status).toBe(SalesOrderStatus.SO_PENDING);
    expect(mockOrderRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: SalesOrderStatus.SO_PENDING }));
  });

  it('PUT đơn bán cho phép lùi trạng thái từ DELIVERED về QUOTATION', async () => {
    const order = makeOrder({ status: SalesOrderStatus.DELIVERED });
    mockOrderRepo.findOne.mockResolvedValue(order);

    const res = await service.update(1, { status: SalesOrderStatus.QUOTATION });

    expect(res.status).toBe(SalesOrderStatus.QUOTATION);
    expect(mockOrderRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: SalesOrderStatus.QUOTATION }));
  });

  it('PUT báo giá (updateQuote) cho phép mở lại đơn đã CANCELLED về QUOTATION', async () => {
    const order = makeOrder({ status: SalesOrderStatus.CANCELLED });
    mockOrderRepo.findOne.mockResolvedValue(order);

    const res = await service.updateQuote(1, { status: SalesOrderStatus.QUOTATION });

    expect(res.status).toBe(SalesOrderStatus.QUOTATION);
    expect(mockOrderRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: SalesOrderStatus.QUOTATION }));
  });

  it.each([SalesOrderStatus.PARTIAL_DELIVERY, SalesOrderStatus.DELIVERED])(
    'PUT đơn bán chặn đặt trực tiếp trạng thái giao hàng %s qua payload',
    async (blockedStatus) => {
      const order = makeOrder({ status: SalesOrderStatus.SO_PENDING });
      mockOrderRepo.findOne.mockResolvedValue(order);

      await expect(service.update(1, { status: blockedStatus })).rejects.toThrow(BadRequestException);
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
    },
  );

  it.skip('BUG: Không cho phép chuyển SO sang COMPLETED qua PUT/completeOrder khi đơn chưa ở DELIVERED', async () => {
    const order = makeOrder({ status: SalesOrderStatus.SO_PENDING });
    mockOrderRepo.findOne.mockResolvedValue(order);

    await expect(service.completeOrder(1)).rejects.toThrow(BadRequestException);
  });

  it.skip('BUG: Không cho phép lùi trạng thái SO từ COMPLETED, DELIVERED hoặc CANCELLED về trạng thái trước đó qua PUT', async () => {
    const order = makeOrder({ status: SalesOrderStatus.COMPLETED });
    mockOrderRepo.findOne.mockResolvedValue(order);

    await expect(service.update(1, { status: SalesOrderStatus.SO_PENDING })).rejects.toThrow(BadRequestException);
  });
});
