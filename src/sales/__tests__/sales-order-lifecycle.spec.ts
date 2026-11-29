import { SalesService } from '../sales.service';
import { SalesOrderStatus, PaymentStatus } from '../sales-order.entity';
import { BookingStatus } from '../sales-order-item.entity';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('Sales Order Lifecycle & Booking Stock Tests (TASK SALES-R1)', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockProductsService: any;
  let mockInventoryService: any;
  let mockCustomersService: any;
  let mockTransRepo: any;
  let mockSystemService: any;

  beforeEach(() => {
    mockOrderRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (o) => o),
      delete: jest.fn(async () => ({ affected: 1 })),
      create: jest.fn((o) => ({ ...o })),
      manager: {
        create: jest.fn((_, item) => ({ ...item })),
      },
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };
    mockItemRepo = {
      delete: jest.fn(async () => ({ affected: 1 })),
      save: jest.fn(async (i) => i),
    };
    mockProductsService = {
      findOneBySku: jest.fn(),
      update: jest.fn(async (id, data) => data),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };
    mockInventoryService = {
      adjustStock: jest.fn(async () => ({})),
      getAllStocks: jest.fn().mockResolvedValue([]),
    };
    mockCustomersService = {
      convertToCustomer: jest.fn(async (id) => ({ id })),
    };
    mockTransRepo = {
      create: jest.fn((t) => ({ ...t })),
      save: jest.fn(async (t) => ({ id: 1, ...t })),
      find: jest.fn().mockResolvedValue([]),
    };
    mockSystemService = {
      logAction: jest.fn(async () => ({})),
    };

    const mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
      create: jest.fn((c) => ({ id: 1, ...c })),
      save: jest.fn(async (c) => ({ id: 1, ...c })),
      delete: jest.fn(),
    };
    const mockChecklistItemRepo = {
      create: jest.fn((i) => ({ id: 1, ...i })),
      save: jest.fn(async (i) => i),
      delete: jest.fn(),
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
      mockCustomersService,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
    );
  });

  describe('cancelOrder', () => {
    it('throws BadRequestException if order is COMPLETED or DELIVERED', async () => {
      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 10,
        status: SalesOrderStatus.COMPLETED,
        items: [],
      });

      await expect(service.cancelOrder(10, 'Hủy đơn')).rejects.toThrow(BadRequestException);

      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 11,
        status: SalesOrderStatus.DELIVERED,
        items: [],
      });

      await expect(service.cancelOrder(11, 'Hủy đơn')).rejects.toThrow(BadRequestException);
    });

    it('releases booked stock when cancelling an order with temporary or confirmed bookings', async () => {
      const mockProduct = { id: 101, sku: 'TEST-SKU-01', booking_stock: 5, approved_booking_stock: 5 };
      mockProductsService.findOneBySku.mockResolvedValue(mockProduct);

      const mockOrder = {
        id: 12,
        status: SalesOrderStatus.SO_PENDING,
        items: [
          {
            id: 1,
            sku: 'TEST-SKU-01',
            product: mockProduct,
            booked_quantity: 5,
            booking_status: BookingStatus.CONFIRMED,
          },
        ],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockOrder);

      const res = await service.cancelOrder(12, 'Khách đổi ý');
      expect(res.status).toBe(SalesOrderStatus.CANCELLED);
      expect(mockProductsService.update).toHaveBeenCalledWith(101, {
        booking_stock: 0,
        approved_booking_stock: 0,
      });
      expect(mockOrder.items[0].booking_status).toBe(BookingStatus.NONE);
      expect(mockOrder.items[0].booked_quantity).toBe(0);
    });
  });

  describe('convertQuoteToSo', () => {
    it('only allows converting from QUOTATION status', async () => {
      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 20,
        status: SalesOrderStatus.SO_PENDING,
        items: [],
      });

      await expect(service.convertQuoteToSo(20, true)).rejects.toThrow(BadRequestException);
    });

    it('converts customer from LEAD to CUSTOMER when quote is accepted', async () => {
      const mockQuote = {
        id: 21,
        status: SalesOrderStatus.QUOTATION,
        customer_id: 99,
        items: [],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockQuote);

      const res = await service.convertQuoteToSo(21, true);
      expect(res.status).toBe(SalesOrderStatus.SO_PENDING);
      expect(mockCustomersService.convertToCustomer).toHaveBeenCalledWith(99);
    });

    it('reverts booking stock when quote is rejected (accepted=false)', async () => {
      const mockProduct = { id: 102, sku: 'TEST-SKU-02', booking_stock: 3 };
      const mockQuote = {
        id: 22,
        status: SalesOrderStatus.QUOTATION,
        items: [
          {
            id: 2,
            sku: 'TEST-SKU-02',
            product: mockProduct,
            booked_quantity: 3,
            booking_status: BookingStatus.TEMPORARY,
          },
        ],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockQuote);

      const res = await service.convertQuoteToSo(22, false);
      expect(res.status).toBe(SalesOrderStatus.CANCELLED);
      expect(mockProductsService.update).toHaveBeenCalledWith(102, { booking_stock: 0 });
    });
  });

  describe('deleteQuote', () => {
    it('rejects deleting quote if status is not QUOTATION or CANCELLED', async () => {
      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 30,
        status: SalesOrderStatus.SO_PENDING,
        items: [],
      });

      await expect(service.deleteQuote(30)).rejects.toThrow(BadRequestException);
    });

    it('releases booked stock before deleting quote', async () => {
      const mockProduct = { id: 103, sku: 'TEST-SKU-03', booking_stock: 2 };
      const mockQuote = {
        id: 31,
        status: SalesOrderStatus.QUOTATION,
        items: [
          {
            id: 3,
            sku: 'TEST-SKU-03',
            product: mockProduct,
            booked_quantity: 2,
            booking_status: BookingStatus.TEMPORARY,
          },
        ],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockQuote);

      await service.deleteQuote(31);
      expect(mockProductsService.update).toHaveBeenCalledWith(103, { booking_stock: 0 });
      expect(mockItemRepo.delete).toHaveBeenCalled();
    });
  });

  describe('deleteOrder', () => {
    it('releases booked stock before deleting pending order', async () => {
      const mockProduct = { id: 104, sku: 'TEST-SKU-04', booking_stock: 4 };
      const mockOrder = {
        id: 40,
        order_code: 'SO-2611-0001',
        status: SalesOrderStatus.SO_PENDING,
        items: [
          {
            id: 4,
            sku: 'TEST-SKU-04',
            product: mockProduct,
            booked_quantity: 4,
            booking_status: BookingStatus.TEMPORARY,
          },
        ],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockOrder);

      await service.deleteOrder(40);
      expect(mockProductsService.update).toHaveBeenCalledWith(104, { booking_stock: 0 });
      expect(mockItemRepo.delete).toHaveBeenCalled();
    });
  });

  describe('POS Order creation', () => {
    it('creates completed POS order with paid transaction and inventory export', async () => {
      const mockProduct = { id: 201, sku: 'POS-ITEM-01', base_price: 50000 };
      mockProductsService.findOneBySku.mockResolvedValue(mockProduct);

      const res = await service.createOrder({
        order_source: 'POS',
        status: 'COMPLETED',
        customer_name: 'Khách lẻ Test 01',
        items: [{ sku: 'POS-ITEM-01', quantity: 2, unit_price: 50000 }],
        vat_rate: 0,
        shipping_fee: 0,
      });

      expect(res.status).toBe(SalesOrderStatus.COMPLETED);
      expect(res.payment_status).toBe(PaymentStatus.PAID);
      expect(res.paid_amount).toBe(100000);
      expect(mockTransRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'INCOME',
          status: 'COMPLETED',
          amount: 100000,
        }),
      );
      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        201,
        2,
        expect.any(String),
        expect.any(String),
        'KHO_TP',
        'POS',
      );
    });
  });
});
