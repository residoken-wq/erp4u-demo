import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { FinanceService } from '../finance/finance.service';
import { InventoryService } from '../inventory/inventory.service';
import { ProductComponent } from '../products/product-component.entity';
import { Product } from '../products/product.entity';
import { EXPORTED_DELIVERY_STATUSES } from './delivery-status';
import { SalesDelivery } from './sales-delivery.entity';
import {
  SalesIssueAllocation,
  SalesIssueReconciliationStatus,
} from './sales-issue-allocation.entity';
import { SalesOrderItem } from './sales-order-item.entity';
import { SalesOrder, SalesOrderStatus } from './sales-order.entity';
import {
  SalesReturnLedgerStatus,
  SalesReturnQualityStatus,
  SalesReturnStockLine,
} from './sales-return-stock-line.entity';

export interface ExportComponentSnapshotInput {
  componentProductId: number;
  componentSku: string;
  isComboComponent: boolean;
  comboRatio: number;
  componentQuantity: number;
  componentUnitCostHint: number;
  stockHistoryId: number | null;
}

export interface DeliveryExportLineInput {
  deliveryItemId?: number | null;
  sku: string;
  soldQuantity: number;
  productId: number;
  soldUnitCost: number;
  lineAllocations?: Array<{ salesOrderItemId: number | null; soldQuantity: number }>;
  components: ExportComponentSnapshotInput[];
}

export interface RecordDeliveryExportInput {
  orderId: number;
  deliveryId: number;
  deliveryCode: string;
  warehouseCode: string;
  lines: DeliveryExportLineInput[];
}

export interface PosExportLineInput {
  salesOrderItemId: number;
  sku: string;
  soldQuantity: number;
  productId: number;
  soldUnitCost: number;
  warehouseCode?: string;
  components: ExportComponentSnapshotInput[];
}

export interface RecordPosExportInput {
  orderId: number;
  orderCode: string;
  lines: PosExportLineInput[];
}

export interface ReturnableComponentSummary {
  allocation_id: number;
  allocation_key: string;
  component_product_id: number | null;
  component_sku: string;
  is_combo_component: boolean;
  combo_ratio: number;
  warehouse_code: string;
  lot_code: string | null;
  stock_history_id: number | null;
  issued_component_quantity: number;
  returned_component_quantity: number;
  reserved_component_quantity: number;
  remaining_component_quantity: number;
  allocated_cost_total: number;
  reversed_cost_total: number;
  remaining_cost_total: number;
  reconciliation_status: SalesIssueReconciliationStatus;
  reconciliation_note: string | null;
}

export interface ReturnableIssueGroupSummary {
  issue_group_key: string;
  sales_order_id: number;
  sales_order_item_id: number | null;
  sales_delivery_id: number | null;
  sales_delivery_item_id: number | null;
  source_type: string;
  sold_sku: string;
  sold_product_id: number | null;
  is_combo: boolean;
  issued_sold_quantity: number;
  returned_sold_quantity: number;
  reserved_sold_quantity: number;
  returnable_sold_quantity: number;
  allocated_cost_total: number;
  reversed_cost_total: number;
  remaining_cost_total: number;
  needs_reconciliation: boolean;
  reconciliation_notes: string[];
  components: ReturnableComponentSummary[];
}

export interface ReturnableOrderItemSummary {
  sales_order_item_id: number | null;
  sold_sku: string;
  issued_quantity: number;
  returned_quantity: number;
  reserved_quantity: number;
  returnable_quantity: number;
  allocated_cost_total: number;
  reversed_cost_total: number;
  remaining_cost_total: number;
  needs_reconciliation: boolean;
  issue_groups: ReturnableIssueGroupSummary[];
}

export interface ReturnableOrderSummary {
  sales_order_id: number;
  has_issue_snapshots: boolean;
  needs_reconciliation: boolean;
  total_issued_quantity: number;
  total_returned_quantity: number;
  total_reserved_quantity: number;
  total_returnable_quantity: number;
  total_allocated_cost: number;
  total_reversed_cost: number;
  items: ReturnableOrderItemSummary[];
  issue_groups: ReturnableIssueGroupSummary[];
}

export interface ReversalCostBreakdown {
  issue_group_key: string;
  sold_sku: string;
  return_sold_quantity: number;
  reversed_cost_total: number;
  is_final_return: boolean;
  components: Array<{
    allocation_id: number;
    component_product_id: number | null;
    component_sku: string;
    combo_ratio: number;
    return_component_quantity: number;
    reversed_cost_amount: number;
    is_final_component_return: boolean;
  }>;
}

export interface RecordReturnLedgerInput {
  salesOrderId: number;
  issueGroupKey: string;
  returnSoldQuantity: number;
  ledgerStatus?: SalesReturnLedgerStatus;
  salesReturnId?: number | null;
  salesReturnItemId?: number | null;
  targetWarehouseCode?: string;
  qualityStatus?: SalesReturnQualityStatus;
  lotCode?: string | null;
  stockHistoryIdsByAllocationId?: Record<number, number | null>;
  note?: string | null;
}

export interface LegacyReconstructionResult {
  sales_order_id: number;
  created_count: number;
  skipped_existing_count: number;
  needs_reconciliation_count: number;
  allocations: SalesIssueAllocation[];
}

export type OrderReturnProgressStatus =
  | 'NONE'
  | 'PARTIAL_RETURNED'
  | 'FULLY_RETURNED';

export interface OrderReturnProgress {
  return_progress_status: OrderReturnProgressStatus;
  issued_quantity: number;
  returned_quantity: number;
  reserved_quantity: number;
  returnable_quantity: number;
}

export function computeOrderReturnProgressStatus(params: {
  orderedQuantity: number;
  issuedQuantity: number;
  returnedQuantity: number;
  reservedQuantity: number;
  returnableQuantity: number;
}): OrderReturnProgressStatus {
  const EPS = 1e-6;
  if (params.returnedQuantity <= EPS) {
    return 'NONE';
  }
  const allIssuedReturned =
    params.issuedQuantity > EPS &&
    params.returnableQuantity + params.reservedQuantity <= EPS;
  const coversOrdered =
    params.orderedQuantity <= EPS ||
    params.returnedQuantity + EPS >= params.orderedQuantity;
  if (allIssuedReturned && coversOrdered) {
    return 'FULLY_RETURNED';
  }
  return 'PARTIAL_RETURNED';
}

const EPSILON = 1e-6;

export function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function round4(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 10000) / 10000;
}

export function allocateCostProportionally(
  totalCost: number,
  weights: number[],
): number[] {
  const normalizedTotal = round2(Math.max(0, Number(totalCost || 0)));
  if (weights.length === 0) return [];
  if (weights.length === 1) return [normalizedTotal];

  const cleanWeights = weights.map((w) => Math.max(0, Number(w || 0)));
  let sumWeights = cleanWeights.reduce((acc, w) => acc + w, 0);
  const effectiveWeights =
    sumWeights > 0 ? cleanWeights : cleanWeights.map(() => 1);
  if (sumWeights <= 0) {
    sumWeights = effectiveWeights.length;
  }

  const result: number[] = [];
  let running = 0;
  for (let i = 0; i < effectiveWeights.length - 1; i++) {
    const share = round2((normalizedTotal * effectiveWeights[i]) / sumWeights);
    result.push(share);
    running = round2(running + share);
  }
  result.push(round2(Math.max(0, normalizedTotal - running)));
  return result;
}

