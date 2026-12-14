import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrderStatus } from '../sales-order.entity';
import { BookingStatus } from '../sales-order-item.entity';

describe('Sales Delivery State Guards (STATE-FIX-A S1)', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockDeliveryRepo: any;
  let mockProductsService: any;
  let mockInventoryService: any;

  beforeEach(() => {
    mockOrderRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (o) => o),
    };
    mockItemRepo = {
      save: jest.fn(async (i) => i),
    };
    mockDeliveryRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (d) => d),
      delete: jest.fn(async () => ({ affected: 1 })),
      manager: {
        getRepository: () => mockDeliveryRepo,
        transaction: async callback => callback(mockDeliveryRepo.manager),
        save: jest.fn(async (_entity, item) => item),
        delete: jest.fn(async () => ({ affected: 1 })),
        update: jest.fn(async () => ({ affected: 1 })),
        createQueryBuilder: jest.fn(() => ({
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn(),
        })),
      },
    };
    mockProductsService = {
      findOneBySku: jest.fn(),
      update: jest.fn(async (id, data) => ({ id, ...data })),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };
    mockInventoryService = {
      adjustStock: jest.fn(async () => ({})),
      getAllStocks: jest.fn().mockResolvedValue([]),
    };

    service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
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
      mockProductsService,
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
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      undefined,
      undefined,
      undefined,
      { getSalesReversalBalance: jest.fn().mockResolvedValue({ can_cancel_after_reversal: true, blocking_reasons: [] }) } as any,
    );
  });

  it.each(['SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED'])('rejects creating a delivery as %s', async status => {
    await expect(service.createDelivery(1, { status })).rejects.toThrow(BadRequestException);
    expect(mockOrderRepo.findOne).not.toHaveBeenCalled();
  });

  it.each(['SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED', 'DRAFT'])(
    'rejects changing a pending export to %s through Sales',
    async status => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 10, status: 'PENDING_EXPORT', sales_order: { status: SalesOrderStatus.PLANNED },
      });

      await expect(service.updateDelivery(10, { status })).rejects.toThrow(BadRequestException);
      expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
    },
  );

  describe('deleteDelivery', () => {
    it('only releases remaining bookings when deleting a cancelled SO delivery', async () => {
      const product = { id: 101, sku: 'SKU-01', product_type: 'STANDARD', approved_booking_stock: 10 };
      const soItem = { id: 11, sku: 'SKU-01', booked_quantity: 2, booking_status: BookingStatus.CONFIRMED };
      mockProductsService.findOneBySku.mockResolvedValue(product);
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 1,
        code: 'DO-001',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-01', quantity: 4 }],
        sales_order: {
          id: 50,
          status: SalesOrderStatus.CANCELLED,
          items: [soItem],
          pfos: [{ id: 9 }],
        },
      });

      const res = await service.deleteDelivery(1);

      expect(res.success).toBe(true);
      const builder = mockDeliveryRepo.manager.createQueryBuilder.mock.results[0].value;
      expect(builder.where).toHaveBeenCalledWith('id = :id', { id: 101, quantity: 2 });
      expect(builder.set).toHaveBeenCalledWith(expect.objectContaining({ approved_booking_stock: expect.any(Function) }));
      expect(soItem.booked_quantity).toBe(0);
      expect(soItem.booking_status).toBe(BookingStatus.NONE);
      expect(mockDeliveryRepo.manager.delete).toHaveBeenCalledWith('SalesDeliveryItem', { delivery: { id: 1 } });
      expect(mockDeliveryRepo.delete).toHaveBeenCalledWith(1);
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('does not touch shared stock when cancellation already cleared the booking', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 1, status: 'PENDING_EXPORT', items: [{ sku: 'SKU-01', quantity: 4 }],
        sales_order: {
          status: SalesOrderStatus.CANCELLED,
          items: [{ sku: 'SKU-01', booked_quantity: 0, booking_status: BookingStatus.NONE }],
        },
      });
      await expect(service.deleteDelivery(1)).resolves.toMatchObject({ success: true });
      expect(mockDeliveryRepo.manager.createQueryBuilder).not.toHaveBeenCalled();
      expect(mockProductsService.findOneBySku).not.toHaveBeenCalled();
    });

    it('allows deleting DRAFT delivery when SO is CANCELLED without touching inventory', async () => {
      const soItem = { id: 12, sku: 'SKU-02', booked_quantity: 0, booking_status: BookingStatus.NONE };
      mockProductsService.findOneBySku.mockResolvedValue({ id: 102, sku: 'SKU-02', product_type: 'STANDARD', approved_booking_stock: 0 });
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 2,
        code: 'DO-002',
        status: 'DRAFT',
        items: [{ sku: 'SKU-02', quantity: 2 }],
        sales_order: {
          id: 51,
          status: SalesOrderStatus.CANCELLED,
          items: [soItem],
          pfos: [],
        },
      });

      const res = await service.deleteDelivery(2);

      expect(res.success).toBe(true);
      expect(mockProductsService.update).not.toHaveBeenCalled();
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(mockDeliveryRepo.delete).toHaveBeenCalledWith(2);
    });

    it.each([
      ['SHIPPED', SalesOrderStatus.DELIVERED],
      ['COMPLETED', SalesOrderStatus.DELIVERED],
      ['SHIPPED', SalesOrderStatus.COMPLETED],
      ['COMPLETED', SalesOrderStatus.COMPLETED],
      ['SHIPPED', SalesOrderStatus.PARTIAL_DELIVERY],
      ['SHIPPED', SalesOrderStatus.CANCELLED],
    ])('blocks deleting %s delivery when SO is %s with return-note error before any stock write', async (deliveryStatus, orderStatus) => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 3,
        code: 'DO-003',
        status: deliveryStatus,
        items: [{ sku: 'SKU-03', quantity: 5 }],
        sales_order: {
          id: 52,
          status: orderStatus,
          items: [{ id: 13, sku: 'SKU-03', booked_quantity: 5, booking_status: BookingStatus.CONFIRMED }],
          pfos: [],
        },
      });

      await expect(service.deleteDelivery(3)).rejects.toThrow('Phiếu đã xuất kho — lập phiếu trả hàng');
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(mockProductsService.update).not.toHaveBeenCalled();
      expect(mockDeliveryRepo.manager.save).not.toHaveBeenCalled();
      expect(mockDeliveryRepo.delete).not.toHaveBeenCalled();
    });

    it('blocks deleting PENDING_EXPORT delivery when SO is COMPLETED', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 4,
        code: 'DO-004',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-04', quantity: 2 }],
        sales_order: {
          id: 53,
          status: SalesOrderStatus.COMPLETED,
          items: [],
          pfos: [],
        },
      });

      await expect(service.deleteDelivery(4)).rejects.toThrow(BadRequestException);
      expect(mockProductsService.update).not.toHaveBeenCalled();
      expect(mockDeliveryRepo.delete).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when delivery does not exist', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue(null);
      await expect(service.deleteDelivery(999)).rejects.toThrow(NotFoundException);
    });

    it('locks and decrements affected products in ascending ID order when deleting PENDING_EXPORT delivery (N-03)', async () => {
      const events: string[] = [];
      const prodRepo = {
        findOne: jest.fn(async ({ where: { id } }) => {
          events.push(`lock:${id}`);
          return { id };
        }),
      };
      const orderRepo = { findOne: jest.fn().mockResolvedValue({ id: 55 }) };
      const deliveryObj = {
        id: 5,
        code: 'DO-005',
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-20', quantity: 2 }, { sku: 'SKU-10', quantity: 3 }],
        sales_order: {
          id: 55,
          status: SalesOrderStatus.PLANNED,
          items: [
            { id: 21, sku: 'SKU-20', booked_quantity: 2, booking_status: BookingStatus.CONFIRMED, product: { id: 20, product_type: 'STANDARD' } },
            { id: 22, sku: 'SKU-10', booked_quantity: 3, booking_status: BookingStatus.TEMPORARY, product: { id: 10, product_type: 'STANDARD' } },
          ],
          pfos: [],
        },
      };
      const deliveriesRepo = {
        findOne: jest.fn(async () => deliveryObj),
        delete: jest.fn(async () => ({ affected: 1 })),
      };
      const txManager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = typeof entity === 'function' ? entity.name : entity;
          if (name === 'Product') return prodRepo;
          if (name === 'SalesOrder') return orderRepo;
          return deliveriesRepo;
        }),
        save: jest.fn(async (_e, x) => x),
        delete: jest.fn(),
        update: jest.fn(),
        createQueryBuilder: jest.fn(() => {
          let targetId: number;
          const qb: any = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn().mockReturnThis(),
            where: jest.fn((_sql, params) => {
              targetId = params.id;
              return qb;
            }),
            execute: jest.fn(async () => {
              events.push(`dec:${targetId}`);
            }),
          };
          return qb;
        }),
      };
      mockDeliveryRepo.manager = { transaction: async (cb: any) => cb(txManager) };

      await service.deleteDelivery(5);

      expect(events).toEqual(['lock:10', 'lock:20', 'dec:10', 'dec:20']);
    });
  });

  describe('updateDelivery', () => {
    it('requires the approval action for a draft delivery', async () => {
      const delivery = {
        id: 10, status: 'DRAFT', items: [],
        sales_order: { id: 1, status: SalesOrderStatus.SO_PENDING },
      };
      mockDeliveryRepo.findOne.mockResolvedValue(delivery);

      await expect(service.updateDelivery(10, { status: 'PENDING_EXPORT' })).rejects.toThrow(BadRequestException);
      expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
      await expect(service.approveDelivery(10)).resolves.toMatchObject({ status: 'PENDING_EXPORT' });
      await expect(service.approveDelivery(10)).rejects.toThrow(BadRequestException);
      expect(mockDeliveryRepo.save).toHaveBeenCalledTimes(1);
    });

    it.each([
      [SalesOrderStatus.CANCELLED],
      [SalesOrderStatus.COMPLETED],
      [SalesOrderStatus.QUOTATION],
    ])('blocks updating delivery when SO status is %s', async (orderStatus) => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 10,
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-01', quantity: 2 }],
        sales_order: { id: 60, status: orderStatus },
      });

      await expect(service.updateDelivery(10, { note: 'Updated' })).rejects.toThrow(BadRequestException);
      expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
      expect(mockDeliveryRepo.manager.delete).not.toHaveBeenCalled();
    });

    it('blocks changing items or status on an already SHIPPED delivery while allowing note/attachment updates', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 11,
        status: 'SHIPPED',
        delivery_date: new Date('2026-12-01'),
        items: [{ sku: 'SKU-01', quantity: 5 }],
        sales_order: { id: 61, status: SalesOrderStatus.PARTIAL_DELIVERY },
      });

      await expect(service.updateDelivery(11, { status: 'PENDING_EXPORT' })).rejects.toThrow(BadRequestException);
      await expect(
        service.updateDelivery(11, { items: [{ sku: 'SKU-01', quantity: 10 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(mockDeliveryRepo.save).not.toHaveBeenCalled();

      const updated = await service.updateDelivery(11, {
        note: 'Đã ký nhận',
        attachments: ['/uploads/pod.jpg'],
        status: 'SHIPPED',
        items: [{ sku: 'SKU-01', quantity: 5 }],
      });
      expect(updated.note).toBe('Đã ký nhận');
      expect(updated.attachments).toEqual(['/uploads/pod.jpg']);
      expect(mockDeliveryRepo.manager.delete).not.toHaveBeenCalled();
      expect(mockDeliveryRepo.save).toHaveBeenCalled();
    });

    it('blocks modifying items when SO is DELIVERED', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 12,
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SKU-01', quantity: 3 }],
        sales_order: { id: 62, status: SalesOrderStatus.DELIVERED },
      });

      await expect(
        service.updateDelivery(12, { items: [{ sku: 'SKU-01', quantity: 4 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
    });

    it('allows editing items while a delivery is still draft and SO is planned', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue({
        id: 13,
        status: 'DRAFT',
        items: [{ sku: 'SKU-01', quantity: 3 }],
        sales_order: { id: 63, status: SalesOrderStatus.PLANNED },
      });

      const saved = await service.updateDelivery(13, {
        note: 'Xuất đợt 1',
        items: [{ sku: 'SKU-01', quantity: 4 }],
      });

      expect(saved.status).toBe('DRAFT');
      expect(saved.note).toBe('Xuất đợt 1');
      expect(mockDeliveryRepo.manager.delete).toHaveBeenCalledWith('SalesDeliveryItem', { delivery: { id: 13 } });
      expect(mockDeliveryRepo.save).toHaveBeenCalled();
    });
  });

  describe('internal flows remain unaffected', () => {
    it('cancelOrder still releases order bookings and marks order CANCELLED', async () => {
      mockDeliveryRepo.findOne.mockResolvedValue(null);
      const product = { id: 201, sku: 'SKU-INT', product_type: 'STANDARD', booking_stock: 5, approved_booking_stock: 5 };
      const item = { id: 21, sku: 'SKU-INT', booked_quantity: 5, booking_status: BookingStatus.CONFIRMED, product };
      mockOrderRepo.findOne.mockResolvedValue({
        id: 70,
        status: SalesOrderStatus.PLANNED,
        items: [item],
      });

      const saved = await service.cancelOrder(70, 'Khách hủy');

      expect(saved.status).toBe(SalesOrderStatus.CANCELLED);
      expect(mockProductsService.update).toHaveBeenCalledWith(201, { booking_stock: 0, approved_booking_stock: 0 });
      expect(item.booking_status).toBe(BookingStatus.NONE);
    });
  });
});
