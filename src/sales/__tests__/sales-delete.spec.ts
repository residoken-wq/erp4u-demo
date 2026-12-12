jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrderStatus } from '../sales-order.entity';
import { BookingStatus } from '../sales-order-item.entity';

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

  beforeEach(() => {
    mockOrderRepo = {
      findOne: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        query: jest.fn().mockResolvedValue([]),
      },
    };
    mockItemRepo = {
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
    ])('chặn xóa đơn hàng khi trạng thái là %s (chỉ cho phép SO_PENDING)', async (status) => {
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

    it('cho phép xóa đơn hàng ở trạng thái SO_PENDING và giải phóng giữ chỗ đã duyệt', async () => {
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
        items: [
          {
            id: 201,
            sku: 'SKU-TEST-02',
            product,
            booked_quantity: 4,
            booking_status: BookingStatus.CONFIRMED,
          },
        ],
      });
      mockChecklistRepo.findOne.mockResolvedValue({ id: 88, order_id: 21 });

      const res = await service.deleteOrder(21, false);

      expect(res).toEqual({ affected: 1 });
      expect(mockProductsService.update).toHaveBeenCalledWith(60, {
        booking_stock: 6,
        approved_booking_stock: 0,
      });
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
      );
      expect(mockOrderRepo.delete).toHaveBeenCalledWith(21);
    });

    it('khi cascade = true chạy các câu lệnh xóa liên kết ngoài khi xóa SO_PENDING', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 22,
        order_code: 'SO-TEST-03',
        status: SalesOrderStatus.SO_PENDING,
        items: [],
      });

      await expect(service.deleteOrder(22, true)).resolves.toEqual({ affected: 1 });
      expect(mockOrderRepo.manager.query).toHaveBeenCalledTimes(4);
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

    it.skip('BUG: phải kiểm tra trực tiếp phiếu thu/hoàn tiền, hóa đơn VAT và tình trạng phiếu giao trước khi cho phép xóa SO/báo giá', () => {});

    it.skip('BUG: phải thực hiện giải phóng giữ chỗ, xóa dữ liệu con, xóa cha và ghi audit kèm actor trong cùng một transaction', () => {});

    it.skip('BUG: không được nuốt lỗi khi cascade xóa dự án, công việc, phiếu giao hoặc liên kết MXH trong deleteOrder/deleteQuote', () => {});
  });
});
