import { BadRequestException, ConflictException } from '@nestjs/common';
import { ProductionService } from '../production.service';
import { ProductionOrder } from '../entities/production-order.entity';
import { WorkOrder, WorkOrderStatus } from '../work-order.entity';
import { WorkOrderStep } from '../work-order-step.entity';
import { ProductionFulfillmentOrder, PfoStatus } from '../../planning/pfo.entity';
import { PfoQcRecord } from '../../planning/pfo-qc-record.entity';

describe('ProductionService multi-receipt reconciliation (33-11)', () => {
  function createHarness(opts: {
    orders: any[];
    completedReceipts: Array<{ id: number; code: string; product_quantity: number }>;
  }) {
    const orders = opts.orders.map((o) => ({ ...o }));
    const workOrders = orders.map((o, idx) => ({
      id: 100 + idx,
      code: `WO-${o.id}`,
      production_order_id: o.id,
      status: WorkOrderStatus.COMPLETED,
      steps: [{ id: 200 + idx, work_order_id: 100 + idx, step_name: 'Đóng gói', status: 'COMPLETED' }],
    }));
    const steps = workOrders.flatMap((w) => w.steps);
    const pfos: any[] = [{ id: 50, code: 'PFO-50', status: PfoStatus.IN_PRODUCTION }];

    const prodRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) return orders.find((o) => Number(o.id) === Number(where.id)) ?? null;
        if (where?.completion_receipt_id !== undefined) {
          return orders.find((o) => Number(o.completion_receipt_id) === Number(where.completion_receipt_id)) ?? null;
        }
        return null;
      }),
      find: jest.fn(async ({ where }: any) => {
        if (where?.pfo_id !== undefined) return orders.filter((o) => Number(o.pfo_id) === Number(where.pfo_id));
        if (where?.completion_receipt_id !== undefined) {
          return orders.filter((o) => o.completion_receipt_id != null);
        }
        return orders;
      }),
      save: jest.fn(async (entity: any) => {
        const idx = orders.findIndex((o) => Number(o.id) === Number(entity.id));
        if (idx >= 0) orders[idx] = { ...orders[idx], ...entity };
        return entity;
      }),
    };

    const woRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        workOrders.filter((w) => Number(w.production_order_id) === Number(where?.production_order_id)),
      ),
      save: jest.fn(async (w: any) => w),
    };
    const stepRepo: any = { find: jest.fn(async () => steps) };
    const pfoRepo: any = {
      findOne: jest.fn(async ({ where }: any) => pfos.find((p) => Number(p.id) === Number(where?.id)) ?? null),
      save: jest.fn(async (p: any) => p),
    };
    const qcRepo: any = { findOne: jest.fn().mockResolvedValue(null), find: jest.fn().mockResolvedValue([]) };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === ProductionOrder) return prodRepo;
        if (entity === WorkOrder) return woRepo;
        if (entity === WorkOrderStep) return stepRepo;
        if (entity === ProductionFulfillmentOrder) return pfoRepo;
        if (entity === PfoQcRecord) return qcRepo;
        return { findOne: jest.fn().mockResolvedValue(null), find: jest.fn().mockResolvedValue([]) };
      }),
    };
    prodRepo.manager = {
      ...manager,
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };

    const claimedCalls: any[] = [];
    const inventoryService: any = {
      findDraftGoodsIssuesForProductionOrder: jest.fn().mockResolvedValue([]),
      findReceiptsAndImportsForProductionOrder: jest.fn().mockResolvedValue({
        draftReceipts: [],
        completedReceipts: opts.completedReceipts,
        existingStockImports: [],
      }),
      claimReceiptForProductionOrder: jest.fn(async (params: any) => {
        claimedCalls.push(params);
        const rec = opts.completedReceipts.find((r) => Number(r.id) === Number(params.receiptId));
        if (!rec) throw new BadRequestException(`Phiếu #${params.receiptId} không hợp lệ`);
        return { receiptId: rec.id, receiptCode: rec.code, allocatedQuantity: rec.product_quantity };
      }),
      hasOpenPurchaseOrdersForPfo: jest.fn().mockResolvedValue(false),
    };

    const service = Object.assign(Object.create(ProductionService.prototype), {
      prodRepo,
      woRepo,
      stepRepo,
      inventoryService,
      productsService: { getProductBOM: jest.fn().mockResolvedValue([]) },
    });

    return { service, orders, claimedCalls, inventoryService };
  }

  it('auto-matches multiple completed receipts when their sum equals order quantity and no siblings share the SKU', async () => {
    const h = createHarness({
      orders: [{ id: 1, code: 'LSX-01', status: 'IN_PROGRESS', product_id: 10, quantity: 100 }],
      completedReceipts: [
        { id: 12, code: 'PNK-12', product_quantity: 60 },
        { id: 11, code: 'PNK-11', product_quantity: 40 },
      ],
    });

    const preview = await h.service.getCompletionPreview(1);
    expect(preview.reconciliation_mode).toBe('AUTO_MATCH');
    expect(preview.is_reconciliation_ambiguous).toBe(false);
    expect(preview.auto_matched_receipt_ids).toEqual([12, 11]);
    expect(preview.existing_completed_receipts_total).toBe(100);

    const completed = await h.service.finishProduction(
      1,
      { reconcile_only: true },
      { id: 1, name: 'Kho Demo' },
    );
    expect(completed.status).toBe('COMPLETED');
    expect(completed.actual_received_quantity).toBe(100);
    expect(h.claimedCalls.map((c) => c.receiptId)).toEqual([11, 12]);
  });

  it('returns ambiguous candidate list without auto-claiming when receipt sum differs from order quantity or sibling exists', async () => {
    const hDiff = createHarness({
      orders: [{ id: 2, code: 'LSX-02', status: 'IN_PROGRESS', product_id: 10, quantity: 100 }],
      completedReceipts: [
        { id: 21, code: 'PNK-21', product_quantity: 40 },
        { id: 22, code: 'PNK-22', product_quantity: 60 },
        { id: 23, code: 'PNK-23', product_quantity: 50 },
      ],
    });

    const preview = await hDiff.service.getCompletionPreview(2);
    expect(preview.reconciliation_mode).toBe('AMBIGUOUS');
    expect(preview.is_reconciliation_ambiguous).toBe(true);
    expect(preview.auto_matched_receipt_ids).toEqual([]);
    expect(preview.existing_completed_receipts).toHaveLength(3);

    try {
      await hDiff.service.finishProduction(2, { reconcile_only: true });
      fail('Expected ConflictException');
    } catch (err: any) {
      expect(err).toBeInstanceOf(ConflictException);
      const resp = err.getResponse();
      expect(resp.code).toBe('RECONCILIATION_AMBIGUOUS');
      expect(resp.candidate_receipts).toHaveLength(3);
    }
    expect(hDiff.claimedCalls).toHaveLength(0);

    // Same-SKU sibling on PFO -> also ambiguous even if sum happens to equal 100
    const hSibling = createHarness({
      orders: [
        { id: 3, code: 'LSX-03', status: 'IN_PROGRESS', product_id: 10, pfo_id: 50, quantity: 100 },
        { id: 4, code: 'LSX-04', status: 'IN_PROGRESS', product_id: 10, pfo_id: 50, quantity: 50 },
      ],
      completedReceipts: [
        { id: 31, code: 'PNK-31', product_quantity: 40 },
        { id: 32, code: 'PNK-32', product_quantity: 60 },
      ],
    });
    const siblingPreview = await hSibling.service.getCompletionPreview(3);
    expect(siblingPreview.is_reconciliation_ambiguous).toBe(true);
    await expect(hSibling.service.finishProduction(3, { reconcile_only: true })).rejects.toThrow(
      ConflictException,
    );
  });

  it('reconciles explicitly selected receipt_ids, rejects total mismatch and invalid receipt_ids', async () => {
    const h = createHarness({
      orders: [{ id: 5, code: 'LSX-05', status: 'IN_PROGRESS', product_id: 10, quantity: 100 }],
      completedReceipts: [
        { id: 41, code: 'PNK-41', product_quantity: 40 },
        { id: 42, code: 'PNK-42', product_quantity: 60 },
        { id: 43, code: 'PNK-43', product_quantity: 50 },
      ],
    });

    await expect(
      h.service.finishProduction(5, { receipt_ids: 'bad' as any }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      h.service.finishProduction(5, { receipt_ids: [41, 42], received_quantity: 90 }),
    ).rejects.toThrow(BadRequestException);

    h.claimedCalls.length = 0;
    const done = await h.service.finishProduction(
      5,
      { receipt_ids: [42, 41], received_quantity: 100, reconcile_only: true },
      { id: 1, name: 'Kho Demo' },
    );
    expect(done.status).toBe('COMPLETED');
    expect(done.actual_received_quantity).toBe(100);
    expect(done.completion_receipt_id).toBe(41);
    expect(h.claimedCalls.map((c) => c.receiptId)).toEqual([41, 42]);
  });

  describe('same-SKU sibling orders (GOLIVE-PROD-REVIEW-FIX #3)', () => {
    // Mock claim theo đúng ngữ nghĩa inventory: theo dõi lượng còn lại trên phiếu, tôn trọng maxQuantity
    function withStatefulClaims(h: any, receipts: Array<{ id: number; code: string; product_quantity: number }>) {
      const available = new Map<number, number>(receipts.map((r) => [r.id, r.product_quantity]));
      h.inventoryService.claimReceiptForProductionOrder.mockImplementation(async (params: any) => {
        h.claimedCalls.push(params);
        const rec = receipts.find((r) => r.id === Number(params.receiptId));
        const left = available.get(rec!.id) ?? 0;
        if (left <= 0) throw new ConflictException(`Phiếu ${rec!.code} đã được đối chiếu hết`);
        let take = left;
        if (params.explicitQuantity != null) take = params.explicitQuantity;
        else if (params.hasUncompletedSameSkuSiblings && left > params.orderQuantity) take = params.orderQuantity;
        if (params.maxQuantity != null) take = Math.min(take, params.maxQuantity);
        available.set(rec!.id, left - take);
        return { receiptId: rec!.id, receiptCode: rec!.code, allocatedQuantity: take };
      });
      return available;
    }

    const receipts = [
      { id: 61, code: 'PNK-A', product_quantity: 100 },
      { id: 62, code: 'PNK-B', product_quantity: 50 },
    ];
    const buildOrders = () => [
      { id: 7, code: 'LSX-X', status: 'IN_PROGRESS', product_id: 10, quantity: 100, pfo_id: 50 },
      { id: 8, code: 'LSX-Y', status: 'IN_PROGRESS', product_id: 10, quantity: 50, pfo_id: 50 },
    ];

    it('caps X at its plan when A+B are selected, leaving B for Y, then Y completes with B', async () => {
      const h = createHarness({ orders: buildOrders(), completedReceipts: receipts });
      const available = withStatefulClaims(h, receipts);

      const doneX = await h.service.finishProduction(7, { receipt_ids: [61, 62] }, { id: 1, name: 'Kho Demo' });
      expect(doneX.status).toBe('COMPLETED');
      expect(doneX.actual_received_quantity).toBe(100);
      expect(h.claimedCalls.map((c: any) => c.receiptId)).toEqual([61]);
      expect(h.claimedCalls[0].maxQuantity).toBe(100);
      expect(available.get(62)).toBe(50);

      h.claimedCalls.length = 0;
      const doneY = await h.service.finishProduction(8, { receipt_ids: [62] }, { id: 1, name: 'Kho Demo' });
      expect(doneY.status).toBe('COMPLETED');
      expect(doneY.actual_received_quantity).toBe(50);
      expect(available.get(62)).toBe(0);
    });

    it('rejects an explicit quantity above the plan remaining on the first completion when siblings exist', async () => {
      const h = createHarness({ orders: buildOrders(), completedReceipts: receipts });
      const available = withStatefulClaims(h, receipts);

      await expect(
        h.service.finishProduction(7, { receipt_ids: [61, 62], received_quantity: 150 }),
      ).rejects.toThrow(/vượt số lượng kế hoạch còn lại của lệnh LSX-X/);
      await expect(
        h.service.finishProduction(7, { receipt_id: 61, received_quantity: 150 } as any),
      ).rejects.toThrow(BadRequestException);
      expect(h.claimedCalls).toHaveLength(0);
      expect(available.get(61)).toBe(100);
    });

    it('keeps single-order over-plan receipts (no siblings) unchanged', async () => {
      const h = createHarness({
        orders: [{ id: 9, code: 'LSX-Z', status: 'IN_PROGRESS', product_id: 10, quantity: 100, pfo_id: 50 }],
        completedReceipts: [
          { id: 71, code: 'PNK-C', product_quantity: 60 },
          { id: 72, code: 'PNK-D', product_quantity: 60 },
        ],
      });
      withStatefulClaims(h, [
        { id: 71, code: 'PNK-C', product_quantity: 60 },
        { id: 72, code: 'PNK-D', product_quantity: 60 },
      ]);

      const done = await h.service.finishProduction(9, { receipt_ids: [71, 72] }, { id: 1, name: 'Kho Demo' });
      expect(done.actual_received_quantity).toBe(120);
      expect(h.claimedCalls.every((c: any) => c.maxQuantity === null)).toBe(true);
    });
  });
});