@Injectable()
export class SalesReturnSourceService {
  constructor(
    @InjectRepository(SalesIssueAllocation)
    private readonly allocationRepo: Repository<SalesIssueAllocation>,
    @InjectRepository(SalesReturnStockLine)
    private readonly returnLineRepo: Repository<SalesReturnStockLine>,
    @InjectRepository(SalesOrder)
    private readonly orderRepo: Repository<SalesOrder>,
    @InjectRepository(SalesOrderItem)
    private readonly orderItemRepo: Repository<SalesOrderItem>,
    @InjectRepository(SalesDelivery)
    private readonly deliveryRepo: Repository<SalesDelivery>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(ProductComponent)
    private readonly componentRepo: Repository<ProductComponent>,
    @Optional()
    @Inject(forwardRef(() => InventoryService))
    private readonly inventoryService?: InventoryService,
    @Optional()
    @Inject(forwardRef(() => FinanceService))
    private readonly financeService?: FinanceService,
  ) {}

  private getRepo<T>(entity: any, fallback: Repository<T>, manager?: EntityManager): Repository<T> {
    if (manager) {
      const repo = manager.getRepository<T>(entity);
      if (repo) return repo;
    }
    return fallback;
  }

  private summarizeExistingAllocations(existingAllocs: readonly SalesIssueAllocation[]) {
    const allocatedBySoItemId = new Map<number, number>();
    const seenGroupsBySoItem = new Map<number, Set<string>>();
    const existingKeys = new Set<string>();
    const allocatedDeliveryIds = new Set<number>();

    for (const alloc of existingAllocs) {
      existingKeys.add(alloc.allocation_key);
      if (alloc.sales_order_item_id) {
        if (alloc.sales_delivery_id) {
          allocatedDeliveryIds.add(alloc.sales_delivery_id);
        }
        const gKey = alloc.issue_group_key || `ALLOC:${alloc.id}`;
        let groupSet = seenGroupsBySoItem.get(alloc.sales_order_item_id);
        if (!groupSet) {
          groupSet = new Set<string>();
          seenGroupsBySoItem.set(alloc.sales_order_item_id, groupSet);
        }
        if (!groupSet.has(gKey)) {
          groupSet.add(gKey);
          allocatedBySoItemId.set(
            alloc.sales_order_item_id,
            round2((allocatedBySoItemId.get(alloc.sales_order_item_id) || 0) + Number(alloc.sold_quantity || 0)),
          );
        }
      }
    }

    return { allocatedBySoItemId, existingKeys, allocatedDeliveryIds };
  }

  private applyUnallocatedDeliveriesToOrderItems<T extends { id?: number; sku: string; quantity: number }>(
    orderItems: readonly T[],
    priorExports: readonly { id?: number; items?: readonly { sku: string; quantity: number }[] }[],
    allocatedBySoItemId: Map<number, number>,
    allocatedDeliveryIds: ReadonlySet<number>,
  ): Map<T, number> {
    const unallocatedExportedBySku = new Map<string, number>();
    for (const delivery of priorExports) {
      if (delivery.id !== undefined && allocatedDeliveryIds.has(delivery.id)) {
        continue;
      }
      for (const item of delivery.items || []) {
        unallocatedExportedBySku.set(
          item.sku,
          round2((unallocatedExportedBySku.get(item.sku) ?? 0) + Number(item.quantity || 0)),
        );
      }
    }

    const openByLine = new Map<T, number>();
    for (const line of orderItems) {
      const alreadyAllocated = line.id !== undefined ? (allocatedBySoItemId.get(line.id) ?? 0) : 0;
      const remainingBeforeLegacy = round2(Math.max(0, Number(line.quantity || 0) - alreadyAllocated));
      const legacyExported = unallocatedExportedBySku.get(line.sku) ?? 0;
      const consumedByLegacy = round2(Math.min(remainingBeforeLegacy, legacyExported));
      openByLine.set(line, round2(Math.max(0, remainingBeforeLegacy - consumedByLegacy)));
      unallocatedExportedBySku.set(line.sku, round2(Math.max(0, legacyExported - consumedByLegacy)));
      if (line.id !== undefined && consumedByLegacy > 0) {
        allocatedBySoItemId.set(line.id, round2(alreadyAllocated + consumedByLegacy));
      }
    }
    return openByLine;
  }

  async getOpenDeliveryQuantities<T extends { id?: number; sku: string; quantity: number }>(
    manager: EntityManager,
    orderId: number,
    orderItems: readonly T[],
    priorExports: readonly { id?: number; items?: readonly { sku: string; quantity: number }[] }[],
  ): Promise<Map<T, number>> {
    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const existingAllocs = await allocRepo.find({
      where: { sales_order_id: orderId },
      order: { id: 'ASC' },
    });
    const { allocatedBySoItemId, allocatedDeliveryIds } = this.summarizeExistingAllocations(existingAllocs);
    return this.applyUnallocatedDeliveriesToOrderItems(
      orderItems,
      priorExports,
      allocatedBySoItemId,
      allocatedDeliveryIds,
    );
  }

  async recordDeliveryExport(
    manager: EntityManager,
    input: RecordDeliveryExportInput,
  ): Promise<SalesIssueAllocation[]> {
    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const soItemRepo = this.getRepo(SalesOrderItem, this.orderItemRepo, manager);
    const deliveryRepo = this.getRepo(SalesDelivery, this.deliveryRepo, manager);

    const orderItems = await soItemRepo.find({
      where: { order_id: input.orderId },
      order: { position: 'ASC', id: 'ASC' },
    });

    const existingAllocs = await allocRepo.find({
      where: { sales_order_id: input.orderId },
      order: { id: 'ASC' },
    });

    const { allocatedBySoItemId, existingKeys, allocatedDeliveryIds } =
      this.summarizeExistingAllocations(existingAllocs);

    const hasExplicitLineAllocations = input.lines.every(
      (line) => !line || Number(line.soldQuantity) <= 0 || !line.components?.length || Array.isArray(line.lineAllocations),
    );
    if (!hasExplicitLineAllocations && deliveryRepo) {
      const priorDeliveries = await deliveryRepo.find({
        where: {
          order_id: input.orderId,
          status: In([...EXPORTED_DELIVERY_STATUSES]),
        },
        relations: ['items'],
      });
      this.applyUnallocatedDeliveriesToOrderItems(
        orderItems,
        priorDeliveries.filter((d) => d.id !== input.deliveryId),
        allocatedBySoItemId,
        allocatedDeliveryIds,
      );
    }

    const toCreate: SalesIssueAllocation[] = [];

    for (let lineIdx = 0; lineIdx < input.lines.length; lineIdx++) {
      const line = input.lines[lineIdx];
      if (!line || Number(line.soldQuantity) <= 0 || !line.components?.length) {
        continue;
      }

      const matchingSoItems = orderItems.filter((oi) => oi.sku === line.sku);
      let slices: Array<{ salesOrderItemId: number | null; soldQuantity: number }>;
      if (line.lineAllocations && line.lineAllocations.length > 0) {
        slices = line.lineAllocations
          .filter((s) => round2(Number(s.soldQuantity || 0)) > 0)
          .map((s) => {
            const q = round2(Number(s.soldQuantity));
            if (s.salesOrderItemId !== null && s.salesOrderItemId !== undefined) {
              allocatedBySoItemId.set(
                s.salesOrderItemId,
                round2((allocatedBySoItemId.get(s.salesOrderItemId) || 0) + q),
              );
            }
            return { salesOrderItemId: s.salesOrderItemId ?? null, soldQuantity: q };
          });
      } else {
        slices = this.allocateDeliveryQuantityToOrderItems(
          Number(line.soldQuantity),
          matchingSoItems,
          allocatedBySoItemId,
        );
      }

      const lineTotalCost = round2(Number(line.soldQuantity) * Number(line.soldUnitCost || 0));
      const sliceCosts = allocateCostProportionally(
        lineTotalCost,
        slices.map((s) => s.soldQuantity),
      );

      const delivItemToken =
        line.deliveryItemId !== undefined && line.deliveryItemId !== null
          ? String(line.deliveryItemId)
          : `IDX_${lineIdx}`;

      for (let sliceIdx = 0; sliceIdx < slices.length; sliceIdx++) {
        const slice = slices[sliceIdx];
        const sliceCost = sliceCosts[sliceIdx];
        const issueGroupKey = `DELIVERY:${input.deliveryId}:ITEM:${delivItemToken}:SOI:${slice.salesOrderItemId ?? 0}`;

        const costWeights = line.components.map((c) => {
          const hint = Number(c.componentUnitCostHint || 0);
          return hint > 0 ? Number(c.comboRatio) * hint : 0;
        });
        const fallbackWeights = line.components.map((c) => Number(c.comboRatio || 1));
        const hasHintWeights = costWeights.some((w) => w > 0);
        const componentCosts = allocateCostProportionally(
          sliceCost,
          hasHintWeights ? costWeights : fallbackWeights,
        );

        const seenCompIds = new Set<number>();
        for (let compIdx = 0; compIdx < line.components.length; compIdx++) {
          const comp = line.components[compIdx];
          const compSuffix = seenCompIds.has(comp.componentProductId)
            ? `${comp.componentProductId}_${compIdx}`
            : String(comp.componentProductId);
          seenCompIds.add(comp.componentProductId);

          const allocationKey = `${issueGroupKey}:COMP:${compSuffix}`;
          if (existingKeys.has(allocationKey)) continue;
          existingKeys.add(allocationKey);

          const compQty = round2(slice.soldQuantity * Number(comp.comboRatio || 1));
          const allocCost = componentCosts[compIdx];
          const compUnitCost = compQty > 0 ? round4(allocCost / compQty) : 0;

          toCreate.push(
            allocRepo.create({
              allocation_key: allocationKey,
              issue_group_key: issueGroupKey,
              sales_order_id: input.orderId,
              sales_order_item_id: slice.salesOrderItemId,
              sales_delivery_id: input.deliveryId,
              sales_delivery_item_id: line.deliveryItemId ?? null,
              source_type: 'DELIVERY',
              sold_sku: line.sku,
              sold_product_id: line.productId,
              component_product_id: comp.componentProductId,
              component_sku: comp.componentSku,
              is_combo_component: comp.isComboComponent,
              combo_ratio: Number(comp.comboRatio || 1),
              sold_quantity: slice.soldQuantity,
              component_quantity: compQty,
              warehouse_code: input.warehouseCode,
              lot_code: null,
              stock_history_id: comp.stockHistoryId ?? null,
              sold_unit_cost: round2(Number(line.soldUnitCost || 0)),
              component_unit_cost: compUnitCost,
              allocated_cost_total: allocCost,
              reconciliation_status: 'MATCHED',
              reconciliation_note: null,
            }),
          );
        }
      }
    }

    if (toCreate.length === 0) return [];
    return allocRepo.save(toCreate);
  }

