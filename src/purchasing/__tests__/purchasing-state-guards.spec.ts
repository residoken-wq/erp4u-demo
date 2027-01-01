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
      findOne: jest.fn().mockResolvedValue(null),
      findOneOrFail: jest.fn().mockResolvedValue({ id: 900, status: GoodsReceiptStatus.COMPLETED }),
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
        if (entity === GoodsReceipt || entity === 'GoodsReceipt') return mockGrRepo;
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
      { getValue: jest.fn().mockResolvedValue('false') } as any,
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
          client_request_id: 'golive-createGoodsReceipt-1',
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
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce({ ...po, status: POStatus.DELIVERED });

      const result = await service.createGoodsReceipt(2, {
        client_request_id: 'golive-createGoodsReceipt-2',
        code: 'PNK-STD-2',
        date: '2026-12-02',
        note: 'Nhập chuẩn',
        items: [{ po_item_id: 20, quantity: 10 }],
      });

      expect(mockPoRepo.findOne).toHaveBeenCalledWith({
        where: { id: 2 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockInventoryService.createDraftReceipt).toHaveBeenCalledWith(
        expect.objectContaining({
          po_id: 2,
          code: 'PNK-STD-2',
          items: [{ po_item_id: 20, material_id: 7, product_id: null, quantity: 10 }],
          note: 'Nhập chuẩn',
        }),
        expect.anything(),
      );
      expect(mockInventoryService.confirmReceipt).toHaveBeenCalledWith(
        900,
        { actual_receive_date: '2026-12-02', shipping_fee: undefined, delivery_note_url: undefined },
        'KHO_NPL',
        undefined,
        expect.anything(),
      );
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(result.status).toBe(GoodsReceiptStatus.COMPLETED);
    });

    it('throws NotFoundException when PO does not exist', async () => {
      mockPoRepo.findOne.mockResolvedValue(null);
      await expect(service.createGoodsReceipt(999, { client_request_id: 'golive-createGoodsReceipt-3', items: [] })).rejects.toThrow(NotFoundException);
    });

    it('rejects POOLED PO on POST /purchasing/:id/receive with 400 guidance and no partial writes', async () => {
      const pooled = {
        id: 88,
        po_code: 'PO-GOP-88',
        type: POType.POOLED,
        status: POStatus.ORDERED,
        items: [],
      };
      mockPoRepo.findOne.mockResolvedValue(pooled);

      await expect(
        service.createGoodsReceipt(88, {
          client_request_id: 'golive-createGoodsReceipt-pooled-1',
          items: [{ po_item_id: 101, quantity: 5 }],
        }),
      ).rejects.toMatchObject({
        status: 400,
        message: expect.stringMatching(/phiếu nhập của PO gộp/i),
      });

      await expect(
        service.createGoodsReceipt(88, {
          items: [{ po_item_id: 101, quantity: 5 }],
        }),
      ).rejects.toMatchObject({
        status: 400,
        message: expect.stringMatching(/phiếu nhập của PO gộp/i),
      });

      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(mockInventoryService.createDraftReceipt).not.toHaveBeenCalled();
      expect(mockInventoryService.confirmReceipt).not.toHaveBeenCalled();
      expect(mockGrRepo.update).not.toHaveBeenCalled();
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });
  });

  it('blocks changing an outsourcing PO supplier after materials have been issued', async () => {
    mockPoRepo.findOne.mockResolvedValue({ id: 15, type: POType.OUTSOURCING, supplier_id: 5 });
    mockGiRepo.find.mockResolvedValue([{ items: [{ material_id: 7, quantity: 2 }] }]);

    await expect(service.updatePO(15, { supplier_id: 6 })).rejects.toThrow(/NPL đã được xuất/);
    expect(mockPoRepo.findOne).toHaveBeenCalledWith({ where: { id: 15 }, lock: { mode: 'pessimistic_write' } });
    expect(mockPoRepo.save).not.toHaveBeenCalled();
  });

  describe('Supplier required when sending or confirming a draft PO', () => {
    it.each([POStatus.SENT, POStatus.CONFIRMED])('rejects DRAFT → %s without saving when supplier is missing', async status => {
      mockPoRepo.findOne.mockResolvedValue({ id: 15, status: POStatus.DRAFT, supplier_id: null });

      await expect(service.transitionPO(15, status)).rejects.toMatchObject({
        status: 400,
        message: 'Đơn mua chưa có nhà cung cấp. Chọn nhà cung cấp và bấm “Lưu Thay Đổi” trước khi chuyển trạng thái.',
      });
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });

    it.each([
      { from: POStatus.DRAFT, to: POStatus.SENT, supplier_id: 5 },
      { from: POStatus.DRAFT, to: POStatus.CONFIRMED, supplier_id: 5 },
      { from: POStatus.SENT, to: POStatus.CONFIRMED, supplier_id: null },
      { from: POStatus.DRAFT, to: POStatus.CANCELLED, supplier_id: null },
    ])('allows $from → $to with supplier_id=$supplier_id', async ({ from, to, supplier_id }) => {
      mockPoRepo.findOne.mockResolvedValue({ id: 15, po_code: 'PO-15', status: from, supplier_id, items: [] });

      await expect(service.transitionPO(15, to)).resolves.toMatchObject({ status: to });
      expect(mockPoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 15, status: to }));
    });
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

      const saved = await service.transitionPO(15, POStatus.CANCELLED);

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

    it('GOLIVE-REVIEW2 4: cancelling a pooled child locks child and parent PO in ascending id order before recomputing the parent', async () => {
      const child = { id: 30, po_code: 'PO-30', status: POStatus.CONFIRMED, parent_po_id: 12, total_amount: 100, items: [] };
      const sibling = { id: 31, po_code: 'PO-31', status: POStatus.CONFIRMED, parent_po_id: 12, total_amount: 200 };
      const parent = { id: 12, po_code: 'PO-12', status: POStatus.CONFIRMED, total_amount: 300, child_pos: [child, sibling] };
      mockPoRepo.findOne.mockImplementation(async ({ where }) =>
        where.id === 30 ? { ...child } : where.id === 12 ? { ...parent, child_pos: [{ ...child }, { ...sibling }] } : null);
      mockGrRepo.find.mockResolvedValue([]);
      mockGiRepo.find.mockResolvedValue([]);
      mockTxRepo.find.mockResolvedValue([]);

      const saved = await service.transitionPO(30, POStatus.CANCELLED);

      expect(saved.status).toBe(POStatus.CANCELLED);
      const lockedIds = mockPoRepo.findOne.mock.calls
        .filter(([opts]) => opts?.lock?.mode === 'pessimistic_write')
        .map(([opts]) => opts.where.id);
      expect(lockedIds).toEqual([12, 30]);
      const lastLockCall = Math.max(...mockPoRepo.findOne.mock.invocationCallOrder.filter(
        (_order, idx) => mockPoRepo.findOne.mock.calls[idx][0]?.lock?.mode === 'pessimistic_write',
      ));
      const parentSaveIdx = mockPoRepo.save.mock.calls.findIndex(([po]) => po?.id === 12);
      expect(parentSaveIdx).toBeGreaterThanOrEqual(0);
      expect(mockPoRepo.save.mock.calls[parentSaveIdx][0].total_amount).toBe(200);
      expect(mockPoRepo.save.mock.invocationCallOrder[0]).toBeGreaterThan(lastLockCall);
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

  describe('clearPooledPOs transaction, id lock order, and FK rollback (RET-FIX2b)', () => {
    it('locks pooled and child POs in ascending id order inside transaction and deletes pooled POs', async () => {
      const rows = [
        { id: 30, po_code: 'PO-POOL-30', type: POType.POOLED, parent_po_id: null },
        { id: 20, po_code: 'PO-CHILD-20', type: POType.MATERIAL, parent_po_id: 30 },
        { id: 10, po_code: 'PO-CHILD-10', type: POType.OUTSOURCING, parent_po_id: 30 },
      ];
      const lockedIds: number[] = [];
      const txOrder: string[] = [];

      const txPoRepo: any = {
        find: jest.fn(async (opts: any) => {
          if (opts?.where?.type === POType.POOLED) return [rows[0]];
          if (opts?.where?.parent_po_id) return [rows[1], rows[2]];
          return [];
        }),
        findOne: jest.fn(async (opts: any) => {
          if (opts?.lock?.mode === 'pessimistic_write') {
            lockedIds.push(opts.where.id);
          }
          return rows.find((r) => r.id === opts?.where?.id) || null;
        }),
        update: jest.fn(async (where: any, patch: any) => {
          txOrder.push(`update:${where.type}`);
          for (const r of rows) {
            if (r.type === where.type) Object.assign(r, patch);
          }
          return { affected: 1 };
        }),
        delete: jest.fn(async (where: any) => {
          txOrder.push(`delete:${where.type}`);
          return { affected: 1 };
        }),
      };

      mockPoRepo.manager.transaction.mockImplementation(async (cb: any) =>
        cb({
          getRepository: (entity: any) => (entity === PurchaseOrder ? txPoRepo : {}),
        }),
      );

      const res = await service.clearPooledPOs();
      expect(res).toEqual({ affected: 1 });
      expect(mockPoRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(lockedIds).toEqual([10, 20, 30]);
      expect(txOrder).toEqual(['update:MATERIAL', 'update:OUTSOURCING', 'delete:POOLED']);
      expect(rows[1].parent_po_id).toBeNull();
      expect(rows[2].parent_po_id).toBeNull();
    });

    it('rolls back child parent_po_id unlink when delete fails with FK error', async () => {
      let storeRows = [
        { id: 100, po_code: 'PO-POOL-100', type: POType.POOLED, parent_po_id: null },
        { id: 101, po_code: 'PO-CHILD-101', type: POType.MATERIAL, parent_po_id: 100 },
        { id: 102, po_code: 'PO-CHILD-102', type: POType.OUTSOURCING, parent_po_id: 100 },
      ];

      const makeTxPoRepo = (workingRows: typeof storeRows) => ({
        find: jest.fn(async (opts: any) => {
          if (opts?.where?.type === POType.POOLED) {
            return workingRows.filter((r) => r.type === POType.POOLED);
          }
          if (opts?.where?.parent_po_id) {
            return workingRows.filter((r) => r.parent_po_id === 100);
          }
          return [];
        }),
        findOne: jest.fn(async (opts: any) =>
          workingRows.find((r) => r.id === opts?.where?.id) || null,
        ),
        update: jest.fn(async (where: any, patch: any) => {
          for (const r of workingRows) {
            if (r.type === where.type) Object.assign(r, patch);
          }
          return { affected: 1 };
        }),
        delete: jest.fn(async () => {
          throw new Error('update or delete on table "purchase_orders" violates foreign key constraint');
        }),
      });

      mockPoRepo.manager.transaction.mockImplementation(async (cb: any) => {
        const snapshot = storeRows.map((r) => ({ ...r }));
        const txPoRepo = makeTxPoRepo(snapshot);
        const result = await cb({
          getRepository: (entity: any) => (entity === PurchaseOrder ? txPoRepo : {}),
        });
        storeRows = snapshot;
        return result;
      });

      await expect(service.clearPooledPOs()).rejects.toThrow(/foreign key constraint/i);
      expect(storeRows.find((r) => r.id === 101)?.parent_po_id).toBe(100);
      expect(storeRows.find((r) => r.id === 102)?.parent_po_id).toBe(100);
    });
  });
});
