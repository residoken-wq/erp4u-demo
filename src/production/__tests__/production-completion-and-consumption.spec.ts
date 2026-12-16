import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProductionService } from '../production.service';
import { ProductionOrder } from '../entities/production-order.entity';
import { WorkOrder, WorkOrderStatus } from '../work-order.entity';
import { WorkOrderStep } from '../work-order-step.entity';
import { ProductionConsumption } from '../entities/production-consumption.entity';
import { ProductionConsumptionItem } from '../entities/production-consumption-item.entity';
import { PfoQcRecord, QcResult, QcStage } from '../../planning/pfo-qc-record.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { Product } from '../../products/product.entity';

describe('ProductionService — Step Status, Completion Preview & Boundary Guards (TEST-COV4)', () => {
  function createHarness(overrides?: {
    orders?: any[];
    workOrders?: any[];
    steps?: any[];
    qcRecords?: any[];
    consumptions?: any[];
    draftIssues?: any[];
    receiptLookup?: { draftReceipts: any[]; completedReceipts: any[]; existingStockImports: any[] };
    lockedSourceMap?: Map<number, any>;
  }) {
    const orders = (overrides?.orders ?? []).map((o) => ({ ...o }));
    const workOrders = (overrides?.workOrders ?? []).map((w) => ({ ...w }));
    const steps = (overrides?.steps ?? []).map((s) => ({ ...s }));
    const qcRecords = (overrides?.qcRecords ?? []).map((q) => ({ ...q }));
    const consumptions = (overrides?.consumptions ?? []).map((c) => ({ ...c }));

    const prodRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) return orders.find((o) => o.id === where.id) ?? null;
        if (where?.completion_idempotency_key) {
          return orders.find((o) => o.completion_idempotency_key === where.completion_idempotency_key) ?? null;
        }
        return null;
      }),
      find: jest.fn(async () => orders.filter((o) => o.completion_receipt_id != null)),
    };

    const woRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const wo = workOrders.find((w) => w.id === where?.id);
        if (!wo) return null;
        return { ...wo, steps: steps.filter((s) => s.work_order_id === wo.id) };
      }),
      find: jest.fn(async ({ where }: any) =>
        workOrders
          .filter((w) => w.production_order_id === where?.production_order_id)
          .map((wo) => ({ ...wo, steps: steps.filter((s) => s.work_order_id === wo.id) })),
      ),
      save: jest.fn(async (wo: any) => {
        const idx = workOrders.findIndex((w) => w.id === wo.id);
        if (idx >= 0) workOrders[idx] = { ...workOrders[idx], ...wo };
        return wo;
      }),
    };

    const stepRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const step = steps.find((s) => s.id === where?.id);
        if (!step) return null;
        const wo = workOrders.find((w) => w.id === step.work_order_id) ?? null;
        return { ...step, work_order: wo };
      }),
      save: jest.fn(async (step: any) => {
        const idx = steps.findIndex((s) => s.id === step.id);
        if (idx >= 0) steps[idx] = { ...steps[idx], ...step };
        return step;
      }),
    };

    const consRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        consumptions.find((c) => c.idempotency_key === where?.idempotency_key) ?? null,
      ),
    };
    const consItemRepo: any = {
      find: jest.fn(async () => []),
    };
    const qcRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        qcRecords.find((q) => q.pfo_id === where?.pfo_id && q.qc_stage === where?.qc_stage) ?? null,
      ),
      find: jest.fn(async ({ where }: any) =>
        qcRecords.filter((q) => q.pfo_id === where?.pfo_id && q.qc_stage === where?.qc_stage),
      ),
    };
    const pfoRepo: any = {
      findOne: jest.fn(async () => null),
    };
    const productRepo: any = {
      findOne: jest.fn(async () => null),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === ProductionOrder) return prodRepo;
        if (entity === WorkOrder) return woRepo;
        if (entity === WorkOrderStep) return stepRepo;
        if (entity === ProductionConsumption) return consRepo;
        if (entity === ProductionConsumptionItem) return consItemRepo;
        if (entity === PfoQcRecord) return qcRepo;
        if (entity === ProductionFulfillmentOrder) return pfoRepo;
        if (entity === Product) return productRepo;
        throw new Error(`Unexpected entity ${entity?.name}`);
      }),
    };

    prodRepo.manager = {
      ...manager,
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };
    stepRepo.manager = {
      ...manager,
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };

    const inventoryService: any = {
      findDraftGoodsIssuesForProductionOrder: jest.fn(async () => overrides?.draftIssues ?? []),
      findReceiptsAndImportsForProductionOrder: jest.fn(
        async () =>
          overrides?.receiptLookup ?? {
            draftReceipts: [],
            completedReceipts: [],
            existingStockImports: [],
          },
      ),
      lockAndFetchConfirmedIssueItemsForOrder: jest.fn(
        async () => overrides?.lockedSourceMap ?? new Map(),
      ),
    };

    const service: ProductionService = Object.assign(
      Object.create(ProductionService.prototype),
      {
        prodRepo,
        woRepo,
        stepRepo,
        inventoryService,
        productsService: { getProductBOM: jest.fn(async () => []) },
      },
    );

    return { service, workOrders, steps };
  }

  describe('updateStepStatus', () => {
    it('rejects invalid step status and missing step', async () => {
      const { service } = createHarness();
      await expect(service.updateStepStatus(1, 'INVALID_STATUS')).rejects.toThrow(BadRequestException);
      await expect(service.updateStepStatus(999, 'IN_PROGRESS')).rejects.toThrow(NotFoundException);
    });

    it.each(['COMPLETED', 'CANCELLED', 'PLANNED'])(
      'blocks step updates when ProductionOrder is in %s status',
      async (orderStatus) => {
        const { service } = createHarness({
          orders: [{ id: 10, status: orderStatus }],
          workOrders: [{ id: 20, production_order_id: 10, status: WorkOrderStatus.PENDING }],
          steps: [{ id: 30, work_order_id: 20, step_name: 'Cắt', status: 'PENDING' }],
        });
        await expect(service.updateStepStatus(30, 'IN_PROGRESS')).rejects.toThrow(BadRequestException);
      },
    );

    it('blocks step updates when WorkOrder is CANCELLED', async () => {
      const { service } = createHarness({
        orders: [{ id: 10, status: 'IN_PROGRESS' }],
        workOrders: [{ id: 20, production_order_id: 10, status: WorkOrderStatus.CANCELLED }],
        steps: [{ id: 30, work_order_id: 20, step_name: 'Cắt', status: 'PENDING' }],
      });
      await expect(service.updateStepStatus(30, 'COMPLETED')).rejects.toThrow(
        'Không thể cập nhật công đoạn của WorkOrder đã hủy',
      );
    });

    it('rolls WorkOrder status across IN_PROGRESS, COMPLETED, and PENDING as steps change', async () => {
      const { service, workOrders, steps } = createHarness({
        orders: [{ id: 10, status: 'IN_PROGRESS' }],
        workOrders: [{ id: 20, production_order_id: 10, status: WorkOrderStatus.PENDING }],
        steps: [
          { id: 30, work_order_id: 20, step_name: 'Cắt', status: 'PENDING' },
          { id: 31, work_order_id: 20, step_name: 'May', status: 'PENDING' },
        ],
      });

      const s1 = await service.updateStepStatus(30, 'IN_PROGRESS', { note: 'Bắt đầu cắt' });
      expect(s1.actual_start).toBeInstanceOf(Date);
      expect(workOrders[0].status).toBe(WorkOrderStatus.IN_PROGRESS);

      await service.updateStepStatus(30, 'COMPLETED');
      const s2 = await service.updateStepStatus(31, 'COMPLETED');
      expect(s2.actual_end).toBeInstanceOf(Date);
      expect(workOrders[0].status).toBe(WorkOrderStatus.COMPLETED);

      // Revert both back to PENDING -> WorkOrder returns to PENDING
      await service.updateStepStatus(30, 'PENDING');
      await service.updateStepStatus(31, 'PENDING');
      expect(steps.every((s) => s.status === 'PENDING')).toBe(true);
      expect(workOrders[0].status).toBe(WorkOrderStatus.PENDING);
    });
  });

  describe('getCompletionPreview', () => {
    it('throws NotFoundException when order does not exist', async () => {
      const { service } = createHarness();
      await expect(service.getCompletionPreview(404)).rejects.toThrow(NotFoundException);
    });

    it('reports blockers for incomplete steps, draft issues, QC REJECT, and draft receipts', async () => {
      const { service } = createHarness({
        orders: [{ id: 1, code: 'LSX-01', status: 'IN_PROGRESS', product_id: 5, pfo_id: 9, quantity: 20 }],
        workOrders: [{ id: 2, code: 'WO-01', production_order_id: 1, status: WorkOrderStatus.IN_PROGRESS }],
        steps: [{ id: 3, work_order_id: 2, step_name: 'May', status: 'IN_PROGRESS' }],
        draftIssues: [{ id: 7, code: 'PX-DRAFT', type: 'PRODUCTION', status: 'DRAFT' }],
        qcRecords: [{ id: 8, pfo_id: 9, qc_stage: QcStage.FINAL_INCOMING, result: QcResult.REJECT }],
        receiptLookup: {
          draftReceipts: [{ id: 11, code: 'PN-DRAFT' }],
          completedReceipts: [],
          existingStockImports: [],
        },
      });

      const preview = await service.getCompletionPreview(1);
      expect(preview.can_complete).toBe(false);
      expect(preview.requires_reconciliation).toBe(false);
      expect(preview.incomplete_steps).toHaveLength(1);
      expect(preview.draft_goods_issues).toHaveLength(1);
      expect(preview.draft_goods_receipts).toHaveLength(1);
      expect(preview.block_reasons.length).toBe(4);
    });

    it('allows completion and flags requires_reconciliation when completed receipt exists with no blockers', async () => {
      const { service } = createHarness({
        orders: [{ id: 2, code: 'LSX-02', status: 'IN_PROGRESS', product_id: 5, quantity: 10 }],
        workOrders: [{ id: 2, code: 'WO-02', production_order_id: 2, status: WorkOrderStatus.COMPLETED }],
        steps: [{ id: 4, work_order_id: 2, step_name: 'Hoàn thiện', status: 'COMPLETED' }],
        receiptLookup: {
          draftReceipts: [],
          completedReceipts: [{ id: 88, code: 'PN-88' }],
          existingStockImports: [],
        },
      });

      const preview = await service.getCompletionPreview(2);
      expect(preview.can_complete).toBe(true);
      expect(preview.requires_reconciliation).toBe(true);
      expect(preview.block_reasons).toEqual([]);
    });
  });

  describe('recordConsumption & finishProduction input boundary guards', () => {
    it('rejects empty items, non-positive quantity, mismatched idempotency order, and missing source line', async () => {
      const { service } = createHarness({
        orders: [{ id: 1, code: 'LSX-01', status: 'IN_PROGRESS', assigned_supplier_id: null }],
        consumptions: [{ id: 50, production_order_id: 99, idempotency_key: 'USED-ELSEWHERE' }],
      });

      await expect(service.recordConsumption(1, { items: [] })).rejects.toThrow(BadRequestException);
      await expect(
        service.recordConsumption(1, { items: [{ goods_issue_item_id: 0, quantity: 2 }] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.recordConsumption(1, { items: [{ goods_issue_item_id: 10, quantity: 0 }] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.recordConsumption(1, {
          idempotency_key: 'USED-ELSEWHERE',
          items: [{ goods_issue_item_id: 10, quantity: 1 }],
        }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.recordConsumption(1, { items: [{ goods_issue_item_id: 999, quantity: 1 }] }),
      ).rejects.toThrow('Dòng xuất kho nguồn #999 không tồn tại hoặc không thuộc lệnh sản xuất này');
    });

    it('rejects missing order, non-positive received_quantity, and invalid receipt_id in finishProduction', async () => {
      const { service } = createHarness({
        orders: [{ id: 1, code: 'LSX-01', status: 'IN_PROGRESS', product_id: 5, quantity: 10 }],
        workOrders: [{ id: 2, code: 'WO-01', production_order_id: 1, status: WorkOrderStatus.COMPLETED }],
        steps: [{ id: 3, work_order_id: 2, step_name: 'Đóng gói', status: 'COMPLETED' }],
      });

      await expect(service.finishProduction(999, { received_quantity: 10 })).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.finishProduction(1, { received_quantity: 0 })).rejects.toThrow(
        'Lượng thực nhận thành phẩm phải lớn hơn 0',
      );
      await expect(service.finishProduction(1, { received_quantity: -3 })).rejects.toThrow(
        'Lượng thực nhận thành phẩm phải lớn hơn 0',
      );
      await expect(service.finishProduction(1, { receipt_id: -1 })).rejects.toThrow(
        'receipt_id không hợp lệ',
      );
    });
  });
});
