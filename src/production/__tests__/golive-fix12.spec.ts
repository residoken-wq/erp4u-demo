jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);

import { BadRequestException, ConflictException } from '@nestjs/common';
import { InventoryService } from '../../inventory/inventory.service';
import {
  GoodsIssue,
  GoodsIssueDeliveryMode,
  GoodsIssueStatus,
  GoodsIssueType,
} from '../../inventory/entities/goods-issue.entity';
import { GoodsIssueItem } from '../../inventory/entities/goods-issue-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../../inventory/entities/goods-receipt-item.entity';
import { ProductionOrderIssueAllocation } from '../../inventory/entities/production-order-issue-allocation.entity';
import { ProductionOrderReceiptAllocation } from '../../inventory/entities/production-order-receipt-allocation.entity';
import { StockHistory } from '../../inventory/stock-history.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Warehouse } from '../../inventory/entities/warehouse.entity';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { ProductionService } from '../production.service';
import { ProductionOrder } from '../entities/production-order.entity';
import { WorkOrder, WorkOrderStatus } from '../work-order.entity';
import { WorkOrderStep } from '../work-order-step.entity';
import { OutsourcingAssignment, AssignmentStatus } from '../entities/outsourcing-assignment.entity';
import { ProductionConsumption } from '../entities/production-consumption.entity';
import { ProductionConsumptionItem } from '../entities/production-consumption-item.entity';
import { PlanningService } from '../../planning/planning.service';
import { PfoStatus, ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { PfoMaterialRequirement } from '../../planning/pfo-material-requirement.entity';
import { PfoMilestone, MilestoneStatus } from '../../planning/pfo-milestone.entity';
import { PfoQcRecord, QcResult, QcStage } from '../../planning/pfo-qc-record.entity';
import { PurchaseOrder, POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { SalesOrderItem } from '../../sales/sales-order-item.entity';
import { recalculateProductionOrderStatus } from '../../common/utils/production-order-status.util';

function matchesWhere(row: any, where: any): boolean {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((clause) => matchesWhere(row, clause));
  return Object.entries(where).every(([k, v]) => {
    if (v === undefined) return true;
    if (v && typeof v === 'object' && '@instanceof' in v) {
      if (Array.isArray((v as any)._value)) return (v as any)._value.includes(row[k]);
      if (Array.isArray((v as any).value)) return (v as any).value.includes(row[k]);
    }
    if (v && typeof v === 'object' && Array.isArray((v as any)._value)) {
      return (v as any)._value.includes(row[k]);
    }
    if (v && typeof v === 'object' && Array.isArray((v as any).value)) {
      return (v as any).value.includes(row[k]);
    }
    if (v === null) return row[k] == null;
    return row[k] === v;
  });
}

function buildFix12Harness() {
  const advisoryLocks: Array<{ ns: number; key: string }> = [];
  const state = {
    pfos: [
      { id: 10, code: 'PFO-DEMO-10', status: PfoStatus.MATERIAL_PREP, sales_order_id: 500, progress: 0 },
    ] as any[],
    pfoReqs: [
      {
        id: 101,
        pfo_id: 10,
        material_id: 50,
        material_code: 'NPL-50',
        planned_quantity: 20,
        issued_quantity: 0,
      },
    ] as any[],
    milestones: [] as any[],
    orders: [
      {
        id: 1,
        code: 'LSX-DEMO-01',
        product_id: 20,
        pfo_id: 10,
        assigned_supplier_id: null,
        quantity: 10,
        status: 'PLANNED',
        actual_received_quantity: null,
        bom_snapshot: [{ material_id: 50, quantity: 2, waste_percent: 0 }],
      },
    ] as any[],
    workOrders: [] as any[],
    steps: [] as any[],
    assignments: [] as any[],
    products: [{ id: 20, sku: 'SP-DEMO-20', name: 'Áo Demo 01', cost_price: 50000, quantity_in_stock: 0 }] as any[],
    materials: [{ id: 50, code: 'NPL-50', name: 'Vải Demo 01', cost_price: 10000, quantity_in_stock: 100 }] as any[],
    warehouses: [
      { id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] },
      { id: 2, code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] },
    ] as any[],
    stocks: [
      { id: 1, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 50, quantity: 100 },
      { id: 2, warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 20, quantity: 0 },
    ] as any[],
    histories: [] as any[],
    issues: [] as any[],
    issueItems: [] as any[],
    issueAllocs: [] as any[],
    receipts: [] as any[],
    receiptItems: [] as any[],
    receiptAllocs: [] as any[],
    consumptions: [] as any[],
    consumptionItems: [] as any[],
    qcRecords: [] as any[],
    pos: [] as any[],
    poItems: [] as any[],
    nextId: 1000,
  };

  function makeRepo(list: any[], hydrate?: (row: any, relations?: string[]) => any) {
    const repo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where, relations }: any = {}) =>
        list
          .filter((r) => matchesWhere(r, where))
          .map((r) => (hydrate ? hydrate({ ...r }, relations) : { ...r })),
      ),
      findOne: jest.fn(async ({ where, relations, order }: any = {}) => {
        let matches = list.filter((r) => matchesWhere(r, where));
        if (order?.id === 'DESC') matches = [...matches].sort((a, b) => b.id - a.id);
        const found = matches[0];
        if (!found) return null;
        return hydrate ? hydrate({ ...found }, relations) : { ...found };
      }),
      save: jest.fn(async (data: any) => {
        const items = Array.isArray(data) ? data : [data];
        const saved = items.map((row) => {
          if (!row.id) {
            const created = { ...row, id: ++state.nextId };
            list.push(created);
            return hydrate ? hydrate({ ...created }) : { ...created };
          }
          const idx = list.findIndex((x) => Number(x.id) === Number(row.id));
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...row };
            return hydrate ? hydrate({ ...list[idx] }) : { ...list[idx] };
          }
          list.push({ ...row });
          return hydrate ? hydrate({ ...row }) : { ...row };
        });
        return Array.isArray(data) ? saved : saved[0];
      }),
      update: jest.fn(async (idOrWhere: any, patch: any) => {
        for (const r of list) {
          if (typeof idOrWhere === 'number' ? r.id === idOrWhere : matchesWhere(r, idOrWhere)) {
            Object.assign(r, patch);
          }
        }
        return { affected: 1 };
      }),
      delete: jest.fn(async (id: number) => {
        const idx = list.findIndex((r) => Number(r.id) === Number(id));
        if (idx >= 0) list.splice(idx, 1);
        return { affected: idx >= 0 ? 1 : 0 };
      }),
      remove: jest.fn(async (rows: any) => {
        const arr = Array.isArray(rows) ? rows : [rows];
        for (const row of arr) {
          const idx = list.findIndex((r) => Number(r.id) === Number(row.id));
          if (idx >= 0) list.splice(idx, 1);
        }
      }),
    };
    return repo;
  }

  const pfoRepo = makeRepo(state.pfos, (pfo, relations) => ({
    ...pfo,
    ...(relations?.includes('milestones')
      ? { milestones: state.milestones.filter((m) => m.pfo_id === pfo.id) }
      : {}),
  }));
  const pfoReqRepo = makeRepo(state.pfoReqs);
  const milestoneRepo = makeRepo(state.milestones);
  const prodRepo = makeRepo(state.orders, (o, relations) => ({
    ...o,
    ...(relations?.includes('product')
      ? { product: state.products.find((p) => p.id === o.product_id) }
      : {}),
    ...(relations?.includes('pfo') ? { pfo: state.pfos.find((p) => p.id === o.pfo_id) } : {}),
    ...(relations?.includes('work_orders')
      ? {
          work_orders: state.workOrders
            .filter((w) => w.production_order_id === o.id)
            .map((w) => ({
              ...w,
              steps: state.steps.filter((s) => s.work_order_id === w.id),
            })),
        }
      : {}),
  }));
  const woRepo = makeRepo(state.workOrders, (w, relations) => ({
    ...w,
    ...(relations?.includes('steps')
      ? { steps: state.steps.filter((s) => s.work_order_id === w.id) }
      : {}),
  }));
  const stepRepo = makeRepo(state.steps, (s, relations) => ({
    ...s,
    ...(relations?.includes('work_order')
      ? { work_order: state.workOrders.find((w) => w.id === s.work_order_id) || null }
      : {}),
  }));
  const assignRepo = makeRepo(state.assignments);
  const productRepo = makeRepo(state.products);
  const materialRepo = makeRepo(state.materials);
  const warehouseRepo = makeRepo(state.warehouses);
  const stockRepo = makeRepo(state.stocks);
  const historyRepo = makeRepo(state.histories);
  const giRepo = makeRepo(state.issues, (gi, relations) => ({
    ...gi,
    ...(relations?.includes('items')
      ? {
          items: state.issueItems
            .filter((it) => it.issue_id === gi.id)
            .map((it) => ({
              ...it,
              material: state.materials.find((m) => m.id === it.material_id),
            })),
        }
      : {}),
  }));
  const giItemRepo = makeRepo(state.issueItems);
  const issueAllocRepo = makeRepo(state.issueAllocs);
  const receiptRepo = makeRepo(state.receipts, (r, relations) => ({
    ...r,
    ...(relations?.includes('items')
      ? { items: state.receiptItems.filter((it) => it.receipt_id === r.id) }
      : {}),
  }));
  receiptRepo.createQueryBuilder = jest.fn(() => {
    const qb: any = {
      leftJoinAndSelect: jest.fn(() => qb),
      where: jest.fn(() => qb),
      andWhere: jest.fn(() => qb),
      orderBy: jest.fn(() => qb),
      addOrderBy: jest.fn(() => qb),
      getMany: jest.fn(async () => []),
    };
    return qb;
  });
  const receiptItemRepo = makeRepo(state.receiptItems);
  const receiptAllocRepo = makeRepo(state.receiptAllocs);
  const consRepo = makeRepo(state.consumptions, (c, relations) => ({
    ...c,
    ...(relations?.includes('items')
      ? { items: state.consumptionItems.filter((it) => it.consumption_id === c.id) }
      : {}),
  }));
  const consItemRepo = makeRepo(state.consumptionItems);
  const qcRepo = makeRepo(state.qcRecords);
  const poRepo = makeRepo(state.pos);
  const poItemRepo = makeRepo(state.poItems);
  const soItemRepo = makeRepo([]);
  const soRepo = makeRepo([{ id: 500, status: 'CONFIRMED' }]);

  const repoByName: Record<string, any> = {
    ProductionFulfillmentOrder: pfoRepo,
    PfoMaterialRequirement: pfoReqRepo,
    PfoMilestone: milestoneRepo,
    ProductionOrder: prodRepo,
    WorkOrder: woRepo,
    WorkOrderStep: stepRepo,
    OutsourcingAssignment: assignRepo,
    Product: productRepo,
    Material: materialRepo,
    Warehouse: warehouseRepo,
    InventoryStock: stockRepo,
    StockHistory: historyRepo,
    GoodsIssue: giRepo,
    GoodsIssueItem: giItemRepo,
    ProductionOrderIssueAllocation: issueAllocRepo,
    GoodsReceipt: receiptRepo,
    GoodsReceiptItem: receiptItemRepo,
    ProductionOrderReceiptAllocation: receiptAllocRepo,
    ProductionConsumption: consRepo,
    ProductionConsumptionItem: consItemRepo,
    PfoQcRecord: qcRepo,
    PurchaseOrder: poRepo,
    PurchaseOrderItem: poItemRepo,
    SalesOrder: soRepo,
    SalesOrderItem: soItemRepo,
  };

  const manager: any = {
    connection: { options: { type: 'postgres' } },
    query: jest.fn(async (sql: string, params: any[]) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        advisoryLocks.push({ ns: params[0], key: params[1] });
      }
      return [];
    }),
    getRepository: jest.fn((entity: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repoByName[name] ?? null;
    }),
    findOne: jest.fn(async (entity: any, opts: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repoByName[name]?.findOne(opts) ?? null;
    }),
    update: jest.fn(async (entity: any, where: any, patch: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repoByName[name]?.update(where, patch) ?? { affected: 0 };
    }),
  };

  const txWrapper = {
    getRepository: manager.getRepository,
    transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
  };
  for (const r of Object.values(repoByName)) {
    r.manager = txWrapper;
  }

  const invService = new InventoryService(
    historyRepo,
    stockRepo,
    productRepo,
    materialRepo,
    receiptRepo,
    receiptItemRepo,
    {} as any,
    {} as any,
    poRepo,
    poItemRepo,
    {} as any,
    giRepo,
    giItemRepo,
    makeRepo([]),
    makeRepo([]),
    { getProductBOM: jest.fn(async () => []) } as any,
    { createTransaction: jest.fn() } as any,
    { findOne: jest.fn(async () => null) } as any,
    undefined,
    undefined,
    undefined,
    { assertActiveWarehouse: jest.fn(async (code: string) => state.warehouses.find((w) => w.code === code)), assertAllowedItemType: jest.fn() } as any,
  );

  const prodService = new ProductionService(
    prodRepo,
    woRepo,
    stepRepo,
    assignRepo,
    invService,
    { getProductBOM: jest.fn(async () => [{ material_id: 50, quantity: 2, waste_percent: 0 }]), getRoutings: jest.fn(async () => []) } as any,
    consRepo,
  );

  const planningService = new PlanningService(
    pfoRepo,
    qcRepo,
    soRepo,
    soItemRepo,
    poRepo,
    poItemRepo,
    woRepo,
    {} as any,
    {} as any,
    invService,
    {} as any,
  );

  return { state, advisoryLocks, manager, invService, prodService, planningService };
}

