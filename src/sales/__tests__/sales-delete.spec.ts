jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { BookingStatus, SalesOrderItem } from '../sales-order-item.entity';
import { SalesChecklist } from '../sales-checklist.entity';
import { SalesChecklistItem } from '../sales-checklist-item.entity';
import { SalesComment } from '../sales-comment.entity';

describe('SalesService deleteOrder & deleteQuote (TEST-COV10)', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockCommentRepo: any;
  let mockChecklistRepo: any;
  let mockChecklistItemRepo: any;
  let mockSystemService: any;
  let mockVersionRepo: any;
  let mockProductsService: any;
  let mockVoucherRepo: any;
  let mockProductRepo: any;
  let bookingUpdate: any;
  let manager: any;

  beforeEach(() => {
    mockOrderRepo = {
      findOne: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        query: jest.fn().mockResolvedValue([]),
      },
    };
    mockItemRepo = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn(async (item) => item),
    };
    mockCommentRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockChecklistItemRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockSystemService = {
      logAction: jest.fn().mockResolvedValue({}),
    };
    mockVersionRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockProductsService = {
      findOneBySku: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };
    mockVoucherRepo = { find: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue(null) };
    mockProductRepo = { findOne: jest.fn().mockResolvedValue({ id: 60 }) };
    bookingUpdate = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const repositories = new Map<string, any>([
      [SalesOrder.name, mockOrderRepo],
      [SalesOrderItem.name, mockItemRepo],
      [SalesChecklist.name, mockChecklistRepo],
      [SalesChecklistItem.name, mockChecklistItemRepo],
      [SalesComment.name, mockCommentRepo],
      ['Transaction', mockVoucherRepo],
      ['Product', mockProductRepo],
    ]);
    manager = {
      getRepository: jest.fn(entity => repositories.get(typeof entity === 'string' ? entity : entity.name)),
      createQueryBuilder: jest.fn(() => bookingUpdate),
      query: mockOrderRepo.manager.query,
      transaction: jest.fn(async callback => callback(manager)),
    };
    mockOrderRepo.manager.transaction = manager.transaction;

    service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      mockCommentRepo,
      mockChecklistRepo,
      mockChecklistItemRepo,
      mockSystemService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      mockVersionRepo,
      {} as any,
      {} as any,
      mockProductsService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  describe('deleteQuote', () => {
    it('ném NotFoundException khi không tìm thấy báo giá', async () => {
      mockOrderRepo.findOne.mockResolvedValue(null);

      await expect(service.deleteQuote(999)).rejects.toThrow(NotFoundException);
      expect(mockOrderRepo.delete).not.toHaveBeenCalled();
    });

    it.each([
      SalesOrderStatus.SO_PENDING,
      SalesOrderStatus.SAMPLE_APPROVED,
      SalesOrderStatus.DEPOSITED,
      SalesOrderStatus.IN_PRODUCTION,
      SalesOrderStatus.PLANNED,
      SalesOrderStatus.PARTIAL_DELIVERY,
      SalesOrderStatus.DELIVERED,
      SalesOrderStatus.COMPLETED,
    ])('chặn xóa báo giá khi trạng thái là %s', async (status) => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 10,
        order_code: 'BG-TEST-01',
        status,
        items: [],
      });

      await expect(service.deleteQuote(10)).rejects.toThrow(BadRequestException);
      expect(mockItemRepo.delete).not.toHaveBeenCalled();
      expect(mockOrderRepo.delete).not.toHaveBeenCalled();
    });

    it.each([SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED])(
      'cho phép xóa báo giá ở trạng thái %s, giải phóng giữ chỗ và xóa dữ liệu liên quan',
      async (status) => {
        const product = {
          id: 50,
          sku: 'SKU-TEST-01',
          product_type: 'SINGLE',
          booking_stock: 5,
          approved_booking_stock: 0,
        };
        mockOrderRepo.findOne.mockResolvedValue({
          id: 11,
          order_code: 'BG-TEST-02',
          status,
          items: [
            {
              id: 101,
              sku: 'SKU-TEST-01',
              product,
              booked_quantity: 2,
              booking_status: BookingStatus.TEMPORARY,
            },
          ],
        });
        mockChecklistRepo.findOne.mockResolvedValue({ id: 77, order_id: 11 });

        const res = await service.deleteQuote(11, false);

        expect(res).toEqual({ affected: 1 });
        expect(mockProductsService.update).toHaveBeenCalledWith(50, { booking_stock: 3 });
        expect(mockItemRepo.delete).toHaveBeenCalledWith({ order: { id: 11 } });
        expect(mockChecklistItemRepo.delete).toHaveBeenCalledWith({ checklist: { id: 77 } });
        expect(mockChecklistRepo.delete).toHaveBeenCalledWith(77);
        expect(mockCommentRepo.delete).toHaveBeenCalledWith({ order: { id: 11 } });
        expect(mockVersionRepo.delete).toHaveBeenCalledWith({ order: { id: 11 } });
        expect(mockOrderRepo.manager.query).not.toHaveBeenCalled();
        expect(mockSystemService.logAction).toHaveBeenCalledWith(
          'SALES',
          'DELETE_QUOTE',
          'Deleted Quote BG-TEST-02',
          null,
          null,
          'BG-TEST-02',
        );
        expect(mockOrderRepo.delete).toHaveBeenCalledWith(11);
      },
    );

    it('khi cascade = true chạy các câu lệnh dọn dự án/công việc/phiếu giao/MXH và nuốt lỗi nếu truy vấn phụ lỗi', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 12,
        order_code: 'BG-TEST-03',
        status: SalesOrderStatus.QUOTATION,
        items: [],
      });
      mockOrderRepo.manager.query.mockRejectedValueOnce(new Error('DB link error'));

      await expect(service.deleteQuote(12, true)).resolves.toEqual({ affected: 1 });
      expect(mockOrderRepo.manager.query).toHaveBeenCalledTimes(4);
      expect(mockOrderRepo.delete).toHaveBeenCalledWith(12);
    });

    it('chuyển lỗi DB khi xóa báo giá sang BadRequestException', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 13,
        order_code: 'BG-TEST-04',
        status: SalesOrderStatus.QUOTATION,
        items: [],
      });
      mockOrderRepo.delete.mockRejectedValue(new Error('FK constraint'));

      await expect(service.deleteQuote(13)).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteOrder', () => {
    it('ném NotFoundException khi không tìm thấy đơn hàng', async () => {
      mockOrderRepo.findOne.mockResolvedValue(null);

      await expect(service.deleteOrder(999)).rejects.toThrow(NotFoundException);
      expect(mockOrderRepo.delete).not.toHaveBeenCalled();
    });

    it.each([
      SalesOrderStatus.QUOTATION,
      SalesOrderStatus.SAMPLE_APPROVED,
      SalesOrderStatus.DEPOSITED,
      SalesOrderStatus.IN_PRODUCTION,
      SalesOrderStatus.PLANNED,
      SalesOrderStatus.PARTIAL_DELIVERY,
      SalesOrderStatus.DELIVERED,
      SalesOrderStatus.COMPLETED,
      SalesOrderStatus.CANCELLED,
    ])('chặn xóa đơn hàng khi trạng thái là %s (chỉ cho phép SO_PENDING hoặc SO_CONFIRMED)', async (status) => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 20,
        order_code: 'SO-TEST-01',
        status,
        items: [],
      });

      await expect(service.deleteOrder(20)).rejects.toThrow(BadRequestException);
      expect(mockItemRepo.delete).not.toHaveBeenCalled();
      expect(mockOrderRepo.delete).not.toHaveBeenCalled();
    });

    it('giữ khóa đơn và hàng giữ chỗ đến khi transaction xóa đơn và ghi audit hoàn tất', async () => {
      const product = {
        id: 60,
        sku: 'SKU-TEST-02',
        product_type: 'SINGLE',
        booking_stock: 10,
        approved_booking_stock: 4,
      };
      mockOrderRepo.findOne.mockResolvedValue({
        id: 21,
        order_code: 'SO-TEST-02',
        status: SalesOrderStatus.SO_PENDING,
      });
      mockItemRepo.find.mockResolvedValue([{
        id: 201,
        sku: 'SKU-TEST-02',
        product,
        booked_quantity: 4,
        booking_status: BookingStatus.CONFIRMED,
      }]);
      mockChecklistRepo.findOne.mockResolvedValue({ id: 88, order_id: 21 });

      const res = await service.deleteOrder(21, false);

      expect(res).toEqual({ affected: 1 });
      expect(manager.transaction).toHaveBeenCalledTimes(1);
      expect(mockOrderRepo.findOne).toHaveBeenCalledWith({ where: { id: 21 }, lock: { mode: 'pessimistic_write' } });
      expect(mockItemRepo.find).toHaveBeenCalledWith({ where: { order_id: 21 }, relations: ['product'] });
      expect(mockProductRepo.findOne).toHaveBeenCalledWith({ where: { id: 60 }, lock: { mode: 'pessimistic_write' } });
      expect(bookingUpdate.set).toHaveBeenCalledWith({
        booking_stock: expect.any(Function),
        approved_booking_stock: expect.any(Function),
      });
      expect(bookingUpdate.where).toHaveBeenCalledWith('id = :id', { id: 60, quantity: 4 });
      expect(mockOrderRepo.findOne.mock.invocationCallOrder[0]).toBeLessThan(mockProductRepo.findOne.mock.invocationCallOrder[0]);
      expect(bookingUpdate.execute.mock.invocationCallOrder[0]).toBeLessThan(mockOrderRepo.delete.mock.invocationCallOrder[0]);
      expect(mockProductsService.update).not.toHaveBeenCalled();
      expect(mockItemRepo.delete).toHaveBeenCalledWith({ order: { id: 21 } });
      expect(mockChecklistItemRepo.delete).toHaveBeenCalledWith({ checklist: { id: 88 } });
      expect(mockChecklistRepo.delete).toHaveBeenCalledWith(88);
      expect(mockCommentRepo.delete).toHaveBeenCalledWith({ order: { id: 21 } });
      expect(mockSystemService.logAction).toHaveBeenCalledWith(
        'SALES',
        'DELETE_ORDER',
        'Deleted Order SO-TEST-02',
        null,
        null,
        'SO-TEST-02',
        undefined,
        undefined,
        undefined,
        manager,
      );
      expect(mockOrderRepo.delete).toHaveBeenCalledWith(21);
    });

    it.each(['INCOME', 'EXPENSE'])('chặn xóa trước khi thay đổi giữ chỗ nếu có chứng từ %s đã hoàn tất', async type => {
      mockOrderRepo.findOne.mockResolvedValue({ id: 21, order_code: 'SO-TEST-02', status: SalesOrderStatus.SO_PENDING });
      mockVoucherRepo.findOne.mockResolvedValue({ id: 501, type, status: 'COMPLETED' });

      await expect(service.deleteOrder(21)).rejects.toThrow('đã có phiếu thu hoặc phiếu chi có hiệu lực');
      const [query] = mockVoucherRepo.findOne.mock.calls[0];
      expect(query.where[0]).toMatchObject({ status: 'COMPLETED', reference_code: 'SO-TEST-02' });
      expect(query.where[0].type.value).toEqual(['INCOME', 'EXPENSE']);
      expect(query.where[1].allocations.objectLiteralParameters).toEqual({ orderCodes: ['SO-TEST-02'] });
      expect(mockItemRepo.find).not.toHaveBeenCalled();
      expect(mockOrderRepo.delete).not.toHaveBeenCalled();
    });

    it('chạy dọn liên kết qua savepoint khi cascade và tiếp tục nếu một câu lệnh phụ lỗi', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 22,
        order_code: 'SO-TEST-03',
        status: SalesOrderStatus.SO_PENDING,
        items: [],
      });
      mockOrderRepo.manager.query.mockRejectedValueOnce(new Error('DB link error'));

      await expect(service.deleteOrder(22, true)).resolves.toEqual({ affected: 1 });
      expect(mockOrderRepo.manager.query).toHaveBeenCalledTimes(4);
      expect(manager.transaction).toHaveBeenCalledTimes(5);
      expect(mockOrderRepo.delete).toHaveBeenCalledWith(22);
    });

    it('chuyển lỗi DB khi xóa đơn hàng sang BadRequestException', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 23,
        order_code: 'SO-TEST-04',
        status: SalesOrderStatus.SO_PENDING,
        items: [],
      });
      mockOrderRepo.delete.mockRejectedValue(new Error('RESTRICT sales_returns'));

      await expect(service.deleteOrder(23)).rejects.toThrow(BadRequestException);
    });

    it('cho phép xóa đơn hàng ở trạng thái SO_CONFIRMED khi thỏa điều kiện', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 24,
        order_code: 'SO-TEST-CONFIRMED',
        status: SalesOrderStatus.SO_CONFIRMED,
      });
      mockItemRepo.find.mockResolvedValue([]);

      await expect(service.deleteOrder(24, false)).resolves.toEqual({ affected: 1 });
      expect(mockOrderRepo.delete).toHaveBeenCalledWith(24);
    });

    it('chặn xóa đơn còn khoản thu chờ kế toán xác nhận', async () => {
      mockOrderRepo.findOne.mockResolvedValue({ id: 22, order_code: 'SO-TEST-03', status: SalesOrderStatus.SO_PENDING });
      mockVoucherRepo.find.mockResolvedValue([{ id: 1, type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-TEST-03' }]);
      await expect(service.deleteOrder(22)).rejects.toThrow('chờ kế toán xác nhận');
      expect(mockOrderRepo.delete).not.toHaveBeenCalled();
    });

    it.skip('BUG: phải kiểm tra trực tiếp phiếu thu/hoàn tiền, hóa đơn VAT và tình trạng phiếu giao trước khi cho phép xóa SO/báo giá', () => {});

    it.skip('BUG: không được nuốt lỗi khi cascade xóa dự án, công việc, phiếu giao hoặc liên kết MXH trong deleteOrder/deleteQuote', () => {});
  });
});
