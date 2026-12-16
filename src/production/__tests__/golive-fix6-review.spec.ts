import { BadRequestException } from '@nestjs/common';
import { ProductionService } from '../production.service';
import { WorkOrderStatus } from '../work-order.entity';
import { PfoStatus } from '../../planning/pfo.entity';
import { QcResult, QcStage } from '../../planning/pfo-qc-record.entity';

/**
 * GOLIVE-FIX6-REVIEW
 * - #1 Đóng lệnh thiếu (close_short + lý do) và tự hoàn tất khi hạn mức QC là giới hạn duy nhất.
 * - #3 Hạn mức QC cộng số đạt của mọi bản ghi FINAL_INCOMING không REJECT.
 */
describe('GOLIVE-FIX6-REVIEW — đóng lệnh thiếu & hạn mức QC cuối', () => {
  function createHarness(opts: { orders: any[]; qcRecords?: any[] }) {
    const orders = opts.orders.map((o) => ({ pfo_id: 50, product_id: 10, status: 'IN_PROGRESS', ...o }));
    const qcRecords = (opts.qcRecords || []).map((q, idx) => ({
      id: idx + 1, pfo_id: 50, qc_stage: QcStage.FINAL_INCOMING, ...q,
    }));
    const pfos: any[] = [{ id: 50, code: 'PFO-DEMO-50', status: PfoStatus.IN_PRODUCTION }];
    const imports: any[] = [];

    const prodRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) return orders.find((o) => Number(o.id) === Number(where.id)) ?? null;
        return null;
      }),
      find: jest.fn(async ({ where }: any) => {
        if (where?.pfo_id !== undefined) return orders.filter((o) => Number(o.pfo_id) === Number(where.pfo_id));
        if (where?.completion_receipt_id !== undefined) return [];
        return orders;
      }),
      save: jest.fn(async (entity: any) => {
        const idx = orders.findIndex((o) => Number(o.id) === Number(entity.id));
        if (idx >= 0) orders[idx] = { ...orders[idx], ...entity };
        return orders[idx] ?? entity;
      }),
    };
    const woRepo: any = {
      find: jest.fn(async ({ where }: any) => [{
        id: 100 + Number(where?.production_order_id),
        code: `WO-DEMO-${where?.production_order_id}`,
        production_order_id: where?.production_order_id,
        status: WorkOrderStatus.COMPLETED,
        steps: [{ id: 1, step_name: 'Đóng gói', status: 'COMPLETED' }],
      }]),
      save: jest.fn(async (w: any) => w),
    };
    const pfoRepo: any = {
      findOne: jest.fn(async ({ where }: any) => pfos.find((p) => Number(p.id) === Number(where?.id)) ?? null),
      save: jest.fn(async (p: any) => p),
    };
    const qcRepo: any = {
      findOne: jest.fn(async () => qcRecords[qcRecords.length - 1] ?? null),
      find: jest.fn(async ({ where }: any) =>
        qcRecords.filter((q) => q.pfo_id === where?.pfo_id && q.qc_stage === where?.qc_stage)),
    };
    const warehouseRepo: any = {
      createQueryBuilder: jest.fn(() => {
        const qb: any = {};
        ['select', 'where', 'orderBy', 'setLock'].forEach((m) => { qb[m] = jest.fn(() => qb); });
        qb.getMany = jest.fn(async () => [{ id: 1, code: 'KHO_TP' }]);
        return qb;
      }),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || entity;
        if (name === 'ProductionOrder') return prodRepo;
        if (name === 'WorkOrder') return woRepo;
        if (name === 'ProductionFulfillmentOrder') return pfoRepo;
        if (name === 'PfoQcRecord') return qcRepo;
        if (name === 'Warehouse') return warehouseRepo;
        return { findOne: jest.fn().mockResolvedValue(null), find: jest.fn().mockResolvedValue([]) };
      }),
    };
    prodRepo.manager = { ...manager, transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };

    const inventoryService: any = {
      findDraftGoodsIssuesForProductionOrder: jest.fn().mockResolvedValue([]),
      findReceiptsAndImportsForProductionOrder: jest.fn().mockResolvedValue({
        draftReceipts: [], completedReceipts: [], existingStockImports: [],
      }),
      adjustStock: jest.fn(async (...args: any[]) => {
        imports.push({ quantity: args[3], reference: args[4] });
        return { id: 900 + imports.length };
      }),
      hasOpenPurchaseOrdersForPfo: jest.fn().mockResolvedValue(false),
    };

    const service = Object.assign(Object.create(ProductionService.prototype), {
      prodRepo,
      woRepo,
      inventoryService,
      productsService: { getProductBOM: jest.fn().mockResolvedValue([]) },
    });
    const actor = { id: 1, name: 'Thủ kho Demo' };
    return { service, orders, imports, actor };
  }

  describe('#3 hạn mức QC cộng mọi bản ghi FINAL_INCOMING không REJECT', () => {
    it('cộng số đạt của nhiều đợt QC, bỏ bản ghi REJECT', async () => {
      const h = createHarness({
        orders: [{ id: 1, code: 'LSX-DEMO-01', quantity: 100 }],
        qcRecords: [
          { result: QcResult.CONDITIONAL_PASS, passed_quantity: 30, rejected_quantity: 10 },
          { result: QcResult.REJECT, passed_quantity: 0, rejected_quantity: 20 },
          { result: QcResult.CONDITIONAL_PASS, passed_quantity: 25, rejected_quantity: 5 },
        ],
      });
      const preview = await h.service.getCompletionPreview(1);
      expect(preview.qc_remaining_quantity).toBe(55);
      expect(preview.max_direct_receipt_quantity).toBe(55);

      await expect(
        h.service.finishProduction(1, { received_quantity: 56 }, h.actor),
      ).rejects.toThrow('vượt số lượng đạt còn lại của QC cuối (55)');
    });

    it('chặn khi chỉ có bản ghi REJECT (không có số đạt)', async () => {
      const h = createHarness({
        orders: [{ id: 2, code: 'LSX-DEMO-02', quantity: 10 }],
        qcRecords: [{ result: QcResult.REJECT, passed_quantity: 0, rejected_quantity: 10 }],
      });
      await expect(h.service.finishProduction(2, {}, h.actor)).rejects.toThrow('REJECT');
    });

    it('chỉ có bản ghi PASS thì không giới hạn theo QC', async () => {
      const h = createHarness({
        orders: [{ id: 3, code: 'LSX-DEMO-03', quantity: 10 }],
        qcRecords: [{ result: QcResult.PASS, passed_quantity: 4, rejected_quantity: 0 }],
      });
      const preview = await h.service.getCompletionPreview(3);
      expect(preview.qc_remaining_quantity).toBeNull();
      expect(preview.max_direct_receipt_quantity).toBe(10);
    });
  });

  describe('#1 đóng lệnh thiếu', () => {
    it('tự hoàn tất khi QC đã kiểm hết kế hoạch và lần nhập dùng hết số đạt', async () => {
      const h = createHarness({
        orders: [{ id: 4, code: 'LSX-DEMO-04', quantity: 100 }],
        qcRecords: [{ result: QcResult.CONDITIONAL_PASS, passed_quantity: 80, rejected_quantity: 20 }],
      });
      const done = await h.service.finishProduction(4, {}, h.actor);
      expect(h.imports).toEqual([{ quantity: 80, reference: 'LSX-DEMO-04' }]);
      expect(done.status).toBe('COMPLETED');
      expect(done.actual_received_quantity).toBe(80);
      expect(done.completion_note).toContain('Tự hoàn tất theo số đạt QC cuối (80/100)');
    });

    it('không tự hoàn tất khi QC mới kiểm một phần kế hoạch', async () => {
      const h = createHarness({
        orders: [{ id: 5, code: 'LSX-DEMO-05', quantity: 100 }],
        qcRecords: [{ result: QcResult.CONDITIONAL_PASS, passed_quantity: 40, rejected_quantity: 10 }],
      });
      const partial = await h.service.finishProduction(5, {}, h.actor);
      expect(partial.status).toBe('IN_PROGRESS');
      expect(partial.actual_received_quantity).toBe(40);
    });

    it('không tự hoàn tất khi REJECT rồi kiểm lại hàng làm lại (không đếm trùng lượng đã kiểm)', async () => {
      const h = createHarness({
        orders: [{ id: 7, code: 'LSX-DEMO-07', quantity: 100 }],
        qcRecords: [
          { result: QcResult.REJECT, passed_quantity: 0, rejected_quantity: 100 },
          { result: QcResult.PASS, passed_quantity: 40, rejected_quantity: 0 },
        ],
      });
      const partial = await h.service.finishProduction(7, {}, h.actor);
      expect(h.imports).toEqual([{ quantity: 40, reference: 'LSX-DEMO-07' }]);
      expect(partial.status).toBe('IN_PROGRESS');
      expect(partial.actual_received_quantity).toBe(40);
    });

    it('đóng thiếu không nhập thêm: hoàn tất với số đã nhập và lưu lý do', async () => {
      const h = createHarness({
        orders: [{ id: 6, code: 'LSX-DEMO-06', quantity: 100, actual_received_quantity: 40 }],
        qcRecords: [{ result: QcResult.CONDITIONAL_PASS, passed_quantity: 40, rejected_quantity: 10 }],
      });
      const preview = await h.service.getCompletionPreview(6);
      expect(preview.can_complete).toBe(false);
      expect(preview.can_close_short).toBe(true);

      const done = await h.service.finishProduction(
        6, { close_short: true, close_short_reason: 'Thiếu vải test, đóng lệnh' }, h.actor,
      );
      expect(h.imports).toHaveLength(0);
      expect(done.status).toBe('COMPLETED');
      expect(done.actual_received_quantity).toBe(40);
      expect(done.completion_note).toBe('Đóng thiếu (40/100): Thiếu vải test, đóng lệnh');
    });

    it('đóng thiếu kèm số lượng nhập: nhập phần cuối rồi hoàn tất dù chưa đủ kế hoạch', async () => {
      const h = createHarness({ orders: [{ id: 7, code: 'LSX-DEMO-07', quantity: 100, actual_received_quantity: 50 }] });
      const done = await h.service.finishProduction(
        7, { received_quantity: 20, close_short: true, close_short_reason: 'Hỏng máy test' }, h.actor,
      );
      expect(h.imports).toEqual([{ quantity: 20, reference: 'LSX-DEMO-07' }]);
      expect(done.status).toBe('COMPLETED');
      expect(done.actual_received_quantity).toBe(70);
    });

    it('bắt buộc lý do ≥ 5 ký tự và phải có thành phẩm đã nhập', async () => {
      const h = createHarness({
        orders: [
          { id: 8, code: 'LSX-DEMO-08', quantity: 100, actual_received_quantity: 10 },
          { id: 9, code: 'LSX-DEMO-09', quantity: 100, pfo_id: 51 },
        ],
      });
      await expect(
        h.service.finishProduction(8, { close_short: true, close_short_reason: ' abc ' }, h.actor),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.service.finishProduction(9, { close_short: true, close_short_reason: 'Không sản xuất test' }, h.actor),
      ).rejects.toThrow('chưa nhập thành phẩm nào');
      expect(h.orders.find((o) => o.id === 8).status).toBe('IN_PROGRESS');
    });
  });
});