describe('GOLIVE-FIX12: Production PXK idempotency, order status sync, and step/PFO guards', () => {
  describe('33-08: GoodsIssue client_request_id & PFO issued_quantity sync in transaction', () => {
    it('requires client_request_id for PFO/ProductionOrder GoodsIssue, replays same payload idempotently, and rejects mismatched payload', async () => {
      const h = buildFix12Harness();

      await expect(
        h.invService.createGoodsIssue({
          type: GoodsIssueType.PRODUCTION,
          pfo_id: 10,
          production_order_id: 1,
          items: [{ material_id: 50, quantity: 5 }],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        h.invService.createGoodsIssue({
          type: GoodsIssueType.PRODUCTION,
          pfo_id: 10,
          client_request_id: 'invalid key with spaces',
          items: [{ material_id: 50, quantity: 5 }],
        }),
      ).rejects.toThrow(BadRequestException);

      const first = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        client_request_id: 'pxk-pfo10-attempt-1',
        issue_date: '2026-12-15',
        note: 'Xuất đợt 1',
        items: [{ material_id: 50, quantity: 8 }],
      });

      const replay = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        client_request_id: 'pxk-pfo10-attempt-1',
        issue_date: '2026-12-15',
        note: 'Xuất đợt 1',
        items: [{ material_id: 50, quantity: 8 }],
      });

      expect(replay.id).toBe(first.id);
      expect(h.state.issues).toHaveLength(1);
      expect(h.advisoryLocks).toContainEqual({ ns: 22, key: 'pxk-pfo10-attempt-1' });

      await expect(
        h.invService.createGoodsIssue({
          type: GoodsIssueType.PRODUCTION,
          pfo_id: 10,
          production_order_id: 1,
          client_request_id: 'pxk-pfo10-attempt-1',
          issue_date: '2026-12-15',
          note: 'Xuất đợt 1',
          items: [{ material_id: 50, quantity: 12 }],
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('updates PfoMaterialRequirement.issued_quantity inside the same transaction as GoodsIssue confirmation and merged PFO issue', async () => {
      const h = buildFix12Harness();
      const gi = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        client_request_id: 'pxk-sync-pfo-1',
        items: [{ material_id: 50, quantity: 6 }],
      });

      await h.invService.confirmGoodsIssue(gi.id, 'Thủ kho Demo');

      expect(h.state.pfoReqs[0].issued_quantity).toBe(6);
      expect(h.state.stocks.find((s) => s.warehouse_code === 'KHO_NPL')!.quantity).toBe(94);

      const merged = await h.invService.issueMaterialForPfoRequirement({
        reqId: 101,
        issueQty: 4,
        client_request_id: 'req-101-issue-2',
        updated_by: 'Thủ kho Demo',
      });
      expect(merged.issued_quantity).toBe(10);
      expect(h.state.pfoReqs[0].issued_quantity).toBe(10);
      expect(h.state.stocks.find((s) => s.warehouse_code === 'KHO_NPL')!.quantity).toBe(90);
      expect(h.state.issues).toHaveLength(2);
    });
  });

  describe('33-09: Shared recalculateProductionOrderStatus across warehouse and production operations', () => {
    it('keeps PLANNED after GoodsIssue confirm (start is explicit), stays IN_PROGRESS through consumption/TP import, and never auto-completes', async () => {
      const h = buildFix12Harness();

      // 1. Confirm PXK -> giữ PLANNED, người dùng bấm Bắt đầu
      const gi = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        client_request_id: 'pxk-3309-1',
        items: [{ material_id: 50, quantity: 10 }],
      });
      await h.invService.confirmGoodsIssue(gi.id, 'Kho Demo');
      expect(h.state.orders[0].status).toBe('PLANNED');

      // 2. Người dùng bấm Bắt đầu (giả lập), ghi tiêu hao -> giữ IN_PROGRESS
      h.state.orders[0].status = 'IN_PROGRESS';
      const issueItem = h.state.issueItems.find((it) => it.issue_id === gi.id);
      await h.prodService.recordConsumption(
        1,
        { items: [{ goods_issue_item_id: issueItem.id, quantity: 6 }] },
        { id: 1, name: 'Sản xuất Demo' },
      );
      expect(h.state.orders[0].status).toBe('IN_PROGRESS');

      // 3. Partial TP import via adjustStock -> stays IN_PROGRESS
      await h.invService.adjustStock(
        'IMPORT',
        'PRODUCT',
        20,
        4,
        'LSX-DEMO-01',
        'Nhập TP đợt 1',
        'KHO_TP',
        'Kho Demo',
      );
      expect(h.state.orders[0].status).toBe('IN_PROGRESS');

      // 4. Remaining TP import (10/10) -> vẫn IN_PROGRESS; hoàn tất qua finishProduction
      await h.invService.adjustStock(
        'IMPORT',
        'PRODUCT',
        20,
        6,
        'LSX-DEMO-01',
        'Nhập TP đợt 2',
        'KHO_TP',
        'Kho Demo',
      );
      expect(h.state.orders[0].status).toBe('IN_PROGRESS');
    });

    it('transitions PLANNED -> IN_PROGRESS when confirming a partial GoodsReceipt linked to the order', async () => {
      const h = buildFix12Harness();
      h.state.receipts.push({
        id: 700,
        code: 'PNK-DEMO-700',
        status: GoodsReceiptStatus.DRAFT,
        pfo_id: 10,
        production_order_id: 1,
        shipping_fee: 0,
      });
      h.state.receiptItems.push({
        id: 7001,
        receipt_id: 700,
        product_id: 20,
        production_order_id: 1,
        quantity: 3,
      });

      await h.invService.confirmReceipt(700, undefined, 'KHO_TP', 'Kho Demo');
      expect(h.state.orders[0].status).toBe('IN_PROGRESS');
    });

    it('never downgrades COMPLETED or CANCELLED orders even when no issues/receipts/consumptions exist', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'COMPLETED';
      h.state.orders.push({
        id: 2,
        code: 'LSX-DEMO-02',
        product_id: 20,
        pfo_id: 10,
        quantity: 10,
        status: 'CANCELLED',
      });

      await recalculateProductionOrderStatus(1, h.manager);
      await recalculateProductionOrderStatus(2, h.manager);

      expect(h.state.orders[0].status).toBe('COMPLETED');
      expect(h.state.orders[1].status).toBe('CANCELLED');
    });
  });

  describe('33-10: deleteStep guards + WorkOrder recalc and PFO close checks', () => {
    it('blocks deleteStep when ProductionOrder is COMPLETED/CANCELLED or step has recorded progress, and recalculates WorkOrder status after deleting PENDING step', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'IN_PROGRESS';
      h.state.workOrders.push({
        id: 50,
        code: 'WO-DEMO-50',
        production_order_id: 1,
        pfo_id: 10,
        status: WorkOrderStatus.IN_PROGRESS,
      });
      h.state.steps.push(
        { id: 501, work_order_id: 50, step_name: 'Cắt', order_index: 1, status: 'COMPLETED' },
        { id: 502, work_order_id: 50, step_name: 'May', order_index: 2, status: 'PENDING' },
        { id: 503, work_order_id: 50, step_name: 'Đóng gói', order_index: 3, status: 'PENDING', actual_start: new Date() },
        { id: 504, work_order_id: 50, step_name: 'Thêu', order_index: 4, status: 'PENDING' },
      );
      h.state.assignments.push({
        id: 601,
        step_id: 504,
        status: AssignmentStatus.ASSIGNED,
        completed_quantity: 0,
        defect_quantity: 0,
      });

      // Step đã hoàn thành -> chặn
      await expect(h.prodService.deleteStep(501)).rejects.toThrow(BadRequestException);
      // Step đã có ghi nhận actual_start -> chặn
      await expect(h.prodService.deleteStep(503)).rejects.toThrow(BadRequestException);
      // Step có OutsourcingAssignment đang giao -> chặn
      await expect(h.prodService.deleteStep(504)).rejects.toThrow(BadRequestException);

      // Lệnh COMPLETED -> chặn xoá step PENDING
      h.state.orders[0].status = 'COMPLETED';
      await expect(h.prodService.deleteStep(502)).rejects.toThrow(BadRequestException);

      // Lệnh IN_PROGRESS -> xoá step 502 (PENDING, chưa ghi nhận) thành công
      h.state.orders[0].status = 'IN_PROGRESS';
      // Dọn các step chặn khác để kiểm tra tính lại WorkOrder -> COMPLETED
      h.state.steps.splice(2, 2);
      await expect(h.prodService.deleteStep(502)).resolves.toEqual({ success: true });
      expect(h.state.workOrders[0].status).toBe(WorkOrderStatus.COMPLETED);
    });

    it('blocks closing PFO when any WorkOrder or PfoMilestone is still open, listing open items in 400 error', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'COMPLETED';
      h.state.pfos[0].status = PfoStatus.RECONCILIATION;
      h.state.workOrders.push({
        id: 51,
        code: 'WO-OPEN-51',
        pfo_id: 10,
        production_order_id: null,
        status: WorkOrderStatus.IN_PROGRESS,
      });
      h.state.milestones.push({
        id: 81,
        pfo_id: 10,
        step_name: 'Kiểm tra đóng gói',
        status: MilestoneStatus.PENDING,
      });

      await expect(h.planningService.updatePfoStatus(10, PfoStatus.CLOSED)).rejects.toThrow(
        /WO-OPEN-51.*Kiểm tra đóng gói/,
      );

      // Đóng/huỷ toàn bộ công việc và mốc -> cho phép đóng PFO
      h.state.workOrders[0].status = WorkOrderStatus.COMPLETED;
      h.state.milestones[0].status = MilestoneStatus.COMPLETED;
      const closed = await h.planningService.updatePfoStatus(10, PfoStatus.CLOSED);
      expect(closed.status).toBe(PfoStatus.CLOSED);
    });

    it('finishProduction does not auto-close PFO to CLOSED when an unlinked WorkOrder or milestone is still open', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'IN_PROGRESS';
      h.state.workOrders.push({
        id: 52,
        code: 'WO-UNLINKED-52',
        pfo_id: 10,
        production_order_id: null,
        status: WorkOrderStatus.PENDING,
      });
      h.state.milestones.push({
        id: 82,
        pfo_id: 10,
        step_name: 'Mốc chưa xong',
        status: MilestoneStatus.IN_PROGRESS,
      });

      const finished = await h.prodService.finishProduction(
        1,
        { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-3310' },
        { id: 1, name: 'Sản xuất Demo' },
      );

      expect(finished.status).toBe('COMPLETED');
      expect(h.state.pfos[0].status).toBe(PfoStatus.RECONCILIATION);
    });
  });
});
