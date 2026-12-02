import { BadRequestException, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import { GoodsIssue, GoodsIssueStatus } from '../../inventory/entities/goods-issue.entity';
import { GoodsIssueItem } from '../../inventory/entities/goods-issue-item.entity';
import { Transaction } from '../../finance/transaction.entity';

describe('Purchasing State Guards (STATE-FIX-D2)', () => {
  let service: PurchasingService;
  let mockPoRepo: any;
  let mockPoItemRepo: any;
  let mockGrRepo: any;
  let mockGiRepo: any;
  let mockGiItemRepo: any;
  let mockTxRepo: any;
  let mockInventoryService: any;
  let mockPlanningService: any;

  beforeEach(() => {
    mockPoItemRepo = {
      findBy: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (items) => items),
    };
    mockGrRepo = {
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockGiRepo = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockGiItemRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockTxRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return mockPoRepo;
        if (entity === PurchaseOrderItem) return mockPoItemRepo;
        if (entity === GoodsReceipt) return mockGrRepo;
        if (entity === GoodsIssue) return mockGiRepo;
        if (entity === GoodsIssueItem) return mockGiItemRepo;
        if (entity === Transaction) return mockTxRepo;
        return {};
      }),
    };

    mockPoRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (po) => po),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        ...manager,
        transaction: jest.fn(async (cb: any) => cb(manager)),
      },
    };

    mockInventoryService = {
      adjustStock: jest.fn(),
      createDraftReceipt: jest.fn().mockResolvedValue({ id: 900, code: 'PNK-900' }),
      confirmReceipt: jest.fn().mockResolvedValue({ message: 'OK', receipt: { id: 900, status: GoodsReceiptStatus.COMPLETED } }),
    };

    mockPlanningService = {
      checkAndUpdatePfoStatus: jest.fn().mockResolvedValue(undefined),
      syncPoPrices: jest.fn(),
    };

    service = new PurchasingService(
      mockPoRepo,
      mockPoItemRepo,
      mockGrRepo,
      mockInventoryService,
      {} as any,
      {} as any,
      mockPlanningService,
      {} as any,
    );
  });

  describe('Req 2: Legacy POST /purchasing/:id/receive (createGoodsReceipt)', () => {
    it.each([
      POStatus.CANCELLED,
      POStatus.DRAFT,
      POStatus.SENT,
      POStatus.DELIVERED,
      POStatus.COMPLETED,
    ])('blocks createGoodsReceipt when PO is in %s without calling adjustStock or forcing COMPLETED', async (status) => {
      mockPoRepo.findOne.mockResolvedValue({
        id: 1,
        po_code: 'PO-01',
        status,
        items: [{ id: 10, material_id: 5, quantity: 10 }],
      });

      await expect(
        service.createGoodsReceipt(1, {
          code: 'PNK-LEGACY-1',
          items: [{ po_item_id: 10, quantity: 10 }],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(mockInventoryService.createDraftReceipt).not.toHaveBeenCalled();
      expect(mockInventoryService.confirmReceipt).not.toHaveBeenCalled();
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });

    it('routes valid PO receipt through createDraftReceipt + confirmReceipt (S4) instead of adjustStock/COMPLETED', async () => {
      const po = {
        id: 2,
        po_code: 'PO-02',
        status: POStatus.ORDERED,
        items: [{ id: 20, material_id: 7, product_id: null, quantity: 10 }],
      };
      mockPoRepo.findOne
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce({ ...po, status: POStatus.DELIVERED });

      const result = await service.createGoodsReceipt(2, {
        code: 'PNK-STD-2',
        date: '2026-12-02',
        note: 'Nhập chuẩn',
        items: [{ po_item_id: 20, quantity: 10 }],
      });

      expect(mockInventoryService.createDraftReceipt).toHaveBeenCalledWith({
        po_id: 2,
        code: 'PNK-STD-2',
        items: [{ po_item_id: 20, material_id: 7, product_id: null, quantity: 10 }],
        note: 'Nhập chuẩn',
      });
      expect(mockInventoryService.confirmReceipt).toHaveBeenCalledWith(
        900,
        { actual_receive_date: '2026-12-02', shipping_fee: undefined, delivery_note_url: undefined },
        'KHO_NPL',
      );
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(result?.status).toBe(POStatus.DELIVERED);
    });

    it('throws NotFoundException when PO does not exist', async () => {
      mockPoRepo.findOne.mockResolvedValue(null);
      await expect(service.createGoodsReceipt(999, { items: [] })).rejects.toThrow(NotFoundException);
    });
  });

  describe('R2: Cancel PO guards & draft cleanup', () => {
    it('blocks cancelling PO when a confirmed GoodsReceipt exists', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 10, po_code: 'PO-10', status: POStatus.PARTIAL_DELIVERED, paid_amount: 0, items: [] });
      mockGrRepo.find.mockResolvedValue([{ id: 1, code: 'PNK-10', status: GoodsReceiptStatus.COMPLETED }]);

      await expect(service.updatePO(10, { status: POStatus.CANCELLED })).rejects.toThrow(/phiếu trả NCC/);
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });

    it('blocks cancelling PO when approved EXPENSE Transaction or paid_amount > 0 exists', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 11, po_code: 'PO-11', status: POStatus.ORDERED, paid_amount: 0, items: [] });
      mockTxRepo.find.mockResolvedValue([
        { id: 50, type: 'EXPENSE', status: 'COMPLETED', reference_code: 'PO-11', amount: 500000 },
      ]);

      await expect(service.updatePO(11, { status: POStatus.CANCELLED })).rejects.toThrow(/hoàn tiền/);
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });

    it('blocks cancelling PO when approved Transaction references PO via allocations', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 12, po_code: 'PO-12', status: POStatus.ORDERED, paid_amount: 0, items: [] });
      mockTxRepo.find.mockResolvedValue([
        { id: 51, type: 'EXPENSE', status: 'COMPLETED', reference_code: 'BULK-1', allocations: [{ poCode: 'PO-12', amount: 200000 }] },
      ]);

      await expect(service.updatePO(12, { status: POStatus.CANCELLED })).rejects.toThrow(/hoàn tiền/);
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });

    it.each([GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED])(
      'blocks cancelling PO when GoodsIssue is %s',
      async (giStatus) => {
        mockPoRepo.findOne.mockResolvedValue({ id: 13, po_code: 'PO-13', status: POStatus.ORDERED, paid_amount: 0, items: [] });
        mockGiRepo.find.mockImplementation(async ({ where }: any) => {
          if (where?.status && where.status !== GoodsIssueStatus.DRAFT) {
            return [{ id: 80, code: 'PXK-80', status: giStatus }];
          }
          return [];
        });

        await expect(service.updatePO(13, { status: POStatus.CANCELLED })).rejects.toThrow(/nhập hoàn NPL/);
        expect(mockPoRepo.save).not.toHaveBeenCalled();
      },
    );

    it('reports all blockers together when receipt, payment, and goods issue all exist', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 14, po_code: 'PO-14', status: POStatus.PARTIAL_DELIVERED, paid_amount: 100000, items: [] });
      mockGrRepo.find.mockResolvedValue([{ id: 2, code: 'PNK-14', status: GoodsReceiptStatus.COMPLETED }]);
      mockGiRepo.find.mockResolvedValue([{ id: 81, code: 'PXK-81', status: GoodsIssueStatus.CONFIRMED }]);

      let err: any;
      try {
        await service.updatePO(14, { status: POStatus.CANCELLED });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toContain('phiếu trả NCC');
      expect(err.message).toContain('hoàn tiền');
      expect(err.message).toContain('nhập hoàn NPL');
    });

    it('auto-cancels draft GoodsReceipts and deletes draft GoodsIssues when cancelling PO succeeds', async () => {
      const po = { id: 15, po_code: 'PO-15', status: POStatus.ORDERED, pfo_id: 77, paid_amount: 0, items: [] };
      mockPoRepo.findOne.mockResolvedValue(po);
      mockGrRepo.find.mockResolvedValue([]);
      mockGiRepo.find
        .mockResolvedValueOnce([]) // CONFIRMED/DELIVERED check
        .mockResolvedValueOnce([{ id: 91, code: 'PXK-DRAFT-91', status: GoodsIssueStatus.DRAFT }]); // DRAFT cleanup

      const saved = await service.updatePO(15, { status: POStatus.CANCELLED });

      expect(saved.status).toBe(POStatus.CANCELLED);
      expect(mockGrRepo.update).toHaveBeenCalledWith(
        { po_id: 15, status: GoodsReceiptStatus.DRAFT },
        { status: GoodsReceiptStatus.CANCELLED },
      );
      expect(mockGiItemRepo.delete).toHaveBeenCalledWith({ issue_id: In([91]) });
      expect(mockGiRepo.delete).toHaveBeenCalledWith({ id: In([91]) });
      expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(77);
    });

    it('also applies R2 guards on supplier portal REJECT action', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 16, po_code: 'PO-16', status: POStatus.SENT, paid_amount: 50000 });

      await expect(
        service.supplierAction('uuid-16', { action: 'REJECT', reason: 'Hết hàng' }),
      ).rejects.toThrow(/hoàn tiền/);
      expect(mockPoRepo.update).not.toHaveBeenCalled();
    });
  });
});