  async recordPosExport(
    manager: EntityManager,
    input: RecordPosExportInput,
  ): Promise<SalesIssueAllocation[]> {
    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const existingAllocs = await allocRepo.find({
      where: { sales_order_id: input.orderId },
    });
    const existingKeys = new Set(existingAllocs.map((a) => a.allocation_key));

    const toCreate: SalesIssueAllocation[] = [];

    for (let lineIdx = 0; lineIdx < input.lines.length; lineIdx++) {
      const line = input.lines[lineIdx];
      if (!line || Number(line.soldQuantity) <= 0 || !line.components?.length) {
        continue;
      }

      const issueGroupKey = `POS:${input.orderId}:SOI:${line.salesOrderItemId ?? `IDX_${lineIdx}`}`;
      const lineTotalCost = round2(Number(line.soldQuantity) * Number(line.soldUnitCost || 0));

      const costWeights = line.components.map((c) => {
        const hint = Number(c.componentUnitCostHint || 0);
        return hint > 0 ? Number(c.comboRatio) * hint : 0;
      });
      const fallbackWeights = line.components.map((c) => Number(c.comboRatio || 1));
      const hasHintWeights = costWeights.some((w) => w > 0);
      const componentCosts = allocateCostProportionally(
        lineTotalCost,
        hasHintWeights ? costWeights : fallbackWeights,
      );

      const seenCompIds = new Set<number>();
      for (let compIdx = 0; compIdx < line.components.length; compIdx++) {
        const comp = line.components[compIdx];
        const compSuffix = seenCompIds.has(comp.componentProductId)
          ? `${comp.componentProductId}_${compIdx}`
          : String(comp.componentProductId);
        seenCompIds.add(comp.componentProductId);

        const allocationKey = `${issueGroupKey}:COMP:${compSuffix}`;
        if (existingKeys.has(allocationKey)) continue;
        existingKeys.add(allocationKey);

        const compQty = round2(Number(line.soldQuantity) * Number(comp.comboRatio || 1));
        const allocCost = componentCosts[compIdx];
        const compUnitCost = compQty > 0 ? round4(allocCost / compQty) : 0;

        toCreate.push(
          allocRepo.create({
            allocation_key: allocationKey,
            issue_group_key: issueGroupKey,
            sales_order_id: input.orderId,
            sales_order_item_id: line.salesOrderItemId ?? null,
            sales_delivery_id: null,
            sales_delivery_item_id: null,
            source_type: 'POS',
            sold_sku: line.sku,
            sold_product_id: line.productId,
            component_product_id: comp.componentProductId,
            component_sku: comp.componentSku,
            is_combo_component: comp.isComboComponent,
            combo_ratio: Number(comp.comboRatio || 1),
            sold_quantity: round2(line.soldQuantity),
            component_quantity: compQty,
            warehouse_code: line.warehouseCode || 'KHO_TP',
            lot_code: null,
            stock_history_id: comp.stockHistoryId ?? null,
            sold_unit_cost: round2(Number(line.soldUnitCost || 0)),
            component_unit_cost: compUnitCost,
            allocated_cost_total: allocCost,
            reconciliation_status: 'MATCHED',
            reconciliation_note: null,
          }),
        );
      }
    }

    if (toCreate.length === 0) return [];
    return allocRepo.save(toCreate);
  }

  private allocateDeliveryQuantityToOrderItems(
    deliveryQty: number,
    matchingSoItems: SalesOrderItem[],
    allocatedBySoItemId: Map<number, number>,
  ): Array<{ salesOrderItemId: number | null; soldQuantity: number }> {
    const qty = round2(deliveryQty);
    if (qty <= 0) return [];
    if (matchingSoItems.length === 0) {
      return [{ salesOrderItemId: null, soldQuantity: qty }];
    }
    if (matchingSoItems.length === 1) {
      const sole = matchingSoItems[0];
      allocatedBySoItemId.set(
        sole.id,
        round2((allocatedBySoItemId.get(sole.id) || 0) + qty),
      );
      return [{ salesOrderItemId: sole.id, soldQuantity: qty }];
    }

    const slices: Array<{ salesOrderItemId: number | null; soldQuantity: number }> = [];
    let remaining = qty;

    for (const soItem of matchingSoItems) {
      if (remaining <= EPSILON) break;
      const already = allocatedBySoItemId.get(soItem.id) || 0;
      const itemCap = round2(Math.max(0, Number(soItem.quantity || 0) - already));
      if (itemCap <= EPSILON) continue;

      const take = round2(Math.min(remaining, itemCap));
      slices.push({ salesOrderItemId: soItem.id, soldQuantity: take });
      allocatedBySoItemId.set(soItem.id, round2(already + take));
      remaining = round2(remaining - take);
    }

    if (remaining > EPSILON) {
      const lastItem = matchingSoItems[matchingSoItems.length - 1];
      const existingLast = slices.find((s) => s.salesOrderItemId === lastItem.id);
      if (existingLast) {
        existingLast.soldQuantity = round2(existingLast.soldQuantity + remaining);
      } else {
        slices.push({ salesOrderItemId: lastItem.id, soldQuantity: remaining });
      }
      allocatedBySoItemId.set(
        lastItem.id,
        round2((allocatedBySoItemId.get(lastItem.id) || 0) + remaining),
      );
    }

    return slices;
  }

