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
import { buildFix12Harness } from './production-flow-harness';

describe('GOLIVE-FIX12: Production PXK idempotency, order status sync, and step/PFO guards', () => {
  describe('33-08: GoodsIssue idempotency_key/client_request_id & PFO issued_quantity sync in transaction', () => {
    it('requires a request key for PFO/LSX GoodsIssue, accepts idempotency_key alias (UUID), replays same payload idempotently, and rejects mismatched payload with 409', async () => {
      const h = buildFix12Harness();

      // Phiếu gắn lệnh SX/PFO vẫn bắt buộc khoá chống lặp (giữ từ trước go-live); idempotency_key là bí danh được chấp nhận.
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
          idempotency_key: 'invalid key with spaces',
          items: [{ material_id: 50, quantity: 5 }],
        }),
      ).rejects.toThrow(BadRequestException);

      const uuidKey = '550e8400-e29b-41d4-a716-446655440000';
      const first = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        idempotency_key: uuidKey,
        issue_date: '2026-12-15',
        note: 'Xuất đợt 1',
        items: [{ material_id: 50, quantity: 8 }],
      });

      const replay = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        idempotency_key: uuidKey,
        issue_date: '2026-12-15',
        note: 'Xuất đợt 1',
        items: [{ material_id: 50, quantity: 8 }],
      });

      expect(replay.id).toBe(first.id);
      expect(h.state.issues).toHaveLength(1);

      // Id dạng chuỗi và ghi chú có khoảng trắng thừa vẫn là cùng yêu cầu (fingerprint chuẩn hoá)
      const replayStringIds = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: '10',
        production_order_id: '1',
        idempotency_key: uuidKey,
        issue_date: '2026-12-15',
        note: '  Xuất đợt 1 ',
        items: [{ material_id: '50', quantity: '8' }],
      });
      expect(replayStringIds.id).toBe(first.id);
      expect(h.state.issues).toHaveLength(1);
      expect(h.advisoryLocks).toContainEqual({ ns: 22, key: uuidKey });

      await expect(
        h.invService.createGoodsIssue({
          type: GoodsIssueType.PRODUCTION,
          pfo_id: 10,
          production_order_id: 1,
          idempotency_key: uuidKey,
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

    it('confirmGoodsIssue warns (not blocks) and issueMaterialForPfoRequirement still blocks when exceeding BOM / planned_quantity', async () => {
      const h = buildFix12Harness();
      const gi = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        client_request_id: 'pxk-over-bom-1',
        items: [{ material_id: 50, quantity: 22 }], // planned_quantity = 20
      });

      const confirmed: any = await h.invService.confirmGoodsIssue(gi.id, 'Thủ kho Demo');
      expect(confirmed.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(h.state.pfoReqs[0].issued_quantity).toBe(22);
      expect(confirmed.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('vượt định mức')]),
      );

      // Xuất theo yêu cầu PFO vẫn chặn cứng khi vượt định mức kế hoạch (giữ từ trước go-live)
      await expect(
        h.invService.issueMaterialForPfoRequirement({
          reqId: 101,
          issueQty: 3,
          client_request_id: 'req-101-over-bom',
          updated_by: 'Thủ kho Demo',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('33-09: Shared recalculateProductionOrderStatus across warehouse and production operations', () => {
    it('keeps PLANNED on GoodsIssue confirm (user presses Start), moves to IN_PROGRESS on consumption/TP import, and never auto-completes', async () => {
      const h = buildFix12Harness();

      // 1. Confirm PXK gắn production_order_id -> giữ PLANNED (người dùng bấm "Bắt đầu" để chốt định mức)
      const gi = await h.invService.createGoodsIssue({
        type: GoodsIssueType.PRODUCTION,
        pfo_id: 10,
        production_order_id: 1,
        client_request_id: 'pxk-3309-1',
        items: [{ material_id: 50, quantity: 10 }],
      });
      await h.invService.confirmGoodsIssue(gi.id, 'Kho Demo');
      expect(h.state.orders[0].status).toBe('PLANNED');
      // Người dùng bấm "Bắt đầu" (startProduction) — mô phỏng trạng thái sau bước này
      h.state.orders[0].status = 'IN_PROGRESS';

      // 2. Ghi tiêu hao -> giữ IN_PROGRESS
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

    it('finishProduction warns (without blocking) when internal order has no ProductionConsumption or no BOM', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'IN_PROGRESS';
      h.state.orders[0].bom_snapshot = [];

      const finished: any = await h.prodService.finishProduction(
        1,
        { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-warn-no-bom-cons' },
        { id: 1, name: 'Sản xuất Demo' },
      );

      expect(finished.status).toBe('COMPLETED');
      expect(finished.warnings).toEqual(
        expect.arrayContaining([
          expect.stringContaining('chưa có định mức BOM'),
          expect.stringContaining('ProductionConsumption'),
        ]),
      );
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

    it('blocks closing PFO when any WorkOrder is still open, listing open items in 400 error; PENDING milestones do not block', async () => {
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

      await expect(h.planningService.updatePfoStatus(10, PfoStatus.CLOSED)).rejects.toThrow(/WO-OPEN-51/);

      // Đóng công việc; mốc tiến độ vẫn PENDING (app không có luồng hoàn thành mốc) -> vẫn cho đóng PFO
      h.state.workOrders[0].status = WorkOrderStatus.COMPLETED;
      const closed = await h.planningService.updatePfoStatus(10, PfoStatus.CLOSED);
      expect(closed.status).toBe(PfoStatus.CLOSED);
      expect(h.state.milestones[0].status).toBe(MilestoneStatus.PENDING);
    });

    it('still blocks closing PFO when a ProductionOrder is genuinely open, even with only PENDING milestones', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'IN_PROGRESS';
      h.state.pfos[0].status = PfoStatus.RECONCILIATION;
      h.state.milestones.push({ id: 83, pfo_id: 10, step_name: 'Mốc theo dõi', status: MilestoneStatus.PENDING });

      await expect(h.planningService.updatePfoStatus(10, PfoStatus.CLOSED)).rejects.toThrow(/Lệnh sản xuất/);
    });

    it('finishProduction does not auto-close PFO to CLOSED when an unlinked WorkOrder is still open', async () => {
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

      const finished: any = await h.prodService.finishProduction(
        1,
        { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-3310' },
        { id: 1, name: 'Sản xuất Demo' },
      );

      expect(finished.status).toBe('COMPLETED');
      expect(h.state.pfos[0].status).toBe(PfoStatus.RECONCILIATION);
      expect(finished.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('WO-UNLINKED-52')]),
      );
    });

    it('finishProduction auto-closes PFO when everything is done and only PENDING/IN_PROGRESS milestones remain', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'IN_PROGRESS';
      h.state.milestones.push({ id: 84, pfo_id: 10, step_name: 'Mốc theo dõi', status: MilestoneStatus.PENDING });
      h.state.milestones.push({ id: 85, pfo_id: 10, step_name: 'Mốc đang chạy', status: MilestoneStatus.IN_PROGRESS });

      const finished = await h.prodService.finishProduction(
        1,
        { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-ms-close' },
        { id: 1, name: 'Sản xuất Demo' },
      );

      expect(finished.status).toBe('COMPLETED');
      expect(h.state.pfos[0].status).toBe(PfoStatus.CLOSED);
    });

    it('finishProduction auto-closes PFO when cancelled order A has open WO and order B completes, while independent open WO still blocks closing', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].status = 'PLANNED'; // LSX A (#1) sẽ bị huỷ
      h.state.orders.push({
        id: 2,
        code: 'LSX-DEMO-02',
        product_id: 20,
        pfo_id: 10,
        assigned_supplier_id: null,
        quantity: 10,
        status: 'IN_PROGRESS',
        actual_received_quantity: null,
        bom_snapshot: [{ material_id: 50, quantity: 2, waste_percent: 0 }],
      });
      h.state.workOrders.push({
        id: 60,
        code: 'WO-CANCELLED-ORDER-60',
        pfo_id: 10,
        production_order_id: 1,
        status: WorkOrderStatus.IN_PROGRESS,
      });

      await h.prodService.cancelProduction(
        1,
        { reason: 'Huỷ lệnh A', return_materials: true },
        { id: 1, name: 'Quản lý SX' },
      );
      expect(h.state.orders[0].status).toBe('CANCELLED');
      // Không tự huỷ WO trong luồng huỷ lệnh
      expect(h.state.workOrders[0].status).toBe(WorkOrderStatus.IN_PROGRESS);

      const finishedB: any = await h.prodService.finishProduction(
        2,
        { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-cancel-sibling-close' },
        { id: 1, name: 'Sản xuất Demo' },
      );
      expect(finishedB.status).toBe('COMPLETED');
      expect(h.state.pfos[0].status).toBe(PfoStatus.CLOSED);

      // Nếu còn WO độc lập (production_order_id null) đang mở thì PFO vẫn không tự đóng
      const h2 = buildFix12Harness();
      h2.state.orders[0].status = 'CANCELLED';
      h2.state.orders.push({
        id: 2,
        code: 'LSX-DEMO-02',
        product_id: 20,
        pfo_id: 10,
        assigned_supplier_id: null,
        quantity: 10,
        status: 'IN_PROGRESS',
        actual_received_quantity: null,
        bom_snapshot: [{ material_id: 50, quantity: 2, waste_percent: 0 }],
      });
      h2.state.workOrders.push(
        {
          id: 61,
          code: 'WO-CANCELLED-ORDER-61',
          pfo_id: 10,
          production_order_id: 1,
          status: WorkOrderStatus.PENDING,
        },
        {
          id: 62,
          code: 'WO-INDEP-62',
          pfo_id: 10,
          production_order_id: null,
          status: WorkOrderStatus.PENDING,
        },
      );

      const finishedWithIndep: any = await h2.prodService.finishProduction(
        2,
        { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-indep-open' },
        { id: 1, name: 'Sản xuất Demo' },
      );
      expect(finishedWithIndep.status).toBe('COMPLETED');
      expect(h2.state.pfos[0].status).toBe(PfoStatus.RECONCILIATION);
      expect(finishedWithIndep.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('WO-INDEP-62')]),
      );
      expect(finishedWithIndep.warnings.join(' ')).not.toContain('WO-CANCELLED-ORDER-61');
    });
  });
});
