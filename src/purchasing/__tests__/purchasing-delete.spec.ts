jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PO_CANCEL_REQUIRE_REVERSAL_KEY, PurchasingService } from '../purchasing.service';
import { POStatus, PurchaseOrder } from '../entities/purchase-order.entity';

describe('PurchasingService remove & batchDelete (TEST-COV10)', () => {
  let service: PurchasingService;
  let mockPoRepo: any;
  let mockSystemService: any;
  let mockPurchaseReturnsService: any;

  const createService = (options?: {
    withSystemService?: boolean;
    withReturnsService?: boolean;
  }) => {
    const useSystem = options?.withSystemService ?? true;
    const useReturns = options?.withReturnsService ?? true;

    const txPoRepo: any = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return txPoRepo;
        return {};
      }),
    };

    mockPoRepo = {
      findOne: jest.fn(),
      manager: {
        transaction: jest.fn(async (cb: any) => cb(manager)),
      },
      _txPoRepo: txPoRepo,
    };

    mockSystemService = {
      getValue: jest.fn().mockResolvedValue(null),
    };

    mockPurchaseReturnsService = {
      getPurchaseReversalBalance: jest.fn().mockResolvedValue({
        po_code: 'PO-TEST-01',
        can_cancel_after_reversal: true,
        blocking_reasons: [],
      }),
    };

    service = new PurchasingService(
      mockPoRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      useSystem ? mockSystemService : undefined,
      useReturns ? mockPurchaseReturnsService : undefined,
    );
  };

  beforeEach(() => {
    createService();
  });

  describe('remove', () => {
    it('ném NotFoundException khi PO không tồn tại', async () => {
      mockPoRepo._txPoRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
      expect(mockPoRepo._txPoRepo.delete).not.toHaveBeenCalled();
    });

    it('cho phép xóa PO ở trạng thái khác DRAFT khi cờ kiểm tra đảo chứng từ đang tắt', async () => {
      mockSystemService.getValue.mockResolvedValue('false');
      mockPoRepo._txPoRepo.findOne.mockResolvedValue({
        id: 10,
        po_code: 'PO-TEST-01',
        status: POStatus.ORDERED,
      });

      const res = await service.remove(10);

      expect(mockPoRepo._txPoRepo.findOne).toHaveBeenCalledWith({
        where: { id: 10 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockPurchaseReturnsService.getPurchaseReversalBalance).not.toHaveBeenCalled();
      expect(mockPoRepo._txPoRepo.update).toHaveBeenCalledWith(
        { parent_po_id: 10 },
        { parent_po_id: null },
      );
      expect(mockPoRepo._txPoRepo.delete).toHaveBeenCalledWith(10);
      expect(res).toEqual({ affected: 1 });
    });

    it.each(['read error', 'missing service'])('blocks deletion with a reversal balance when configuration has %s', async (scenario) => {
      if (scenario === 'missing service') createService({ withSystemService: false });
      else mockSystemService.getValue.mockRejectedValue(new Error('Settings error'));
      mockPoRepo._txPoRepo.findOne.mockResolvedValue({
        id: 11,
        po_code: 'PO-TEST-02',
        status: POStatus.CONFIRMED,
      });
      mockPurchaseReturnsService.getPurchaseReversalBalance.mockResolvedValue({
        can_cancel_after_reversal: false,
        blocking_reasons: ['Còn hàng đã nhập chưa trả lại NCC'],
      });
      await expect(service.remove(11)).rejects.toThrow(/chưa đảo hết chứng từ/);
      expect(mockPoRepo._txPoRepo.delete).not.toHaveBeenCalled();
    });

    it('chặn xóa PO khi bật cờ PO_CANCEL_REQUIRE_REVERSAL và chưa đảo hết chứng từ', async () => {
      mockPoRepo._txPoRepo.findOne.mockResolvedValue({
        id: 12,
        po_code: 'PO-TEST-03',
        status: POStatus.DELIVERED,
      });
      mockSystemService.getValue.mockResolvedValue('true');
      mockPurchaseReturnsService.getPurchaseReversalBalance.mockResolvedValue({
        po_code: 'PO-TEST-03',
        can_cancel_after_reversal: false,
        blocking_reasons: ['Còn phiếu nhập chưa hoàn trả'],
      });

      await expect(service.remove(12)).rejects.toThrow(BadRequestException);
      expect(mockSystemService.getValue).toHaveBeenCalledWith(PO_CANCEL_REQUIRE_REVERSAL_KEY);
      expect(mockPoRepo._txPoRepo.update).not.toHaveBeenCalled();
      expect(mockPoRepo._txPoRepo.delete).not.toHaveBeenCalled();
    });

    it('cho phép xóa PO khi bật cờ PO_CANCEL_REQUIRE_REVERSAL và số dư đảo hợp lệ', async () => {
      mockPoRepo._txPoRepo.findOne.mockResolvedValue({
        id: 13,
        po_code: 'PO-TEST-04',
        status: POStatus.ORDERED,
      });
      mockSystemService.getValue.mockResolvedValue('1');
      mockPurchaseReturnsService.getPurchaseReversalBalance.mockResolvedValue({
        po_code: 'PO-TEST-04',
        can_cancel_after_reversal: true,
        blocking_reasons: [],
      });

      await expect(service.remove(13)).resolves.toEqual({ affected: 1 });
      expect(mockPoRepo._txPoRepo.update).toHaveBeenCalledWith(
        { parent_po_id: 13 },
        { parent_po_id: null },
      );
      expect(mockPoRepo._txPoRepo.delete).toHaveBeenCalledWith(13);
    });

    it('báo lỗi khi bật cờ PO_CANCEL_REQUIRE_REVERSAL nhưng thiếu PurchaseReturnsService', async () => {
      createService({ withSystemService: true, withReturnsService: false });
      mockPoRepo._txPoRepo.findOne.mockResolvedValue({
        id: 14,
        po_code: 'PO-TEST-05',
        status: POStatus.ORDERED,
      });
      mockSystemService.getValue.mockResolvedValue('true');

      await expect(service.remove(14)).rejects.toThrow(BadRequestException);
      expect(mockPoRepo._txPoRepo.delete).not.toHaveBeenCalled();
    });
  });

  it('chỉ nạp mô tả công đoạn cho lite BTP gia công', async () => {
    mockPoRepo.find = jest.fn();
    await service.getAllPOs({ lite: true });
    expect(mockPoRepo.find.mock.calls[0][0].relations).not.toContain('items');
    await service.getAllPOs({ lite: true, btp: true });
    expect(mockPoRepo.find.mock.calls[1][0]).toMatchObject({
      where: { type: 'OUTSOURCING' }, relations: expect.arrayContaining(['items']),
      select: { items: { id: true, description: true } },
    });
  });

  describe('batchDelete', () => {
    it('bỏ qua PO đổi trạng thái trước khi lấy khóa', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 1, status: POStatus.DRAFT });
      mockPoRepo._txPoRepo.findOne.mockResolvedValue({ id: 1, status: POStatus.ORDERED });
      expect(await service.batchDelete([1])).toMatchObject({ deletedCount: 0, skipped: [{ id: 1 }] });
      expect(mockPoRepo._txPoRepo.delete).not.toHaveBeenCalled();
    });

    it('chỉ xóa các PO ở trạng thái DRAFT và bỏ qua PO không tồn tại hoặc khác DRAFT', async () => {
      mockPoRepo.findOne
        .mockResolvedValueOnce({ id: 1, po_code: 'PO-TEST-01', status: POStatus.DRAFT })
        .mockResolvedValueOnce({ id: 2, po_code: 'PO-TEST-02', status: POStatus.ORDERED })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 4, po_code: 'PO-TEST-04', status: POStatus.DRAFT });

      mockPoRepo._txPoRepo.findOne
        .mockResolvedValueOnce({ id: 1, po_code: 'PO-TEST-01', status: POStatus.DRAFT })
        .mockResolvedValueOnce({ id: 4, po_code: 'PO-TEST-04', status: POStatus.DRAFT });

      const res = await service.batchDelete([1, 2, 3, 4]);

      expect(res).toEqual({ deletedCount: 2, skipped: [
        { id: 2, po_code: 'PO-TEST-02', reason: 'PO không còn ở trạng thái nháp' },
        { id: 3, reason: 'PO không tồn tại' },
      ] });
      expect(mockPoRepo._txPoRepo.delete).toHaveBeenCalledTimes(2);
      expect(mockPoRepo._txPoRepo.delete).toHaveBeenNthCalledWith(1, 1);
      expect(mockPoRepo._txPoRepo.delete).toHaveBeenNthCalledWith(2, 4);
    });

    it.skip('BUG: phải giới hạn remove đơn lẻ chỉ cho phép xóa PO ở trạng thái DRAFT hoặc kiểm tra ràng buộc trạng thái trước khi xóa', () => {});

    it.skip('BUG: batchDelete phải chạy trong một transaction chung và kiểm tra trạng thái DRAFT sau khi khóa bản ghi', () => {});

    it.skip('BUG: phải ghi nhận audit log gắn actor khi xóa PO', () => {});
  });
});