  async getReturnableSummary(
    salesOrderId: number,
    manager?: EntityManager,
  ): Promise<ReturnableOrderSummary> {
    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const lineRepo = this.getRepo(SalesReturnStockLine, this.returnLineRepo, manager);

    const allocations = await allocRepo.find({
      where: { sales_order_id: salesOrderId },
      order: { id: 'ASC' },
    });

    if (allocations.length === 0) {
      return {
        sales_order_id: salesOrderId,
        has_issue_snapshots: false,
        needs_reconciliation: false,
        total_issued_quantity: 0,
        total_returned_quantity: 0,
        total_reserved_quantity: 0,
        total_returnable_quantity: 0,
        total_allocated_cost: 0,
        total_reversed_cost: 0,
        items: [],
        issue_groups: [],
      };
    }

    const ledgerLines = await lineRepo.find({
      where: {
        sales_order_id: salesOrderId,
        ledger_status: In(['RECEIVED', 'RESERVED']),
      },
      order: { id: 'ASC' },
    });

    const ledgerByAlloc = new Map<
      number,
      {
        returnedComp: number;
        reservedComp: number;
        returnedSold: number;
        reservedSold: number;
        reversedCost: number;
      }
    >();

    for (const line of ledgerLines) {
      const entry = ledgerByAlloc.get(line.issue_allocation_id) || {
        returnedComp: 0,
        reservedComp: 0,
        returnedSold: 0,
        reservedSold: 0,
        reversedCost: 0,
      };
      if (line.ledger_status === 'RECEIVED') {
        entry.returnedComp = round2(entry.returnedComp + Number(line.component_quantity || 0));
        entry.returnedSold = round2(entry.returnedSold + Number(line.sold_quantity_equivalent || 0));
        entry.reversedCost = round2(entry.reversedCost + Number(line.reversed_cost_amount || 0));
      } else if (line.ledger_status === 'RESERVED') {
        entry.reservedComp = round2(entry.reservedComp + Number(line.component_quantity || 0));
        entry.reservedSold = round2(entry.reservedSold + Number(line.sold_quantity_equivalent || 0));
      }
      ledgerByAlloc.set(line.issue_allocation_id, entry);
    }

    const groupsMap = new Map<string, SalesIssueAllocation[]>();
    for (const alloc of allocations) {
      const gKey = alloc.issue_group_key || `ALLOC:${alloc.id}`;
      const list = groupsMap.get(gKey) || [];
      list.push(alloc);
      groupsMap.set(gKey, list);
    }

    const issueGroups: ReturnableIssueGroupSummary[] = [];
    for (const [gKey, groupAllocs] of groupsMap.entries()) {
      const first = groupAllocs[0];
      const isCombo = groupAllocs.some((a) => a.is_combo_component);

      const components: ReturnableComponentSummary[] = groupAllocs.map((alloc) => {
        const stats = ledgerByAlloc.get(alloc.id) || {
          returnedComp: 0,
          reservedComp: 0,
          returnedSold: 0,
          reservedSold: 0,
          reversedCost: 0,
        };
        const issuedComp = round2(Number(alloc.component_quantity || 0));
        const remainingComp = round2(
          Math.max(0, issuedComp - stats.returnedComp - stats.reservedComp),
        );
        const allocCost = round2(Number(alloc.allocated_cost_total || 0));
        const reversedCost = round2(Math.min(allocCost, stats.reversedCost));
        return {
          allocation_id: alloc.id,
          allocation_key: alloc.allocation_key,
          component_product_id: alloc.component_product_id,
          component_sku: alloc.component_sku,
          is_combo_component: alloc.is_combo_component,
          combo_ratio: Number(alloc.combo_ratio || 1),
          warehouse_code: alloc.warehouse_code,
          lot_code: alloc.lot_code,
          stock_history_id: alloc.stock_history_id,
          issued_component_quantity: issuedComp,
          returned_component_quantity: stats.returnedComp,
          reserved_component_quantity: stats.reservedComp,
          remaining_component_quantity: remainingComp,
          allocated_cost_total: allocCost,
          reversed_cost_total: reversedCost,
          remaining_cost_total: round2(Math.max(0, allocCost - reversedCost)),
          reconciliation_status: alloc.reconciliation_status,
          reconciliation_note: alloc.reconciliation_note,
        };
      });

      const issuedSoldQty = round2(Number(first.sold_quantity || 0));
      let returnableSoldQty = 0;
      let returnedSoldQty = 0;
      let reservedSoldQty = 0;

      if (isCombo) {
        const setLimits = components.map((c) =>
          c.combo_ratio > 0
            ? Math.floor((c.remaining_component_quantity + EPSILON) / c.combo_ratio)
            : 0,
        );
        returnableSoldQty = setLimits.length > 0 ? Math.min(...setLimits) : 0;

        const returnedByComp = components.map((c) =>
          c.combo_ratio > 0
            ? round2(c.returned_component_quantity / c.combo_ratio)
            : 0,
        );
        returnedSoldQty = returnedByComp.length > 0 ? Math.min(...returnedByComp) : 0;

        const reservedByComp = components.map((c) =>
          c.combo_ratio > 0
            ? round2(c.reserved_component_quantity / c.combo_ratio)
            : 0,
        );
        reservedSoldQty = reservedByComp.length > 0 ? Math.max(...reservedByComp) : 0;
      } else {
        const c = components[0];
        const ratio = c.combo_ratio > 0 ? c.combo_ratio : 1;
        returnableSoldQty = round2(c.remaining_component_quantity / ratio);
        returnedSoldQty = round2(c.returned_component_quantity / ratio);
        reservedSoldQty = round2(c.reserved_component_quantity / ratio);
      }

      const groupAllocCost = round2(
        components.reduce((sum, c) => sum + c.allocated_cost_total, 0),
      );
      const groupReversedCost = round2(
        components.reduce((sum, c) => sum + c.reversed_cost_total, 0),
      );
      const reconciliationNotes = Array.from(
        new Set(
          components
            .map((c) => c.reconciliation_note)
            .filter((n): n is string => Boolean(n && n.trim())),
        ),
      );

      issueGroups.push({
        issue_group_key: gKey,
        sales_order_id: first.sales_order_id,
        sales_order_item_id: first.sales_order_item_id,
        sales_delivery_id: first.sales_delivery_id,
        sales_delivery_item_id: first.sales_delivery_item_id,
        source_type: first.source_type,
        sold_sku: first.sold_sku,
        sold_product_id: first.sold_product_id,
        is_combo: isCombo,
        issued_sold_quantity: issuedSoldQty,
        returned_sold_quantity: returnedSoldQty,
        reserved_sold_quantity: reservedSoldQty,
        returnable_sold_quantity: Math.max(0, returnableSoldQty),
        allocated_cost_total: groupAllocCost,
        reversed_cost_total: groupReversedCost,
        remaining_cost_total: round2(Math.max(0, groupAllocCost - groupReversedCost)),
        needs_reconciliation: components.some(
          (c) => c.reconciliation_status === 'NEEDS_RECONCILIATION',
        ),
        reconciliation_notes: reconciliationNotes,
        components,
      });
    }

    const byOrderItem = new Map<string, ReturnableIssueGroupSummary[]>();
    for (const g of issueGroups) {
      const key = `${g.sales_order_item_id ?? 'NULL'}::${g.sold_sku}`;
      const arr = byOrderItem.get(key) || [];
      arr.push(g);
      byOrderItem.set(key, arr);
    }

    const items: ReturnableOrderItemSummary[] = [];
    for (const groups of byOrderItem.values()) {
      const first = groups[0];
      const issuedQty = round2(groups.reduce((s, g) => s + g.issued_sold_quantity, 0));
      const returnedQty = round2(groups.reduce((s, g) => s + g.returned_sold_quantity, 0));
      const reservedQty = round2(groups.reduce((s, g) => s + g.reserved_sold_quantity, 0));
      const returnableQty = round2(groups.reduce((s, g) => s + g.returnable_sold_quantity, 0));
      const allocCost = round2(groups.reduce((s, g) => s + g.allocated_cost_total, 0));
      const revCost = round2(groups.reduce((s, g) => s + g.reversed_cost_total, 0));
      items.push({
        sales_order_item_id: first.sales_order_item_id,
        sold_sku: first.sold_sku,
        issued_quantity: issuedQty,
        returned_quantity: returnedQty,
        reserved_quantity: reservedQty,
        returnable_quantity: returnableQty,
        allocated_cost_total: allocCost,
        reversed_cost_total: revCost,
        remaining_cost_total: round2(Math.max(0, allocCost - revCost)),
        needs_reconciliation: groups.some((g) => g.needs_reconciliation),
        issue_groups: groups,
      });
    }

    return {
      sales_order_id: salesOrderId,
      has_issue_snapshots: true,
      needs_reconciliation: issueGroups.some((g) => g.needs_reconciliation),
      total_issued_quantity: round2(items.reduce((s, i) => s + i.issued_quantity, 0)),
      total_returned_quantity: round2(items.reduce((s, i) => s + i.returned_quantity, 0)),
      total_reserved_quantity: round2(items.reduce((s, i) => s + i.reserved_quantity, 0)),
      total_returnable_quantity: round2(items.reduce((s, i) => s + i.returnable_quantity, 0)),
      total_allocated_cost: round2(items.reduce((s, i) => s + i.allocated_cost_total, 0)),
      total_reversed_cost: round2(items.reduce((s, i) => s + i.reversed_cost_total, 0)),
      items,
      issue_groups: issueGroups,
    };
  }

