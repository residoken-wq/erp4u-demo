import { isDeadlockError } from '../common/deadlock.filter';
import { closedCost, reportOrders } from '../common/cost-snapshot/settlement';
import { snapshot } from '../common/cost-snapshot/snapshot';
import { freezeStandardCost } from '../common/cost-snapshot/freeze-standard';
import { randomCodeSuffix } from '../common/utils/document-code.util';
import { Injectable, BadRequestException, ConflictException, NotFoundException, Optional, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not, Repository, SelectQueryBuilder } from 'typeorm';
import { ProductionOrder } from './entities/production-order.entity';
import { ProductionConsumption } from './entities/production-consumption.entity';
import { ProductionConsumptionItem } from './entities/production-consumption-item.entity';
import { WorkOrder, WorkOrderStatus } from './work-order.entity';
import { WorkOrderStep } from './work-order-step.entity';
import { OutsourcingAssignment, AssignmentStatus } from './entities/outsourcing-assignment.entity';
import { Product } from '../products/product.entity';
import { ProductionFulfillmentOrder, PfoStatus } from '../planning/pfo.entity';
import { PfoQcRecord, QcResult, QcStage } from '../planning/pfo-qc-record.entity';
import { InventoryService } from '../inventory/inventory.service';
import { WarehousesService } from '../inventory/warehouses.service';
import { lockMastersInOrder, lockRowsByIdInOrder, lockStocksInOrder, lockWarehousesInOrder, sortUniqueNumericIds } from '../inventory/inventory-lock.helper';
import { ProductsService } from '../products/products.service';
import { CostFormulasService } from '../inventory/cost-formula/cost-formulas.service';
import { INVENTORY_IDEMPOTENCY_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { acquireClientRequestLock, clientRequestFingerprint } from '../common/utils/client-request-id.util';
import { ProductionBomLine, productionMaterialQuantity } from '../common/utils/production-bom';
import { recalculateProductionOrderStatus } from '../common/utils/production-order-status.util';
import {
  computeGoodStockBefore,
  EvaluatedItemCostResult,
  evaluateVersionForItem,
  recordCostOnStockHistory,
} from '../inventory/cost-formula/cost-formula-apply.helper';
import * as dayjs from 'dayjs';
import { timestampVN, toBusinessDate, todayVN } from '../common/business-date';

function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

const PFO_STATUS_RANK: Record<string, number> = {
  [PfoStatus.DRAFT]: 0,
  [PfoStatus.PENDING_APPROVAL]: 1,
  [PfoStatus.WAITING_VENDOR]: 2,
  [PfoStatus.MATERIAL_PREP]: 3,
  [PfoStatus.IN_PRODUCTION]: 4,
  [PfoStatus.QC]: 5,
  [PfoStatus.READY_TO_SHIP]: 6,
  [PfoStatus.RECEIVING]: 7,
  [PfoStatus.RECONCILIATION]: 8,
  [PfoStatus.CLOSED]: 9,
};

export interface ProductionActor {
  id?: number | null;
  name?: string;
}

export interface CancelProductionOrderDto {
  reason: string;
  return_materials: boolean;
}

export interface CreateConsumptionDto {
  consumption_date?: string;
  idempotency_key?: string | null;
  note?: string | null;
  items: Array<{
    goods_issue_item_id: number;
    quantity: number;
    note?: string | null;
  }>;
}

export interface CompleteProductionOrderDto {
  received_quantity?: number;
  actual_received_quantity?: number;
  quantity?: number;
  warehouse_code?: string;
  receipt_id?: number | null;
  receipt_ids?: number[] | null;
  reconcile_only?: boolean;
  idempotency_key?: string | null;
  note?: string | null;
  /** Đóng lệnh thiếu: hoàn tất với số đã nhập/đạt QC dù chưa đủ kế hoạch. Bắt buộc kèm close_short_reason. */
  close_short?: boolean;
  close_short_reason?: string | null;
}

export const CLOSE_SHORT_REASON_MIN_LENGTH = 5;

export const VALID_PRODUCTION_ORDER_STATUSES = [
  'PLANNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;

export const VALID_WORK_ORDER_STEP_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
] as const;

@Injectable()
export class ProductionService {
  private readonly logger = new Logger(ProductionService.name);

  constructor(
    @InjectRepository(ProductionOrder) private prodRepo: Repository<ProductionOrder>,
    @InjectRepository(WorkOrder) private woRepo: Repository<WorkOrder>,
    @InjectRepository(WorkOrderStep) private stepRepo: Repository<WorkOrderStep>,
    @InjectRepository(OutsourcingAssignment) private assignRepo: Repository<OutsourcingAssignment>,
    private inventoryService: InventoryService,
    private productsService: ProductsService,
    @Optional() @InjectRepository(ProductionConsumption) private consumptionRepo?: Repository<ProductionConsumption>,
    @Optional() @InjectRepository(ProductionConsumptionItem) private consumptionItemRepo?: Repository<ProductionConsumptionItem>,
    @Optional() private warehousesService?: WarehousesService,
    @Optional() private costFormulasService?: CostFormulasService,
  ) {}

  private normalizeDateOnly(raw?: string | Date | null, fallback?: string): string {
    if (raw === undefined || raw === null || raw === '') {
      return fallback || todayVN();
    }
    if (raw instanceof Date) {
      if (Number.isNaN(raw.getTime())) {
        throw new BadRequestException(`Ngày không hợp lệ: ${raw}`);
      }
      return toBusinessDate(raw);
    }
    const rawStr = String(raw).trim();
    try {
      return toBusinessDate(rawStr);
    } catch {
      const parsed = dayjs(raw);
      if (!parsed.isValid()) {
        throw new BadRequestException(`Ngày không hợp lệ: ${raw}`);
      }
      // Chuỗi không kèm múi giờ là giờ địa phương người dùng: giữ nguyên phần ngày, không cộng thêm +7.
      return parsed.format('YYYY-MM-DD');
    }
  }

  private generateOrderCode(): string {
    const stamp = todayVN().slice(2).replace(/-/g, '');
    return `LSX-${stamp}-${randomCodeSuffix()}`;
  }

  async createOrder(data: any) {
    if (!data || typeof data !== 'object') {
      throw new BadRequestException('Dữ liệu tạo lệnh sản xuất không hợp lệ');
    }

    const productId = Number(data.product_id);
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      throw new BadRequestException('Vui lòng chọn sản phẩm cần sản xuất (product_id hợp lệ)');
    }

    const quantity = Number(data.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('Số lượng sản xuất phải lớn hơn 0');
    }

    const startDate = this.normalizeDateOnly(data.start_date);
    const dueDate = this.normalizeDateOnly(data.due_date, startDate);
    if (dayjs(dueDate).isBefore(dayjs(startDate), 'day')) {
      throw new BadRequestException('Hạn hoàn thành (due_date) phải lớn hơn hoặc bằng ngày bắt đầu');
    }

    let pfoId: number | null = null;
    if (data.pfo_id !== undefined && data.pfo_id !== null && data.pfo_id !== '') {
      const parsedPfo = Number(data.pfo_id);
      if (!Number.isSafeInteger(parsedPfo) || parsedPfo <= 0) {
        throw new BadRequestException('pfo_id không hợp lệ');
      }
      pfoId = parsedPfo;
    }

    let assignedSupplierId: number | null = null;
    if (
      data.assigned_supplier_id !== undefined &&
      data.assigned_supplier_id !== null &&
      data.assigned_supplier_id !== ''
    ) {
      const parsedSupp = Number(data.assigned_supplier_id);
      if (!Number.isSafeInteger(parsedSupp) || parsedSupp <= 0) {
        throw new BadRequestException('assigned_supplier_id không hợp lệ');
      }
      assignedSupplierId = parsedSupp;
    }

    const rawCode = data.code !== undefined && data.code !== null ? String(data.code).trim() : '';
    const code = (rawCode || this.generateOrderCode()).toUpperCase();
    const soCodeRaw = data.so_code ?? data.sales_order_code ?? null;
    const initialSoCode = soCodeRaw ? String(soCodeRaw).trim() : null;

    return this.prodRepo.manager.transaction(async (manager) => {
      const prodRepo = manager.getRepository(ProductionOrder);
      const woRepo = manager.getRepository(WorkOrder);
      const productRepo = manager.getRepository(Product);
      const pfoRepo = manager.getRepository(ProductionFulfillmentOrder);

      const existingOrder = await prodRepo.findOne({ where: { code } });
      if (existingOrder) {
        throw new ConflictException(`Mã lệnh sản xuất "${code}" đã tồn tại`);
      }

      const product = await productRepo.findOne({ where: { id: productId } });
      if (!product) {
        throw new BadRequestException(`Sản phẩm #${productId} không tồn tại`);
      }

      let resolvedSoCode = initialSoCode;
      if (pfoId !== null) {
        const pfo = await pfoRepo.findOne({
          where: { id: pfoId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pfo) {
          throw new NotFoundException(`Kế hoạch sản xuất (PFO #${pfoId}) không tồn tại`);
        }
        if ((pfo.status as string) === 'CANCELLED' || pfo.status === 'CLOSED') {
          throw new BadRequestException(
            `Không thể tạo lệnh sản xuất gắn PFO ${pfo.code} đang ở trạng thái ${pfo.status}`,
          );
        }
        if (!resolvedSoCode) {
          let soCode = pfo.sales_order?.order_code || null;
          if (!soCode) {
            const pfoWithSo = await pfoRepo.findOne({
              where: { id: pfoId },
              relations: ['sales_order'],
            });
            soCode = pfoWithSo?.sales_order?.order_code || null;
          }
          if (soCode) {
            resolvedSoCode = soCode;
          }
        }
      }

      const order = prodRepo.create({
        code,
        product_id: productId,
        pfo_id: pfoId,
        sales_order_code: resolvedSoCode,
        assigned_supplier_id: assignedSupplierId,
        quantity: Math.round((quantity + Number.EPSILON) * 100) / 100,
        start_date: startDate,
        due_date: dueDate,
        status: 'PLANNED',
        bom_snapshot: await this.snapshotBom(product.sku),
      });
      const saved = await prodRepo.save(order);

      // Atomic WorkOrder + Steps creation from Product Routing (rolls back ProductionOrder if routing save fails)
      const routings = await this.productsService.getRoutings(productId);
      if (Array.isArray(routings) && routings.length > 0) {
        const woCode = `WO-${saved.code}`;
        const existingWo = await woRepo.findOne({ where: { code: woCode } });
        if (existingWo) {
          throw new ConflictException(`Mã WorkOrder "${woCode}" đã tồn tại`);
        }

        const sortedRoutings = [...routings].sort(
          (a: any, b: any) => Number(a.order_index || 0) - Number(b.order_index || 0),
        );
        const wo = woRepo.create({
          code: woCode,
          product_sku: product.sku,
          quantity: Math.max(1, Math.round(quantity)),
          production_order_id: saved.id,
          pfo_id: pfoId,
          status: WorkOrderStatus.PENDING,
          steps: sortedRoutings.map((r: any, idx: number) => ({
            step_name: r.step_name || r.process?.name || `Công đoạn ${idx + 1}`,
            order_index: idx + 1,
            assigned_to: r.supplier?.name || null,
            supplier_id: r.supplier_id || null,
            status: 'PENDING',
          })),
        });
        await woRepo.save(wo);
      }

      const full = await prodRepo.findOne({
        where: { id: saved.id },
        relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
      });
      return full || saved;
    });
  }

  async getAllOrders(filters?: { pfoId?: number; lite?: boolean }) {
    const pfoId = filters?.pfoId;
    if (!filters?.lite) {
      return reportOrders(await this.prodRepo.find({
        ...(pfoId !== undefined ? { where: { pfo_id: pfoId } } : {}),
        order: { created_at: 'DESC' },
        relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
      }));
    }

    const qb = this.prodRepo
      .createQueryBuilder('po')
      // Nạp đủ cột như bản đầy đủ (product, pfo, work_orders), chỉ bỏ work_orders.steps.
      .leftJoinAndSelect('po.product', 'product')
      .leftJoinAndSelect('po.pfo', 'pfo')
      .leftJoinAndSelect('po.work_orders', 'wo')
      .orderBy('po.created_at', 'DESC')
      .addOrderBy('wo.id', 'ASC');

    if (pfoId !== undefined) {
      qb.where('po.pfo_id = :pfoId', { pfoId });
    }

    const orders = await qb.getMany();
    const woIds = Array.from(
      new Set(
        orders
          .flatMap((o) => (Array.isArray(o.work_orders) ? o.work_orders : []))
          .map((wo) => Number(wo?.id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    );

    const stepSummaryMap = new Map<number, { total: number; completed: number; in_progress: number }>();
    if (woIds.length > 0) {
      const rawStepRows = await this.stepRepo
        .createQueryBuilder('s')
        .innerJoin('s.work_order', 'wo')
        .select('wo.id', 'work_order_id')
        .addSelect('COUNT(s.id)', 'total_steps')
        .addSelect(`SUM(CASE WHEN s.status = 'COMPLETED' THEN 1 ELSE 0 END)`, 'completed_steps')
        .addSelect(`SUM(CASE WHEN s.status = 'IN_PROGRESS' THEN 1 ELSE 0 END)`, 'in_progress_steps')
        .where('wo.id IN (:...woIds)', { woIds })
        .groupBy('wo.id')
        .getRawMany();

      for (const row of rawStepRows || []) {
        const woId = Number(row.work_order_id);
        if (!Number.isSafeInteger(woId)) continue;
        stepSummaryMap.set(woId, {
          total: Number(row.total_steps || 0),
          completed: Number(row.completed_steps || 0),
          in_progress: Number(row.in_progress_steps || 0),
        });
      }
    }

    for (const order of orders) {
      if (!Array.isArray(order.work_orders)) continue;
      for (const wo of order.work_orders) {
        (wo as any).step_summary = stepSummaryMap.get(Number(wo.id)) ?? {
          total: 0,
          completed: 0,
          in_progress: 0,
        };
      }
    }

    return reportOrders(orders);
  }

  async getOrderById(id: number) {
    const order = await this.prodRepo.findOne({
      where: { id },
      relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
    });
    if (!order) {
      throw new NotFoundException('Lệnh sản xuất không tồn tại');
    }
    return { ...order, closed_cost: closedCost(order) };
  }

  // --- MỚI: Lấy WorkOrders theo Plan ---
  async getWorkOrdersByPlan(pfoId: number) {
      return this.woRepo.find({
          where: { pfo_id: pfoId },
          relations: ['steps', 'production_order'],
          order: { created_at: 'DESC' }
      });
  }

  // --- MỚI: Lấy chi tiết WorkOrder ---
  async getWorkOrderDetail(id: number) {
      const wo = await this.woRepo.findOne({
          where: { id },
          relations: ['steps', 'production_order', 'production_order.product']
      });
      if (!wo) throw new NotFoundException('WorkOrder not found');
      return wo;
  }

  // --- MỚI: Cập nhật trạng thái step ---
  async updateStepStatus(stepId: number, status: string, data?: any) {
      if (!VALID_WORK_ORDER_STEP_STATUSES.includes(status as any)) {
          throw new BadRequestException(
              `Trạng thái công đoạn không hợp lệ (${VALID_WORK_ORDER_STEP_STATUSES.join(', ')})`,
          );
      }

      return this.stepRepo.manager.transaction(async (manager) => {
          const stepRepo = manager.getRepository(WorkOrderStep);
          const woRepo = manager.getRepository(WorkOrder);
          const prodRepo = manager.getRepository(ProductionOrder);

          const stepRef = await stepRepo.findOne({ where: { id: stepId }, relations: ['work_order'] });
          if (!stepRef) throw new NotFoundException('Step not found');

          const woId = stepRef.work_order?.id;
          const prodOrderId = stepRef.work_order?.production_order_id;

          // Khoá ProductionOrder trước WorkOrder để đồng bộ thứ tự khoá với finishProduction
          if (prodOrderId != null) {
              const prodOrder = await prodRepo.findOne({
                  where: { id: prodOrderId },
                  lock: { mode: 'pessimistic_write' },
              });
              if (prodOrder) {
                  if (prodOrder.status === 'COMPLETED') {
                      throw new BadRequestException('Không thể cập nhật công đoạn khi lệnh sản xuất đã hoàn tất (COMPLETED)');
                  }
                  if (prodOrder.status === 'CANCELLED') {
                      throw new BadRequestException('Không thể cập nhật công đoạn khi lệnh sản xuất đã hủy (CANCELLED)');
                  }
                  if (prodOrder.status === 'PLANNED') {
                      throw new BadRequestException('Vui lòng bắt đầu lệnh sản xuất (IN_PROGRESS) trước khi cập nhật công đoạn');
                  }
              }
          }

          let wo: WorkOrder | null = null;
          if (woId != null) {
              wo = await woRepo.findOne({
                  where: { id: woId },
                  lock: { mode: 'pessimistic_write' },
              });
              if (wo?.status === WorkOrderStatus.CANCELLED) {
                  throw new BadRequestException('Không thể cập nhật công đoạn của WorkOrder đã hủy');
              }
          }

          const step = await stepRepo.findOne({ where: { id: stepId } });
          if (!step) throw new NotFoundException('Step not found');

          step.status = status;
          if (status === 'IN_PROGRESS' && !step.actual_start) {
              step.actual_start = new Date();
          }
          if (status === 'COMPLETED') {
              step.actual_end = new Date();
          }
          if (data?.note !== undefined) step.note = data.note;
          if (data?.supplier_id !== undefined) step.supplier_id = data.supplier_id;

          await stepRepo.save(step);

          if (woId != null) {
              const woWithSteps = await woRepo.findOne({
                  where: { id: woId },
                  relations: ['steps'],
              });
              if (woWithSteps) {
                  const steps = woWithSteps.steps || [];
                  const allCompleted = steps.length > 0 && steps.every(s => s.status === 'COMPLETED');
                  const anyInProgress = steps.some(s => s.status === 'IN_PROGRESS' || s.status === 'COMPLETED');

                  if (allCompleted) {
                      woWithSteps.status = WorkOrderStatus.COMPLETED;
                  } else if (anyInProgress) {
                      woWithSteps.status = WorkOrderStatus.IN_PROGRESS;
                  } else {
                      woWithSteps.status = WorkOrderStatus.PENDING;
                  }
                  await woRepo.save(woWithSteps);
              }
          }

          return step;
      });
  }

  async deleteStep(stepId: number) {
      const txSource =
        typeof this.stepRepo?.manager?.transaction === 'function'
          ? this.stepRepo.manager
          : typeof this.prodRepo?.manager?.transaction === 'function'
            ? this.prodRepo.manager
            : null;

      const runDelete = async (manager?: EntityManager) => {
          const stepRepo = manager ? manager.getRepository(WorkOrderStep) : this.stepRepo;
          const woRepo = manager ? manager.getRepository(WorkOrder) : this.woRepo;
          const prodRepo = manager ? manager.getRepository(ProductionOrder) : this.prodRepo;
          const assignRepo = manager ? manager.getRepository(OutsourcingAssignment) : this.assignRepo;

          const stepRef = await stepRepo.findOne({ where: { id: stepId }, relations: ['work_order'] });
          if (!stepRef) throw new NotFoundException('Step not found');

          const woId = stepRef.work_order?.id ?? (stepRef as any).work_order_id ?? null;
          let prodOrderId = stepRef.work_order?.production_order_id ?? null;
          if (prodOrderId == null && woId != null && typeof woRepo?.findOne === 'function') {
              const woRef = await woRepo.findOne({ where: { id: woId } });
              prodOrderId = woRef?.production_order_id ?? null;
          }

          // Khoá ProductionOrder trước WorkOrder để đồng bộ thứ tự khoá toàn hệ thống
          if (prodOrderId != null && typeof prodRepo?.findOne === 'function') {
              const prodOrder = await prodRepo.findOne({
                  where: { id: prodOrderId },
                  ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
              });
              if (prodOrder?.status === 'COMPLETED') {
                  throw new BadRequestException('Không thể xóa công đoạn khi lệnh sản xuất đã hoàn tất (COMPLETED)');
              }
              if (prodOrder?.status === 'CANCELLED') {
                  throw new BadRequestException('Không thể xóa công đoạn khi lệnh sản xuất đã hủy (CANCELLED)');
              }
          }

          if (woId != null && typeof woRepo?.findOne === 'function') {
              const wo = await woRepo.findOne({
                  where: { id: woId },
                  ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
              });
              if (wo?.status === WorkOrderStatus.CANCELLED) {
                  throw new BadRequestException('Không thể xóa công đoạn của WorkOrder đã hủy');
              }
              if (wo?.status === WorkOrderStatus.COMPLETED) {
                  throw new BadRequestException('Không thể xóa công đoạn của WorkOrder đã hoàn tất');
              }
          }

          const step = await stepRepo.findOne({ where: { id: stepId } });
          if (!step) throw new NotFoundException('Step not found');
          if (step.status !== 'PENDING') {
              throw new BadRequestException('Không thể xóa công đoạn đã bắt đầu hoặc hoàn thành');
          }
          if (step.actual_start != null || step.actual_end != null) {
              throw new BadRequestException('Không thể xóa công đoạn đã có ghi nhận thời gian thực hiện');
          }

          if (assignRepo && typeof assignRepo.find === 'function') {
              const linkedAssignments = await assignRepo.find({ where: { step_id: stepId } });
              const recorded = (linkedAssignments || []).find(
                  (a) =>
                      a.status !== AssignmentStatus.CANCELLED ||
                      Number(a.completed_quantity || 0) > 0 ||
                      Number(a.defect_quantity || 0) > 0 ||
                      a.actual_completion_date != null,
              );
              if (recorded) {
                  throw new BadRequestException('Không thể xóa công đoạn đã có phân bổ/ghi nhận gia công');
              }
          }

          await stepRepo.delete(stepId);

          if (woId != null && typeof woRepo?.findOne === 'function' && typeof woRepo?.save === 'function') {
              const woWithSteps = await woRepo.findOne({
                  where: { id: woId },
                  relations: ['steps'],
              });
              if (woWithSteps && woWithSteps.status !== WorkOrderStatus.CANCELLED) {
                  const remainingSteps = (woWithSteps.steps || []).filter((s) => Number(s.id) !== Number(stepId));
                  const allCompleted =
                      remainingSteps.length > 0 && remainingSteps.every((s) => s.status === 'COMPLETED');
                  const anyInProgress = remainingSteps.some(
                      (s) => s.status === 'IN_PROGRESS' || s.status === 'COMPLETED',
                  );
                  if (allCompleted) {
                      woWithSteps.status = WorkOrderStatus.COMPLETED;
                  } else if (anyInProgress) {
                      woWithSteps.status = WorkOrderStatus.IN_PROGRESS;
                  } else {
                      woWithSteps.status = WorkOrderStatus.PENDING;
                  }
                  await woRepo.save(woWithSteps);
              }
          }

          return { success: true };
      };

      return txSource ? txSource.transaction(runDelete) : runDelete(undefined);
  }

  async startProduction(id: number, actor?: ProductionActor) {
    const actorName = actor?.name || 'System';

    return this.prodRepo.manager.transaction(async (manager) => {
      const prodRepo = manager.getRepository(ProductionOrder);
      const productRepo = manager.getRepository(Product);
      const pfoRepo = manager.getRepository(ProductionFulfillmentOrder);

      // C3 & C7: Khoá theo thứ tự chuẩn toàn hệ thống:
      // Kỳ -> PFO -> ProductionOrder (tất cả sibling cùng PFO theo id ASC) -> SalesOrder/SalesOrderItem -> GoodsIssue -> Warehouse -> Material -> InventoryStock
      const refOrder = await prodRepo.findOne({ where: { id } });
      if (!refOrder) throw new NotFoundException('Order not found');
      const issueDate = todayVN();
      const issueAccounting = await this.inventoryService?.prepareIssueAccounting?.(issueDate, refOrder.pfo_id, manager);

      let lockedPfo: ProductionFulfillmentOrder | null = null;
      if (refOrder.pfo_id != null) {
        lockedPfo = await pfoRepo.findOne({
          where: { id: refOrder.pfo_id },
          lock: { mode: 'pessimistic_write' },
        });
      }

      const siblingOrders =
        refOrder.pfo_id != null
          ? await prodRepo.find({ where: { pfo_id: refOrder.pfo_id } })
          : [refOrder];
      const orderIdsToLock = sortUniqueNumericIds([id, ...(siblingOrders || []).map((o) => o.id)]);
      const lockedOrdersMap = new Map<number, ProductionOrder>();
      for (const oid of orderIdsToLock) {
        const locked = await prodRepo.findOne({
          where: { id: oid },
          lock: { mode: 'pessimistic_write' },
        });
        if (locked) lockedOrdersMap.set(oid, locked);
      }

      const order = lockedOrdersMap.get(id) || (await prodRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      }));
      if (!order) throw new NotFoundException('Order not found');
      if (order.pfo_id !== refOrder.pfo_id) {
        throw new ConflictException('Liên kết phiếu xuất kho vừa thay đổi. Vui lòng thử lại.');
      }
      if (lockedPfo?.sales_order_id) {
        try {
          await lockRowsByIdInOrder('SalesOrder', [lockedPfo.sales_order_id], manager);
          const soItemRepo = manager.getRepository('SalesOrderItem');
          if (soItemRepo && typeof soItemRepo.find === 'function') {
            await soItemRepo.find({
              where: { order_id: lockedPfo.sales_order_id },
              order: { id: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            });
          }
        } catch (error) {
          if (isDeadlockError(error)) throw error;
          // Ignore in isolated production unit tests without SalesOrder/SalesOrderItem metadata
        }
      }
      if (order.status !== 'PLANNED') {
        throw new BadRequestException('Chỉ có thể bắt đầu lệnh sản xuất ở trạng thái PLANNED');
      }

      const product = await productRepo.findOne({ where: { id: order.product_id } });
      if (!product) {
        throw new BadRequestException('Sản phẩm của lệnh sản xuất không tồn tại');
      }

      // Lệnh PLANNED có trước migration được chốt BOM khi phát lệnh (dùng chung với đường tự chuyển trạng thái).
      await freezeStandardCost(order, manager, lockedPfo);
      const boms = order.bom_snapshot;
      const plannedItems: Array<{ material_id: number; quantity: number; note?: string | null }> = [];
      for (const bom of boms || []) {
        const quantityToDeduct = round2(productionMaterialQuantity(order.quantity, bom));
        if (quantityToDeduct <= 0) continue;
        plannedItems.push({
          material_id: Number(bom.material_id),
          quantity: quantityToDeduct,
          note: `Xuất sản xuất lệnh ${order.code}`,
        });
      }

      let itemsToIssue = plannedItems;
      if (plannedItems.length > 0 && typeof this.inventoryService?.allocateProductionOrderIssuePool === 'function') {
        const legacySiblingNeeds: Array<{
          orderId: number;
          assignedSupplierId?: number | null;
          items: Array<{ material_id: number; quantity: number }>;
        }> = [];
        for (const sib of Array.from(lockedOrdersMap.values())) {
          if (Number(sib.id) === Number(order.id)) continue;
          if (sib.status !== 'IN_PROGRESS' && sib.status !== 'COMPLETED') continue;
          const sibProd =
            Number(sib.product_id) === Number(product.id)
              ? product
              : await productRepo.findOne({ where: { id: sib.product_id } });
          const sibBoms = await this.getOrderBom(sib, sibProd?.sku);
          const sibNeeds = (sibBoms || [])
            .map((sb) => ({
              material_id: Number(sb.material_id),
              quantity: round2(productionMaterialQuantity(sib.quantity, sb)),
            }))
            .filter((x) => x.material_id > 0 && x.quantity > 0);
          if (sibNeeds.length > 0) {
            legacySiblingNeeds.push({
              orderId: sib.id,
              assignedSupplierId: sib.assigned_supplier_id ?? null,
              items: sibNeeds,
            });
          }
        }

        const poolRes = await this.inventoryService.allocateProductionOrderIssuePool(
          {
            productionOrderId: order.id,
            pfoId: order.pfo_id ?? null,
            assignedSupplierId: order.assigned_supplier_id ?? null,
            plannedItems,
            legacySiblingNeeds,
          },
          manager,
        );
        itemsToIssue = poolRes.itemsToIssue;
      } else if (
        plannedItems.length > 0 &&
        typeof this.inventoryService?.getProductionOrderConfirmedIssues === 'function'
      ) {
        // Fallback cho mock test không triển khai allocateProductionOrderIssuePool; vẫn lọc đúng NCC/loại phiếu & đối chiếu theo số lượng (C4)
        const confirmedIssues = await this.inventoryService.getProductionOrderConfirmedIssues(
          { productionOrderId: order.id, pfoId: order.pfo_id ?? null },
          manager,
        );

        const isEligibleForOrderSupplier = (gi: any, it: any, targetSupplierId: number | null | undefined) => {
          const effSup = it?.supplier_id != null ? Number(it.supplier_id) : gi?.supplier_id != null ? Number(gi.supplier_id) : null;
          if (targetSupplierId != null) {
            return gi?.type === 'OUTSOURCING' && effSup !== null && effSup === Number(targetSupplierId);
          }
          return gi?.type !== 'OUTSOURCING' && effSup === null;
        };

        const alreadyIssuedPool = new Map<number, number>();
        for (const gi of confirmedIssues || []) {
          for (const it of gi.items || []) {
            if (it?.material_id != null && Number(it.quantity) > 0 && isEligibleForOrderSupplier(gi, it, order.assigned_supplier_id)) {
              const matId = Number(it.material_id);
              alreadyIssuedPool.set(
                matId,
                round2((alreadyIssuedPool.get(matId) || 0) + Number(it.quantity)),
              );
            }
          }
        }

        if (order.pfo_id != null && alreadyIssuedPool.size > 0) {
          for (const sib of Array.from(lockedOrdersMap.values())) {
            if (Number(sib.id) === Number(order.id)) continue;
            if (sib.status !== 'IN_PROGRESS' && sib.status !== 'COMPLETED') continue;
            if ((sib.assigned_supplier_id ?? null) !== (order.assigned_supplier_id ?? null)) continue;
            const sibIssues = await this.inventoryService.getProductionOrderConfirmedIssues(
              { productionOrderId: sib.id, pfoId: order.pfo_id },
              manager,
            );
            const sibHasOwnIssue = (sibIssues || []).some(
              (gi: any) =>
                gi?.production_order_id != null &&
                Number(gi.production_order_id) === Number(sib.id),
            );
            if (sibHasOwnIssue) continue;

            const sibProd =
              Number(sib.product_id) === Number(product.id)
                ? product
                : await productRepo.findOne({ where: { id: sib.product_id } });
            const sibBoms = await this.getOrderBom(sib, sibProd?.sku);
            for (const sb of sibBoms || []) {
              const matId = Number(sb.material_id);
              const sibQty = round2(productionMaterialQuantity(sib.quantity, sb));
              const cur = alreadyIssuedPool.get(matId) || 0;
              if (cur > 0 && sibQty > 0) {
                alreadyIssuedPool.set(matId, Math.max(0, round2(cur - sibQty)));
              }
            }
          }
        }

        itemsToIssue = [];
        for (const item of plannedItems) {
          const available = alreadyIssuedPool.get(item.material_id) || 0;
          const covered = Math.min(item.quantity, available);
          if (covered > 0) {
            alreadyIssuedPool.set(item.material_id, round2(available - covered));
          }
          const remaining = round2(item.quantity - covered);
          if (remaining > 0) {
            itemsToIssue.push({ ...item, quantity: remaining });
          }
        }
      }

      if (itemsToIssue.length > 0) {
        await lockWarehousesInOrder(['KHO_NPL'], manager);
        await lockMastersInOrder(
          itemsToIssue.map((it) => ({ itemType: 'MATERIAL' as const, itemId: it.material_id })),
          manager,
        );
        await lockStocksInOrder(
          itemsToIssue.map((it) => ({ warehouseCode: 'KHO_NPL', itemType: 'MATERIAL' as const, itemId: it.material_id })),
          manager,
        );

        if (typeof this.inventoryService?.createConfirmedProductionIssue === 'function') {
          await this.inventoryService.createConfirmedProductionIssue(
            {
              productionOrderId: order.id,
              productionOrderCode: order.code,
              pfoId: order.pfo_id ?? null,
              supplierId: order.assigned_supplier_id ?? null,
              type: (order.assigned_supplier_id ? 'OUTSOURCING' : 'PRODUCTION') as any,
              issueDate,
              issueAccounting,
              note: `Xuất kho NPL khi bắt đầu lệnh ${order.code}`,
              updatedBy: actorName,
              items: itemsToIssue,
            },
            manager,
          );
        } else {
          for (const item of itemsToIssue) {
            await this.inventoryService.adjustStock(
              'EXPORT',
              'MATERIAL',
              item.material_id,
              item.quantity,
              order.code,
              item.note || `Xuất sản xuất lệnh ${order.code}`,
              'KHO_NPL',
              actorName,
              manager,
            );
          }
        }
      }

      order.status = 'IN_PROGRESS';
      const saved = (await prodRepo.save(order)) || order;
      await recalculateProductionOrderStatus(saved.id, manager);

      if (order.pfo_id != null) {
        const pfo = lockedPfo || (await pfoRepo.findOne({
          where: { id: order.pfo_id },
          lock: { mode: 'pessimistic_write' },
        }));
        if (pfo && (pfo.status as string) !== 'CANCELLED') {
          const currentRank = PFO_STATUS_RANK[pfo.status] ?? 0;
          const targetRank = PFO_STATUS_RANK[PfoStatus.IN_PRODUCTION];
          if (targetRank > currentRank) {
            pfo.status = PfoStatus.IN_PRODUCTION;
            await pfoRepo.save(pfo);
          }
        }
      }

      return saved;
    });
  }

  private async snapshotBom(sku: string | undefined, manager?: EntityManager, productId?: number): Promise<ProductionBomLine[]> {
    const boms = manager
      ? await manager.getRepository<ProductionBomLine & { product_id: number }>('BOM')
          .find({ where: { product_id: productId }, relations: ['material'] })
      : sku && typeof this.productsService?.getProductBOM === 'function'
        ? await this.productsService.getProductBOM(sku)
        : [];
    return (boms || []).filter((bom) => bom.material_id != null).map((bom) => ({
      material_id: Number(bom.material_id),
      quantity: Number(bom.quantity),
      waste_percent: Number(bom.waste_percent || 0),
      ...(bom.material && {
        material: { code: bom.material.code, name: bom.material.name, unit: bom.material.unit },
      }),
    }));
  }

  private async getOrderBom(order: ProductionOrder, sku?: string): Promise<ProductionBomLine[]> {
    // Lệnh cũ chưa có snapshot tiếp tục dùng BOM hiện hành để đối chiếu.
    return order.bom_snapshot ?? this.snapshotBom(sku);
  }

  async cancelProduction(id: number, dto: CancelProductionOrderDto, actor?: ProductionActor) {
    const reason = typeof dto?.reason === 'string' ? dto.reason.trim() : '';
    if (!reason || dto?.return_materials !== true) {
      throw new BadRequestException('Cần nhập lý do hủy và xác nhận hoàn nguyên phụ liệu');
    }

    return this.prodRepo.manager.transaction(async (manager) => {
      const prodRepo = manager.getRepository(ProductionOrder);
      const reference = await prodRepo.findOne({ where: { id } });
      if (!reference) throw new NotFoundException('Lệnh sản xuất không tồn tại');
      const period = await this.inventoryService.prepareMaterialAccounting(todayVN(), manager);
      await lockRowsByIdInOrder(ProductionFulfillmentOrder, [reference.pfo_id], manager);
      const order = await prodRepo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('Lệnh sản xuất không tồn tại');
      if (order.status === 'CANCELLED') return { ...order, idempotent: true };
      if (order.assigned_supplier_id != null) {
        throw new BadRequestException('Chỉ áp dụng hoàn NPL khi hủy lệnh sản xuất nội bộ');
      }

      const received = Number(order.actual_received_quantity || 0) ||
        await this.inventoryService.getReceivedProductionQuantity(order, manager);
      if (received > 0) {
        throw new BadRequestException(`Không thể hủy lệnh đã nhập ${received} thành phẩm`);
      }
      if (!['PLANNED', 'IN_PROGRESS'].includes(order.status) ||
          order.completed_at != null || order.completion_stock_history_id != null ||
          order.completion_receipt_id != null) {
        throw new BadRequestException('Trạng thái lệnh sản xuất không cho phép hủy');
      }

      const consumptions = await manager.getRepository(ProductionConsumption).find({
        where: { production_order_id: order.id },
        relations: ['items'],
      });
      const consumedByIssueItem = new Map<number, number>();
      for (const voucher of consumptions) {
        for (const item of voucher.items || []) {
          const issueItemId = Number(item.goods_issue_item_id);
          consumedByIssueItem.set(
            issueItemId,
            round2((consumedByIssueItem.get(issueItemId) || 0) + Number(item.quantity)),
          );
        }
      }

      await this.inventoryService.returnCancelledProductionMaterials(
        order, consumedByIssueItem, actor?.name || 'System', manager, period,
      );
      order.status = 'CANCELLED';
      order.cancellation_reason = reason;
      order.cancelled_by = actor?.name || 'System';
      order.cancelled_by_id = actor?.id ?? null;
      order.cancelled_at = new Date();
      return prodRepo.save(order);
    });
  }

  // --- PRD-019: ACTUAL MATERIAL CONSUMPTION ---

  async getOrderConsumptions(
    orderId: number,
    options?: { includeStock?: boolean },
  ) {
    const order = await this.prodRepo.findOne({
      where: { id: orderId },
      relations: ['product', 'pfo'],
    });
    if (!order) {
      throw new NotFoundException('Lệnh sản xuất không tồn tại');
    }

    const isInternal = order.assigned_supplier_id == null;
    const boms = await this.getOrderBom(order, order.product?.sku);

    const confirmedIssues =
      typeof this.inventoryService?.getProductionOrderAllocatedIssues === 'function'
        ? await this.inventoryService.getProductionOrderAllocatedIssues({
            productionOrderId: order.id,
            pfoId: order.pfo_id ?? null,
          })
        : [];

    const consumptionRepo =
      this.consumptionRepo || this.prodRepo.manager.getRepository(ProductionConsumption);
    const consumptions = await consumptionRepo.find({
      where: { production_order_id: order.id },
      relations: ['items'],
      order: { created_at: 'DESC', id: 'DESC' },
    });

    const consumedByIssueItem = new Map<number, number>();
    const consumedByMaterial = new Map<number, number>();
    for (const c of consumptions || []) {
      for (const ci of c.items || []) {
        const giItemId = Number(ci.goods_issue_item_id);
        consumedByIssueItem.set(
          giItemId,
          round2((consumedByIssueItem.get(giItemId) || 0) + Number(ci.quantity || 0)),
        );
        if (ci.material_id != null) {
          const matId = Number(ci.material_id);
          consumedByMaterial.set(
            matId,
            round2((consumedByMaterial.get(matId) || 0) + Number(ci.quantity || 0)),
          );
        }
      }
    }

    const issuedByMaterial = new Map<
      number,
      {
        material_id: number;
        item_code: string;
        item_name: string;
        unit: string;
        issued_quantity: number;
      }
    >();

    const sourceIssueItems: any[] = [];
    for (const issue of confirmedIssues || []) {
      for (const item of issue.items || []) {
        const issuedQty = round2(Number(item.quantity || 0));
        if (issuedQty <= 0) continue;
        const consumedQty = consumedByIssueItem.get(Number(item.id)) || 0;
        const remainingQty = Math.max(0, round2(issuedQty - consumedQty));

        const itemCode =
          item.material?.code || item.product?.sku || (item.material_id ? `NPL-${item.material_id}` : `SP-${item.product_id}`);
        const itemName = item.material?.name || item.product?.name || itemCode;
        const unit = item.material?.unit || item.product?.unit || '';

        if (item.material_id != null) {
          const matId = Number(item.material_id);
          const prev = issuedByMaterial.get(matId);
          if (prev) {
            prev.issued_quantity = round2(prev.issued_quantity + issuedQty);
          } else {
            issuedByMaterial.set(matId, {
              material_id: matId,
              item_code: itemCode,
              item_name: itemName,
              unit,
              issued_quantity: issuedQty,
            });
          }
        }

        sourceIssueItems.push({
          goods_issue_item_id: item.id,
          goods_issue_id: issue.id,
          issue_code: issue.code,
          issue_type: issue.type,
          issue_status: issue.status,
          issue_date: issue.issue_date,
          material_id: item.material_id ?? null,
          product_id: item.product_id ?? null,
          item_code: itemCode,
          item_name: itemName,
          unit,
          issued_quantity: issuedQty,
          consumed_quantity: consumedQty,
          remaining_quantity: remainingQty,
        });
      }
    }

    const bomMap = new Map<number, ProductionBomLine>();
    for (const b of boms || []) {
      if (b.material_id != null) {
        bomMap.set(Number(b.material_id), b);
      }
    }

    const allMaterialIds = Array.from(
      new Set<number>([
        ...Array.from(bomMap.keys()),
        ...Array.from(issuedByMaterial.keys()),
        ...Array.from(consumedByMaterial.keys()),
      ]),
    );

    const stockMap =
      options?.includeStock &&
      allMaterialIds.length > 0 &&
      typeof this.inventoryService?.getMaterialWarehouseStocks === 'function'
        ? await this.inventoryService.getMaterialWarehouseStocks(allMaterialIds, 'KHO_NPL')
        : null;

    const bomSummary = allMaterialIds.map((matId) => {
      const bom = bomMap.get(matId);
      const issuedMeta = issuedByMaterial.get(matId);
      const bomPerUnit = bom ? Number(bom.quantity || 0) : 0;
      const wastePercent = bom ? Number(bom.waste_percent || 0) : 0;
      const bomPlannedQty = bom ? round2(productionMaterialQuantity(order.quantity, bom)) : 0;
      const issuedQty = issuedMeta?.issued_quantity || 0;
      const consumedQty = consumedByMaterial.get(matId) || 0;

      const row: any = {
        material_id: matId,
        item_code: bom?.material?.code || issuedMeta?.item_code || `NPL-${matId}`,
        item_name: bom?.material?.name || issuedMeta?.item_name || `NPL #${matId}`,
        unit: bom?.material?.unit || issuedMeta?.unit || '',
        bom_per_unit: bomPerUnit,
        waste_percent: wastePercent,
        bom_planned_quantity: bomPlannedQty,
        issued_quantity: issuedQty,
        consumed_quantity: consumedQty,
        variance_vs_bom: round2(consumedQty - bomPlannedQty),
        remaining_unconsumed_issued: round2(issuedQty - consumedQty),
      };
      if (stockMap) {
        row.warehouse_stock_qty = round2(stockMap[matId] ?? 0);
      }
      return row;
    });

    return {
      order: {
        id: order.id,
        code: order.code,
        status: order.status,
        product_id: order.product_id,
        product_sku: order.product?.sku || null,
        product_name: order.product?.name || null,
        product_unit: order.product?.unit || null,
        quantity: Number(order.quantity || 0),
        pfo_id: order.pfo_id ?? null,
        assigned_supplier_id: order.assigned_supplier_id ?? null,
        is_internal: isInternal,
      },
      bom_summary: bomSummary,
      source_issue_items: sourceIssueItems,
      consumptions: consumptions || [],
    };
  }

  async recordConsumption(
    orderId: number,
    dto: CreateConsumptionDto,
    actor?: ProductionActor,
  ) {
    if (!dto || !Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('Vui lòng nhập ít nhất 1 dòng tiêu hao nguyên phụ liệu');
    }

    const normalizedLines = dto.items.map((line, idx) => {
      const giItemId = Number(line?.goods_issue_item_id);
      if (!Number.isSafeInteger(giItemId) || giItemId <= 0) {
        throw new BadRequestException(`Dòng #${idx + 1}: goods_issue_item_id không hợp lệ`);
      }
      const qty = round2(Number(line?.quantity));
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new BadRequestException(`Dòng #${idx + 1}: số lượng tiêu hao phải lớn hơn 0`);
      }
      return {
        goods_issue_item_id: giItemId,
        quantity: qty,
        note: line?.note ? String(line.note).trim() : null,
      };
    });

    const consumptionDate = this.normalizeDateOnly(dto.consumption_date);
    const idempotencyKey =
      dto.idempotency_key && String(dto.idempotency_key).trim()
        ? String(dto.idempotency_key).trim()
        : null;
    const actorName = actor?.name || 'System';
    const actorId = actor?.id ?? null;

    return this.prodRepo.manager.transaction(async (manager) => {
      const prodRepo = manager.getRepository(ProductionOrder);
      const productRepo = manager.getRepository(Product);
      const consRepo = manager.getRepository(ProductionConsumption);
      const consItemRepo = manager.getRepository(ProductionConsumptionItem);

      const order = await prodRepo.findOne({
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException('Lệnh sản xuất không tồn tại');
      }
      if (order.assigned_supplier_id != null) {
        throw new BadRequestException(
          'Ghi tiêu hao thực tế hiện chỉ áp dụng cho lệnh sản xuất nội bộ (Q6)',
        );
      }
      if (order.status !== 'IN_PROGRESS') {
        throw new BadRequestException(
          `Chỉ có thể ghi tiêu hao khi lệnh sản xuất đang ở trạng thái IN_PROGRESS (hiện tại: ${order.status})`,
        );
      }

      if (idempotencyKey) {
        const existingByKey = await consRepo.findOne({
          where: { idempotency_key: idempotencyKey },
          relations: ['items'],
        });
        if (existingByKey) {
          if (Number(existingByKey.production_order_id) !== Number(order.id)) {
            throw new ConflictException(
              `Khóa gửi lặp "${idempotencyKey}" đã được sử dụng cho lệnh sản xuất khác`,
            );
          }
          return { ...existingByKey, idempotent: true };
        }
      }

      const requestedItemIds = Array.from(
        new Set(normalizedLines.map((l) => l.goods_issue_item_id)),
      );
      const lockedSourceMap =
        await this.inventoryService.lockAndFetchConfirmedIssueItemsForOrder(
          requestedItemIds,
          { productionOrderId: order.id, pfoId: order.pfo_id ?? null },
          manager,
        );

      for (const reqId of requestedItemIds) {
        if (!lockedSourceMap.has(reqId)) {
          throw new BadRequestException(
            `Dòng xuất kho nguồn #${reqId} không tồn tại hoặc không thuộc lệnh sản xuất này`,
          );
        }
      }

      const existingConsItems =
        requestedItemIds.length > 0
          ? await consItemRepo.find({
              where: { goods_issue_item_id: In(requestedItemIds) },
            })
          : [];

      const alreadyConsumedMap = new Map<number, number>();
      const consumedByOrder = new Map<number, number>();
      for (const ci of existingConsItems || []) {
        const key = Number(ci.goods_issue_item_id);
        alreadyConsumedMap.set(
          key,
          round2((alreadyConsumedMap.get(key) || 0) + Number(ci.quantity || 0)),
        );
        if (Number(ci.production_order_id) === Number(order.id)) {
          consumedByOrder.set(key, round2((consumedByOrder.get(key) || 0) + Number(ci.quantity || 0)));
        }
      }

      const requestedTotalBySource = new Map<number, number>();
      for (const line of normalizedLines) {
        requestedTotalBySource.set(
          line.goods_issue_item_id,
          round2((requestedTotalBySource.get(line.goods_issue_item_id) || 0) + line.quantity),
        );
      }

      for (const [giItemId, reqTotal] of requestedTotalBySource.entries()) {
        const source = lockedSourceMap.get(giItemId)!;
        const issuedQty = round2(Number(source.item.quantity || 0));
        const alreadyConsumed = consumedByOrder.get(giItemId) || 0;
        const availableOnLine = round2(Number(source.lineQuantity ?? issuedQty) - (alreadyConsumedMap.get(giItemId) || 0));
        const remaining = Math.max(0, Math.min(round2(issuedQty - alreadyConsumed), availableOnLine));
        if (reqTotal > remaining) {
          throw new BadRequestException(
            `Lượng tiêu hao vượt quá lượng đã xuất trên dòng phiếu xuất ${source.issue.code} (#${giItemId}): đã xuất ${issuedQty}, đã ghi tiêu hao ${alreadyConsumed}, còn lại ${remaining}, yêu cầu ${reqTotal}. Vui lòng lập phiếu xuất bổ sung nếu thực tế dùng nhiều hơn.`,
          );
        }
      }

      const product = order.bom_snapshot == null
        ? await productRepo.findOne({ where: { id: order.product_id } })
        : null;
      const boms = await this.getOrderBom(order, product?.sku);
      const bomQtyByMaterial = new Map<number, number>();
      for (const b of boms || []) {
        if (b.material_id != null) {
          bomQtyByMaterial.set(
            Number(b.material_id),
            round2(productionMaterialQuantity(order.quantity, b)),
          );
        }
      }

      const stamp = timestampVN().slice(2);
      const rand = String(Math.floor(100 + Math.random() * 900));
      const voucher = consRepo.create({
        code: `TH-${order.code}-${stamp}-${rand}`,
        production_order_id: order.id,
        pfo_id: order.pfo_id ?? null,
        consumption_date: consumptionDate,
        idempotency_key: idempotencyKey,
        note: dto.note ? String(dto.note).trim() : null,
        recorded_by: actorName,
        recorded_by_id: actorId,
      });
      const savedVoucher = await consRepo.save(voucher);

      const itemsToSave = normalizedLines.map((line) => {
        const source = lockedSourceMap.get(line.goods_issue_item_id)!;
        const matId = source.item.material_id ?? null;
        const prodId = source.item.product_id ?? null;
        const itemCode =
          source.item.material?.code ||
          source.item.product?.sku ||
          (matId ? `NPL-${matId}` : `SP-${prodId}`);
        const itemName =
          source.item.material?.name || source.item.product?.name || itemCode;
        const unit =
          source.item.material?.unit || source.item.product?.unit || null;

        return consItemRepo.create({
          consumption_id: savedVoucher.id,
          production_order_id: order.id,
          goods_issue_id: source.issue.id,
          goods_issue_item_id: source.item.id,
          material_id: matId,
          product_id: prodId,
          item_code: itemCode,
          item_name: itemName,
          unit,
          bom_quantity: matId != null ? (bomQtyByMaterial.get(matId) || 0) : 0,
          issued_quantity: round2(Number(source.item.quantity || 0)),
          quantity: line.quantity,
          note: line.note,
        });
      });
      savedVoucher.items = await consItemRepo.save(itemsToSave);
      await recalculateProductionOrderStatus(order.id, manager);

      return savedVoucher;
    });
  }

  // =============================================
  // --- PRD-028: COMPLETE PRODUCTION ORDER    ---
  // =============================================

  private async evaluateCompletionPreconditions(
    order: ProductionOrder,
    manager: EntityManager,
  ) {
    const woRepo = manager.getRepository(WorkOrder);
    const qcRepo = manager.getRepository(PfoQcRecord);

    const workOrders = await woRepo.find({
      where: { production_order_id: order.id },
      relations: ['steps'],
    });

    const incompleteSteps: Array<{
      work_order_id: number;
      work_order_code: string;
      step_id: number | null;
      step_name: string;
      status: string;
    }> = [];

    for (const wo of workOrders || []) {
      if (wo.status === WorkOrderStatus.CANCELLED) continue;
      const steps = wo.steps || [];
      if (steps.length > 0) {
        for (const s of steps) {
          if (s.status !== 'COMPLETED') {
            incompleteSteps.push({
              work_order_id: wo.id,
              work_order_code: wo.code,
              step_id: s.id ?? null,
              step_name: s.step_name,
              status: s.status,
            });
          }
        }
      } else if (wo.status !== WorkOrderStatus.COMPLETED) {
        incompleteSteps.push({
          work_order_id: wo.id,
          work_order_code: wo.code,
          step_id: null,
          step_name: `WorkOrder ${wo.code}`,
          status: wo.status,
        });
      }
    }

    const draftIssues =
      typeof this.inventoryService?.findDraftGoodsIssuesForProductionOrder === 'function'
        ? await this.inventoryService.findDraftGoodsIssuesForProductionOrder(
            { productionOrderId: order.id, pfoId: order.pfo_id ?? null },
            manager,
          )
        : [];

    // GOLIVE-FIX6-REVIEW: hạn mức QC cuối tính trên TẤT CẢ bản ghi FINAL_INCOMING của PFO (nhiều đợt kiểm),
    // không chỉ bản ghi mới nhất.
    const finalQcRecords: PfoQcRecord[] =
      order.pfo_id != null
        ? (await qcRepo.find({
            where: { pfo_id: order.pfo_id, qc_stage: QcStage.FINAL_INCOMING },
            order: { id: 'ASC' },
          })) || []
        : [];

    const prodRepo = manager.getRepository(ProductionOrder);
    const alreadyReceived = round2(Number(order.actual_received_quantity ?? 0));
    const plannedRemaining = round2(Number(order.quantity) - alreadyReceived);
    let qcRemaining: number | null = null;
    let qcBlockReason: string | null = null;
    // Đã kiểm hết lượng kế hoạch của PFO: phần còn thiếu là do QC loại/giới hạn, sẽ không có thêm hàng đạt.
    let qcCoversPlan = false;
    const capResults = [QcResult.CONDITIONAL_PASS, QcResult.CONCESSION_APPROVED, QcResult.REJECT];
    if (finalQcRecords.some((record) => capResults.includes(record.result))) {
      const passed = finalQcRecords
        .filter((record) => record.result !== QcResult.REJECT)
        .reduce((sum, record) => sum + Number(record.passed_quantity ?? 0), 0);
      const hasReject = finalQcRecords.some((record) => record.result === QcResult.REJECT);
      if (!Number.isFinite(passed) || passed <= 0) {
        qcBlockReason = hasReject
          ? 'Lô hàng bị REJECT tại khâu QC cuối (FINAL_INCOMING), không thể nhập thành phẩm'
          : 'QC cuối chưa có số lượng đạt lớn hơn 0, không thể nhập thành phẩm';
      } else {
        // Bản ghi QC áp dụng cho cả PFO. Khoá PFO khi nhập để các lệnh dùng chung hạn mức này.
        const siblings = (await prodRepo.find({ where: { pfo_id: order.pfo_id } })) || [];
        const otherSiblings = siblings.filter((sibling) => Number(sibling.id) !== Number(order.id));
        const receivedBySiblings = otherSiblings
          .reduce((sum, sibling) => sum + Number(sibling.actual_received_quantity ?? 0), 0);
        const passedUnits = Math.floor(passed * 100 * (1 + Number.EPSILON));
        qcRemaining = Math.max(0, (passedUnits - Math.round((alreadyReceived + receivedBySiblings) * 100)) / 100);
        if (qcRemaining === 0) {
          qcBlockReason = 'Đã nhập hết số lượng đạt của QC cuối';
        }
        // Chỉ tính bản ghi không REJECT: lô bị REJECT có thể được làm lại rồi kiểm lại, cộng cả hai sẽ đếm trùng.
        const inspectedTotal = finalQcRecords
          .filter((record) => record.result !== QcResult.REJECT)
          .reduce(
            (sum, record) => sum + Number(record.passed_quantity ?? 0) + Number(record.rejected_quantity ?? 0), 0,
          );
        const plannedTotal = Number(order.quantity) + otherSiblings
          .filter((sibling) => sibling.status !== 'CANCELLED')
          .reduce((sum, sibling) => sum + Number(sibling.quantity ?? 0), 0);
        qcCoversPlan = round2(inspectedTotal) >= round2(plannedTotal);
      }
    }
    const linkedOrders = await prodRepo.find({
      where: { completion_receipt_id: Not(IsNull()) },
    });
    // Chỉ loại theo completion_receipt_id cũ khi cùng SKU; phiếu nhiều SKU được theo dõi theo lượng phân bổ từng dòng (C10)
    const excludeReceiptIds = (linkedOrders || [])
      .filter(
        (o) =>
          o.completion_receipt_id != null &&
          Number(o.id) !== Number(order.id) &&
          Number(o.product_id) === Number(order.product_id),
      )
      .map((o) => Number(o.completion_receipt_id));

    const receiptLookup =
      typeof this.inventoryService?.findReceiptsAndImportsForProductionOrder === 'function'
        ? await this.inventoryService.findReceiptsAndImportsForProductionOrder(
            {
              productionOrderId: order.id,
              productionOrderCode: order.code,
              productId: order.product_id,
              pfoId: order.pfo_id ?? null,
              excludeReceiptIds,
            },
            manager,
          )
        : { draftReceipts: [], completedReceipts: [], existingStockImports: [] };

    const blockReasons: string[] = [];
    if (order.status === 'COMPLETED' || order.completed_at != null) {
      blockReasons.push('Lệnh sản xuất đã hoàn tất và chốt thành phẩm');
    } else if (order.status === 'CANCELLED') {
      blockReasons.push('Lệnh sản xuất đã bị hủy');
    } else if (order.status !== 'IN_PROGRESS') {
      blockReasons.push(
        `Lệnh sản xuất phải ở trạng thái IN_PROGRESS trước khi hoàn tất (hiện tại: ${order.status})`,
      );
    }

    if (incompleteSteps.length > 0) {
      const stepLabels = incompleteSteps.map((s) => s.step_name).join(', ');
      blockReasons.push(`Còn công đoạn sản xuất chưa hoàn thành: ${stepLabels}`);
    }

    if (draftIssues.length > 0) {
      const codes = draftIssues.map((gi) => gi.code).filter(Boolean).join(', ');
      blockReasons.push(
        `Còn phiếu xuất NPL nháp${codes ? ` (${codes})` : ''} — vui lòng xác nhận hoặc xóa trước khi hoàn tất`,
      );
    }

    if (qcBlockReason) blockReasons.push(qcBlockReason);

    if (receiptLookup.draftReceipts.length > 0) {
      const draftCodes = receiptLookup.draftReceipts.map((r) => r.code).join(', ');
      blockReasons.push(
        `Còn phiếu nhập thành phẩm nháp (${draftCodes}) — vui lòng xác nhận hoặc xóa trước khi hoàn tất`,
      );
    }

    const stockImportTotal = round2(receiptLookup.existingStockImports.reduce(
      (sum, history) => sum + Number(history.quantity), 0,
    ));

    return {
      workOrders,
      incompleteSteps,
      draftIssues,
      qcBlockReason,
      qcRemaining,
      qcCoversPlan,
      alreadyReceived,
      plannedRemaining,
      maxDirectQuantity: Math.max(0, Math.min(plannedRemaining, qcRemaining ?? plannedRemaining)),
      draftReceipts: receiptLookup.draftReceipts,
      completedReceipts: receiptLookup.completedReceipts,
      existingStockImports: receiptLookup.existingStockImports,
      hasUntrackedStockImports: receiptLookup.existingStockImports.length > 0 &&
        (alreadyReceived <= 0 || stockImportTotal !== alreadyReceived),
      blockReasons,
    };
  }

  private async hasUncompletedSameSkuSiblings(
    order: ProductionOrder,
    manager: EntityManager,
  ): Promise<boolean> {
    if (order.pfo_id == null) return false;
    const prodRepo = manager.getRepository(ProductionOrder);
    const pfoSiblings = await prodRepo.find({ where: { pfo_id: order.pfo_id } });
    return (pfoSiblings || []).some(
      (s) =>
        Number(s.id) !== Number(order.id) &&
        Number(s.product_id) === Number(order.product_id) &&
        s.status !== 'COMPLETED' &&
        s.status !== 'CANCELLED',
    );
  }

  private resolveReceiptReconciliationPlan(params: {
    completedReceipts: Array<{ id: number; code: string; product_quantity: number }>;
    targetQuantity: number;
    hasUncompletedSameSkuSiblings: boolean;
  }): {
    mode: 'NONE' | 'AUTO_MATCH' | 'AMBIGUOUS';
    receiptIds: number[];
    totalReceiptQuantity: number;
  } {
    const receipts = params.completedReceipts || [];
    if (receipts.length === 0) {
      return { mode: 'NONE', receiptIds: [], totalReceiptQuantity: 0 };
    }
    const totalReceiptQuantity = round2(
      receipts.reduce((sum, r) => sum + Number(r.product_quantity || 0), 0),
    );
    if (receipts.length === 1) {
      return {
        mode: 'AUTO_MATCH',
        receiptIds: [Number(receipts[0].id)],
        totalReceiptQuantity,
      };
    }

    const targetQty = round2(params.targetQuantity);
    if (!params.hasUncompletedSameSkuSiblings && targetQty > 0 && totalReceiptQuantity === targetQty) {
      return {
        mode: 'AUTO_MATCH',
        receiptIds: receipts.map((r) => Number(r.id)),
        totalReceiptQuantity,
      };
    }

    return {
      mode: 'AMBIGUOUS',
      receiptIds: [],
      totalReceiptQuantity,
    };
  }

  async getCompletionPreview(orderId: number) {
    const order = await this.prodRepo.findOne({
      where: { id: orderId },
      relations: ['product', 'pfo'],
    });
    if (!order) {
      throw new NotFoundException('Lệnh sản xuất không tồn tại');
    }

    const check = await this.evaluateCompletionPreconditions(
      order,
      this.prodRepo.manager,
    );

    const hasSiblings = await this.hasUncompletedSameSkuSiblings(order, this.prodRepo.manager);
    const reconciliationPlan = this.resolveReceiptReconciliationPlan({
      completedReceipts: check.completedReceipts,
      targetQuantity: check.plannedRemaining,
      hasUncompletedSameSkuSiblings: hasSiblings,
    });

    const requiresReconcileOnly =
      check.completedReceipts.length > 0 || check.hasUntrackedStockImports;
    const canComplete =
      check.blockReasons.length === 0 &&
      (check.completedReceipts.length > 0 || (!check.hasUntrackedStockImports && check.maxDirectQuantity > 0));

    return {
      order: {
        id: order.id,
        code: order.code,
        status: order.status,
        product_id: order.product_id,
        product_sku: order.product?.sku || null,
        product_name: order.product?.name || null,
        product_unit: order.product?.unit || null,
        planned_quantity: Number(order.quantity || 0),
        actual_received_quantity:
          order.actual_received_quantity != null
            ? Number(order.actual_received_quantity)
            : null,
        completed_warehouse_code: order.completed_warehouse_code || null,
        completed_by: order.completed_by || null,
        completed_at: order.completed_at || null,
        completion_receipt_id: order.completion_receipt_id || null,
        pfo_id: order.pfo_id ?? null,
      },
      can_complete: canComplete,
      requires_reconciliation: requiresReconcileOnly,
      reconciliation_mode: reconciliationPlan.mode,
      is_reconciliation_ambiguous: reconciliationPlan.mode === 'AMBIGUOUS',
      auto_matched_receipt_ids: reconciliationPlan.receiptIds,
      existing_completed_receipts_total: reconciliationPlan.totalReceiptQuantity,
      max_direct_receipt_quantity: check.maxDirectQuantity,
      // GOLIVE-FIX6-REVIEW: đóng lệnh thiếu (hoàn tất với số đã nhập) khi chỉ còn vướng hạn mức QC / thiếu SL.
      can_close_short:
        check.alreadyReceived > 0 &&
        check.plannedRemaining > 0 &&
        check.blockReasons.every((reason) => reason === check.qcBlockReason),
      already_received_quantity: check.alreadyReceived,
      planned_remaining_quantity: check.plannedRemaining,
      qc_remaining_quantity: check.qcRemaining,
      block_reasons: check.blockReasons,
      incomplete_steps: check.incompleteSteps,
      draft_goods_issues: check.draftIssues.map((gi) => ({
        id: gi.id,
        code: gi.code,
        type: gi.type,
        status: gi.status,
      })),
      draft_goods_receipts: check.draftReceipts,
      existing_completed_receipts: check.completedReceipts,
      existing_order_stock_imports: check.existingStockImports.map((h) => ({
        id: h.id,
        warehouse: h.warehouse,
        quantity: Number(h.quantity || 0),
        reference_code: h.reference_code,
        created_at: h.created_at,
      })),
      default_warehouse: 'KHO_TP',
    };
  }

  /**
   * GOLIVE-FIX18: Chốt giá thành thực tế lên lệnh lúc hoàn tất (chỉ để đối chiếu).
   * Không đổi Product.cost_price, không ghi bút toán. Idempotent: lệnh đã có snapshot thì giữ nguyên.
   */
  private async applyActualCostSnapshot(
    order: ProductionOrder,
    manager: EntityManager,
    opts: { standardUnitCost?: number | null } = {},
  ): Promise<void> {
    if (order.cost_snapshot != null) return;
    const round4 = (v: number) => Math.round(v * 10000) / 10000;
    const cost =
      typeof this.inventoryService?.getProductionOrderActualMaterialCost === 'function'
        ? await this.inventoryService.getProductionOrderActualMaterialCost(
            { id: order.id, code: order.code, pfo_id: order.pfo_id ?? null },
            manager,
          )
        : null;
    // GOLIVE-COST-REVIEW-FIX: ưu tiên giá định mức đã chốt trước khi lần hoàn tất này cập nhật cost_price.
    let standardUnitCost =
      opts.standardUnitCost != null && Number.isFinite(Number(opts.standardUnitCost))
        ? Number(opts.standardUnitCost)
        : null;
    if (standardUnitCost == null) {
      standardUnitCost = (await this.readProductCostPrice(order.product_id, manager)) ?? 0;
    }
    const standard = order.standard_cost_snapshot;
    const materialStandard = standard?.version === 3
      ? this.releasedMaterialStandard(standard)
      : await this.computeStandardMaterialUnitCost(order, manager);
    const materialCost = round4(Number(cost?.actual_material_cost ?? 0));
    const quantity = round2(Number(order.actual_received_quantity ?? 0));
    order.actual_material_cost = materialCost;
    order.actual_quantity = quantity;
    order.actual_unit_cost = quantity > 0 ? round4(materialCost / quantity) : 0;
    order.cost_snapshot = {
      version: 3,
      settlement: await this.inventoryService?.settleProductionCost?.(order, cost, manager),
      captured_at: new Date().toISOString(),
      product_id: Number(order.product_id),
      standard_unit_cost: round4(Number.isFinite(standardUnitCost) ? standardUnitCost : 0),
      standard_material_unit_cost:
        materialStandard.unitCost != null ? round4(materialStandard.unitCost) : null,
      standard_material_source: materialStandard.source,
      issued_material_cost: round4(Number(cost?.issued_material_cost ?? 0)),
      returned_material_cost: round4(Number(cost?.returned_material_cost ?? 0)),
      materials: cost?.materials ?? [],
      returns: cost?.returns ?? [],
    };
  }

  private async readProductCostPrice(productId: number, manager: EntityManager): Promise<number | null> {
    if (typeof manager?.getRepository !== 'function') return null;
    const productRepo = manager.getRepository(Product);
    if (typeof productRepo?.findOne !== 'function') return null;
    const product = await productRepo.findOne({ where: { id: productId } });
    if (!product) return null;
    const value = Number(product.cost_price ?? 0);
    return Number.isFinite(value) ? value : null;
  }

  private releasedMaterialStandard(standard: ProductionOrder['standard_cost_snapshot']) {
    const lines = standard.components.filter(part => part.type === 'MATERIAL');
    const valid = standard.production_quantity > 0 && lines.length > 0 &&
      lines.every(part => !part.estimated && part.unit_price != null && Number.isFinite(part.amount));
    return {
      source: 'STANDARD_COST_SNAPSHOT' as const,
      unitCost: valid ? lines.reduce((sum, part) => sum + part.amount, 0) / standard.production_quantity : null,
    };
  }

  /**
   * Định mức vật tư / đơn vị thành phẩm: BOM của lệnh (bom_snapshot; lệnh cũ dùng BOM hiện hành)
   * × giá NPL lúc hoàn tất (cost_price, thiếu thì cost_per_unit), cùng công thức tab BOM của calculateCostPrice.
   * Trả null khi không có BOM hoặc thiếu dữ liệu NPL.
   */
  private async computeStandardMaterialUnitCost(
    order: ProductionOrder,
    manager: EntityManager,
  ): Promise<{ unitCost: number | null; source: 'ORDER_BOM_SNAPSHOT' | 'PRODUCT_BOM' | null }> {
    const none = { unitCost: null, source: null } as const;
    try {
      const source = order.bom_snapshot != null ? 'ORDER_BOM_SNAPSHOT' : 'PRODUCT_BOM';
      let sku = order.product?.sku;
      if (!sku && order.bom_snapshot == null && typeof manager?.getRepository === 'function') {
        const product = await manager.getRepository(Product)?.findOne?.({ where: { id: order.product_id } });
        sku = product?.sku;
      }
      const boms = await this.getOrderBom(order, sku);
      if (!Array.isArray(boms) || boms.length === 0) return none;
      if (typeof manager?.getRepository !== 'function') return none;
      const materialRepo = manager.getRepository<any>('Material');
      if (typeof materialRepo?.find !== 'function') return none;
      const ids = sortUniqueNumericIds(boms.map((b) => b.material_id));
      const materials = await materialRepo.find({ where: { id: In(ids) } });
      const byId = new Map<number, any>((materials || []).map((m: any) => [Number(m.id), m]));
      let total = 0;
      for (const bom of boms) {
        const material = byId.get(Number(bom.material_id));
        if (!material) return none;
        const unitPrice = Number(material.cost_price || material.cost_per_unit || 0);
        if (!Number.isFinite(unitPrice)) return none;
        total += unitPrice * productionMaterialQuantity(1, bom);
      }
      return Number.isFinite(total) ? { unitCost: total, source } : none;
    } catch {
      return none;
    }
  }

  async finishProduction(
    id: number,
    dto?: CompleteProductionOrderDto,
    actor?: ProductionActor,
  ) {
    const actorName = actor?.name || 'System';
    const actorId = actor?.id ?? null;
    const idempotencyKey =
      dto?.idempotency_key && String(dto.idempotency_key).trim()
        ? String(dto.idempotency_key).trim()
        : null;
    const stockRequestId = idempotencyKey
      ? clientRequestFingerprint(['production-receipt', idempotencyKey])
      : null;

    return this.prodRepo.manager.transaction(async (manager) => {
      const prodRepo = manager.getRepository(ProductionOrder);
      const woRepo = manager.getRepository(WorkOrder);
      const pfoRepo = manager.getRepository(ProductionFulfillmentOrder);
      if (stockRequestId) {
        // Khoá cùng khoá mà adjustStock dùng trước khi khoá PFO, lệnh và tồn kho.
        await acquireClientRequestLock(
          manager, INVENTORY_IDEMPOTENCY_LOCK_NAMESPACE, stockRequestId, manager.connection?.options?.type,
        );
      }

      // Khoá PFO trước ProductionOrder (thứ tự khoá chuẩn toàn hệ thống)
      const refOrder = await prodRepo.findOne({ where: { id } });
      if (!refOrder) throw new NotFoundException('Lệnh sản xuất không tồn tại');

      let lockedPfo: ProductionFulfillmentOrder | null = null;
      if (refOrder.pfo_id != null) {
        lockedPfo = await pfoRepo.findOne({
          where: { id: refOrder.pfo_id },
          lock: { mode: 'pessimistic_write' },
        });
      }

      const order = await prodRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Lệnh sản xuất không tồn tại');

      const priorImport = stockRequestId
        ? await this.inventoryService?.findProductionStockImportByRequest?.(stockRequestId, manager)
        : null;
      if (priorImport && (
        priorImport.reference_code !== order.code || Number(priorImport.item_id) !== Number(order.product_id)
      )) {
        throw new ConflictException(`Khóa gửi lặp "${idempotencyKey}" đã được dùng cho lệnh sản xuất khác`);
      }

      if (priorImport || (idempotencyKey && order.completion_idempotency_key === idempotencyKey)) {
        const existingFull = await prodRepo.findOne({
          where: { id: order.id },
          relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
        });
        return {
          ...(existingFull || order),
          idempotent: true,
          already_completed: order.status === 'COMPLETED',
        };
      }

      if (idempotencyKey) {
        const dupKeyOrder = await prodRepo.findOne({
          where: { completion_idempotency_key: idempotencyKey },
        });
        if (dupKeyOrder && Number(dupKeyOrder.id) !== Number(order.id)) {
          throw new ConflictException(
            `Khóa gửi lặp "${idempotencyKey}" đã được dùng cho lệnh sản xuất khác`,
          );
        }
      }

      if (
        order.status === 'COMPLETED' ||
        order.completed_at != null ||
        order.completion_stock_history_id != null ||
        order.completion_receipt_id != null
      ) {
        throw new ConflictException(
          'Lệnh sản xuất đã hoàn tất và ghi nhận thành phẩm trước đó, không thể nhập tồn lần hai',
        );
      }

      if (order.status === 'CANCELLED') {
        throw new BadRequestException('Không thể hoàn tất lệnh sản xuất đã hủy');
      }

      if (order.status !== 'IN_PROGRESS') {
        throw new BadRequestException(
          `Chỉ có thể hoàn tất lệnh sản xuất đang ở trạng thái IN_PROGRESS (hiện tại: ${order.status})`,
        );
      }

      // GOLIVE-FIX6-REVIEW: đóng lệnh thiếu — hoàn tất với số đã nhập/đạt QC, bắt buộc có lý do.
      const closeShort = dto?.close_short === true;
      let closeShortReason: string | null = null;
      if (closeShort) {
        closeShortReason = typeof dto?.close_short_reason === 'string' ? dto.close_short_reason.trim() : '';
        if (closeShortReason.length < CLOSE_SHORT_REASON_MIN_LENGTH) {
          throw new BadRequestException(
            `Đóng lệnh thiếu phải có lý do (tối thiểu ${CLOSE_SHORT_REASON_MIN_LENGTH} ký tự)`,
          );
        }
      }
      // Đóng thiếu không nhập thêm: chỉ chốt lệnh với số đã nhập trước đó.
      const closeShortOnly =
        closeShort &&
        dto?.received_quantity === undefined &&
        dto?.actual_received_quantity === undefined &&
        dto?.quantity === undefined &&
        (dto?.receipt_id === undefined || dto.receipt_id === null || (dto.receipt_id as any) === '') &&
        !(Array.isArray(dto?.receipt_ids) && dto.receipt_ids.length > 0) &&
        !dto?.reconcile_only;

      const check = await this.evaluateCompletionPreconditions(order, manager);

      if (check.incompleteSteps.length > 0) {
        const stepNames = check.incompleteSteps.map((s) => s.step_name).join(', ');
        throw new BadRequestException(
          `Không thể hoàn tất lệnh sản xuất: còn công đoạn chưa hoàn thành (${stepNames})`,
        );
      }

      if (check.draftIssues.length > 0) {
        const codes = check.draftIssues.map((gi) => gi.code).filter(Boolean).join(', ');
        throw new BadRequestException(
          `Không thể hoàn tất lệnh sản xuất: còn phiếu xuất NPL nháp${codes ? ` (${codes})` : ''} — vui lòng xác nhận hoặc xóa trước.`,
        );
      }

      // Đóng thiếu không nhập thêm thì hạn mức QC không còn là điều kiện chặn.
      if (check.qcBlockReason && !closeShortOnly) throw new BadRequestException(check.qcBlockReason);

      if (closeShortOnly) {
        if (check.alreadyReceived <= 0) {
          throw new BadRequestException(
            'Lệnh chưa nhập thành phẩm nào, không thể đóng thiếu. Nếu không sản xuất được, hãy huỷ lệnh.',
          );
        }
        if (check.completedReceipts.length > 0 || check.hasUntrackedStockImports) {
          throw new ConflictException(
            `Lệnh ${order.code} còn phiếu/giao dịch nhập thành phẩm chưa đối chiếu, vui lòng đối chiếu trước khi đóng thiếu.`,
          );
        }
      }

      if (check.draftReceipts.length > 0) {
        const draftCodes = check.draftReceipts.map((r) => r.code).join(', ');
        throw new BadRequestException(
          `Không thể hoàn tất lệnh sản xuất: còn phiếu nhập thành phẩm nháp (${draftCodes}) — vui lòng xác nhận hoặc xóa trước.`,
        );
      }

      const rawQty =
        dto?.received_quantity !== undefined
          ? dto.received_quantity
          : dto?.actual_received_quantity !== undefined
            ? dto.actual_received_quantity
            : dto?.quantity;

      let parsedExplicitQty: number | null = null;
      if (rawQty !== undefined) {
        if (rawQty === null || (rawQty as any) === '') {
          throw new BadRequestException('Lượng thực nhận thành phẩm phải lớn hơn 0');
        }
        const n = round2(Number(rawQty));
        if (!Number.isFinite(n) || n <= 0) {
          throw new BadRequestException('Lượng thực nhận thành phẩm phải lớn hơn 0');
        }
        parsedExplicitQty = n;
      }

      const warehouseCode =
        dto?.warehouse_code && String(dto.warehouse_code).trim()
          ? String(dto.warehouse_code).trim()
          : 'KHO_TP';

      const requestedReceiptIds: number[] = [];
      const seenReceiptIds = new Set<number>();
      if (dto?.receipt_id !== undefined && dto.receipt_id !== null && (dto.receipt_id as any) !== '') {
        const parsedReceipt = Number(dto.receipt_id);
        if (!Number.isSafeInteger(parsedReceipt) || parsedReceipt <= 0) {
          throw new BadRequestException('receipt_id không hợp lệ');
        }
        if (!seenReceiptIds.has(parsedReceipt)) {
          seenReceiptIds.add(parsedReceipt);
          requestedReceiptIds.push(parsedReceipt);
        }
      }
      if (dto?.receipt_ids !== undefined && dto.receipt_ids !== null) {
        if (!Array.isArray(dto.receipt_ids)) {
          throw new BadRequestException('receipt_ids không hợp lệ');
        }
        for (const rawReceiptId of dto.receipt_ids) {
          const parsedReceipt = Number(rawReceiptId);
          if (!Number.isSafeInteger(parsedReceipt) || parsedReceipt <= 0) {
            throw new BadRequestException('receipt_ids không hợp lệ');
          }
          if (!seenReceiptIds.has(parsedReceipt)) {
            seenReceiptIds.add(parsedReceipt);
            requestedReceiptIds.push(parsedReceipt);
          }
        }
      }

      const hasUncompletedSameSkuSiblings = await this.hasUncompletedSameSkuSiblings(order, manager);
      const reconciliationPlan = this.resolveReceiptReconciliationPlan({
        completedReceipts: check.completedReceipts,
        targetQuantity: parsedExplicitQty ?? check.plannedRemaining,
        hasUncompletedSameSkuSiblings,
      });

      if (requestedReceiptIds.length === 0 && dto?.reconcile_only && check.completedReceipts.length > 0) {
        if (reconciliationPlan.mode === 'AUTO_MATCH') {
          requestedReceiptIds.push(...reconciliationPlan.receiptIds);
        } else if (reconciliationPlan.mode === 'AMBIGUOUS') {
          const receiptCodes = check.completedReceipts.map((r) => r.code).join(', ');
          const targetQty = parsedExplicitQty ?? check.plannedRemaining;
          throw new ConflictException({
            statusCode: 409,
            code: 'RECONCILIATION_AMBIGUOUS',
            message: `Có ${check.completedReceipts.length} phiếu nhập thành phẩm (${receiptCodes}, tổng ${reconciliationPlan.totalReceiptQuantity}) cần đối chiếu nhưng không khớp tự động với số lượng lệnh (${targetQty}). Vui lòng chọn cụ thể các phiếu nhập cần đối chiếu.`,
            candidate_receipts: check.completedReceipts,
            target_quantity: targetQty,
            total_receipt_quantity: reconciliationPlan.totalReceiptQuantity,
          });
        }
      }

      let finalReceivedQty = 0;
      // GOLIVE-COST-REVIEW-FIX: giá thành định mức (toàn bộ) trước khi lần hoàn tất này cập nhật cost_price.
      // Nhánh nhập trực tiếp đọc lại sau khi khoá master SP, trước IMPORT / công thức giá.
      let standardUnitCostBefore = await this.readProductCostPrice(order.product_id, manager);
      let completionStockHistoryId: number | null = null;
      let completionReceiptId: number | null = null;
      const assertQcQuantity = (quantity: number) => {
        if (check.qcRemaining != null && quantity > check.qcRemaining) {
          throw new BadRequestException(
            `Số lượng nhập (${quantity}) vượt số lượng đạt còn lại của QC cuối (${check.qcRemaining})`,
          );
        }
      };

      const assertWithinPlanForSiblings = (quantity: number) => {
        if (hasUncompletedSameSkuSiblings && round2(quantity) > round2(check.plannedRemaining)) {
          throw new BadRequestException(
            `Lượng thực nhận (${round2(quantity)}) vượt số lượng kế hoạch còn lại của lệnh ${order.code} (${check.plannedRemaining}). ` +
              'Cùng PFO còn lệnh sản xuất khác cùng sản phẩm chưa hoàn thành, phần nhập dư phải để đối chiếu cho lệnh đó.',
          );
        }
      };

      if (requestedReceiptIds.length > 0) {
        if (parsedExplicitQty !== null) assertWithinPlanForSiblings(parsedExplicitQty);
        const sortedReceiptIds = [...requestedReceiptIds].sort((a, b) => a - b);
        if (typeof this.inventoryService?.claimReceiptForProductionOrder === 'function') {
          let totalAllocated = 0;
          // Có lệnh anh em cùng SKU chưa hoàn thành: ngân sách không vượt KH còn lại để phần dư phiếu nhập
          // còn cho lệnh anh em. Không có anh em: giữ hành vi cũ (nhận đủ lượng trên phiếu, cho phép vượt KH).
          let remainingOrderBudget = hasUncompletedSameSkuSiblings
            ? round2(Math.min(parsedExplicitQty ?? check.plannedRemaining, check.plannedRemaining))
            : Number.POSITIVE_INFINITY;
          for (const recId of sortedReceiptIds) {
            if (remainingOrderBudget <= 0) break;
            const claimed = await this.inventoryService.claimReceiptForProductionOrder(
              {
                receiptId: recId,
                productionOrderId: order.id,
                productionOrderCode: order.code,
                productId: order.product_id,
                pfoId: order.pfo_id ?? null,
                orderQuantity:
                  sortedReceiptIds.length === 1 || !Number.isFinite(remainingOrderBudget)
                    ? check.plannedRemaining
                    : remainingOrderBudget,
                explicitQuantity: sortedReceiptIds.length === 1 ? parsedExplicitQty : null,
                hasUncompletedSameSkuSiblings,
                maxQuantity: Number.isFinite(remainingOrderBudget) ? remainingOrderBudget : null,
              },
              manager,
            );
            totalAllocated = round2(totalAllocated + Number(claimed.allocatedQuantity || 0));
            if (Number.isFinite(remainingOrderBudget)) {
              remainingOrderBudget = round2(Math.max(0, remainingOrderBudget - Number(claimed.allocatedQuantity || 0)));
            }
            if (completionReceiptId === null) {
              completionReceiptId = claimed.receiptId;
            }
          }
          if (totalAllocated <= 0) {
            throw new BadRequestException(
              `Lệnh ${order.code} không còn số lượng kế hoạch để đối chiếu với các phiếu nhập đã chọn`,
            );
          }
          if (sortedReceiptIds.length > 1 && parsedExplicitQty !== null && round2(parsedExplicitQty) !== totalAllocated) {
            throw new BadRequestException(
              `Lượng thực nhận (${parsedExplicitQty}) không khớp tổng lượng đã nhập trên các phiếu đã chọn (${totalAllocated})`,
            );
          }
          finalReceivedQty = totalAllocated;
        } else {
          let totalAllocated = 0;
          for (const recId of sortedReceiptIds) {
            const alreadyLinkedOrder = await prodRepo.findOne({
              where: { completion_receipt_id: recId },
            });
            if (
              alreadyLinkedOrder &&
              Number(alreadyLinkedOrder.id) !== Number(order.id) &&
              Number(alreadyLinkedOrder.product_id) === Number(order.product_id)
            ) {
              throw new ConflictException(
                `Phiếu nhập #${recId} đã được đối chiếu cho lệnh sản xuất ${alreadyLinkedOrder.code}`,
              );
            }

            const matchedReceipt = check.completedReceipts.find(
              (r) => Number(r.id) === Number(recId),
            );
            if (!matchedReceipt) {
              throw new BadRequestException(
                `Phiếu nhập thành phẩm #${recId} không hợp lệ, chưa hoàn tất, hoặc không thuộc sản phẩm/lệnh này`,
              );
            }

            const receiptQty = round2(matchedReceipt.product_quantity);
            totalAllocated = round2(totalAllocated + receiptQty);
            if (completionReceiptId === null) {
              completionReceiptId = matchedReceipt.id;
            }
          }
          if (parsedExplicitQty !== null && round2(parsedExplicitQty) !== totalAllocated) {
            throw new BadRequestException(
              `Lượng thực nhận (${parsedExplicitQty}) không khớp tổng lượng đã nhập trên các phiếu đã chọn (${totalAllocated})`,
            );
          }
          finalReceivedQty = totalAllocated;
        }
        assertQcQuantity(finalReceivedQty);
        assertWithinPlanForSiblings(finalReceivedQty);
        if (check.alreadyReceived > 0 && finalReceivedQty > check.plannedRemaining) {
          throw new BadRequestException(`Số lượng nhập vượt số lượng kế hoạch còn lại (${check.plannedRemaining})`);
        }
      } else if (!closeShortOnly) {
        if (check.completedReceipts.length > 0) {
          const receiptCodes = check.completedReceipts.map((r) => r.code).join(', ');
          const receiptTotal = round2(
            check.completedReceipts.reduce((s, r) => s + Number(r.product_quantity || 0), 0),
          );
          throw new ConflictException({
            statusCode: 409,
            code: 'RECONCILIATION_REQUIRED',
            message: `Đã tồn tại phiếu nhập thành phẩm đã xác nhận (${receiptCodes}, tổng ${receiptTotal}) cho sản phẩm của lệnh này. Vui lòng chọn đối chiếu phiếu nhập đã có thay vì nhập tồn lần hai.`,
            candidate_receipts: check.completedReceipts,
            total_receipt_quantity: receiptTotal,
          });
        }

        if (check.hasUntrackedStockImports) {
          throw new ConflictException(
            `Đã tồn tại giao dịch nhập kho thành phẩm cho lệnh ${order.code} trong lịch sử kho, không thể nhập tồn lần hai.`,
          );
        }

        finalReceivedQty = parsedExplicitQty ?? check.maxDirectQuantity;
        if (!Number.isFinite(finalReceivedQty) || finalReceivedQty <= 0) {
          throw new BadRequestException('Lượng thực nhận thành phẩm phải lớn hơn 0');
        }
        if (finalReceivedQty > check.plannedRemaining) {
          throw new BadRequestException(
            `Số lượng nhập (${finalReceivedQty}) vượt số lượng kế hoạch còn lại (${check.plannedRemaining})`,
          );
        }
        assertQcQuantity(finalReceivedQty);

        if (this.warehousesService) {
          const wh = await this.warehousesService.assertActiveWarehouse(warehouseCode, manager);
          const allowed = Array.isArray(wh.allowed_types) ? wh.allowed_types : ['PRODUCT', 'MATERIAL'];
          if (!allowed.includes('PRODUCT')) {
            throw new BadRequestException(
              `Kho ${wh.code} (${wh.name}) không cho phép nhập thành phẩm (PRODUCT)`,
            );
          }
        }

        await lockMastersInOrder([{ itemType: 'PRODUCT', itemId: order.product_id }], manager);
        await lockStocksInOrder(
          [{ warehouseCode, itemType: 'PRODUCT', itemId: order.product_id }],
          manager,
        );
        standardUnitCostBefore = await this.readProductCostPrice(order.product_id, manager);

        let evaluatedCost: EvaluatedItemCostResult | null = null;
        let prodRepoForCost: Repository<Product> | null = null;
        if (this.costFormulasService && typeof manager.getRepository === 'function') {
          prodRepoForCost = manager.getRepository(Product);
          const product = prodRepoForCost
            ? await prodRepoForCost.findOne({ where: { id: order.product_id } })
            : null;
          if (product) {
            const categoryId = await this.costFormulasService.resolveCategoryIdForItem(
              product,
              manager,
            );
            const version = await this.costFormulasService.resolveEffectiveVersion(
              'PRODUCT_PRODUCTION',
              categoryId,
              new Date(),
              manager,
            );
            if (version) {
              const stockRepo = manager.getRepository<any>('InventoryStock');
              const { rawStockBefore, stockBefore } = await computeGoodStockBefore(
                stockRepo,
                'PRODUCT',
                order.product_id,
              );
              let bomCost = 0;
              let routingCost = 0;
              let logisticsCost = 0;
              let btpCost = 0;
              if (
                product.sku &&
                typeof this.productsService?.calculateCostPrice === 'function'
              ) {
                try {
                  const calc = await this.productsService.calculateCostPrice(product.sku, false);
                  bomCost = Number(calc?.breakdowns?.boms ?? 0);
                  routingCost = Number(calc?.breakdowns?.routings ?? 0);
                  logisticsCost = Number(calc?.breakdowns?.logistics ?? 0);
                  btpCost = Number(calc?.breakdowns?.btp ?? calc?.breakdowns?.components ?? 0);
                } catch {
                  // Fallback to 0 when product cost breakdown is unavailable
                }
              }
              evaluatedCost = evaluateVersionForItem({
                version,
                scope: 'PRODUCT_PRODUCTION',
                itemCode: product.sku || order.code || `SP#${order.product_id}`,
                vars: {
                  receipt_qty: finalReceivedQty,
                  stock_before: stockBefore,
                  current_cost: Number(product.cost_price || 0),
                  bom_cost: bomCost,
                  routing_cost: routingCost,
                  logistics_cost: logisticsCost,
                  btp_cost: btpCost,
                },
                rawStockBefore,
              });
            }
          }
        }

        const history = await this.inventoryService.adjustStock(
          'IMPORT',
          'PRODUCT',
          order.product_id,
          finalReceivedQty,
          order.code,
          dto?.note ? String(dto.note).trim() : `Nhập TP lệnh ${order.code}`,
          warehouseCode,
          actorName,
          manager,
          stockRequestId ?? undefined,
        );
        if (evaluatedCost) {
          if (prodRepoForCost && typeof prodRepoForCost.update === 'function') {
            await prodRepoForCost.update(order.product_id, { cost_price: evaluatedCost.costAfter });
          }
          if (typeof manager.getRepository === 'function') {
            const historyRepo = manager.getRepository<any>('StockHistory');
            await recordCostOnStockHistory(historyRepo, history, evaluatedCost);
          }
        }
        completionStockHistoryId = history?.id ?? null;
        if (completionStockHistoryId != null) {
          await this.inventoryService.markProductionImport?.(completionStockHistoryId, order.id, manager);
        }
      }

      order.actual_received_quantity = round2(check.alreadyReceived + finalReceivedQty);
      order.completion_idempotency_key = idempotencyKey;
      // Hạn mức QC là giới hạn duy nhất: QC đã kiểm hết lượng kế hoạch và lần nhập này dùng hết số đạt còn lại.
      const autoClosedByQc =
        !closeShort &&
        check.qcCoversPlan &&
        check.qcRemaining != null &&
        round2(finalReceivedQty) >= round2(check.qcRemaining);
      if (
        requestedReceiptIds.length === 0 &&
        finalReceivedQty < check.plannedRemaining &&
        !closeShort &&
        !autoClosedByQc
      ) {
        await prodRepo.save(order);
        await recalculateProductionOrderStatus(order.id, manager);
        return (await prodRepo.findOne({
          where: { id: order.id },
          relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
        })) || order;
      }

      order.status = 'COMPLETED';
      order.completed_warehouse_code = warehouseCode;
      order.completed_by = actorName;
      order.completed_by_id = actorId;
      order.completed_at = new Date();
      order.completion_stock_history_id = completionStockHistoryId;
      order.completion_receipt_id = completionReceiptId;
      const noteParts: string[] = [];
      const receivedLabel = `${order.actual_received_quantity}/${round2(Number(order.quantity))}`;
      if (closeShortReason) {
        noteParts.push(`Đóng thiếu (${receivedLabel}): ${closeShortReason}`);
      } else if (autoClosedByQc && finalReceivedQty < check.plannedRemaining) {
        noteParts.push(`Tự hoàn tất theo số đạt QC cuối (${receivedLabel})`);
      }
      if (dto?.note && String(dto.note).trim()) noteParts.push(String(dto.note).trim());
      order.completion_note = noteParts.length > 0 ? noteParts.join(' | ') : null;
      // GOLIVE-FIX18: chốt giá thành thực tế trong cùng transaction với chuyển COMPLETED.
      await this.applyActualCostSnapshot(order, manager, { standardUnitCost: standardUnitCostBefore });
      await prodRepo.save(order);
      await recalculateProductionOrderStatus(order.id, manager);

      const warnings: string[] = [];

      // 33-09: Hoàn tất lệnh nội bộ chưa có ProductionConsumption hoặc lệnh không có BOM → cảnh báo, không chặn.
      let orderSku: string | undefined = (order as any).product?.sku;
      if (!orderSku) {
        try {
          const prodEntity = await manager.getRepository(Product)?.findOne?.({
            where: { id: order.product_id },
          });
          orderSku = prodEntity?.sku;
        } catch (error) {
          if (isDeadlockError(error)) throw error;
          // Ignore in isolated tests
        }
      }
      const orderBoms = await this.getOrderBom(order, orderSku);
      if (!Array.isArray(orderBoms) || orderBoms.length === 0) {
        const msg = `Lệnh sản xuất ${order.code || `#${order.id}`} chưa có định mức BOM vật tư`;
        this.logger?.warn(msg);
        warnings.push(msg);
      }

      if (order.assigned_supplier_id == null) {
        let hasConsumption = false;
        let canCheckConsumption = false;
        try {
          const consRepo = manager.getRepository(ProductionConsumption);
          if (consRepo && typeof consRepo.find === 'function') {
            canCheckConsumption = true;
            const vouchers = await consRepo.find({
              where: { production_order_id: order.id },
              relations: ['items'],
            });
            hasConsumption = (vouchers || []).some((v) => {
              const items = v.items || [];
              return items.length === 0 || items.some((it) => Number(it?.quantity || 0) > 0);
            });
          }
        } catch (error) {
          if (isDeadlockError(error)) throw error;
          // Ignore in isolated tests without ProductionConsumption metadata
        }
        if (canCheckConsumption && !hasConsumption) {
          const msg = `Lệnh sản xuất nội bộ ${order.code || `#${order.id}`} chưa có phiếu ghi nhận tiêu hao NPL (ProductionConsumption)`;
          this.logger?.warn(msg);
          warnings.push(msg);
        }
      }

      for (const wo of check.workOrders || []) {
        if (
          wo.status !== WorkOrderStatus.CANCELLED &&
          wo.status !== WorkOrderStatus.COMPLETED &&
          (wo.steps || []).every((s) => s.status === 'COMPLETED')
        ) {
          wo.status = WorkOrderStatus.COMPLETED;
          await woRepo.save(wo);
        }
      }

      if (order.pfo_id != null) {
        const pfo = lockedPfo || (await pfoRepo.findOne({
          where: { id: order.pfo_id },
          lock: { mode: 'pessimistic_write' },
        }));
        if (pfo && (pfo.status as string) !== 'CANCELLED') {
          const siblingOrders = await prodRepo.find({
            where: { pfo_id: pfo.id },
          });
          const allOrdersCompleted = (siblingOrders || [])
            .filter((o) => o.status !== 'CANCELLED')
            .every((o) => o.status === 'COMPLETED');

          let targetPfoStatus: PfoStatus = PfoStatus.IN_PRODUCTION;
          if (allOrdersCompleted) {
            const hasOpenPos =
              typeof this.inventoryService?.hasOpenPurchaseOrdersForPfo === 'function'
                ? await this.inventoryService.hasOpenPurchaseOrdersForPfo(pfo.id, manager)
                : false;
            if (hasOpenPos) {
              targetPfoStatus = PfoStatus.RECEIVING;
            } else {
              const pfoWorkOrders = typeof woRepo?.find === 'function'
                ? await woRepo.find({ where: { pfo_id: pfo.id } })
                : [];
              const siblingIds = (siblingOrders || []).map((o) => o.id).filter((oid) => oid != null);
              const orderWorkOrders = typeof woRepo?.find === 'function' && siblingIds.length > 0
                ? await woRepo.find({ where: { production_order_id: In(siblingIds) } })
                : [];
              const woById = new Map<number, WorkOrder>();
              for (const w of [...(pfoWorkOrders || []), ...(orderWorkOrders || [])]) {
                if (w?.id != null) woById.set(Number(w.id), w);
              }
              const cancelledOrderIds = new Set(
                (siblingOrders || [])
                  .filter((o) => o.status === 'CANCELLED' && o.id != null)
                  .map((o) => Number(o.id)),
              );
              const openWorkOrders = Array.from(woById.values()).filter(
                (w) =>
                  w.status !== WorkOrderStatus.COMPLETED &&
                  w.status !== WorkOrderStatus.CANCELLED &&
                  (w.production_order_id == null || !cancelledOrderIds.has(Number(w.production_order_id))),
              );
              const hasOpenWo = openWorkOrders.length > 0;
              if (hasOpenWo) {
                const woLabels = openWorkOrders.map((w) => w.code || `WO#${w.id}`).join(', ');
                const warnMsg = `Chưa tự đóng PFO ${pfo.code || `#${pfo.id}`} vì còn công việc (WorkOrder) chưa hoàn thành: ${woLabels}`;
                this.logger?.warn(warnMsg);
                warnings.push(warnMsg);
              }
              // Mốc tiến độ PFO chỉ để theo dõi, không chặn tự đóng PFO.
              targetPfoStatus = hasOpenWo
                ? PfoStatus.RECONCILIATION
                : PfoStatus.CLOSED;
            }
          }

          const currentRank = PFO_STATUS_RANK[pfo.status] ?? 0;
          const targetRank = PFO_STATUS_RANK[targetPfoStatus] ?? 0;
          if (targetRank > currentRank) {
            pfo.status = targetPfoStatus;
            if (targetPfoStatus === PfoStatus.CLOSED) {
              pfo.progress = 100;
            }
            await pfoRepo.save(pfo);
          }
        }
      }

      const full = await prodRepo.findOne({
        where: { id: order.id },
        relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
      });
      const result: any = full || order;
      return warnings.length > 0 ? { ...result, warnings } : result;
    });
  }

  // =============================================
  // --- OUTSOURCING ASSIGNMENT (Multi-Supplier) ---
  // =============================================

  async createAssignment(data: any) {
    const assignment = this.assignRepo.create({
      code: data.code || `GC-${timestampVN().slice(2, 8)}-${randomCodeSuffix()}`,
      production_order_id: data.production_order_id || null,
      step_id: data.step_id || null,
      supplier_id: data.supplier_id,
      pfo_id: data.pfo_id || null,
      assigned_quantity: Number(data.assigned_quantity || 0),
      completed_quantity: 0,
      defect_quantity: 0,
      unit_price: Number(data.unit_price || 0),
      status: AssignmentStatus.PLANNED,
      deadline: data.deadline || null,
      note: data.note || null
    });
    return this.assignRepo.save(assignment);
  }

  private buildAssignmentWhere(query?: { pfo_id?: number; supplier_id?: number; step_id?: number }) {
    const where: any = {};
    if (query?.pfo_id) where.pfo_id = query.pfo_id;
    if (query?.supplier_id) where.supplier_id = query.supplier_id;
    if (query?.step_id) where.step_id = query.step_id;
    return where;
  }

  private applyAssignmentFilters(
    qb: SelectQueryBuilder<OutsourcingAssignment>,
    where: { pfo_id?: number; supplier_id?: number; step_id?: number },
  ) {
    if (where.pfo_id !== undefined) qb.andWhere('a.pfo_id = :pfo_id', { pfo_id: where.pfo_id });
    if (where.supplier_id !== undefined) qb.andWhere('a.supplier_id = :supplier_id', { supplier_id: where.supplier_id });
    if (where.step_id !== undefined) qb.andWhere('a.step_id = :step_id', { step_id: where.step_id });
    return qb;
  }

  async getAssignments(query?: { pfo_id?: number; supplier_id?: number; step_id?: number; summary?: boolean }) {
    const where = this.buildAssignmentWhere(query);

    if (!query?.summary) {
      return this.assignRepo.find({
        where,
        relations: ['supplier', 'production_order', 'step'],
        order: { created_at: 'DESC' }
      });
    }

    const aggQb = this.applyAssignmentFilters(
      this.assignRepo
        .createQueryBuilder('a')
        .select('COUNT(*)::int', 'total_count')
        .addSelect('COUNT(*) FILTER (WHERE a.status IN (:assignedStatus, :inProgressStatus))::int', 'active_count')
        .addSelect('COUNT(*) FILTER (WHERE a.status = :completedStatus)::int', 'completed_count')
        .addSelect('COALESCE(SUM(a.assigned_quantity), 0)', 'total_assigned_qty')
        .addSelect('COALESCE(SUM(a.completed_quantity), 0)', 'total_completed_qty')
        .setParameters({
          assignedStatus: AssignmentStatus.ASSIGNED,
          inProgressStatus: AssignmentStatus.IN_PROGRESS,
          completedStatus: AssignmentStatus.COMPLETED,
        }),
      where,
    );

    const recentQb = this.applyAssignmentFilters(
      this.assignRepo
        .createQueryBuilder('a')
        .leftJoinAndSelect('a.supplier', 'supplier')
        .leftJoinAndSelect('a.production_order', 'production_order')
        .leftJoinAndSelect('a.step', 'step')
        .orderBy('a.created_at', 'DESC')
        .take(20),
      where,
    );

    const [raw, recent] = await Promise.all([aggQb.getRawOne(), recentQb.getMany()]);

    return {
      active_count: Number(raw?.active_count ?? 0),
      completed_count: Number(raw?.completed_count ?? 0),
      total_count: Number(raw?.total_count ?? 0),
      total_assigned_qty: Number(raw?.total_assigned_qty ?? 0),
      total_completed_qty: Number(raw?.total_completed_qty ?? 0),
      recent,
    };
  }

  async getAssignmentDetail(id: number) {
    const a = await this.assignRepo.findOne({
      where: { id },
      relations: ['supplier', 'production_order', 'step']
    });
    if (!a) throw new NotFoundException('Phân bổ không tồn tại');
    return a;
  }

  async updateAssignment(id: number, data: any) {
    return this.assignRepo.manager.transaction(async manager => {
      const assignments = manager.getRepository(OutsourcingAssignment);
      const a = await assignments.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!a) throw new NotFoundException('Phân bổ không tồn tại');
      if (data.status !== undefined && data.status !== a.status) {
        throw new BadRequestException('Vui lòng dùng thao tác riêng để đổi trạng thái phân bổ.');
      }
      if (data.completed_quantity !== undefined) a.completed_quantity = Number(data.completed_quantity);
      if (data.defect_quantity !== undefined) a.defect_quantity = Number(data.defect_quantity);
      if (data.actual_completion_date) a.actual_completion_date = data.actual_completion_date;
      if (data.note !== undefined) a.note = data.note;
      if (data.unit_price !== undefined) a.unit_price = Number(data.unit_price);

      return assignments.save(a);
    });
  }

  async transitionAssignment(id: number, status: AssignmentStatus) {
    return this.assignRepo.manager.transaction(async manager => {
      const assignments = manager.getRepository(OutsourcingAssignment);
      const assignment = await assignments.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!assignment) throw new NotFoundException('Phân bổ không tồn tại');
      const sources: Partial<Record<AssignmentStatus, AssignmentStatus[]>> = {
        [AssignmentStatus.ASSIGNED]: [AssignmentStatus.PLANNED],
        [AssignmentStatus.IN_PROGRESS]: [AssignmentStatus.ASSIGNED],
        [AssignmentStatus.COMPLETED]: [AssignmentStatus.IN_PROGRESS],
        [AssignmentStatus.CANCELLED]: [AssignmentStatus.PLANNED, AssignmentStatus.ASSIGNED, AssignmentStatus.IN_PROGRESS],
      };
      if (typeof status !== 'string' || !Object.prototype.hasOwnProperty.call(sources, status) || !sources[status]?.includes(assignment.status)) {
        throw new BadRequestException('Trạng thái hiện tại không cho phép chuyển trạng thái phân bổ.');
      }
      assignment.status = status;
      return assignments.save(assignment);
    });
  }

  async deleteAssignment(id: number) {
    const a = await this.assignRepo.findOne({ where: { id } });
    if (!a) throw new NotFoundException();
    if (a.status !== AssignmentStatus.PLANNED) {
      throw new BadRequestException('Chỉ xóa được phân bổ ở trạng thái PLANNED');
    }
    await this.assignRepo.delete(id);
    return { success: true };
  }
}
