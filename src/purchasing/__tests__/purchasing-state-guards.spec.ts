import { BadRequestException, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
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

  it('blocks changing an outsourcing PO supplier after materials have been issued', async () => {
    mockPoRepo.findOne.mockResolvedValue({ id: 15, type: POType.OUTSOURCING, supplier_id: 5 });
    mockGiRepo.find.mockResolvedValue([{ items: [{ material_id: 7, quantity: 2 }] }]);

    await expect(service.updatePO(15, { supplier_id: 6 })).rejects.toThrow(/NPL đã được xuất/);
    expect(mockPoRepo.findOne).toHaveBeenCalledWith({ where: { id: 15 }, lock: { mode: 'pessimistic_write' } });
    expect(mockPoRepo.save).not.toHaveBeenCalled();
  });

  describe('PO cancellation and draft cleanup', () => {
    it('cancels a PO with a confirmed receipt and clears only its drafts', async () => {
      const po = { id: 15, po_code: 'PO-15', status: POStatus.PARTIAL_DELIVERED, pfo_id: 77, paid_amount: 50000, items: [] };
      mockPoRepo.findOne.mockResolvedValue(po);
      const receipts = [
        { id: 1, po_id: 15, status: GoodsReceiptStatus.COMPLETED },
        { id: 2, po_id: 15, status: GoodsReceiptStatus.DRAFT },
      ];
      mockGrRepo.find.mockImplementation(async ({ where }) => receipts.filter(receipt => receipt.status === where.status));
      mockGrRepo.update.mockImplementation(async (where, update) => {
        for (const receipt of receipts) {
          if (receipt.po_id === where.po_id && receipt.status === where.status) Object.assign(receipt, update);
        }
      });
      mockGiRepo.find.mockImplementation(async ({ where }) => where.status === GoodsIssueStatus.DRAFT
        ? [{ id: 91, status: GoodsIssueStatus.DRAFT }]
        : [{ id: 92, status: GoodsIssueStatus.CONFIRMED }]);
      mockTxRepo.find.mockResolvedValue([{ id: 50, reference_code: 'PO-15' }]);

      const saved = await service.updatePO(15, { status: POStatus.CANCELLED });

      expect(saved.status).toBe(POStatus.CANCELLED);
      expect(mockGrRepo.update).toHaveBeenCalledWith(
        { po_id: 15, status: GoodsReceiptStatus.DRAFT },
        { status: GoodsReceiptStatus.CANCELLED },
      );
      expect(receipts.map(receipt => receipt.status)).toEqual([GoodsReceiptStatus.COMPLETED, GoodsReceiptStatus.CANCELLED]);
      expect(mockGiRepo.find).toHaveBeenCalledWith({ where: { po_id: 15, status: GoodsIssueStatus.DRAFT } });
      expect(mockGiItemRepo.delete).toHaveBeenCalledWith({ issue_id: In([91]) });
      expect(mockGiRepo.delete).toHaveBeenCalledWith({ id: In([91]) });
      expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(77);
    });

    it('allows supplier portal REJECT on a paid PO and cancels its draft receipts', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 16, po_code: 'PO-16', status: POStatus.SENT, paid_amount: 50000 });

      await expect(
        service.supplierAction('uuid-16', { action: 'REJECT', reason: 'Hết hàng' }),
      ).resolves.toMatchObject({ status: POStatus.CANCELLED });
      expect(mockGrRepo.update).toHaveBeenCalledWith(
        { po_id: 16, status: GoodsReceiptStatus.DRAFT },
        { status: GoodsReceiptStatus.CANCELLED },
      );
    });
  });
});