  async calculateReturnCostReversal(
    params: {
      salesOrderId: number;
      issueGroupKey: string;
      returnSoldQuantity: number;
      includeReservedInAvailability?: boolean;
    },
    manager?: EntityManager,
  ): Promise<ReversalCostBreakdown> {
    const qty = round2(Number(params.returnSoldQuantity || 0));
    if (qty <= 0) {
      throw new BadRequestException('Số lượng trả phải lớn hơn 0');
    }

    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const lineRepo = this.getRepo(SalesReturnStockLine, this.returnLineRepo, manager);

    const groupAllocs = await allocRepo.find({
      where: {
        sales_order_id: params.salesOrderId,
        issue_group_key: params.issueGroupKey,
      },
      order: { id: 'ASC' },
    });

    if (groupAllocs.length === 0) {
      throw new NotFoundException(
        `Không tìm thấy nguồn xuất ${params.issueGroupKey} cho đơn ${params.salesOrderId}`,
      );
    }

    const isCombo = groupAllocs.some((a) => a.is_combo_component);
    if (isCombo && Math.abs(qty - Math.round(qty)) > EPSILON) {
      throw new BadRequestException(
        'Sản phẩm combo phải trả theo bộ nguyên (số nguyên dương)',
      );
    }

    const allocIds = groupAllocs.map((a) => a.id);
    const ledgerLines = await lineRepo.find({
      where: {
        issue_allocation_id: In(allocIds),
        ledger_status: In(['RECEIVED', 'RESERVED']),
      },
    });

    const statsByAlloc = new Map<
      number,
      { receivedComp: number; reservedComp: number; reversedCost: number }
    >();
    for (const line of ledgerLines) {
      const cur = statsByAlloc.get(line.issue_allocation_id) || {
        receivedComp: 0,
        reservedComp: 0,
        reversedCost: 0,
      };
      if (line.ledger_status === 'RECEIVED') {
        cur.receivedComp = round2(cur.receivedComp + Number(line.component_quantity || 0));
        cur.reversedCost = round2(cur.reversedCost + Number(line.reversed_cost_amount || 0));
      } else if (line.ledger_status === 'RESERVED') {
        cur.reservedComp = round2(cur.reservedComp + Number(line.component_quantity || 0));
      }
      statsByAlloc.set(line.issue_allocation_id, cur);
    }

    const includeReserved = params.includeReservedInAvailability ?? true;
    const componentResults: ReversalCostBreakdown['components'] = [];
    let totalReversedCost = 0;

    for (const alloc of groupAllocs) {
      const stats = statsByAlloc.get(alloc.id) || {
        receivedComp: 0,
        reservedComp: 0,
        reversedCost: 0,
      };
      const ratio = Number(alloc.combo_ratio || 1);
      const issuedComp = round2(Number(alloc.component_quantity || 0));
      const reqCompQty = round2(qty * ratio);

      const unreceivedComp = round2(Math.max(0, issuedComp - stats.receivedComp));
      const availableComp = includeReserved
        ? round2(Math.max(0, issuedComp - stats.receivedComp - stats.reservedComp))
        : unreceivedComp;

      if (reqCompQty > availableComp + EPSILON) {
        throw new ConflictException(
          `Số lượng trả vượt quá hạn mức còn được trả cho ${alloc.component_sku} (Cần: ${reqCompQty}, Còn: ${availableComp})`,
        );
      }

      const allocCostTotal = round2(Number(alloc.allocated_cost_total || 0));
      const remainingCost = round2(Math.max(0, allocCostTotal - stats.reversedCost));
      const isFinalComponentReturn = Math.abs(reqCompQty - unreceivedComp) <= EPSILON;

      let reversedCostAmount = 0;
      if (isFinalComponentReturn) {
        reversedCostAmount = remainingCost;
      } else if (issuedComp > 0) {
        const raw = round2((allocCostTotal * reqCompQty) / issuedComp);
        reversedCostAmount = Math.min(raw, remainingCost);
      }

      totalReversedCost = round2(totalReversedCost + reversedCostAmount);
      componentResults.push({
        allocation_id: alloc.id,
        component_product_id: alloc.component_product_id,
        component_sku: alloc.component_sku,
        combo_ratio: ratio,
        return_component_quantity: reqCompQty,
        reversed_cost_amount: reversedCostAmount,
        is_final_component_return: isFinalComponentReturn,
      });
    }

    return {
      issue_group_key: params.issueGroupKey,
      sold_sku: groupAllocs[0].sold_sku,
      return_sold_quantity: qty,
      reversed_cost_total: totalReversedCost,
      is_final_return: componentResults.every((c) => c.is_final_component_return),
      components: componentResults,
    };
  }

  async recordReturnStockLines(
    manager: EntityManager,
    input: RecordReturnLedgerInput,
  ): Promise<SalesReturnStockLine[]> {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const lineRepo = this.getRepo(SalesReturnStockLine, this.returnLineRepo, manager);

    await orderRepo.findOne({
      where: { id: input.salesOrderId },
      lock: { mode: 'pessimistic_write' },
    });

    const lockedAllocs = await allocRepo.find({
      where: {
        sales_order_id: input.salesOrderId,
        issue_group_key: input.issueGroupKey,
      },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    if (lockedAllocs.length === 0) {
      throw new NotFoundException(
        `Không tìm thấy nguồn xuất ${input.issueGroupKey} cho đơn ${input.salesOrderId}`,
      );
    }

    const ledgerStatus = input.ledgerStatus || 'RECEIVED';
    const breakdown = await this.calculateReturnCostReversal(
      {
        salesOrderId: input.salesOrderId,
        issueGroupKey: input.issueGroupKey,
        returnSoldQuantity: input.returnSoldQuantity,
        includeReservedInAvailability: true,
      },
      manager,
    );

    const rows = breakdown.components.map((comp) =>
      lineRepo.create({
        sales_order_id: input.salesOrderId,
        sales_return_id: input.salesReturnId ?? null,
        sales_return_item_id: input.salesReturnItemId ?? null,
        issue_allocation_id: comp.allocation_id,
        product_id: comp.component_product_id,
        sku: comp.component_sku,
        sold_quantity_equivalent: round2(input.returnSoldQuantity),
        component_quantity: comp.return_component_quantity,
        ledger_status: ledgerStatus,
        target_warehouse_code: input.targetWarehouseCode || 'KHO_TP',
        lot_code: input.lotCode ?? null,
        quality_status: input.qualityStatus || 'GOOD',
        stock_history_id:
          input.stockHistoryIdsByAllocationId?.[comp.allocation_id] ?? null,
        reversed_cost_amount:
          ledgerStatus === 'RECEIVED' ? comp.reversed_cost_amount : 0,
        note: input.note ?? null,
      }),
    );

    return lineRepo.save(rows);
  }

  async reconstructLegacyIssuesForOrder(
    salesOrderId: number,
    manager?: EntityManager,
  ): Promise<LegacyReconstructionResult> {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const orderItemRepo = this.getRepo(SalesOrderItem, this.orderItemRepo, manager);
    const deliveryRepo = this.getRepo(SalesDelivery, this.deliveryRepo, manager);
    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const productRepo = this.getRepo(Product, this.productRepo, manager);
    const componentRepo = this.getRepo(ProductComponent, this.componentRepo, manager);

    const order = await orderRepo.findOne({ where: { id: salesOrderId } });
    if (!order) {
      throw new NotFoundException(`Đơn hàng #${salesOrderId} không tồn tại`);
    }

    if (
      order.status === SalesOrderStatus.QUOTATION ||
      order.status === SalesOrderStatus.CANCELLED
    ) {
      return {
        sales_order_id: salesOrderId,
        created_count: 0,
        skipped_existing_count: 0,
        needs_reconciliation_count: 0,
        allocations: [],
      };
    }

    const orderItems = await orderItemRepo.find({
      where: { order_id: salesOrderId },
      order: { position: 'ASC', id: 'ASC' },
    });
    const existingAllocs = await allocRepo.find({
      where: { sales_order_id: salesOrderId },
    });
    const existingKeys = new Set(existingAllocs.map((a) => a.allocation_key));
    let skippedExistingCount = 0;

    const deliveries = await deliveryRepo.find({
      where: {
        order_id: salesOrderId,
        status: In([...EXPORTED_DELIVERY_STATUSES]),
      },
      relations: ['items'],
      order: { id: 'ASC' },
    });

    const toCreate: SalesIssueAllocation[] = [];

    // Path A: Legacy exported SalesDelivery orders
    if (deliveries.length > 0) {
      const deliveryCodes = deliveries.map((d) => d.code).filter(Boolean);
      const histories = this.inventoryService && deliveryCodes.length > 0
        ? await this.inventoryService.getExportStockHistoryByReferenceCodes(
            deliveryCodes,
            manager,
          )
        : [];
      const transactions = this.financeService && deliveryCodes.length > 0
        ? await this.financeService.getTransactionsByRefCodes(deliveryCodes, manager)
        : [];

      const historyByRef = new Map<string, any[]>();
      for (const h of histories) {
        const list = historyByRef.get(h.reference_code) || [];
        list.push(h);
        historyByRef.set(h.reference_code, list);
      }

      const cogsTxByRef = new Map<string, any[]>();
      for (const tx of transactions) {
        if (
          tx.reference_type === 'GOODS_ISSUE_PRODUCT' &&
          tx.type === 'EXPENSE' &&
          tx.status !== 'CANCELLED'
        ) {
          const list = cogsTxByRef.get(tx.reference_code) || [];
          list.push(tx);
          cogsTxByRef.set(tx.reference_code, list);
        }
      }

      const productsBySku = await this.loadProductsBySku(
        deliveries.flatMap((d) => (d.items || []).map((i) => i.sku)),
        productRepo,
      );

      for (const delivery of deliveries) {
        const dItems = delivery.items || [];
        if (dItems.length === 0) continue;

        const dHistories = historyByRef.get(delivery.code) || [];
        const dCogsTxs = cogsTxByRef.get(delivery.code) || [];
        const hasUniqueDeliveryCogs = dItems.length === 1 && dCogsTxs.length === 1;
        const deliveryCogsAmount = hasUniqueDeliveryCogs
          ? round2(Number(dCogsTxs[0].amount || 0))
          : 0;

        for (let idx = 0; idx < dItems.length; idx++) {
          const dItem = dItems[idx];
          const qty = round2(Number(dItem.quantity || 0));
          if (qty <= 0) continue;

          const matchingOrderItems = orderItems.filter((oi) => oi.sku === dItem.sku);
          const hasAmbiguousSoItem = matchingOrderItems.length > 1;
          const salesOrderItemId =
            matchingOrderItems.length === 1 ? matchingOrderItems[0].id : null;

          const product = productsBySku.get(dItem.sku) || null;
          const components = product
            ? await componentRepo.find({
                where: { parent_product: { id: product.id } },
                relations: ['child_product'],
              })
            : [];

          const issueGroupKey = `LEGACY:DELIVERY:${delivery.id}:ITEM:${dItem.id ?? `IDX_${idx}`}`;

          const notes: string[] = [];
          if (hasAmbiguousSoItem) {
            notes.push('Nhiều dòng đơn bán cùng SKU — cần đối soát dòng SO tương ứng');
          } else if (matchingOrderItems.length === 0) {
            notes.push('Không tìm thấy dòng đơn bán khớp SKU trên phiếu giao');
          }

          if (dCogsTxs.length === 0) {
            notes.push('Thiếu bút toán giá vốn GOODS_ISSUE_PRODUCT — không tự suy đoán giá hiện thời');
          } else if (dItems.length > 1) {
            notes.push(
              `Phiếu giao có ${dItems.length} dòng dùng chung 1 bút toán giá vốn (${Number(dCogsTxs[0].amount || 0)}) — cần đối soát phân bổ giá vốn từng dòng`,
            );
          } else if (dCogsTxs.length > 1) {
            notes.push('Có nhiều bút toán GOODS_ISSUE_PRODUCT cho cùng phiếu giao — cần đối soát');
          }

          // Match StockHistory evidence
          if (dHistories.length === 0) {
            notes.push('Thiếu StockHistory xuất kho cho phiếu giao cũ');
            const allocKey = `${issueGroupKey}:COMP:${product?.id ?? 0}`;
            if (existingKeys.has(allocKey)) {
              skippedExistingCount++;
              continue;
            }
            existingKeys.add(allocKey);
            toCreate.push(
              allocRepo.create({
                allocation_key: allocKey,
                issue_group_key: issueGroupKey,
                sales_order_id: salesOrderId,
                sales_order_item_id: salesOrderItemId,
                sales_delivery_id: delivery.id,
                sales_delivery_item_id: dItem.id ?? null,
                source_type: 'LEGACY_BACKFILL',
                sold_sku: dItem.sku,
                sold_product_id: product?.id ?? null,
                component_product_id: product?.id ?? null,
                component_sku: dItem.sku,
                is_combo_component: false,
                combo_ratio: 1,
                sold_quantity: qty,
                component_quantity: qty,
                warehouse_code: 'UNKNOWN',
                lot_code: null,
                stock_history_id: null,
                sold_unit_cost: 0,
                component_unit_cost: 0,
                allocated_cost_total: 0,
                reconciliation_status: 'NEEDS_RECONCILIATION',
                reconciliation_note: notes.join('; '),
              }),
            );
            continue;
          }

          // Case 1: Non-combo (or no combo components) and direct SKU match in StockHistory
          const directMatches = dHistories.filter(
            (h) =>
              (h.item_code === dItem.sku || (product && h.item_id === product.id)) &&
              Math.abs(Number(h.quantity) - qty) <= EPSILON,
          );

          if (components.length === 0 && directMatches.length === 1 && dItems.length === 1) {
            const sh = directMatches[0];
            const allocKey = `${issueGroupKey}:COMP:${product?.id ?? sh.item_id ?? 0}`;
            if (existingKeys.has(allocKey)) {
              skippedExistingCount++;
              continue;
            }
            existingKeys.add(allocKey);

            const isMatched = notes.length === 0;
            const allocCost = isMatched ? deliveryCogsAmount : 0;
            const unitCost = isMatched && qty > 0 ? round2(allocCost / qty) : 0;

            toCreate.push(
              allocRepo.create({
                allocation_key: allocKey,
                issue_group_key: issueGroupKey,
                sales_order_id: salesOrderId,
                sales_order_item_id: salesOrderItemId,
                sales_delivery_id: delivery.id,
                sales_delivery_item_id: dItem.id ?? null,
                source_type: 'LEGACY_BACKFILL',
                sold_sku: dItem.sku,
                sold_product_id: product?.id ?? sh.item_id ?? null,
                component_product_id: product?.id ?? sh.item_id ?? null,
                component_sku: dItem.sku,
                is_combo_component: false,
                combo_ratio: 1,
                sold_quantity: qty,
                component_quantity: qty,
                warehouse_code: sh.warehouse || 'KHO_TP',
                lot_code: null,
                stock_history_id: sh.id ?? null,
                sold_unit_cost: unitCost,
                component_unit_cost: unitCost,
                allocated_cost_total: allocCost,
                reconciliation_status: isMatched ? 'MATCHED' : 'NEEDS_RECONCILIATION',
                reconciliation_note: notes.length > 0 ? notes.join('; ') : null,
              }),
            );
            continue;
          }

          // Case 2: Single-item combo delivery matching StockHistory 1-to-1 with components
          if (
            dItems.length === 1 &&
            components.length > 0 &&
            components.every((c) => c.child_product && Number(c.quantity) > 0) &&
            dHistories.length === components.length
          ) {
            const matchedPairs = components.map((c) => {
              const expectedQty = round2(qty * Number(c.quantity));
              const sh = dHistories.find(
                (h) =>
                  h.item_id === c.child_product.id &&
                  Math.abs(Number(h.quantity) - expectedQty) <= EPSILON,
              );
              return { comp: c, expectedQty, sh };
            });

            if (matchedPairs.every((p) => Boolean(p.sh))) {
              if (components.length > 1 && deliveryCogsAmount > 0) {
                notes.push(
                  `Combo nhiều thành phần chia chung tổng giá vốn phiếu giao (${deliveryCogsAmount}) — không tự đoán tỷ lệ giá vốn từng thành phần`,
                );
              }
              const singleCompMatched =
                components.length === 1 && notes.length === 0 && hasUniqueDeliveryCogs;

              for (const pair of matchedPairs) {
                const allocKey = `${issueGroupKey}:COMP:${pair.comp.child_product.id}`;
                if (existingKeys.has(allocKey)) {
                  skippedExistingCount++;
                  continue;
                }
                existingKeys.add(allocKey);

                const allocCost = singleCompMatched ? deliveryCogsAmount : 0;
                const compUnitCost =
                  singleCompMatched && pair.expectedQty > 0
                    ? round4(allocCost / pair.expectedQty)
                    : 0;

                toCreate.push(
                  allocRepo.create({
                    allocation_key: allocKey,
                    issue_group_key: issueGroupKey,
                    sales_order_id: salesOrderId,
                    sales_order_item_id: salesOrderItemId,
                    sales_delivery_id: delivery.id,
                    sales_delivery_item_id: dItem.id ?? null,
                    source_type: 'LEGACY_BACKFILL',
                    sold_sku: dItem.sku,
                    sold_product_id: product?.id ?? null,
                    component_product_id: pair.comp.child_product.id,
                    component_sku: pair.comp.child_product.sku || String(pair.comp.child_product.id),
                    is_combo_component: true,
                    combo_ratio: Number(pair.comp.quantity),
                    sold_quantity: qty,
                    component_quantity: pair.expectedQty,
                    warehouse_code: pair.sh.warehouse || 'KHO_TP',
                    lot_code: null,
                    stock_history_id: pair.sh.id ?? null,
                    sold_unit_cost: singleCompMatched && qty > 0 ? round2(allocCost / qty) : 0,
                    component_unit_cost: compUnitCost,
                    allocated_cost_total: allocCost,
                    reconciliation_status: singleCompMatched
                      ? 'MATCHED'
                      : 'NEEDS_RECONCILIATION',
                    reconciliation_note: notes.length > 0 ? notes.join('; ') : null,
                  }),
                );
              }
              continue;
            }
            notes.push('Cấu hình combo không khớp 1-1 với StockHistory lúc xuất');
          } else if (dItems.length > 1) {
            notes.push('Phiếu giao có nhiều dòng sản phẩm — StockHistory không gắn từng dòng');
          } else {
            notes.push('StockHistory xuất kho không khớp duy nhất với dòng phiếu giao');
          }

          // Fallback ambiguous delivery item placeholder
          const fallbackKey = `${issueGroupKey}:COMP:${product?.id ?? 0}`;
          if (existingKeys.has(fallbackKey)) {
            skippedExistingCount++;
            continue;
          }
          existingKeys.add(fallbackKey);

          const singleWarehouse =
            dHistories.length > 0 &&
            new Set(dHistories.map((h) => h.warehouse)).size === 1
              ? dHistories[0].warehouse
              : 'UNKNOWN';

          toCreate.push(
            allocRepo.create({
              allocation_key: fallbackKey,
              issue_group_key: issueGroupKey,
              sales_order_id: salesOrderId,
              sales_order_item_id: salesOrderItemId,
              sales_delivery_id: delivery.id,
              sales_delivery_item_id: dItem.id ?? null,
              source_type: 'LEGACY_BACKFILL',
              sold_sku: dItem.sku,
              sold_product_id: product?.id ?? null,
              component_product_id: product?.id ?? null,
              component_sku: dItem.sku,
              is_combo_component: false,
              combo_ratio: 1,
              sold_quantity: qty,
              component_quantity: qty,
              warehouse_code: singleWarehouse,
              lot_code: null,
              stock_history_id: null,
              sold_unit_cost: 0,
              component_unit_cost: 0,
              allocated_cost_total: 0,
              reconciliation_status: 'NEEDS_RECONCILIATION',
              reconciliation_note: notes.join('; '),
            }),
          );
        }
      }
    } else if (
      order.order_source === 'POS' &&
      order.status === SalesOrderStatus.COMPLETED &&
      orderItems.length > 0
    ) {
      // Path B: Legacy POS orders used shared ref 'POS-CHECKOUT' and did not record COGS
      const orderDate = order.order_date ? new Date(order.order_date) : null;
      const posHistories =
        this.inventoryService && orderDate
          ? await this.inventoryService.getPosCheckoutStockHistories(
              new Date(orderDate.getTime() - 60_000),
              new Date(orderDate.getTime() + 60_000),
              manager,
            )
          : [];

      const productsBySku = await this.loadProductsBySku(
        orderItems.map((oi) => oi.sku),
        productRepo,
      );

      for (const oi of orderItems) {
        const qty = round2(Number(oi.quantity || 0));
        if (qty <= 0) continue;

        const product = productsBySku.get(oi.sku) || null;
        const issueGroupKey = `LEGACY:POS:${order.id}:SOI:${oi.id}`;
        const allocKey = `${issueGroupKey}:COMP:${product?.id ?? 0}`;
        if (existingKeys.has(allocKey)) {
          skippedExistingCount++;
          continue;
        }
        existingKeys.add(allocKey);

        const matchingPosHistory =
          product && product.product_type !== 'COMBO'
            ? posHistories.filter(
                (h) =>
                  h.item_id === product.id &&
                  Math.abs(Number(h.quantity) - qty) <= EPSILON,
              )
            : [];

        const matchedHistoryId =
          matchingPosHistory.length === 1 ? matchingPosHistory[0].id : null;

        const note =
          product?.product_type === 'COMBO'
            ? 'Đơn POS cũ dùng ref chung POS-CHECKOUT và chưa hạch toán giá vốn (combo) — cần đối soát'
            : matchedHistoryId
              ? 'Đơn POS cũ chưa hạch toán giá vốn (đã gắn StockHistory tham khảo) — cần Kế toán đối soát trước khi đảo'
              : 'Đơn POS cũ dùng ref chung POS-CHECKOUT và chưa hạch toán giá vốn — cần đối soát';

        toCreate.push(
          allocRepo.create({
            allocation_key: allocKey,
            issue_group_key: issueGroupKey,
            sales_order_id: salesOrderId,
            sales_order_item_id: oi.id,
            sales_delivery_id: null,
            sales_delivery_item_id: null,
            source_type: 'LEGACY_BACKFILL',
            sold_sku: oi.sku,
            sold_product_id: oi.product_id ?? product?.id ?? null,
            component_product_id: oi.product_id ?? product?.id ?? null,
            component_sku: oi.sku,
            is_combo_component: false,
            combo_ratio: 1,
            sold_quantity: qty,
            component_quantity: qty,
            warehouse_code: 'KHO_TP',
            lot_code: null,
            stock_history_id: matchedHistoryId,
            sold_unit_cost: 0,
            component_unit_cost: 0,
            allocated_cost_total: 0,
            reconciliation_status: 'NEEDS_RECONCILIATION',
            reconciliation_note: note,
          }),
        );
      }
    }

    const saved = toCreate.length > 0 ? await allocRepo.save(toCreate) : [];
    return {
      sales_order_id: salesOrderId,
      created_count: saved.length,
      skipped_existing_count: skippedExistingCount,
      needs_reconciliation_count: saved.filter(
        (a) => a.reconciliation_status === 'NEEDS_RECONCILIATION',
      ).length,
      allocations: saved,
    };
  }

  async getOrderReturnProgressMap(
    orderIds: number[],
    manager?: EntityManager,
  ): Promise<Map<number, OrderReturnProgress>> {
    const result = new Map<number, OrderReturnProgress>();
    const uniqueIds = Array.from(new Set(orderIds.filter((id) => Number.isFinite(id))));
    if (uniqueIds.length === 0) return result;

    const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);
    const lineRepo = this.getRepo(SalesReturnStockLine, this.returnLineRepo, manager);
    const soItemRepo = this.getRepo(SalesOrderItem, this.orderItemRepo, manager);

    const allocations = await allocRepo.find({
      where: { sales_order_id: In(uniqueIds) },
      order: { id: 'ASC' },
    });
    if (allocations.length === 0) {
      return result;
    }

    const activeOrderIds = Array.from(new Set(allocations.map((a) => a.sales_order_id)));
    const [ledgerLines, soItems] = await Promise.all([
      lineRepo.find({
        where: {
          sales_order_id: In(activeOrderIds),
          ledger_status: In(['RECEIVED', 'RESERVED']),
        },
      }),
      soItemRepo.find({
        where: { order_id: In(activeOrderIds) },
      }),
    ]);

    const orderedQtyByOrder = new Map<number, number>();
    for (const oi of soItems) {
      orderedQtyByOrder.set(
        oi.order_id,
        round2((orderedQtyByOrder.get(oi.order_id) || 0) + Number(oi.quantity || 0)),
      );
    }

    const ledgerByAlloc = new Map<
      number,
      { returnedComp: number; reservedComp: number }
    >();
    for (const line of ledgerLines) {
      const entry = ledgerByAlloc.get(line.issue_allocation_id) || {
        returnedComp: 0,
        reservedComp: 0,
      };
      if (line.ledger_status === 'RECEIVED') {
        entry.returnedComp = round2(
          entry.returnedComp + Number(line.component_quantity || 0),
        );
      } else if (line.ledger_status === 'RESERVED') {
        entry.reservedComp = round2(
          entry.reservedComp + Number(line.component_quantity || 0),
        );
      }
      ledgerByAlloc.set(line.issue_allocation_id, entry);
    }

    const allocsByOrder = new Map<number, SalesIssueAllocation[]>();
    for (const alloc of allocations) {
      const list = allocsByOrder.get(alloc.sales_order_id) || [];
      list.push(alloc);
      allocsByOrder.set(alloc.sales_order_id, list);
    }

    for (const [orderId, orderAllocs] of allocsByOrder.entries()) {
      const groupsMap = new Map<string, SalesIssueAllocation[]>();
      for (const alloc of orderAllocs) {
        const gKey = alloc.issue_group_key || `ALLOC:${alloc.id}`;
        const list = groupsMap.get(gKey) || [];
        list.push(alloc);
        groupsMap.set(gKey, list);
      }

      let totalIssued = 0;
      let totalReturned = 0;
      let totalReserved = 0;
      let totalReturnable = 0;

      for (const groupAllocs of groupsMap.values()) {
        const first = groupAllocs[0];
        const isCombo = groupAllocs.some((a) => a.is_combo_component);
        const issuedSold = round2(Number(first.sold_quantity || 0));

        let returnedSold = 0;
        let reservedSold = 0;
        let returnableSold = 0;

        if (isCombo) {
          const limits: number[] = [];
          const returnedList: number[] = [];
          const reservedList: number[] = [];
          for (const alloc of groupAllocs) {
            const stats = ledgerByAlloc.get(alloc.id) || {
              returnedComp: 0,
              reservedComp: 0,
            };
            const ratio = Number(alloc.combo_ratio || 1);
            const issuedComp = round2(Number(alloc.component_quantity || 0));
            const remComp = round2(
              Math.max(0, issuedComp - stats.returnedComp - stats.reservedComp),
            );
            limits.push(ratio > 0 ? Math.floor((remComp + EPSILON) / ratio) : 0);
            returnedList.push(ratio > 0 ? round2(stats.returnedComp / ratio) : 0);
            reservedList.push(ratio > 0 ? round2(stats.reservedComp / ratio) : 0);
          }
          returnableSold = limits.length > 0 ? Math.min(...limits) : 0;
          returnedSold = returnedList.length > 0 ? Math.min(...returnedList) : 0;
          reservedSold = reservedList.length > 0 ? Math.max(...reservedList) : 0;
        } else {
          const alloc = groupAllocs[0];
          const stats = ledgerByAlloc.get(alloc.id) || {
            returnedComp: 0,
            reservedComp: 0,
          };
          const ratio = Number(alloc.combo_ratio || 1) || 1;
          const issuedComp = round2(Number(alloc.component_quantity || 0));
          const remComp = round2(
            Math.max(0, issuedComp - stats.returnedComp - stats.reservedComp),
          );
          returnableSold = round2(remComp / ratio);
          returnedSold = round2(stats.returnedComp / ratio);
          reservedSold = round2(stats.reservedComp / ratio);
        }

        totalIssued = round2(totalIssued + issuedSold);
        totalReturned = round2(totalReturned + returnedSold);
        totalReserved = round2(totalReserved + reservedSold);
        totalReturnable = round2(totalReturnable + Math.max(0, returnableSold));
      }

      const orderedQuantity = orderedQtyByOrder.get(orderId) || 0;
      result.set(orderId, {
        return_progress_status: computeOrderReturnProgressStatus({
          orderedQuantity,
          issuedQuantity: totalIssued,
          returnedQuantity: totalReturned,
          reservedQuantity: totalReserved,
          returnableQuantity: totalReturnable,
        }),
        issued_quantity: totalIssued,
        returned_quantity: totalReturned,
        reserved_quantity: totalReserved,
        returnable_quantity: totalReturnable,
      });
    }

    return result;
  }

  private async loadProductsBySku(
    skus: string[],
    productRepo: Repository<Product>,
  ): Promise<Map<string, Product>> {
    const uniqueSkus = Array.from(new Set(skus.filter(Boolean)));
    const map = new Map<string, Product>();
    if (uniqueSkus.length === 0) return map;
    const found = await productRepo.find({ where: { sku: In(uniqueSkus) } });
    for (const p of found) {
      map.set(p.sku, p);
    }
    return map;
  }
}
