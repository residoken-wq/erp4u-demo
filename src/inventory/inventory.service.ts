import { timestampVN, todayVN, businessDateStartVN, businessFilterEndVN } from '../common/business-date';
import { listLowStockItems, LowStockQuery } from './low-stock.query';
import { isDeadlockError } from '../common/deadlock.filter';
import { price as snapshotPrice } from '../common/cost-snapshot/snapshot';
import { settleProductionCost } from './production-cost';
import type { Charge } from '../common/cost-snapshot/settlement';
import { randomCodeSuffix } from '../common/utils/document-code.util';
import { randomUUID } from 'node:crypto';
import { lockFinanceRow } from '../finance/finance-locks';
import {
  GOODS_ISSUE_CREATE_LOCK_NAMESPACE,
  INVENTORY_IDEMPOTENCY_LOCK_NAMESPACE,
  INVENTORY_RESET_LOCK_NAMESPACE,
} from '../common/advisory-lock-keys';
import {
  acquireClientRequestLock,
  canonicalClientRequestFingerprint,
  fingerprintId,
  fingerprintText,
  clientRequestFingerprint,
  extractClientRequestId,
  normalizeClientRequestId,
} from '../common/utils/client-request-id.util';
import {
  recalculateProductionOrderStatus,
  recalculateProductionOrderStatusByCode,
} from '../common/utils/production-order-status.util';
import { Injectable, BadRequestException, ConflictException, NotFoundException, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, Between, EntityManager, Not, Raw } from 'typeorm';
import { StockHistory } from './stock-history.entity';
import { InventoryStock } from './inventory-stock.entity';
import { promoteLeadToCustomer } from '../customers/promote-lead';
import { getOpenDeliveryQuantities } from '../sales/delivery-quantities';
import {
  computeReplacementExcess, describeExcess, freeReplacementError, hasFreeReplacementNote,
  assertWithinReturned, isFreeReplacementFlag, loadReturnedQuantities, withFreeReplacementNote,
} from '../sales/free-replacement';
import { GoodsReceipt, GoodsReceiptStatus } from './entities/goods-receipt.entity';
import { GoodsReceiptItem } from './entities/goods-receipt-item.entity';
import { ShippingCarrier } from './entities/shipping-carrier.entity';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { PurchaseOrder, POStatus, POType } from '../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../purchasing/entities/purchase-order-item.entity';
import { EXPORTED_DELIVERY_STATUSES } from '../sales/delivery-status';
// Trạng thái đơn bán (gói SALES) — dùng chuỗi để không import entity chéo gói (module-boundaries).
const SalesOrderStatus = {
  PARTIAL_DELIVERY: 'PARTIAL_DELIVERY',
  DELIVERED: 'DELIVERED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { SalesOrderItem, BookingStatus } from '../sales/sales-order-item.entity';
import { ProductsService } from '../products/products.service';
import { GoodsIssue, GoodsIssueDeliveryMode, GoodsIssueStatus, GoodsIssueType } from './entities/goods-issue.entity';
import { GoodsIssueItem } from './entities/goods-issue-item.entity';
import { SupplierStock } from './entities/supplier-stock.entity';
import { SupplierTransaction, SupplierTransactionType } from './entities/supplier-transaction.entity';
import { PurchaseReturnItem } from './entities/purchase-return-item.entity';
import { Warehouse } from './entities/warehouse.entity';
import { WarehousesService } from './warehouses.service';
import { ProductionOrderReceiptAllocation } from './entities/production-order-receipt-allocation.entity';
import { ProductionOrderIssueAllocation } from './entities/production-order-issue-allocation.entity';
import {
  assertNotComboProduct,
  lockMastersInOrder as lockMastersInOrderHelper,
  lockPurchaseOrderScope,
  lockRowsByIdInOrder,
  lockStocksInOrder,
  lockWarehousesShared,
  MasterLockTarget,
  sortUniqueNumericIds,
  StockLockTarget,
} from './inventory-lock.helper';
import { resolveMaterialUnitCost } from './material-unit-cost';
import { FinanceService } from '../finance/finance.service';
import { PlanningService } from '../planning/planning.service';
import { PfoExecutionService } from '../planning/pfo-execution.service';
import {
  DeliveryExportLineInput,
  ExportComponentSnapshotInput,
  SalesReturnSourceService,
} from '../sales/sales-return-source.service';
// Giá trị trạng thái PFO (gói PRODUCTION) — dùng chuỗi để không import entity chéo gói (module-boundaries).
const PfoStatus = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  WAITING_VENDOR: 'WAITING_VENDOR',
  MATERIAL_PREP: 'MATERIAL_PREP',
  IN_PRODUCTION: 'IN_PRODUCTION',
  READY_TO_SHIP: 'READY_TO_SHIP',
  RECEIVING: 'RECEIVING',
  RECONCILIATION: 'RECONCILIATION',
  CLOSED: 'CLOSED',
} as const;

import { SystemService } from '../system/system.service';
import {
  calculatePurchaseAmountByVatBasis,
  getPurchaseVatBasis,
  pickPurchaseVatBasis,
  PurchaseVatBasis,
  resolvePurchaseVatBasis,
} from '../purchasing/purchase-vat-basis.util';
import {
  getNegativeStockOverride,
  InventoryPolicyService,
  readAllowNegativeStock,
  runWithNegativeStockOverride,
} from './inventory-policy.service';
import { isSystemFlagEnabled } from '../common/utils/system-flag.util';
import { ProductionBomLine, productionMaterialQuantity } from '../common/utils/production-bom';
import { SupplierMaterial } from '../suppliers/supplier-material.entity';
import { CostFormulasService } from './cost-formula/cost-formulas.service';
import {
  allocateShippingFee,
  computeGoodStockBefore,
  EvaluatedItemCostResult,
  evaluateVersionForItem,
  getCostFormulaUnitPrice,
  getCostFormulaVatMode,
  getReceiptUnitPrice,
  recordCostOnStockHistory,
} from './cost-formula/cost-formula-apply.helper';

class GoodsIssueContextChanged extends Error {}

interface IssueAccounting {
  businessDate: string;
  accounting?: Awaited<ReturnType<FinanceService['resolveAccountingDate']>>;
  periodError?: BadRequestException;
}

interface ReceiptProductionOrder {
  id: number;
  product_id: number;
  pfo_id: number | null;
  assigned_supplier_id: number | null;
  status: string;
  bom_snapshot: ProductionBomLine[] | null;
}

/** GOLIVE-FIX18: một dòng giá trị NPL thực xuất / nhập trả của lệnh sản xuất. */
export interface ProductionMaterialCostLine {
  material_id: number;
  reference_code: string | null;
  goods_issue_item_id: number | null;
  qty: number;
  unit_cost: number;
  amount: number;
  cost_source: 'STOCK_HISTORY' | 'MATERIAL_CURRENT';
  stock_history_id?: number | null;
  estimated_amount?: number | null;
}

export const SUPPLIER_TX_LIMIT = 500;
const ISSUE_LIST_LIMIT = 500;

function limitedIssues<T>(rows: T[]) {
  return {
    items: rows.slice(0, ISSUE_LIST_LIMIT),
    truncated: rows.length > ISSUE_LIST_LIMIT,
    limit: ISSUE_LIST_LIMIT,
  };
}

const PENDING_RECEIPT_RELATIONS = [
  'items',
  'items.material',
  'items.product',
  'items.po_item',
  'items.po_item.purchase_order',
  'items.po_item.purchase_order.pfo',
  'items.po_item.purchase_order.pfo.sales_order',
  'items.po_item.purchase_order.pfo.sales_order.customer',
  'purchase_order',
  'purchase_order.supplier',
  'purchase_order.items',
  'purchase_order.items.material',
  'purchase_order.items.product',
  'purchase_order.child_pos',
  'purchase_order.child_pos.items',
  'purchase_order.child_pos.pfo',
  'purchase_order.child_pos.pfo.sales_order',
  'purchase_order.child_pos.pfo.sales_order.customer',
  'purchase_order.pfo',
  'purchase_order.pfo.sales_order',
  'purchase_order.pfo.sales_order.customer',
];

const PENDING_DELIVERY_RELATIONS = ['sales_order', 'sales_order.customer', 'items'];

function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, ch => `\\${ch}`);
}

export interface PendingPageQuery {
  page: number;
  limit: number;
  q?: string;
}

/** Các cột màn hình Nhật ký giao dịch dùng tới; cả hai dạng trả về dùng chung. */
const HISTORY_LIST_COLUMNS = [
  'id', 'type', 'item_code', 'warehouse', 'quantity',
  'balance_after', 'reference_code', 'note', 'updated_by', 'created_at',
] as const;

export type HistoryTransactionType = 'IMPORT' | 'EXPORT' | 'OPENING';

export interface HistoryPageQuery extends PendingPageQuery {
  type?: HistoryTransactionType;
  warehouse?: string;
  from?: string;
  to?: string;
}

export interface PurchaseReceiptDraftInput {
  items: {
    po_item_id?: number;
    material_id?: number;
    product_id?: number;
    sku?: string;
    quantity: number;
    packing_data?: Record<string, number>;
  }[];
  note?: string;
  /** Ngày giao dự kiến/thực tế của đợt (YYYY-MM-DD), tuỳ chọn; có thể sửa lại khi xác nhận nhập kho. */
  actual_receive_date?: string;
}

function parseOptionalReceiveDate(value: unknown): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Ngày giao phải theo định dạng YYYY-MM-DD');
  }
  return value;
}

export function parsePositiveReceiptUnits(quantity: unknown): number {
  const units = typeof quantity === 'number' ? Math.round(quantity * 100) : NaN;
  if (!Number.isSafeInteger(units) || units <= 0 ||
    Math.abs((quantity as number) - units / 100) > Number.EPSILON * (quantity as number)) {
    throw new BadRequestException('Số lượng nhập phải dương và có tối đa hai chữ số thập phân');
  }
  return units;
}

export interface ValidatedPoReceiptItem {
  po_item_id?: number | null;
  material_id?: number | null;
  product_id?: number | null;
  quantity: number;
  packing_data?: Record<string, number> | null;
  production_order_id?: number | null;
}

/** Hạn mức đầu ra (BTP/TP) của PO gia công theo product_id, tính bằng phần trăm đơn vị (x100). */
export function getOutsourcingOutputLimits(po: Pick<PurchaseOrder, 'type' | 'semi_finished_products'> | null | undefined): Map<number, number> {
  const outputLimits = new Map<number, number>();
  if (po?.type === 'OUTSOURCING' && Array.isArray(po.semi_finished_products)) {
    for (const output of po.semi_finished_products) {
      const productId = Number(output?.product_id);
      const units = Math.round(Number(output?.output_quantity ?? output?.quantity ?? 1) * 100);
      if (Number.isSafeInteger(productId) && productId > 0 && Number.isSafeInteger(units) && units > 0) {
        outputLimits.set(productId, (outputLimits.get(productId) ?? 0) + units);
      }
    }
  }
  return outputLimits;
}

/** Dòng nhập/trả đầu ra gia công: không gắn dòng PO, không phải NPL, product_id nằm trong hạn mức đầu ra. */
export function isOutsourcingOutputLine(
  line: { po_item_id?: number | null; material_id?: number | null; product_id?: number | null },
  outputLimits: Map<number, number>,
): boolean {
  return line.po_item_id == null && line.material_id == null && line.product_id != null && outputLimits.has(Number(line.product_id));
}

export function validatePoReceiptItems(...args: Parameters<typeof checkPoReceipt>): ValidatedPoReceiptItem[] {
  return checkPoReceipt(...args).items;
}

function checkPoReceipt(
  po: PurchaseOrder,
  poItems: PurchaseOrderItem[],
  existingReceipts: GoodsReceipt[],
  lines: Array<{
    po_item_id?: number | null;
    material_id?: number | null;
    product_id?: number | null;
    sku?: string | null;
    quantity?: unknown;
    packing_data?: Record<string, number> | null;
    production_order_id?: number | null;
  }>,
  returnedItems: PurchaseReturnItem[] = [],
  options: { skipUnresolved?: boolean; pooledChildPos?: PurchaseOrder[] } = {},
): { items: ValidatedPoReceiptItem[]; fullyReceived: boolean } {
  const outputLimits = getOutsourcingOutputLimits(po);
  const pooledChildOutputProductIds = new Set<number>();
  if (po?.type === POType.POOLED && Array.isArray(options.pooledChildPos)) {
    for (const child of options.pooledChildPos) {
      if (child?.status === POStatus.CANCELLED || !Array.isArray(child?.semi_finished_products)) continue;
      for (const output of child.semi_finished_products) {
        const productId = Number(output?.product_id);
        if (Number.isSafeInteger(productId) && productId > 0) {
          pooledChildOutputProductIds.add(productId);
        }
      }
    }
  }

  // Store quantities in hundredths to match the receipt item's decimal scale.
  const used = new Map<number, number>();
  const unresolvedItemIds = new Set<number>();
  for (const receipt of existingReceipts) {
    for (const line of receipt.items || []) {
      let itemId = line.po_item_id;
      if (!itemId && !line.material_id && outputLimits.has(line.product_id)) {
        const remaining = outputLimits.get(line.product_id)! - Math.round(Number(line.quantity) * 100);
        outputLimits.set(line.product_id, remaining);
        continue;
      }
      if (!itemId) {
        const matches = poItems.filter((item) => line.material_id
          ? item.material_id === line.material_id
          : line.product_id && item.product_id === line.product_id);
        if (matches.length !== 1) {
          for (const match of matches) unresolvedItemIds.add(match.id);
          continue;
        }
        itemId = matches[0].id;
      }
      used.set(itemId, (used.get(itemId) ?? 0) + Math.round(Number(line.quantity) * 100));
    }
  }

  // Subtract confirmed/completed vendor return quantities so replacement receipts can be created.
  const returned = new Map<number, number>();
  for (const retItem of returnedItems) {
    const parent = retItem.purchase_return;
    if (
      parent &&
      (parent.return_type !== 'VENDOR_RETURN' ||
        !['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status))
    ) {
      continue;
    }
    const retUnits = Math.round(Number(retItem.quantity || 0) * 100);
    if (!Number.isSafeInteger(retUnits) || retUnits <= 0) continue;

    let itemId = retItem.po_item_id;
    if (!itemId && !retItem.material_id && retItem.product_id && outputLimits.has(retItem.product_id)) {
      outputLimits.set(retItem.product_id, outputLimits.get(retItem.product_id)! + retUnits);
      continue;
    }
    if (!itemId) {
      const matches = poItems.filter((item) => retItem.material_id
        ? item.material_id === retItem.material_id
        : retItem.product_id && item.product_id === retItem.product_id);
      if (matches.length !== 1) continue;
      itemId = matches[0].id;
    }
    returned.set(itemId, (returned.get(itemId) ?? 0) + retUnits);
  }

  for (const [itemId, retUnits] of returned.entries()) {
    used.set(itemId, Math.max(0, (used.get(itemId) ?? 0) - retUnits));
  }

  const items = lines.map((line) => {
    const units = parsePositiveReceiptUnits(line?.quantity);

    if (line.po_item_id == null && line.material_id == null && line.sku == null && line.product_id != null && outputLimits.has(line.product_id)) {
      const remaining = outputLimits.get(line.product_id)! - units;
      if (remaining < 0) {
        throw new BadRequestException('Số lượng nhập vượt số lượng bán thành phẩm còn lại trên đơn mua');
      }
      outputLimits.set(line.product_id, remaining);
      return { product_id: line.product_id, quantity: units / 100 };
    }

    if (
      po?.type === POType.POOLED &&
      line.po_item_id == null &&
      line.material_id == null &&
      line.sku == null &&
      line.product_id != null &&
      pooledChildOutputProductIds.has(Number(line.product_id))
    ) {
      throw new BadRequestException('PO gộp gia công có thành phẩm cấu hình riêng: hãy nhập kho theo từng PO con');
    }

    const matches = poItems.filter((item) =>
      (item.material_id || item.product_id) &&
      (line.po_item_id != null || line.material_id != null || line.product_id != null || line.sku != null) &&
      (line.po_item_id == null || line.po_item_id === item.id) &&
      (line.material_id == null || line.material_id === item.material_id) &&
      (line.product_id == null || line.product_id === item.product_id) &&
      (line.sku == null || line.sku === (item.material?.code ?? item.product?.sku)),
    );
    if (matches.length > 1 && line.po_item_id == null) {
      const codeLabel =
        matches[0].material?.code ||
        matches[0].product?.sku ||
        line.sku ||
        matches[0].material?.name ||
        matches[0].product?.name ||
        matches[0].description ||
        `#${line.material_id ?? matches[0].material_id ?? line.product_id ?? matches[0].product_id}`;
      throw new BadRequestException(`Đơn mua có nhiều dòng cùng mã ${codeLabel}, vui lòng chọn dòng cần nhận`);
    }
    if (
      matches.length === 0 &&
      po?.type === POType.POOLED &&
      line.po_item_id == null &&
      line.material_id == null &&
      line.product_id != null &&
      pooledChildOutputProductIds.has(Number(line.product_id))
    ) {
      throw new BadRequestException('PO gộp gia công có thành phẩm cấu hình riêng: hãy nhập kho theo từng PO con');
    }
    if (matches.length !== 1) {
      throw new BadRequestException('Dòng hàng phải khớp với một dòng trên đơn mua');
    }
    const poItem = matches[0];
    if (unresolvedItemIds.has(poItem.id)) {
      if (options.skipUnresolved) {
        // Phiếu cũ chưa gắn dòng PO làm không tính được phần còn lại: bỏ qua dòng này (giữ hành vi trước đây).
        return {
          po_item_id: poItem.id,
          material_id: poItem.material_id,
          product_id: poItem.product_id,
          quantity: units / 100,
          packing_data: null,
        };
      }
      throw new BadRequestException('Không xác định được số lượng còn lại do phiếu nhập cũ chưa gắn dòng đơn mua');
    }
    const total = (used.get(poItem.id) ?? 0) + units;
    if (total > Math.round(Number(poItem.quantity) * 100)) {
      throw new BadRequestException('Số lượng nhập vượt số lượng còn lại trên đơn mua');
    }
    used.set(poItem.id, total);

    const packingData: Record<string, number> = {};
    for (const key of ['n1', 'n2', 'c1', 'c2', 'g1', 'g2', 'odd', 'border']) {
      const value = line.packing_data?.[key];
      if (Number.isFinite(value) && value >= 0) packingData[key] = value;
    }
    return {
      po_item_id: poItem.id,
      material_id: poItem.material_id,
      product_id: poItem.product_id,
      quantity: units / 100,
      packing_data: Object.keys(packingData).length ? packingData : null,
      ...(line.production_order_id != null ? { production_order_id: line.production_order_id } : {}),
    };
  });
  const fullyReceived = outputLimits.size
    ? [...outputLimits.values()].every(remaining => remaining <= 0)
    : poItems.length > 0 && !unresolvedItemIds.size && poItems.every(item =>
        (used.get(item.id) ?? 0) >= Math.round(Number(item.quantity) * 100));
  return { items, fullyReceived };
}

// Phiếu cũ chưa chốt payable_amount: dùng cùng snapshot và cơ sở VAT như getPurchaseAmounts.
function completedReceiptAmount(receipt: GoodsReceipt, po: PurchaseOrder): number {
  if (receipt.payable_amount != null) return Number(receipt.payable_amount);
  let subtotal = 0;
  for (const item of receipt.items || []) {
    const price = item.return_snapshot?.unit_price;
    if (price == null) {
      if (item.po_item_id) return NaN;
      continue;
    }
    subtotal += Number(item.quantity) * Number(price);
  }
  return calculatePurchaseAmountByVatBasis({
    preVatGoodsAmount: subtotal,
    vatRate: Number(po.vat_rate || 0),
    vatBasis: pickPurchaseVatBasis([receipt.vat_basis, po.vat_basis], 'POST_VAT'),
  }).totalAmount;
}

/**
 * Phân bổ giá trị đã chốt (hoặc tính lại theo VAT từng PO con nếu phiếu cũ thiếu payable_amount)
 * của một phiếu nhập thuộc PO gộp về từng PO con.
 */
function computePooledReceiptAmountsByChild(
  receipt: GoodsReceipt,
  childPoByItemId: Map<number, PurchaseOrder>,
  childPoById: Map<number, PurchaseOrder>,
  fallbackPo: PurchaseOrder,
): { byChild: Map<number, number>; unmappedAmount: number } {
  const byChild = new Map<number, number>();
  const directChild = receipt.po_id !== fallbackPo.id ? childPoById.get(receipt.po_id) : undefined;
  if (directChild && receipt.payable_amount != null) {
    byChild.set(directChild.id, Number(receipt.payable_amount));
    return { byChild, unmappedAmount: 0 };
  }

  // Phiếu mới đã chốt số tiền từng PO con lúc xác nhận: dùng đúng số đó, không suy lại.
  if (receipt.payable_amount != null) {
    const settled = new Map<number, number>();
    for (const item of receipt.items || []) {
      const amount = item.return_snapshot?.child_payable_amount;
      const childPo = item.po_item_id != null ? childPoByItemId.get(item.po_item_id) : undefined;
      if (amount != null && childPo) settled.set(childPo.id, (settled.get(childPo.id) ?? 0) + Number(amount));
    }
    if (settled.size > 0) return { byChild: settled, unmappedAmount: 0 };
  }

  type GroupEntry = {
    childPoId: number | null;
    preVat: number;
    vatRate: number;
    vatBasis: PurchaseVatBasis;
    invalidPrice: boolean;
  };
  const groups = new Map<string, GroupEntry>();
  for (const item of receipt.items || []) {
    const childPo = (item.po_item_id != null ? childPoByItemId.get(item.po_item_id) : undefined) ?? directChild;
    const price = item.return_snapshot?.unit_price;
    const invalidPrice = price == null && item.po_item_id != null;
    if (!item.po_item_id && price == null) continue;
    const linePreVat = invalidPrice ? 0 : Number(item.quantity) * Number(price);
    const vatRate = item.return_snapshot?.vat_rate != null
      ? Number(item.return_snapshot.vat_rate)
      : Number(childPo?.vat_rate ?? fallbackPo.vat_rate ?? 0);
    const vatBasis = pickPurchaseVatBasis(
      [childPo?.vat_basis, receipt.vat_basis, fallbackPo.vat_basis],
      'POST_VAT',
    );
    const key = childPo ? `po:${childPo.id}:${vatRate}:${vatBasis}` : `unmapped:${vatRate}:${vatBasis}`;
    const existing = groups.get(key);
    if (existing) {
      existing.preVat += linePreVat;
      if (invalidPrice) existing.invalidPrice = true;
    } else {
      groups.set(key, {
        childPoId: childPo?.id ?? null,
        preVat: linePreVat,
        vatRate,
        vatBasis,
        invalidPrice,
      });
    }
  }

  const groupResults = Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, g]) => {
      if (g.invalidPrice) {
        return { childPoId: g.childPoId, amount: NaN, rawAmount: NaN };
      }
      const calc = calculatePurchaseAmountByVatBasis({
        preVatGoodsAmount: g.preVat,
        vatRate: g.vatRate,
        vatBasis: g.vatBasis,
      });
      const rawVat = g.vatBasis === 'POST_VAT' ? (calc.preVatAmount * Math.max(0, g.vatRate)) / 100 : 0;
      return {
        childPoId: g.childPoId,
        amount: calc.totalAmount,
        rawAmount: calc.preVatAmount + rawVat,
      };
    });

  let unmappedAmount = 0;
  if (receipt.payable_amount == null || groupResults.some((g) => !Number.isFinite(g.amount))) {
    for (const g of groupResults) {
      if (g.childPoId != null) {
        byChild.set(g.childPoId, (byChild.get(g.childPoId) ?? 0) + g.amount);
      } else {
        unmappedAmount += g.amount;
      }
    }
    return { byChild, unmappedAmount };
  }

  const savedAmount = Number(receipt.payable_amount);
  const calculatedTotal = groupResults.reduce((s, g) => s + g.amount, 0);
  const diff = savedAmount - calculatedTotal;
  if (diff === 0) {
    for (const g of groupResults) {
      if (g.childPoId != null) byChild.set(g.childPoId, (byChild.get(g.childPoId) ?? 0) + g.amount);
      else unmappedAmount += g.amount;
    }
    return { byChild, unmappedAmount };
  }

  if (Number.isInteger(diff) && Math.abs(diff) <= groupResults.length) {
    const step = diff > 0 ? 1 : -1;
    const adjusted = groupResults.map((g) => ({ ...g, finalAmount: g.amount }));
    const ranked = adjusted
      .map((g, idx) => ({ idx, bias: diff < 0 ? g.amount - g.rawAmount : g.rawAmount - g.amount }))
      .sort((a, b) => (b.bias - a.bias) || (a.idx - b.idx));
    let remainingDiff = Math.abs(diff);
    for (const { idx } of ranked) {
      if (remainingDiff <= 0) break;
      if (adjusted[idx].finalAmount + step < 0) continue;
      adjusted[idx].finalAmount += step;
      remainingDiff -= 1;
    }
    for (const g of adjusted) {
      if (g.childPoId != null) byChild.set(g.childPoId, (byChild.get(g.childPoId) ?? 0) + g.finalAmount);
      else unmappedAmount += g.finalAmount;
    }
    return { byChild, unmappedAmount };
  }

  const totalWeight = groupResults.reduce((s, g) => s + Math.max(0, g.amount), 0);
  let remaining = savedAmount;
  groupResults.forEach((g, idx) => {
    const share = idx === groupResults.length - 1
      ? Math.max(0, Math.round(remaining * 100) / 100)
      : totalWeight > 0
        ? Math.min(remaining, Math.round((savedAmount * g.amount / totalWeight) * 100) / 100)
        : Math.round((savedAmount / groupResults.length) * 100) / 100;
    remaining = Math.round((remaining - share) * 100) / 100;
    if (g.childPoId != null) byChild.set(g.childPoId, (byChild.get(g.childPoId) ?? 0) + share);
    else unmappedAmount += share;
  });
  return { byChild, unmappedAmount };
}

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(StockHistory) private historyRepo: Repository<StockHistory>,
    @InjectRepository(InventoryStock) private stockRepo: Repository<InventoryStock>,
    @InjectRepository(Product) private productRepo: Repository<Product>,
    @InjectRepository(Material) private materialRepo: Repository<Material>,
    @InjectRepository(GoodsReceipt) private receiptRepo: Repository<GoodsReceipt>,
    @InjectRepository(GoodsReceiptItem) private receiptItemRepo: Repository<GoodsReceiptItem>,
    @InjectRepository(ShippingCarrier) private carrierRepo: Repository<ShippingCarrier>,
    @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
    @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderItem) private poItemRepo: Repository<PurchaseOrderItem>,
    @InjectRepository(SalesDelivery) private deliveryRepo: Repository<SalesDelivery>,
    @InjectRepository(GoodsIssue) private goodsIssueRepo: Repository<GoodsIssue>,
    @InjectRepository(GoodsIssueItem) private giItemRepo: Repository<GoodsIssueItem>,
    @InjectRepository(SupplierStock) private supplierStockRepo: Repository<SupplierStock>,
    @InjectRepository(SupplierTransaction) private supplierTxRepo: Repository<SupplierTransaction>,
    private productsService: ProductsService,
    @Inject(forwardRef(() => FinanceService)) private financeService: FinanceService,
    @Inject(forwardRef(() => PlanningService)) private planningService: PlanningService,
    @Optional() @Inject(forwardRef(() => SalesReturnSourceService)) private salesReturnSourceService?: SalesReturnSourceService,
    @Optional() @InjectRepository(PurchaseReturnItem) private purchaseReturnItemRepo?: Repository<PurchaseReturnItem>,
    @Optional() private systemService?: SystemService,
    @Optional() private warehousesService?: WarehousesService,
    @Optional() private inventoryPolicyService?: InventoryPolicyService,
    @Optional() private costFormulasService?: CostFormulasService,
    @Optional() @Inject(forwardRef(() => PfoExecutionService)) private pfoExecutionService?: PfoExecutionService,
  ) { }

  runWithNegativeStockPolicy<T>(allowNegative: boolean, fn: () => Promise<T>): Promise<T> {
    return runWithNegativeStockOverride(allowNegative, fn);
  }

  private async isNegativeStockAllowed(): Promise<boolean> {
    const override = getNegativeStockOverride();
    if (override !== undefined) {
      return override;
    }
    if (this.inventoryPolicyService && typeof this.inventoryPolicyService.allowNegativeStock === 'function') {
      return this.inventoryPolicyService.allowNegativeStock();
    }
    return readAllowNegativeStock(this.systemService);
  }

  // --- SHIPPING CARRIER MANAGEMENT ---
  async getAllShippingCarriers() {
    return this.carrierRepo.find({ order: { name: 'ASC' } });
  }

  async createShippingCarrier(data: Partial<ShippingCarrier>) {
    const carrier = this.carrierRepo.create(data);
    return this.carrierRepo.save(carrier);
  }

  async updateShippingCarrier(id: number, data: Partial<ShippingCarrier>) {
    await this.carrierRepo.update(id, data);
    return this.carrierRepo.findOne({ where: { id } });
  }

  async deleteShippingCarrier(id: number) {
    await this.carrierRepo.delete(id);
    return { success: true, message: 'Đã xóa đơn vị vận chuyển' };
  }

  async getLowStock(query: LowStockQuery) {
    return listLowStockItems(this.stockRepo.manager, query);
  }

  async getAllStocks(itemIds?: number[], itemType?: InventoryStock['item_type']) {
    const stocks = itemIds === undefined && itemType === undefined
      ? await this.stockRepo.find()
      : await this.stockRepo.find({
          where: {
            ...(itemIds && { item_id: In(itemIds) }),
            ...(itemType && { item_type: itemType }),
          },
        });
    const btpStocks = stocks.filter(
      stock => stock.warehouse_code === 'KHO_BTP' && stock.item_type === 'PRODUCT',
    );
    if (btpStocks.length === 0) return stocks;

    const pos = await this.stockRepo.manager.query(`
      SELECT semi_finished_products
      FROM purchase_orders
      WHERE type = 'OUTSOURCING'
      AND semi_finished_products IS NOT NULL
      ORDER BY id DESC
      LIMIT 10
    `).catch(() => []);

    const btpNames = new Map<number, string>();
    for (const { semi_finished_products: products } of pos) {
      let list: unknown;
      try {
        list = typeof products === 'string' ? JSON.parse(products) : products;
      } catch {
        continue;
      }
      if (!Array.isArray(list)) continue;

      const seenInPo = new Set<number>();
      for (const btp of list) {
        const productId = Number(btp?.product_id);
        if (Number.isNaN(productId) || seenInPo.has(productId)) continue;
        seenInPo.add(productId);
        if (btp.btp_name && !btpNames.has(productId)) {
          btpNames.set(productId, btp.btp_name);
        }
      }
    }

    for (const stock of btpStocks) {
      const name = btpNames.get(Number(stock.item_id));
      if (name !== undefined) Object.assign(stock, { btp_name: name });
    }

    return stocks;
  }

  async getProductStocks(productIds: number[], manager: EntityManager, options?: { lock?: boolean }) {
    if (productIds.length === 0) return [];
    const sortedIds = [...new Set(productIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b);
    if (sortedIds.length === 0) return [];
    return manager.getRepository(InventoryStock).find({
      where: { item_type: 'PRODUCT', item_id: In(sortedIds) },
      ...(options?.lock
        ? { order: { warehouse_code: 'ASC', item_id: 'ASC' }, lock: { mode: 'pessimistic_write' } }
        : {}),
    });
  }

  async getHistory(query?: HistoryPageQuery) {
    if (!query) {
      return this.historyRepo.find({ select: [...HISTORY_LIST_COLUMNS], order: { created_at: 'DESC' }, take: 100 });
    }

    const base = this.historyRepo.createQueryBuilder('h');

    const q = (query.q ?? '').trim();
    if (q) {
      const like = `%${escapeSqlLike(q)}%`;
      base.andWhere(
        "(LOWER(h.item_code) LIKE LOWER(:hq) ESCAPE '\\' OR LOWER(h.reference_code) LIKE LOWER(:hq) ESCAPE '\\')",
        { hq: like },
      );
    }
    if (query.type) {
      base.andWhere('h.type = :type', { type: query.type });
    }
    if (query.warehouse) {
      base.andWhere('h.warehouse = :warehouse', { warehouse: query.warehouse });
    }
    if (query.from) {
      base.andWhere('h.created_at >= :fromDate', { fromDate: businessDateStartVN(query.from) });
    }
    if (query.to) {
      const { operator, bound } = businessFilterEndVN(query.to);
      base.andWhere(`h.created_at ${operator} :toDate`, { toDate: bound });
    }

    const total = await base.clone().getCount();
    const offset = (query.page - 1) * query.limit;
    if (total === 0 || offset >= total) {
      return { items: [], total };
    }

    const items = await base
      .clone()
      .select(HISTORY_LIST_COLUMNS.map((column) => `h.${column}`))
      .orderBy('h.created_at', 'DESC')
      .addOrderBy('h.id', 'DESC')
      .offset(offset)
      .limit(query.limit)
      .getMany();

    return { items, total };
  }

  async getStockQuantity(itemType: 'PRODUCT' | 'MATERIAL', itemId: number, warehouseCode = 'KHO_TP', manager?: EntityManager): Promise<number> {
    warehouseCode = warehouseCode.trim();
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    if (manager) {
      await lockWarehousesShared([warehouseCode], manager);
      if (itemType === 'PRODUCT') {
        await manager.getRepository(Product).findOne({
          where: { id: itemId },
          lock: { mode: 'pessimistic_write' },
        });
      }
      let stock = await stockRepo.findOne({
        where: { item_type: itemType, item_id: itemId, warehouse_code: warehouseCode },
        lock: { mode: 'pessimistic_write' },
      });
      if (!stock) {
        try {
          const newStock = stockRepo.create({
            item_type: itemType,
            item_id: itemId,
            warehouse_code: warehouseCode,
            quantity: 0,
          });
          stock = await stockRepo.save(newStock);
        } catch {
          stock = await stockRepo.findOne({
            where: { item_type: itemType, item_id: itemId, warehouse_code: warehouseCode },
            lock: { mode: 'pessimistic_write' },
          });
        }
      }
      return Number(stock?.quantity || 0);
    }
    const stock = await stockRepo.findOne({
      where: { item_type: itemType, item_id: itemId, warehouse_code: warehouseCode }
    });
    return Number(stock?.quantity || 0);
  }

  private round2(val: number): number {
    return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
  }

  private parsePositiveQuantity(value: unknown, fieldLabel = 'Số lượng'): number {
    if (
      value === null ||
      value === undefined ||
      typeof value === 'boolean' ||
      (typeof value === 'string' && value.trim() === '')
    ) {
      throw new BadRequestException(`${fieldLabel} phải lớn hơn 0`);
    }
    const qty = Number(value);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new BadRequestException(`${fieldLabel} phải lớn hơn 0`);
    }
    return qty;
  }

  private parseNonNegativeQuantity(value: unknown): number {
    if (
      value === null ||
      value === undefined ||
      typeof value === 'boolean' ||
      (typeof value === 'string' && value.trim() === '')
    ) {
      throw new BadRequestException('Số lượng không hợp lệ');
    }
    const qty = Number(value);
    if (!Number.isFinite(qty) || qty < 0) {
      throw new BadRequestException('Số lượng không được âm');
    }
    return qty;
  }

  private exactOrderCodePattern(code: string | null | undefined): string | null {
    const trimmedCode = code?.trim();
    if (!trimmedCode) return null;
    const escaped = trimmedCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return `(^|[^A-Za-z0-9_-])${escaped}([^A-Za-z0-9_-]|$)`;
  }

  private noteContainsExactCode(note: string | null | undefined, code: string): boolean {
    const pattern = this.exactOrderCodePattern(code);
    return Boolean(note && pattern && new RegExp(pattern, 'i').test(note));
  }

  async assertWarehouseInTx(
    warehouseCode: string,
    itemType?: 'PRODUCT' | 'MATERIAL',
    manager?: EntityManager,
  ): Promise<Warehouse | null> {
    if (!warehouseCode || typeof warehouseCode !== 'string' || !warehouseCode.trim()) {
      throw new BadRequestException('Chưa chọn kho');
    }
    const normalized = warehouseCode.trim();
    if (this.warehousesService && typeof this.warehousesService.assertActiveWarehouse === 'function') {
      const wh = await this.warehousesService.assertActiveWarehouse(normalized, manager);
      if (itemType && typeof this.warehousesService.assertWarehouseAllowsItemType === 'function') {
        this.warehousesService.assertWarehouseAllowsItemType(wh, itemType);
      }
      return wh;
    }
    if (manager && typeof manager.getRepository === 'function') {
      try {
        const whRepo = manager.getRepository(Warehouse);
        if (whRepo && typeof whRepo.findOne === 'function') {
          const wh = await whRepo.findOne({
            where: { code: normalized },
            lock: { mode: 'pessimistic_write' },
          });
          if (!wh) {
            throw new BadRequestException(`Kho "${normalized}" không tồn tại trong danh mục`);
          }
          if (!wh.is_active) {
            throw new BadRequestException(`Kho "${wh.name}" (${wh.code}) đã ngừng hoạt động`);
          }
          if (itemType) {
            const allowed = Array.isArray(wh.allowed_types) && wh.allowed_types.length > 0
              ? wh.allowed_types
              : ['PRODUCT', 'MATERIAL'];
            if (!allowed.includes(itemType)) {
              const label = itemType === 'PRODUCT' ? 'Sản phẩm (PRODUCT)' : 'Nguyên phụ liệu (MATERIAL)';
              throw new BadRequestException(`Kho ${wh.code} (${wh.name}) không cho phép lưu trữ ${label}`);
            }
          }
          return wh;
        }
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
      }
    }
    return null;
  }

  /**
   * Khoá các bản ghi master theo thứ tự cố định (MATERIAL trước PRODUCT, id tăng dần)
   * để đảm bảo thứ tự khoá thống nhất (Master -> InventoryStock) và tránh deadlock.
   */
  async lockStocksInOrder(targets: StockLockTarget[], manager: EntityManager) {
    return lockStocksInOrder(targets, manager);
  }

  async lockMastersInOrder(
    targets: Array<{ itemType: 'PRODUCT' | 'MATERIAL'; itemId: number }>,
    manager: EntityManager,
  ): Promise<{ products: Map<number, Product>; materials: Map<number, Material> }> {
    return lockMastersInOrderHelper(targets, manager);
  }

  private resolveClientRequestId(raw?: string | null): string | null {
    return normalizeClientRequestId(raw);
  }

  private inventoryRequestFingerprint(payload: unknown): string {
    return clientRequestFingerprint(payload);
  }

  private async acquireInventoryIdempotencyLock(
    clientRequestId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const dbType =
      manager?.connection?.options?.type ||
      this.stockRepo?.manager?.connection?.options?.type;
    await acquireClientRequestLock(manager, INVENTORY_IDEMPOTENCY_LOCK_NAMESPACE, clientRequestId, dbType);
  }

  private async findIdempotentStockHistory(
    historyRepo: Repository<StockHistory>,
    clientRequestId: string,
    fingerprint: string,
    isFallbackMatch: (existing: StockHistory) => boolean,
    manager?: EntityManager,
  ): Promise<StockHistory | null> {
    await this.acquireInventoryIdempotencyLock(clientRequestId, manager);
    const existing = await historyRepo.findOne({
      where: { client_request_id: clientRequestId },
    });
    if (!existing) return null;
    const matches =
      existing.client_request_fingerprint != null
        ? existing.client_request_fingerprint === fingerprint
        : isFallbackMatch(existing);
    if (!matches) {
      throw new ConflictException(
        'client_request_id đã được sử dụng cho yêu cầu kho khác',
      );
    }
    return existing;
  }

  async adjustStock(
    type: 'IMPORT' | 'EXPORT' | 'OPENING',
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    quantity: number,
    refCode: string,
    note: string,
    warehouse: string, // <--- Tham số mới
    updated_by: string = 'System', // <--- MỚI
    manager?: EntityManager,
    clientRequestIdHeader?: string,
    options?: { rejectCombo?: boolean },
  ) {
    warehouse = typeof warehouse === 'string' ? warehouse.trim() : '';
    if (!warehouse) throw new BadRequestException('Chưa chọn kho');
    // Luồng nội bộ như nhập theo PO và tồn đầu kỳ có thể có dòng số lượng 0.
    const numericQty = this.parseNonNegativeQuantity(quantity);

    const clientRequestId = this.resolveClientRequestId(clientRequestIdHeader);
    const fingerprint = clientRequestId
      ? this.inventoryRequestFingerprint({
          scope: 'ADJUST',
          type,
          itemType,
          itemId: Number(itemId),
          quantity: Number(quantity),
          refCode: refCode || 'MANUAL',
          note: note ?? null,
          warehouse,
        })
      : null;

    const idempotency =
      clientRequestId && fingerprint
        ? {
            clientRequestId,
            fingerprint,
            checkIdempotency: true,
            isFallbackMatch: (existing: StockHistory) =>
              existing.type === type &&
              existing.item_type === itemType &&
              Number(existing.item_id) === Number(itemId) &&
              Number(existing.quantity) === Number(quantity) &&
              existing.warehouse === warehouse &&
              (existing.reference_code ?? null) === (refCode || 'MANUAL'),
          }
        : undefined;

    // C5: Mọi ghi tồn đều đi trong transaction và khoá theo thứ tự chuẩn (Warehouse -> Master -> InventoryStock)
    if (!manager && typeof this.stockRepo?.manager?.transaction === 'function') {
      return this.stockRepo.manager.transaction((txManager) =>
        this.executeAdjustStock(
          type,
          itemType,
          itemId,
          numericQty,
          refCode,
          note,
          warehouse,
          updated_by,
          txManager,
          idempotency,
          options,
        ),
      );
    }

    return this.executeAdjustStock(
      type,
      itemType,
      itemId,
      numericQty,
      refCode,
      note,
      warehouse,
      updated_by,
      manager,
      idempotency,
      options,
    );
  }

  private async executeAdjustStock(
    type: 'IMPORT' | 'EXPORT' | 'OPENING',
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    numericQty: number,
    refCode: string,
    note: string,
    warehouse: string,
    updated_by: string = 'System',
    manager?: EntityManager,
    idempotency?: {
      clientRequestId: string;
      fingerprint: string;
      checkIdempotency: boolean;
      isFallbackMatch?: (existing: StockHistory) => boolean;
    },
    options?: { rejectCombo?: boolean; supplierStock?: SupplierStock },
  ) {
    const supplierStock = options?.supplierStock;
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;

    if (idempotency?.checkIdempotency) {
      const replay = await this.findIdempotentStockHistory(
        historyRepo,
        idempotency.clientRequestId,
        idempotency.fingerprint,
        idempotency.isFallbackMatch ?? (() => false),
        manager,
      );
      if (replay) return replay;
    }

    // Serialize returns with closing before taking stock locks.
    const returnOrder = manager && type === 'IMPORT' && itemType === 'MATERIAL' && refCode && !supplierStock
      ? await this.getOptionalRepo<any>('ProductionOrder', manager)?.findOne?.({
          where: { code: refCode }, select: ['id', 'code', 'status'], lock: { mode: 'pessimistic_write' },
        }) : null;
    if (manager && !supplierStock) {
      await this.assertWarehouseInTx(warehouse, itemType, manager);
    }

    let masterItem: any;
    let itemCode = '';

    // 1. Khoá & Kiểm tra Item Master TRƯỚC khi khoá InventoryStock (thứ tự khoá chuẩn Master -> Stock)
    if (manager && !supplierStock) {
      const locked = await this.lockMastersInOrder([{ itemType, itemId }], manager);
      if (itemType === 'PRODUCT') {
        masterItem = locked.products.get(Number(itemId));
        if (!masterItem) throw new BadRequestException('SP không tồn tại');
        itemCode = masterItem.sku;
      } else {
        masterItem = locked.materials.get(Number(itemId));
        if (!masterItem) throw new BadRequestException('NPL không tồn tại');
        itemCode = masterItem.code;
      }
    } else if (itemType === 'PRODUCT') {
      masterItem = await productRepo.findOne({ where: { id: itemId } });
      if (!masterItem) throw new BadRequestException('SP không tồn tại');
      itemCode = masterItem.sku;
    } else {
      masterItem = await materialRepo.findOne({ where: { id: itemId } });
      if (!masterItem) throw new BadRequestException('NPL không tồn tại');
      itemCode = masterItem.code;
    }

    if (itemType === 'PRODUCT' && options?.rejectCombo) {
      assertNotComboProduct(masterItem);
    }

    // 2. Lấy hoặc Tạo record tồn kho cho KHO CỤ THỂ (có pessimistic_write lock khi trong transaction)
    let stockRecord: InventoryStock | SupplierStock | null = supplierStock ?? null;
    if (!supplierStock && manager) {
      stockRecord = await stockRepo.findOne({
        where: { item_type: itemType, item_id: itemId, warehouse_code: warehouse },
        lock: { mode: 'pessimistic_write' },
      });
      if (!stockRecord) {
        try {
          const newRecord = stockRepo.create({
            item_type: itemType,
            item_id: itemId,
            warehouse_code: warehouse,
            quantity: 0,
          });
          stockRecord = await stockRepo.save(newRecord);
        } catch (error) {
          stockRecord = await stockRepo.findOne({
            where: { item_type: itemType, item_id: itemId, warehouse_code: warehouse },
            lock: { mode: 'pessimistic_write' },
          });
          if (!stockRecord) {
            throw new ConflictException('Could not establish the warehouse stock record', { cause: error });
          }
        }
      }
    } else if (!supplierStock) {
      stockRecord = await stockRepo.findOne({
        where: { item_type: itemType, item_id: itemId, warehouse_code: warehouse },
      });
      if (!stockRecord) {
        stockRecord = stockRepo.create({
          item_type: itemType,
          item_id: itemId,
          warehouse_code: warehouse,
          quantity: 0,
        });
      }
    }

    // 3. Tính toán
    if (!stockRecord) throw new ConflictException('Không thể xác định dòng tồn kho');
    const currentQty = Number(stockRecord.quantity);
    const change = type === 'EXPORT' ? -numericQty : numericQty;
    const nextQty = currentQty + change;

    // Kiểm tra tồn âm trong transaction sau khi khoá dòng tồn (mặc định chặn trừ khi cờ ALLOW_NEGATIVE_STOCK bật)
    const quantityTolerance = supplierStock ? Number.EPSILON * Math.max(currentQty, numericQty) : 0;
    if (type === 'EXPORT' && nextQty < -quantityTolerance) {
      const allowNegative = !supplierStock && await this.isNegativeStockAllowed();
      if (!allowNegative) {
        throw new BadRequestException(
          `Không đủ tồn kho để xuất ${itemCode} tại kho ${warehouse} (tồn hiện có: ${currentQty}, cần xuất: ${numericQty})`,
        );
      }
    }

    if (supplierStock) {
      supplierStock.quantity = Math.round(nextQty * 1000) / 1000;
      await (manager ? manager.getRepository(SupplierStock) : this.supplierStockRepo).save(supplierStock);
    } else {
      const warehouseStock = stockRecord as InventoryStock;
      warehouseStock.quantity = nextQty;
      await stockRepo.save(warehouseStock);

      // Tồn trên master chỉ gồm các kho nội bộ, trừ kho mẫu.
      const allStocks = await stockRepo.find({ where: { item_type: itemType, item_id: itemId } });
      const totalQty = allStocks
        .filter(s => s.warehouse_code !== 'KHO_MAU')
        .reduce((sum, s) => sum + Number(s.quantity), 0);
      if (itemType === 'PRODUCT') {
        await productRepo.update(itemId, { quantity_in_stock: totalQty });
      } else {
        await materialRepo.update(itemId, { quantity_in_stock: totalQty });
      }
    }

    // 5. Ghi Log
    const historyPayload: Partial<StockHistory> = {
      type, item_type: itemType, item_id: itemId, item_code: itemCode,
      quantity: numericQty,
      balance_after: stockRecord.quantity, // Balance của riêng kho này
      warehouse: warehouse, // Ghi nhận kho
      reference_code: refCode || 'MANUAL',
      note,
      updated_by
    };
    if (idempotency) {
      historyPayload.client_request_id = idempotency.clientRequestId;
      historyPayload.client_request_fingerprint = idempotency.fingerprint;
    }
    if (returnOrder?.status === 'COMPLETED' && returnOrder.code === refCode) {
      historyPayload.production_cost_snapshot = {
        kind: 'RETURN_ADJUSTMENT', production_order_id: returnOrder.id, quantity: -numericQty,
        amount: masterItem.cost_price == null ? null : -numericQty * Number(masterItem.cost_price),
        estimated: true, cost_source: 'MATERIAL_CURRENT',
      };
    }
    const history = historyRepo.create(historyPayload);

    const savedHistory = await historyRepo.save(history);

    if (
      manager &&
      ((type === 'IMPORT' && itemType === 'PRODUCT') ||
        (type === 'EXPORT' && itemType === 'MATERIAL'))
    ) {
      await recalculateProductionOrderStatusByCode(refCode, manager);
    }

    return savedHistory;
  }

  // --- CHUYỂN ĐỔI BTP (BTP REPURPOSING) ---
  async convertBtp(sourceSku: string, targetSku: string, quantity: number, updatedBy: string = 'System', clientRequestIdHeader?: string) {
    const qty = this.parsePositiveQuantity(quantity, 'Số lượng chuyển đổi');
    if (sourceSku === targetSku) throw new BadRequestException('Mã nguồn và đích không được giống nhau');

    const clientRequestId = this.resolveClientRequestId(clientRequestIdHeader);
    const fingerprint = clientRequestId
      ? this.inventoryRequestFingerprint({
          scope: 'CONVERT_BTP',
          sourceSku,
          targetSku,
          quantity: qty,
        })
      : null;

    const runConvert = async (manager?: EntityManager) => {
      const prodRepo = manager ? manager.getRepository(Product) : this.productRepo;
      const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
      const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;

      if (clientRequestId && fingerprint) {
        const replay = await this.findIdempotentStockHistory(
          historyRepo,
          clientRequestId,
          fingerprint,
          (existing) =>
            existing.type === 'EXPORT' &&
            existing.item_type === 'PRODUCT' &&
            existing.item_code === sourceSku &&
            Number(existing.quantity) === qty &&
            existing.warehouse === 'KHO_BTP',
          manager,
        );
        if (replay) {
          return {
            success: true,
            message: `Đã chuyển đổi thành công ${qty} BTP từ ${sourceSku} sang ${targetSku}`,
          };
        }
      }

      const sourceProduct = await prodRepo.findOne({ where: { sku: sourceSku } });
      if (!sourceProduct) throw new BadRequestException(`Sản phẩm nguồn ${sourceSku} không tồn tại`);

      const targetProduct = await prodRepo.findOne({ where: { sku: targetSku } });
      if (!targetProduct) throw new BadRequestException(`Sản phẩm đích ${targetSku} không tồn tại`);

      if (sourceProduct.name !== targetProduct.name) {
        throw new BadRequestException('Chỉ được phép chuyển đổi giữa các biến thể của cùng một sản phẩm cha (Cùng Tên)');
      }

      const warehouse = 'KHO_BTP';
      if (manager) {
        await this.assertWarehouseInTx(warehouse, 'PRODUCT', manager);
        await this.lockMastersInOrder(
          [
            { itemType: 'PRODUCT', itemId: sourceProduct.id },
            { itemType: 'PRODUCT', itemId: targetProduct.id },
          ],
          manager,
        );
        await lockStocksInOrder(
          [
            { warehouseCode: warehouse, itemType: 'PRODUCT', itemId: sourceProduct.id },
            { warehouseCode: warehouse, itemType: 'PRODUCT', itemId: targetProduct.id },
          ],
          manager,
        );
      }

      // Kiểm tra tồn kho KHO_BTP của nguồn sau khi khoá
      const sourceStock = await stockRepo.findOne({
        where: { item_type: 'PRODUCT', item_id: sourceProduct.id, warehouse_code: warehouse },
      });
      if (!sourceStock || Number(sourceStock.quantity) < qty) {
        throw new BadRequestException(`Tồn kho BTP của ${sourceSku} không đủ (Hiện có: ${sourceStock?.quantity || 0})`);
      }

      const refCode = `CVT-${timestampVN()}`;

      // 1. Xuất kho BTP nguồn
      await this.executeAdjustStock(
        'EXPORT', 'PRODUCT', sourceProduct.id, qty, refCode,
        `Chuyển đổi ${qty} BTP sang mã ${targetSku}`, warehouse, updatedBy, manager,
        clientRequestId && fingerprint
          ? { clientRequestId, fingerprint, checkIdempotency: false }
          : undefined,
      );

      // 2. Nhập kho BTP đích
      await this.executeAdjustStock(
        'IMPORT', 'PRODUCT', targetProduct.id, qty, refCode,
        `Nhận ${qty} BTP chuyển đổi từ mã ${sourceSku}`, warehouse, updatedBy, manager
      );

      return { success: true, message: `Đã chuyển đổi thành công ${qty} BTP từ ${sourceSku} sang ${targetSku}` };
    };

    if (typeof this.stockRepo?.manager?.transaction === 'function') {
      return this.stockRepo.manager.transaction((manager) => runConvert(manager));
    }
    return runConvert();
  }

  private async lockTableRowsInOrder<T>(
    repo: Repository<T>,
    alias: string,
    orderColumns: string[],
  ): Promise<void> {
    if (typeof repo?.createQueryBuilder !== 'function') return;
    const qb: any = repo.createQueryBuilder(alias);
    if (
      !qb ||
      typeof qb.orderBy !== 'function' ||
      typeof qb.setLock !== 'function' ||
      typeof qb.getMany !== 'function'
    ) {
      return;
    }
    orderColumns.forEach((col, idx) => {
      if (idx === 0) {
        qb.orderBy(`${alias}.${col}`, 'ASC');
      } else if (typeof qb.addOrderBy === 'function') {
        qb.addOrderBy(`${alias}.${col}`, 'ASC');
      }
    });
    // Chỉ cần khoá dòng, không tải cả hồ sơ.
    if (typeof qb.select === 'function') qb.select(`${alias}.id`);
    qb.setLock('pessimistic_write');
    await qb.getMany();
  }

  // --- HÀM RESET DỮ LIỆU TỒN KHO ---
  async resetAllStocks() {
    const runReset = async (manager?: EntityManager) => {
      const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
      const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
      const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
      const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;

      const dbType =
        manager?.connection?.options?.type ||
        this.stockRepo?.manager?.connection?.options?.type;
      if (manager && typeof manager.query === 'function' && dbType === 'postgres') {
        const rows = await manager.query(
          "SELECT pg_try_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2)) AS acquired",
          [INVENTORY_RESET_LOCK_NAMESPACE, 'reset_all_stocks'],
        );
        const acquired = Array.isArray(rows)
          ? Boolean(rows[0]?.acquired)
          : Boolean(rows?.acquired);
        if (!acquired) {
          throw new ConflictException(
            'Đang có yêu cầu reset tồn kho khác đang xử lý, vui lòng thử lại sau',
          );
        }
      }

      // Khoá cùng thứ tự với các luồng nhập/xuất: Master (MATERIAL -> PRODUCT, id ASC)
      // -> InventoryStock (warehouse_code, item_type, item_id ASC) trước khi xoá/ghi lại.
      if (manager) {
        await this.lockTableRowsInOrder(materialRepo, 'm', ['id']);
        await this.lockTableRowsInOrder(productRepo, 'p', ['id']);
        await this.lockTableRowsInOrder(stockRepo, 's', ['warehouse_code', 'item_type', 'item_id']);
      }

      // 1. Xóa lịch sử
      if (typeof historyRepo.createQueryBuilder === 'function') {
        await historyRepo.createQueryBuilder().delete().execute();
      } else {
        await historyRepo.clear();
      }

      // 2. Xóa chi tiết tồn kho
      if (typeof stockRepo.createQueryBuilder === 'function') {
        await stockRepo.createQueryBuilder().delete().execute();
      } else {
        await stockRepo.clear();
      }

      // 3. Reset Master Data về 0 (giữ thứ tự MATERIAL -> PRODUCT)
      await materialRepo.createQueryBuilder().update().set({ quantity_in_stock: 0 }).execute();
      await productRepo.createQueryBuilder().update().set({ quantity_in_stock: 0 }).execute();

      return { message: 'Đã reset toàn bộ tồn kho về 0' };
    };

    if (typeof this.stockRepo?.manager?.transaction === 'function') {
      return this.stockRepo.manager.transaction((manager) => runReset(manager));
    }
    return runReset();
  }

  // --- HÀM CHUYỂN KHO (ATOMIC) ---
  async transferStock(
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    quantity: number,
    fromWh: string,
    toWh: string,
    note: string,
    updated_by: string = 'System',
    clientRequestIdHeader?: string,
  ) {
    const normalizedFrom = typeof fromWh === 'string' ? fromWh.trim() : '';
    const normalizedTo = typeof toWh === 'string' ? toWh.trim() : '';
    if (!normalizedFrom || !normalizedTo) throw new BadRequestException('Vui lòng chọn đủ 2 kho');
    if (normalizedFrom === normalizedTo) throw new BadRequestException('Kho đi và kho đến phải khác nhau');
    const qty = this.parsePositiveQuantity(quantity, 'Số lượng chuyển kho');

    const clientRequestId = this.resolveClientRequestId(clientRequestIdHeader);
    const fingerprint = clientRequestId
      ? this.inventoryRequestFingerprint({
          scope: 'TRANSFER',
          itemType,
          itemId: Number(itemId),
          quantity: qty,
          fromWh: normalizedFrom,
          toWh: normalizedTo,
          note: note ?? null,
        })
      : null;

    const runTransfer = async (manager?: EntityManager) => {
      const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
      if (clientRequestId && fingerprint) {
        const replay = await this.findIdempotentStockHistory(
          historyRepo,
          clientRequestId,
          fingerprint,
          (existing) =>
            existing.reference_code === 'TRANSFER_OUT' &&
            existing.item_type === itemType &&
            Number(existing.item_id) === Number(itemId) &&
            Number(existing.quantity) === qty &&
            existing.warehouse === normalizedFrom,
          manager,
        );
        if (replay) {
          return { message: 'Chuyển kho thành công' };
        }
      }

      if (manager) {
        const sortedWhs = [normalizedFrom, normalizedTo].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        for (const whCode of sortedWhs) {
          await this.assertWarehouseInTx(whCode, whCode === normalizedTo ? itemType : undefined, manager);
        }
        await this.lockMastersInOrder([{ itemType, itemId }], manager);
        await lockStocksInOrder(
          [
            { warehouseCode: normalizedFrom, itemType, itemId },
            { warehouseCode: normalizedTo, itemType, itemId },
          ],
          manager,
        );
      }

      // Xuất kho nguồn
      await this.executeAdjustStock(
        'EXPORT', itemType, itemId, qty, `TRANSFER_OUT`,
        `Chuyển tới ${normalizedTo}: ${note || ''}`, normalizedFrom, updated_by, manager,
        clientRequestId && fingerprint
          ? { clientRequestId, fingerprint, checkIdempotency: false }
          : undefined,
      );

      // Nhập kho đích
      await this.executeAdjustStock(
        'IMPORT', itemType, itemId, qty, `TRANSFER_IN`,
        `Nhận từ ${normalizedFrom}: ${note || ''}`, normalizedTo, updated_by, manager,
      );

      return { message: 'Chuyển kho thành công' };
    };

    if (typeof this.stockRepo?.manager?.transaction === 'function') {
      return this.stockRepo.manager.transaction((manager) => runTransfer(manager));
    }
    return runTransfer();
  }

    async getReceiptsByPo(poId: number) {
        return this.receiptRepo.find({
            where: { po_id: poId },
            relations: ['items']
        });
    }

  // --- SUPPLIER STOCK MANAGEMENT ---
  async adjustSupplierStock(
    supplierId: number,
    materialId: number,
    quantityChange: number,
    type: SupplierTransactionType,
    referenceCode: string,
    note: string,
    manager?: EntityManager,
    updatedBy = 'System',
  ) {
    if (!manager && typeof this.supplierStockRepo?.manager?.transaction === 'function') {
      return this.supplierStockRepo.manager.transaction((txManager) =>
        this.adjustSupplierStock(supplierId, materialId, quantityChange, type, referenceCode, note, txManager, updatedBy),
      );
    }
    const supplierStockRepo = manager ? manager.getRepository(SupplierStock) : this.supplierStockRepo;
    const supplierTxRepo = manager ? manager.getRepository(SupplierTransaction) : this.supplierTxRepo;

    let stock = manager
      ? await supplierStockRepo.findOne({
          where: { supplier_id: supplierId, material_id: materialId },
          lock: { mode: 'pessimistic_write' },
        })
      : await supplierStockRepo.findOne({
          where: { supplier_id: supplierId, material_id: materialId },
        });

    if (!stock) {
      stock = supplierStockRepo.create({
        supplier_id: supplierId,
        material_id: materialId,
        quantity: 0
      });
    }

    if (type === SupplierTransactionType.CONSUME_NPL) {
      const quantity = this.parsePositiveQuantity(-quantityChange, 'Số lượng khấu trừ NPL');
      // Dấu hai chấm phân biệt định danh NCC trong lịch sử với mã kho nội bộ.
      const supplierWarehouseCode = `NCC:${supplierId}`;
      await this.executeAdjustStock(
        'EXPORT', 'MATERIAL', materialId, quantity, referenceCode, note, supplierWarehouseCode,
        updatedBy, manager, undefined, { supplierStock: stock },
      );
    } else {
      stock.quantity = Number(stock.quantity) + Number(quantityChange);
      await supplierStockRepo.save(stock);
    }

    const tx = supplierTxRepo.create({
      supplier_id: supplierId,
      material_id: materialId,
      type,
      quantity: quantityChange,
      balance_after: stock.quantity,
      reference_code: referenceCode,
      note
    });
    await supplierTxRepo.save(tx);

    return stock;
  }

  async getSupplierStocks(supplierId: number, startDate?: string, endDate?: string) {
    const stocks = await this.supplierStockRepo.find({
      where: { supplier_id: supplierId },
      relations: ['material']
    });

    const query = this.supplierTxRepo.createQueryBuilder('tx')
      .leftJoinAndSelect('tx.material', 'material')
      .where('tx.supplier_id = :supplierId', { supplierId })
      .orderBy('tx.created_at', 'DESC')
      .addOrderBy('tx.id', 'DESC')
      .take(SUPPLIER_TX_LIMIT + 1);

    if (startDate) {
      query.andWhere('tx.created_at >= :startDate', { startDate: businessDateStartVN(startDate) });
    }
    if (endDate) {
      const { operator, bound } = businessFilterEndVN(endDate);
      query.andWhere(`tx.created_at ${operator} :endDate`, { endDate: bound });
    }

    const rows = await query.getMany();
    const transactions_truncated = rows.length > SUPPLIER_TX_LIMIT;
    const transactions = transactions_truncated ? rows.slice(0, SUPPLIER_TX_LIMIT) : rows;
    return {
      stocks,
      transactions,
      transactions_truncated,
      transactions_limit: SUPPLIER_TX_LIMIT,
    };
  }

  async getAllSupplierStocks() {
    return this.supplierStockRepo.find({
      relations: ['material']
    });
  }

  // --- GOODS RECEIPT FLOW ---

  async loadConfirmedReturnedPoItems(
    poItems: PurchaseOrderItem[],
    manager?: EntityManager,
    po?: Pick<PurchaseOrder, 'id' | 'type' | 'semi_finished_products'> | null,
  ): Promise<PurchaseReturnItem[]> {
    const returnItemRepo = manager
      ? manager.getRepository(PurchaseReturnItem)
      : this.purchaseReturnItemRepo;
    if (typeof returnItemRepo?.find !== 'function') return [];
    const poItemIds = poItems.map((item) => item.id).filter(Boolean);
    const result: PurchaseReturnItem[] = poItemIds.length > 0
      ? (await returnItemRepo.find({
          where: { po_item_id: In(poItemIds) },
          relations: ['purchase_return'],
        })) || []
      : [];
    // Dòng trả đầu ra gia công không gắn po_item_id: lấy theo PO nguồn (child_po_id) + product_id đầu ra.
    const outputProductIds = Array.from(getOutsourcingOutputLimits(po).keys());
    if (po?.id && outputProductIds.length > 0) {
      const outputReturns = (await returnItemRepo.find({
        where: {
          child_po_id: po.id,
          po_item_id: IsNull(),
          material_id: IsNull(),
          product_id: In(outputProductIds),
        },
        relations: ['purchase_return'],
      })) || [];
      result.push(...outputReturns);
    }
    return result;
  }

  private async lockAndLoadPoReceiptScope(
    poId: number,
    manager: EntityManager | undefined,
    statusesToCheck: GoodsReceiptStatus[],
    statusGuard?: (po: PurchaseOrder) => void,
  ): Promise<{
    po: PurchaseOrder;
    poItems: PurchaseOrderItem[];
    existingReceipts: GoodsReceipt[];
    activeChildren: PurchaseOrder[];
  }> {
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const poItemRepo = manager ? manager.getRepository(PurchaseOrderItem) : this.poItemRepo;
    const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;

    // Tìm tập id PO liên quan trước, khoá mọi PO theo id tăng dần rồi đọc lại quan hệ sau khoá.
    const { lockedById } = await lockPurchaseOrderScope(poRepo, [poId], { lock: Boolean(manager) });
    const lockedTarget = lockedById.get(poId);
    if (!lockedTarget) throw new BadRequestException('Đơn đặt hàng (PO) liên kết không tồn tại');

    const parentId = lockedTarget.type === POType.POOLED ? lockedTarget.id : (lockedTarget.parent_po_id ?? null);
    let po: PurchaseOrder;
    let activeChildren: PurchaseOrder[] = [];
    let scopePoIds: number[] = [poId];

    if (parentId == null) {
      statusGuard?.(lockedTarget);
      po = lockedTarget;
      const poItems = po.items?.length
        ? po.items
        : typeof poItemRepo?.find === 'function'
          ? (await poItemRepo.find({ where: { purchase_order: { id: po.id } }, relations: ['material', 'product'] })) || []
          : [];
      const existingReceipts = typeof receiptRepo?.find === 'function'
        ? (await receiptRepo.find({
            where: { po_id: po.id, status: In(statusesToCheck) },
            relations: ['items'],
          })) || []
        : [];
      return { po, poItems, existingReceipts, activeChildren };
    }

    const lockedParent = lockedById.get(parentId);
    if (lockedTarget.parent_po_id && lockedParent?.status === POStatus.CANCELLED) {
      throw new BadRequestException('PO gộp đã hủy');
    }
    if (!lockedParent) throw new BadRequestException('Đơn đặt hàng (PO) liên kết không tồn tại');

    const lockedChildren = Array.from(lockedById.values())
      .filter((p) => Number(p.parent_po_id) === Number(parentId))
      .sort((a, b) => a.id - b.id);

    if (lockedTarget.type === POType.POOLED) {
      if (lockedParent.type !== POType.POOLED) {
        throw new BadRequestException('Liên kết đơn mua vừa thay đổi. Vui lòng thử lại.');
      }
      statusGuard?.(lockedParent);
      po = lockedParent;
      activeChildren = lockedChildren.filter((c) => c.status !== POStatus.CANCELLED);
      if (activeChildren.length > 0 && typeof poRepo?.find === 'function') {
        const activeIds = activeChildren.map((c) => c.id);
        const hydrated = (await poRepo.find({
          where: { id: In(activeIds) },
          relations: ['items', 'items.material', 'items.product'],
          order: { id: 'ASC' },
        })) || [];
        if (hydrated.length > 0) {
          activeChildren = hydrated.filter((c) => c.status !== POStatus.CANCELLED);
        }
      }
      scopePoIds = Array.from(new Set([po.id, ...lockedChildren.map((c) => c.id)]));
      const poItems = activeChildren.flatMap((c) => c.items || []);
      const existingReceipts = typeof receiptRepo?.find === 'function'
        ? (await receiptRepo.find({
            where: { po_id: scopePoIds.length > 1 ? In(scopePoIds) : po.id, status: In(statusesToCheck) },
            relations: ['items'],
          })) || []
        : [];
      return { po, poItems, existingReceipts, activeChildren };
    }

    statusGuard?.(lockedTarget);
    po = lockedTarget;
    const poItems = po.items?.length
      ? po.items
      : typeof poItemRepo?.find === 'function'
        ? (await poItemRepo.find({ where: { purchase_order: { id: po.id } }, relations: ['material', 'product'] })) || []
        : [];
    const poItemIds = new Set(poItems.map((it) => it.id).filter((id) => id != null));
    scopePoIds = [po.id, parentId];
    const rawReceipts = typeof receiptRepo?.find === 'function'
      ? (await receiptRepo.find({
          where: { po_id: In(scopePoIds), status: In(statusesToCheck) },
          relations: ['items'],
        })) || []
      : [];
    const existingReceipts = rawReceipts.map((r) =>
      r.po_id === po.id
        ? r
        : { ...r, items: (r.items || []).filter((it) => it.po_item_id != null && poItemIds.has(it.po_item_id)) },
    );
    return { po, poItems, existingReceipts, activeChildren: [] };
  }

  async createPurchaseReceiptDraft(poId: number, input: PurchaseReceiptDraftInput) {
    if (!Array.isArray(input?.items) || input.items.length === 0) {
      throw new BadRequestException('Phiếu nhập phải có ít nhất một dòng hàng');
    }
    if (input.note !== undefined && typeof input.note !== 'string') {
      throw new BadRequestException('Ghi chú phiếu nhập phải là văn bản');
    }
    const receiveDate = parseOptionalReceiveDate(input.actual_receive_date);

    return this.poRepo.manager.transaction(async (manager) => {
      const { po, poItems, existingReceipts, activeChildren } = await this.lockAndLoadPoReceiptScope(
        poId,
        manager,
        [GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED],
        (targetPo) => {
          if (!InventoryService.ALLOWED_RECEIPT_PO_STATUSES.includes(targetPo.status)) {
            throw new BadRequestException(`Không thể tạo phiếu nhập nháp: PO đang ở trạng thái ${targetPo.status}`);
          }
        },
      );

      const returnedItems = await this.loadConfirmedReturnedPoItems(poItems, manager, po);
      const items = validatePoReceiptItems(po, poItems, existingReceipts, input.items, returnedItems, {
        pooledChildPos: activeChildren,
      });

      return this.createDraftReceipt({
        code: `PNK-${Date.now()}-${randomUUID().slice(0, 4).toUpperCase()}`,
        po_id: po.id,
        items,
        note: input.note,
        actual_receive_date: receiveDate,
      }, manager);
    });
  }

  async createDraftReceipt(data: {
    po_id?: number | null;
    pfo_id?: number | null;
    production_order_id?: number | null;
    items: any[];
    note?: string;
    code?: string;
    actual_receive_date?: string;
  }, manager?: EntityManager) {
    if (!manager && data?.po_id && typeof this.poRepo?.manager?.transaction === 'function') {
      return this.poRepo.manager.transaction((txManager) => this.createDraftReceipt(data, txManager));
    }

    const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
    const receiptItemRepo = manager ? manager.getRepository(GoodsReceiptItem) : this.receiptItemRepo;
    let itemsToSave = data.items;
    let vatBasis: PurchaseVatBasis | null = null;
    if (data.po_id) {
      const { po, poItems, existingReceipts, activeChildren } = await this.lockAndLoadPoReceiptScope(
        data.po_id,
        manager,
        [GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED],
        (targetPo) => {
          if (targetPo.status === POStatus.CANCELLED || targetPo.status === POStatus.COMPLETED) {
            throw new BadRequestException(`Không thể tạo phiếu nhập nháp: PO đang ở trạng thái ${targetPo.status}`);
          }
        },
      );
      if (!Array.isArray(data.items) || data.items.length === 0) {
        throw new BadRequestException('Phiếu nhập phải có ít nhất một dòng hàng');
      }
      const returnedItems = await this.loadConfirmedReturnedPoItems(poItems, manager, po);
      itemsToSave = validatePoReceiptItems(po, poItems, existingReceipts, data.items, returnedItems, {
        pooledChildPos: activeChildren,
      });
      vatBasis = await resolvePurchaseVatBasis([po.vat_basis], this.systemService);
    }

    if (data.items && data.items.length > 0) {
      for (const item of data.items) {
        this.parsePositiveQuantity(item?.quantity, 'Số lượng nhập');
      }
    }

    const headerOrderId = data.production_order_id ? Number(data.production_order_id) : null;
    const headerPfoId = data.pfo_id ? Number(data.pfo_id) : null;

    // 1. Create Header
    const receipt = receiptRepo.create({
      code: data.code || `PNK-${Date.now()}`,
      po_id: data.po_id ?? null,
      pfo_id: headerPfoId,
      production_order_id: headerOrderId,
      vat_basis: vatBasis ?? await getPurchaseVatBasis(this.systemService),
      status: GoodsReceiptStatus.DRAFT,
      note: data.note,
      ...(parseOptionalReceiveDate(data.actual_receive_date) ? { actual_receive_date: data.actual_receive_date } : {}),
    });
    await receiptRepo.save(receipt);

    // 2. Create Items
    if (itemsToSave && itemsToSave.length > 0) {
      for (const item of itemsToSave) {
        const rItem = receiptItemRepo.create({
          receipt: receipt,
          material_id: item.material_id,
          product_id: item.product_id,
          po_item_id: item.po_item_id,
          production_order_id: item.production_order_id != null ? Number(item.production_order_id) : headerOrderId,
          quantity: item.quantity,
          packing_data: item.packing_data || null
        });
        await receiptItemRepo.save(rItem);
      }
    }

    return receipt;
  }

  async getPendingReceipts(paging?: PendingPageQuery) {
    const pendingWhere = this.pendingReceiptWhere();
    if (!paging) {
      return this.receiptRepo.find({
        where: pendingWhere,
        relations: PENDING_RECEIPT_RELATIONS,
        order: { created_at: 'DESC' }
      });
    }

    const base = this.receiptRepo
      .createQueryBuilder('receipt')
      .where('receipt.status = :pendingStatus', { pendingStatus: pendingWhere.status });

    const q = paging.q ?? '';
    if (q.trim()) {
      const like = `%${escapeSqlLike(q.trim())}%`;
      base
        .leftJoin('receipt.purchase_order', 'po')
        .leftJoin('po.supplier', 'supplier')
        .leftJoin('po.pfo', 'pfo')
        .leftJoin('pfo.sales_order', 'so')
        .leftJoin('so.customer', 'customer');

      // Chỉ lọc trên các cột không mã hoá (không đụng email/phone/tax_code/legal_name).
      const childPoExists = base.subQuery()
        .select('1')
        .from(PurchaseOrder, 'cpo')
        .leftJoin('cpo.pfo', 'cpfo')
        .leftJoin('cpfo.sales_order', 'cso')
        .leftJoin('cso.customer', 'ccust')
        .where('cpo.parent_po_id = po.id')
        .andWhere(
          "(LOWER(cpo.po_code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(cso.order_code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(cso.customer_name) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(ccust.name) LIKE LOWER(:pq) ESCAPE '\\')",
        )
        .getQuery();

      const itemPoExists = base.subQuery()
        .select('1')
        .from(GoodsReceiptItem, 'gri')
        .innerJoin('gri.po_item', 'gpoi')
        .innerJoin('gpoi.purchase_order', 'gpo')
        .leftJoin('gpo.supplier', 'gsup')
        .leftJoin('gpo.pfo', 'gpfo')
        .leftJoin('gpfo.sales_order', 'gso')
        .leftJoin('gso.customer', 'gcust')
        .where('gri.receipt_id = receipt.id')
        .andWhere(
          "(LOWER(gpo.po_code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(gsup.name) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(gso.order_code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(gso.customer_name) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(gcust.name) LIKE LOWER(:pq) ESCAPE '\\')",
        )
        .getQuery();

      base.andWhere(
        `(LOWER(receipt.code) LIKE LOWER(:pq) ESCAPE '\\'
          OR LOWER(po.po_code) LIKE LOWER(:pq) ESCAPE '\\'
          OR LOWER(supplier.name) LIKE LOWER(:pq) ESCAPE '\\'
          OR LOWER(so.order_code) LIKE LOWER(:pq) ESCAPE '\\'
          OR LOWER(so.customer_name) LIKE LOWER(:pq) ESCAPE '\\'
          OR LOWER(customer.name) LIKE LOWER(:pq) ESCAPE '\\'
          OR EXISTS ${childPoExists}
          OR EXISTS ${itemPoExists})`,
        { pq: like },
      );
    }

    const total = await base.clone().getCount();
    const idRows = await base
      .clone()
      .select('receipt.id', 'id')
      .orderBy('receipt.created_at', 'DESC')
      .addOrderBy('receipt.id', 'DESC')
      .offset((paging.page - 1) * paging.limit)
      .limit(paging.limit)
      .getRawMany<{ id: number | string }>();

    const ids = idRows.map(r => Number(r.id));
    if (!ids.length) return { items: [], total };

    const items = await this.receiptRepo.find({
      where: { ...pendingWhere, id: In(ids) },
      relations: PENDING_RECEIPT_RELATIONS,
      order: { created_at: 'DESC', id: 'DESC' },
    });
    return { items, total };
  }

  async deleteDraftReceipt(id: number, manager?: EntityManager) {
    if (!manager && typeof this.receiptRepo?.manager?.transaction === 'function') {
      return this.receiptRepo.manager.transaction((txManager) => this.deleteDraftReceipt(id, txManager));
    }
    const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
    const receipt = await receiptRepo.findOne({
      where: { id },
      ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!receipt) throw new BadRequestException('Phiếu nhập không tồn tại');
    if (receipt.status !== GoodsReceiptStatus.DRAFT) throw new BadRequestException('Chỉ xóa được phiếu nháp');
    const delRes = await receiptRepo.delete(
      manager ? ({ id, status: GoodsReceiptStatus.DRAFT } as any) : id,
    );
    if (manager && delRes && typeof delRes.affected === 'number' && delRes.affected === 0) {
      throw new BadRequestException('Chỉ xóa được phiếu nháp');
    }
    return { success: true, message: 'Đã xóa phiếu nhập' };
  }

  private static readonly ALLOWED_RECEIPT_PO_STATUSES = [
    POStatus.CONFIRMED,
    POStatus.ORDERED,
    POStatus.PARTIAL_DELIVERED,
  ];

  private static readonly BLOCKED_GI_PO_STATUSES = [
    POStatus.DRAFT,
    POStatus.COMPLETED,
    POStatus.CANCELLED,
  ];

  private static readonly BLOCKED_GI_PFO_STATUSES = [
    PfoStatus.READY_TO_SHIP,
    PfoStatus.RECEIVING,
    PfoStatus.RECONCILIATION,
    PfoStatus.CLOSED,
  ];

  private static readonly ADVANCEABLE_PFO_STATUSES = [
    PfoStatus.DRAFT,
    PfoStatus.PENDING_APPROVAL,
    PfoStatus.WAITING_VENDOR,
    PfoStatus.MATERIAL_PREP,
  ];

  async getOpenDeliveryQuantities(
    manager: EntityManager,
    orderId: number,
    orderItems: SalesOrderItem[],
    exports: SalesDelivery[],
  ) {
    return this.salesReturnSourceService
      ? this.salesReturnSourceService.getOpenDeliveryQuantities(manager, orderId, orderItems, exports)
      : getOpenDeliveryQuantities(orderItems, exports);
  }

  async confirmReceipt(
    id: number,
    data?: { items?: any[], actual_receive_date?: string, shipping_fee?: number, delivery_note_url?: string },
    warehouseCode: string = 'KHO_NPL',
    updated_by: string = 'System',
    manager?: EntityManager,
  ) {
    // C8: Bọc transaction, khoá PO -> GoodsReceipt (không relations) và kiểm lại DRAFT trước khi ghi tồn/NCC/công nợ
    if (!manager && typeof this.receiptRepo?.manager?.transaction === 'function') {
      return this.receiptRepo.manager.transaction((txManager) =>
        this.confirmReceipt(id, data, warehouseCode, updated_by, txManager),
      );
    }

    const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
    const receiptItemRepo = manager ? manager.getRepository(GoodsReceiptItem) : this.receiptItemRepo;
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const poItemRepo = manager ? manager.getRepository(PurchaseOrderItem) : this.poItemRepo;
    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    const supplierRepo = manager ? manager.getRepository(Supplier) : this.supplierRepo;

    const lockedProductionOrders = new Map<number, ReceiptProductionOrder>();
    if (manager) {
      const refReceipt = await receiptRepo.findOne({
        where: { id },
        select: ['id', 'po_id', 'pfo_id', 'production_order_id'],
        relations: ['items'],
      });
      if (!refReceipt) throw new BadRequestException('Phiếu nhập không tồn tại');
      const orderIds = sortUniqueNumericIds([
        refReceipt.production_order_id,
        ...(refReceipt.items || []).map((item) => item.production_order_id),
      ]);
      const orderRefs = orderIds.length
        ? await manager.getRepository<ReceiptProductionOrder>('ProductionOrder').find({ where: { id: In(orderIds) } })
        : [];
      const refPo = refReceipt.po_id
        ? await poRepo.findOne({ where: { id: refReceipt.po_id }, select: ['id', 'type', 'pfo_id', 'parent_po_id', 'supplier_id'] })
        : null;
      await lockRowsByIdInOrder('ProductionFulfillmentOrder', [
        refReceipt.pfo_id,
        refPo?.pfo_id,
        ...orderRefs.map((order) => order.pfo_id),
      ], manager);
      const lockedOrders = await lockRowsByIdInOrder<ReceiptProductionOrder>('ProductionOrder', orderIds, manager);
      for (const orderId of orderIds) {
        const order = lockedOrders.get(orderId);
        if (!order || order.status === 'CANCELLED') {
          throw new BadRequestException(`Không thể nhập kho cho lệnh sản xuất #${orderId} đã hủy hoặc không tồn tại`);
        }
        lockedProductionOrders.set(orderId, order);
      }
      if (refReceipt.po_id) {
        if (refPo?.supplier_id) await lockFinanceRow(supplierRepo, { id: refPo.supplier_id });
        // Khoá toàn bộ PO liên quan theo id tăng dần sau khi khoá NCC, đọc lại quan hệ sau khoá.
        const { lockedById } = await lockPurchaseOrderScope(poRepo, [refReceipt.po_id], { lock: true });
        const lockedPo = lockedById.get(refReceipt.po_id);
        if (lockedPo && refPo && (
          lockedPo.parent_po_id !== refPo.parent_po_id ||
          lockedPo.supplier_id !== refPo.supplier_id ||
          lockedPo.type !== refPo.type
        )) {
          throw new BadRequestException('Liên kết đơn mua vừa thay đổi. Vui lòng thử lại.');
        }
        if (lockedPo?.parent_po_id) {
          const lockedParent = lockedById.get(lockedPo.parent_po_id);
          if (lockedParent?.status === POStatus.CANCELLED) {
            throw new BadRequestException('PO gộp đã hủy');
          }
        }
      }

      const lockedHeader = await receiptRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedHeader) throw new BadRequestException('Phiếu nhập không tồn tại');
      if (lockedHeader.status !== GoodsReceiptStatus.DRAFT) {
        throw new BadRequestException('Phiếu đã xử lý');
      }
    }

    const receipt = await receiptRepo.findOne({
      where: { id },
      relations: ['items', 'purchase_order', 'purchase_order.items']
    });
    if (!receipt) throw new BadRequestException('Phiếu nhập không tồn tại');
    if (receipt.status !== GoodsReceiptStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');

    let linkedPo: PurchaseOrder | null = null;
    if (receipt.po_id || receipt.purchase_order) {
      linkedPo = receipt.purchase_order || (receipt.po_id ? await poRepo.findOne({ where: { id: receipt.po_id } }) : null);
      if (!linkedPo) throw new BadRequestException('Đơn đặt hàng (PO) liên kết không tồn tại');
      if (!manager && linkedPo.parent_po_id) {
        const parent = await poRepo.findOne({ where: { id: linkedPo.parent_po_id } });
        if (parent?.status === POStatus.CANCELLED) throw new BadRequestException('PO gộp đã hủy');
      }
      if (!InventoryService.ALLOWED_RECEIPT_PO_STATUSES.includes(linkedPo.status)) {
        throw new BadRequestException(
          `Không thể xác nhận nhập kho: PO đang ở trạng thái ${linkedPo.status} (chỉ cho phép khi PO ở trạng thái CONFIRMED, ORDERED hoặc PARTIAL_DELIVERED)`
        );
      }
    }

    const isPooledPo = linkedPo?.type === POType.POOLED;
    const poItemById = new Map<number, PurchaseOrderItem>();
    const childPoByItemId = new Map<number, PurchaseOrder>();
    let pooledChildPos: PurchaseOrder[] = isPooledPo && Array.isArray(linkedPo?.child_pos) ? linkedPo.child_pos : [];
    if (isPooledPo && pooledChildPos.length === 0 && typeof poRepo?.findOne === 'function') {
      const pooledWithChildren = await poRepo.findOne({
        where: { id: linkedPo!.id },
        relations: ['child_pos', 'child_pos.items', 'child_pos.items.material', 'child_pos.items.product'],
      });
      if (Array.isArray(pooledWithChildren?.child_pos) && pooledWithChildren.child_pos.length > 0) {
        pooledChildPos = pooledWithChildren.child_pos;
      }
    }
    for (const pi of linkedPo?.items || []) {
      if (pi?.id != null) poItemById.set(pi.id, pi);
    }
    for (const childPo of pooledChildPos) {
      for (const pi of childPo.items || []) {
        if (pi?.id != null) {
          poItemById.set(pi.id, pi);
          childPoByItemId.set(pi.id, childPo);
        }
      }
    }

    const receiptPoItemIds = sortUniqueNumericIds((receipt.items || []).map((it) => it.po_item_id));
    const missingPoItemIds = receipt.po_id
      ? receiptPoItemIds.filter((itemId) => !poItemById.has(itemId) || (isPooledPo && !childPoByItemId.has(itemId)))
      : [];
    if (missingPoItemIds.length > 0) {
      const loadedPoItems: PurchaseOrderItem[] =
        typeof poItemRepo?.find === 'function'
          ? (await poItemRepo.find({ where: { id: In(missingPoItemIds) }, relations: ['purchase_order'] })) || []
          : typeof poItemRepo?.findOne === 'function'
            ? ((await Promise.all(
                missingPoItemIds.map((itemId) =>
                  poItemRepo.findOne({ where: { id: itemId }, relations: ['purchase_order'] }),
                ),
              )).filter(Boolean) as PurchaseOrderItem[])
            : [];
      for (const pi of loadedPoItems) {
        if (pi?.id == null) continue;
        poItemById.set(pi.id, pi);
        if (pi.purchase_order) {
          childPoByItemId.set(pi.id, pi.purchase_order);
        } else if (isPooledPo && (pi as any).po_id && pooledChildPos.length > 0) {
          const matchedChild = pooledChildPos.find((c) => c.id === (pi as any).po_id);
          if (matchedChild) childPoByItemId.set(pi.id, matchedChild);
        }
      }
    }

    if (isPooledPo) {
      const activeChildIds = new Set(
        pooledChildPos
          .filter((c) => c.status !== POStatus.CANCELLED)
          .map((c) => c.id),
      );
      for (const item of receipt.items || []) {
        if (item.po_item_id == null) continue;
        const poItem = poItemById.get(item.po_item_id);
        const childPo = childPoByItemId.get(item.po_item_id);
        if (!poItem || !childPo) {
          throw new BadRequestException(
            `Dòng hàng #${item.po_item_id} không còn thuộc PO con hiệu lực của PO gộp, vui lòng lập lại phiếu nhập kho`,
          );
        }
        const childCode = (childPo as any).po_code || (childPo as any).code || `#${childPo.id}`;
        if (childPo.status === POStatus.CANCELLED) {
          throw new BadRequestException(
            `PO con ${childCode} đã bị hủy, không thể xác nhận nhập kho. Vui lòng lập lại phiếu nhập kho`,
          );
        }
        const detachedFromPool =
          pooledChildPos.length > 0
            ? childPo.id != null && !activeChildIds.has(childPo.id)
            : childPo.id != null &&
              childPo.id !== linkedPo!.id &&
              childPo.parent_po_id !== linkedPo!.id;
        if (detachedFromPool) {
          throw new BadRequestException(
            `PO con ${childCode} không còn thuộc PO gộp hiệu lực, vui lòng lập lại phiếu nhập kho`,
          );
        }
      }
    }

    // Phiếu cũ thiếu po_item_id: dùng loại của PO con khi mọi con còn hiệu lực cùng loại.
    const activeChildTypes = new Set(pooledChildPos.filter((c) => c.status !== POStatus.CANCELLED).map((c) => c.type));
    const pooledChildType = activeChildTypes.size === 1 ? [...activeChildTypes][0] : undefined;

    const overrideById = new Map<number, number>();
    if (Array.isArray(data?.items) && data.items.length > 0) {
      const receiptItemIds = new Set((receipt.items || []).map((i) => Number(i.id)));
      for (const inputItem of data.items) {
        const rawId = inputItem?.id;
        const itemId =
          rawId === null ||
          rawId === undefined ||
          typeof rawId === 'boolean' ||
          (typeof rawId === 'string' && rawId.trim() === '')
            ? NaN
            : Number(rawId);
        if (!Number.isSafeInteger(itemId) || itemId <= 0) {
          throw new BadRequestException('ID dòng phiếu nhập không hợp lệ');
        }
        if (!receiptItemIds.has(itemId)) {
          throw new BadRequestException(`Dòng phiếu nhập #${itemId} không thuộc phiếu nhập này`);
        }
        if (overrideById.has(itemId)) {
          throw new BadRequestException(`Dòng phiếu nhập #${itemId} bị trùng lặp`);
        }
        const normalizedQty = this.parsePositiveQuantity(inputItem?.quantity, 'Số lượng nhập');
        parsePositiveReceiptUnits(normalizedQty);
        overrideById.set(itemId, normalizedQty);
      }
    }
    let remainingPayable: number | undefined;
    let fullyReceived = false;
    let roundingTolerance = 0;
    const childRoundingInfo = new Map<
      number,
      { remainingPayable: number; fullyReceived: boolean; tolerance: number }
    >();
    // Always re-check head-room against the current state: a supplier return cancelled after this
    // DRAFT was created removes the head-room it relied on, so confirming must not exceed the PO qty.
    if (linkedPo && (receipt.items || []).length > 0) {
      let poItems: PurchaseOrderItem[];
      let activePooledChildren: PurchaseOrder[] = [];
      if (isPooledPo) {
        if (pooledChildPos.length > 0) {
          activePooledChildren = pooledChildPos.filter((c) => c.status !== POStatus.CANCELLED);
          poItems = activePooledChildren.flatMap((c) => c.items || []);
        } else if (linkedPo.items?.length) {
          poItems = linkedPo.items;
        } else {
          poItems = Array.from(poItemById.values());
        }
      } else {
        poItems = linkedPo.items?.length
          ? linkedPo.items
          : typeof poItemRepo?.find === 'function'
            ? await poItemRepo.find({ where: { purchase_order: { id: linkedPo.id } }, relations: ['material', 'product'] })
            : ((await poRepo.findOne({ where: { id: linkedPo.id }, relations: ['items', 'items.material', 'items.product'] }))?.items ?? []);
        for (const pi of poItems) {
          if (pi?.id != null && !poItemById.has(pi.id)) poItemById.set(pi.id, pi);
        }
      }
      const pooledScopeIds = isPooledPo
        ? Array.from(new Set([linkedPo.id, ...activePooledChildren.map((c) => c.id)]))
        : linkedPo.parent_po_id
          ? [linkedPo.id, linkedPo.parent_po_id]
          : [linkedPo.id];
      const completedReceipts = ((typeof receiptRepo?.find === 'function'
        ? await receiptRepo.find({
            where: {
              po_id: pooledScopeIds.length > 1 ? In(pooledScopeIds) : linkedPo.id,
              status: GoodsReceiptStatus.COMPLETED,
            },
            relations: ['items'],
          })
        : []) || []).filter((r) => r.id !== receipt.id);
      const poItemIds = new Set(poItems.map((item) => item.id));
      const receiptsForCheck = !isPooledPo && linkedPo.parent_po_id
        ? completedReceipts.map((gr) =>
            gr.po_id === linkedPo!.id
              ? gr
              : {
                  ...gr,
                  items: (gr.items || []).filter((it) => it.po_item_id != null && poItemIds.has(it.po_item_id)),
                },
          )
        : completedReceipts;
      const effectiveItems = (receipt.items || []).map((item) => ({
        po_item_id: item.po_item_id,
        material_id: item.material_id,
        product_id: item.product_id,
        quantity: overrideById.has(Number(item.id)) ? overrideById.get(Number(item.id))! : Number(item.quantity),
      }));
      // Không sửa số lượng: chỉ kiểm lại các dòng đã gắn dòng đơn mua (phiếu nháp tạo từ PO luôn gắn),
      // tránh chặn phiếu cũ có dòng chưa gắn po_item_id; có sửa số lượng thì kiểm đủ như trước.
      // Dòng đầu ra gia công (không có po_item_id) cũng được kiểm theo hạn mức đầu ra của PO.
      // Không sửa số lượng: dòng có dòng PO không xác định được phần còn lại (phiếu cũ chưa gắn) thì bỏ qua.
      const outputLimits = getOutsourcingOutputLimits(linkedPo);
      const hasItemInput = Array.isArray(data?.items) && data.items.length > 0;
      const linesToCheck = hasItemInput
        ? effectiveItems
        : effectiveItems.filter((line) =>
            (line.po_item_id != null && poItemIds.has(line.po_item_id)) || isOutsourcingOutputLine(line, outputLimits));
      if (linesToCheck.length > 0) {
        const returnedItems = await this.loadConfirmedReturnedPoItems(poItems, manager, linkedPo);
        const checked = checkPoReceipt(linkedPo, poItems, receiptsForCheck, linesToCheck, returnedItems, {
          skipUnresolved: !hasItemInput,
          pooledChildPos: activePooledChildren,
        });
        const childPoByIdMap = new Map(pooledChildPos.map((c) => [c.id, c]));
        if (isPooledPo && activePooledChildren.length > 0) {
          const previousByChild = new Map<number, number>();
          const receiptCountByChild = new Map<number, number>();
          for (const gr of completedReceipts) {
            const { byChild } = computePooledReceiptAmountsByChild(gr, childPoByItemId, childPoByIdMap, linkedPo);
            for (const [cid, amt] of byChild) {
              previousByChild.set(cid, (previousByChild.get(cid) ?? 0) + amt);
              receiptCountByChild.set(cid, (receiptCountByChild.get(cid) ?? 0) + 1);
            }
          }
          for (const childPo of activePooledChildren) {
            if (childPo.total_amount == null) continue;
            const prev = previousByChild.get(childPo.id) ?? 0;
            if (!Number.isFinite(prev)) continue;
            const childItems = childPo.items || [];
            const childItemIdSet = new Set(childItems.map((it) => it.id));
            const childLines = linesToCheck.filter((l) => l.po_item_id != null && childItemIdSet.has(l.po_item_id));
            if (childLines.length === 0) continue;
            const childReceipts = completedReceipts
              .map((gr) =>
                gr.po_id === childPo.id
                  ? gr
                  : {
                      ...gr,
                      items: (gr.items || []).filter((it) => it.po_item_id != null && childItemIdSet.has(it.po_item_id)),
                    },
              )
              .filter((gr) => gr.po_id === childPo.id || (gr.items || []).length > 0);
            const childReturned = returnedItems.filter((ri) => ri.po_item_id != null && childItemIdSet.has(ri.po_item_id));
            const childChecked = checkPoReceipt(childPo, childItems, childReceipts, childLines, childReturned, {
              skipUnresolved: !hasItemInput,
            });
            childRoundingInfo.set(childPo.id, {
              remainingPayable: Math.max(0, this.round2(Number(childPo.total_amount) - prev)),
              fullyReceived: childChecked.fullyReceived,
              tolerance: (receiptCountByChild.get(childPo.id) ?? 0) + 1,
            });
          }
        }
        if (linkedPo.total_amount != null) {
          const previous = completedReceipts.reduce((sum, gr) => {
            if (isPooledPo) {
              const { byChild, unmappedAmount } = computePooledReceiptAmountsByChild(
                gr,
                childPoByItemId,
                childPoByIdMap,
                linkedPo!,
              );
              let grTotal = unmappedAmount;
              for (const amt of byChild.values()) grTotal += amt;
              return sum + grTotal;
            }
            if (linkedPo!.parent_po_id && gr.po_id === linkedPo!.parent_po_id) {
              const childLines = (gr.items || []).filter((it) => it.po_item_id != null && poItemIds.has(it.po_item_id));
              if (childLines.length === 0) return sum;
              if (childLines.length === (gr.items || []).length && gr.payable_amount != null) {
                return sum + Number(gr.payable_amount);
              }
              const settledLines = childLines.filter((it) => it.return_snapshot?.child_payable_amount != null);
              if (settledLines.length > 0) {
                return sum + settledLines.reduce((s, it) => s + Number(it.return_snapshot!.child_payable_amount), 0);
              }
              let childSubtotal = 0;
              for (const it of childLines) {
                const price = it.return_snapshot?.unit_price ?? poItemById.get(it.po_item_id!)?.unit_price;
                if (price == null) return sum + NaN;
                childSubtotal += Number(it.quantity) * Number(price);
              }
              return sum + calculatePurchaseAmountByVatBasis({
                preVatGoodsAmount: childSubtotal,
                vatRate: Number(linkedPo!.vat_rate || 0),
                vatBasis: pickPurchaseVatBasis([linkedPo!.vat_basis, gr.vat_basis], 'POST_VAT'),
              }).totalAmount;
            }
            return sum + completedReceiptAmount(gr, linkedPo!);
          }, 0);
          // Không suy đoán số dư khi phiếu cũ thiếu cả giá chốt và snapshot.
          if (Number.isFinite(previous)) {
            remainingPayable = Math.max(0, this.round2(Number(linkedPo.total_amount) - previous));
            fullyReceived = checked.fullyReceived;
            const childGroupCount = isPooledPo
              ? Math.max(1, new Set((receipt.items || []).map((it) => (it.po_item_id ? childPoByItemId.get(it.po_item_id)?.id : undefined) ?? 0)).size)
              : 1;
            roundingTolerance = (completedReceipts.length + 1) * childGroupCount;
          }
        }
      }
    }

    const sortedItems = [...(receipt.items || [])].sort((a, b) => {
      const typeA = a.material_id ? 'MATERIAL' : 'PRODUCT';
      const typeB = b.material_id ? 'MATERIAL' : 'PRODUCT';
      if (typeA !== typeB) return typeA < typeB ? -1 : 1;
      return Number(a.material_id || a.product_id || 0) - Number(b.material_id || b.product_id || 0);
    });

    if (manager && sortedItems.length > 0) {
      const stockTargets: StockLockTarget[] = [];
      const masterTargets: MasterLockTarget[] = [];
      for (const item of sortedItems) {
        if (item.material_id) {
          masterTargets.push({ itemType: 'MATERIAL', itemId: Number(item.material_id) });
          stockTargets.push({ warehouseCode, itemType: 'MATERIAL', itemId: Number(item.material_id) });
        } else if (item.product_id) {
          let targetWarehouse = warehouseCode === 'KHO_NPL' ? 'KHO_TP' : warehouseCode;
          if (receipt.purchase_order?.type === 'OUTSOURCING' && !item.po_item_id) {
            targetWarehouse = 'KHO_BTP';
          }
          masterTargets.push({ itemType: 'PRODUCT', itemId: Number(item.product_id) });
          stockTargets.push({ warehouseCode: targetWarehouse, itemType: 'PRODUCT', itemId: Number(item.product_id) });
        }
      }
      const whCodes = Array.from(new Set(stockTargets.map((s) => s.warehouseCode))).sort();
      for (const whCode of whCodes) {
        const lineTypes = Array.from(
          new Set(stockTargets.filter((s) => s.warehouseCode === whCode).map((s) => s.itemType)),
        );
        for (const lt of lineTypes) {
          await this.assertWarehouseInTx(whCode, lt, manager);
        }
      }
      await this.lockMastersInOrder(masterTargets, manager);
      await lockStocksInOrder(stockTargets, manager);
    }

    // Cập nhật thông tin phiếu nếu có
    if (data) {
      if (data.actual_receive_date) receipt.actual_receive_date = data.actual_receive_date;
      if (data.shipping_fee !== undefined) receipt.shipping_fee = data.shipping_fee;
      if (data.delivery_note_url !== undefined) receipt.delivery_note_url = data.delivery_note_url;

      // Cập nhật số lượng item
      if (overrideById.size > 0) {
        for (const matchedItem of receipt.items || []) {
          const overrideQty = overrideById.get(Number(matchedItem.id));
          if (overrideQty !== undefined) {
            matchedItem.quantity = overrideQty;
            await receiptItemRepo.save(matchedItem);
          }
        }
      }
      await receiptRepo.save(receipt);
    }

    // 1. Loop items and import to stock
    let totalValue = 0;
    const formulaAtTime = new Date();
    const costFormulaVatMode = this.costFormulasService
      ? await getCostFormulaVatMode(this.systemService)
      : 'EXCLUDE';
    const poItemByReceiptItem = new Map<GoodsReceiptItem, PurchaseOrderItem | null>();
    // GOLIVE-FIX6-REVIEW: chỉ PO gia công (OUTSOURCING) hoặc PO gộp (POOLED) mới khấu trừ NPL tại kho NCC.
    const supplierId =
      linkedPo && (linkedPo.type === POType.OUTSOURCING || linkedPo.type === POType.POOLED)
        ? linkedPo.supplier_id
        : null;
    const supplierConsumption: Array<{ materialId: number; quantity: number; note: string }> = [];

    for (const item of sortedItems) {
      const poItem = receipt.po_id && item.po_item_id
        ? (poItemById.get(item.po_item_id) ?? null)
        : null;
      poItemByReceiptItem.set(item, poItem);
    }

    const allocatedShipping = allocateShippingFee(
      Number(receipt.shipping_fee || 0),
      sortedItems.map((it) => {
        const poIt = poItemByReceiptItem.get(it);
        const unitPrice = poIt
          ? Number(poIt.unit_price || 0)
          : Number(it.return_snapshot?.unit_price || 0);
        const qty = Number(it.quantity || 0);
        return { value: qty * unitPrice, quantity: qty };
      }),
    );

    const pooledDebtGroups = new Map<string, { childPoId: number | null; preVatAmount: number; vatRate: number; vatBasis: PurchaseVatBasis }>();
    for (let idx = 0; idx < sortedItems.length; idx += 1) {
      const item = sortedItems[idx];
      const poItem = poItemByReceiptItem.get(item) ?? null;
      const childPo = isPooledPo && poItem ? (childPoByItemId.get(poItem.id) ?? null) : null;
      const sourcePoType = isPooledPo
        ? (childPo?.type ?? pooledChildType ?? linkedPo?.type)
        : linkedPo?.type;
      const receiptPrice = poItem ? poItem.unit_price : item.return_snapshot?.unit_price;
      const lineVatRate = Number(
        (isPooledPo ? childPo?.vat_rate : undefined) ??
        receipt.purchase_order?.vat_rate ??
        0,
      );
      const receiptVat = Number(
        (isPooledPo ? childPo?.vat_rate : undefined) ??
        receipt.purchase_order?.vat_rate ??
        item.return_snapshot?.vat_rate ??
        0,
      );
      const receivedUnitPrice = receiptPrice == null ? null
        : getReceiptUnitPrice(Number(receiptPrice), receiptVat, costFormulaVatMode);

      if (item.material_id) {
        let evaluatedCost: EvaluatedItemCostResult | null = null;
        if (this.costFormulasService) {
          const material = await materialRepo.findOne({ where: { id: item.material_id } });
          if (material) {
            const categoryId = await this.costFormulasService.resolveCategoryIdForItem(material as any, manager);
            const version = await this.costFormulasService.resolveEffectiveVersion(
              'MATERIAL_PURCHASE',
              categoryId,
              formulaAtTime,
              manager,
            );
            if (version) {
              const { rawStockBefore, stockBefore } = await computeGoodStockBefore(
                stockRepo,
                'MATERIAL',
                item.material_id,
              );
              let preferredSupplierPrice = 0;
              if (manager && typeof manager.getRepository === 'function') {
                try {
                  const smRepo = manager.getRepository(SupplierMaterial);
                  if (smRepo && typeof smRepo.findOne === 'function') {
                    const pref = await smRepo.findOne({
                      where: { material_id: item.material_id, is_preferred: true },
                      order: { updated_at: 'DESC' },
                    });
                    if (pref) preferredSupplierPrice = Number(pref.price || 0);
                  }
                } catch {
                  preferredSupplierPrice = 0;
                }
              }
              const preVatUnitPrice = Number(receiptPrice || 0);
              const receiptQty = Number(item.quantity || 0);
              const currentCost = resolveMaterialUnitCost(material);
              const conversionFactor =
                Number(material.conversion_factor) > 0 ? Number(material.conversion_factor) : 1;
              const vatRate = receiptVat;
              const unitPrice = getCostFormulaUnitPrice(
                version.ast_json, preVatUnitPrice, vatRate, costFormulaVatMode,
              );
              const shippingFeeTotal = Number(receipt.shipping_fee || 0);
              const shippingFeeAllocated = allocatedShipping[idx] ?? 0;
              const historyUnitPrice = receivedUnitPrice ?? 0;
              const unitCost =
                historyUnitPrice / conversionFactor +
                (receiptQty > 0 ? shippingFeeAllocated / receiptQty : 0);

              evaluatedCost = evaluateVersionForItem({
                version,
                scope: 'MATERIAL_PURCHASE',
                itemCode: material.code || `NPL#${item.material_id}`,
                vars: {
                  unit_price: unitPrice,
                  receipt_qty: receiptQty,
                  stock_before: stockBefore,
                  current_cost: currentCost,
                  shipping_fee_total: shippingFeeTotal,
                  shipping_fee_allocated: shippingFeeAllocated,
                  vat_rate: vatRate,
                  conversion_factor: conversionFactor,
                  preferred_supplier_price: preferredSupplierPrice,
                },
                rawStockBefore,
                unitCost,
                vatMode: costFormulaVatMode,
                preVatUnitPrice,
              });
            }
          }
        }

        const history = await this.adjustStock(
          'IMPORT',
          'MATERIAL',
          item.material_id,
          item.quantity,
          receipt.code,
          `Nhập kho từ PO ${receipt.po_id ? '#' + receipt.po_id : ''}`,
          warehouseCode,
          updated_by,
          manager,
        );
        if (evaluatedCost) {
          await materialRepo.update(item.material_id, { cost_price: evaluatedCost.costAfter });
          await recordCostOnStockHistory(historyRepo, history, evaluatedCost);
        }
      } else if (item.product_id) {
        let targetWarehouse = warehouseCode === 'KHO_NPL' ? 'KHO_TP' : warehouseCode;
        if (receipt.purchase_order?.type === 'OUTSOURCING' && !item.po_item_id) {
          targetWarehouse = 'KHO_BTP';
        }

        let evaluatedCost: EvaluatedItemCostResult | null = null;
        let product: Product | null = null;
        if (
          this.costFormulasService &&
          sourcePoType === POType.OUTSOURCING
        ) {
          product = await productRepo.findOne({ where: { id: item.product_id } });
          if (product) {
            const categoryId = await this.costFormulasService.resolveCategoryIdForItem(product, manager);
            const version = await this.costFormulasService.resolveEffectiveVersion(
              'PRODUCT_OUTSOURCING',
              categoryId,
              formulaAtTime,
              manager,
            );
            if (version) {
              const { rawStockBefore, stockBefore } = await computeGoodStockBefore(
                stockRepo,
                'PRODUCT',
                item.product_id,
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
              const preVatUnitPrice = Number(receiptPrice || 0);
              const receiptQty = Number(item.quantity || 0);
              const currentCost = Number(product.cost_price || 0);
              const vatRate = receiptVat;
              const unitPrice = getCostFormulaUnitPrice(
                version.ast_json, preVatUnitPrice, vatRate, costFormulaVatMode,
              );
              const shippingFeeTotal = Number(receipt.shipping_fee || 0);
              const shippingFeeAllocated = allocatedShipping[idx] ?? 0;
              const historyUnitPrice = receivedUnitPrice ?? 0;
              const unitCost =
                historyUnitPrice + (receiptQty > 0 ? shippingFeeAllocated / receiptQty : 0);

              evaluatedCost = evaluateVersionForItem({
                version,
                scope: 'PRODUCT_OUTSOURCING',
                itemCode: product.sku || `SP#${item.product_id}`,
                vars: {
                  unit_price: unitPrice,
                  receipt_qty: receiptQty,
                  stock_before: stockBefore,
                  current_cost: currentCost,
                  shipping_fee_total: shippingFeeTotal,
                  shipping_fee_allocated: shippingFeeAllocated,
                  vat_rate: vatRate,
                  conversion_factor: 1,
                  bom_cost: bomCost,
                  routing_cost: routingCost,
                  logistics_cost: logisticsCost,
                  btp_cost: btpCost,
                },
                rawStockBefore,
                unitCost,
                vatMode: costFormulaVatMode,
                preVatUnitPrice,
              });
            }
          }
        }

        // FG-COST: thành phẩm mua bằng PO thường (MATERIAL) tính giá vốn như nguyên liệu (scope MATERIAL_PURCHASE).
        // Không có công thức bật hoặc không có đơn giá -> giữ nguyên giá vốn hiện tại. PO gia công đã xử lý ở trên.
        if (
          this.costFormulasService &&
          !evaluatedCost &&
          sourcePoType === POType.MATERIAL &&
          receiptPrice != null
        ) {
          product = product ?? (await productRepo.findOne({ where: { id: item.product_id } }));
          if (product) {
            const categoryId = await this.costFormulasService.resolveCategoryIdForItem(product, manager);
            const version = await this.costFormulasService.resolveEffectiveVersion(
              'MATERIAL_PURCHASE',
              categoryId,
              formulaAtTime,
              manager,
            );
            if (version) {
              const { rawStockBefore, stockBefore } = await computeGoodStockBefore(
                stockRepo,
                'PRODUCT',
                item.product_id,
              );
              const preVatUnitPrice = Number(receiptPrice || 0);
              const receiptQty = Number(item.quantity || 0);
              const currentCost = Number(product.cost_price || 0);
              const vatRate = receiptVat;
              const unitPrice = getCostFormulaUnitPrice(
                version.ast_json, preVatUnitPrice, vatRate, costFormulaVatMode,
              );
              const shippingFeeTotal = Number(receipt.shipping_fee || 0);
              const shippingFeeAllocated = allocatedShipping[idx] ?? 0;
              const unitCost =
                (receivedUnitPrice ?? 0) + (receiptQty > 0 ? shippingFeeAllocated / receiptQty : 0);
              evaluatedCost = evaluateVersionForItem({
                version,
                scope: 'MATERIAL_PURCHASE',
                itemCode: product.sku || `SP#${item.product_id}`,
                vars: {
                  unit_price: unitPrice,
                  receipt_qty: receiptQty,
                  stock_before: stockBefore,
                  current_cost: currentCost,
                  shipping_fee_total: shippingFeeTotal,
                  shipping_fee_allocated: shippingFeeAllocated,
                  vat_rate: vatRate,
                  conversion_factor: 1,
                  preferred_supplier_price: 0,
                },
                rawStockBefore,
                unitCost,
                vatMode: costFormulaVatMode,
                preVatUnitPrice,
              });
            }
          }
        }

        const history = await this.adjustStock(
          'IMPORT',
          'PRODUCT',
          item.product_id,
          item.quantity,
          receipt.code,
          `Nhập kho từ PO ${receipt.po_id ? '#' + receipt.po_id : ''}`,
          targetWarehouse,
          updated_by,
          manager,
        );
        if (evaluatedCost) {
          await productRepo.update(item.product_id, { cost_price: evaluatedCost.costAfter });
          await recordCostOnStockHistory(historyRepo, history, evaluatedCost);
        }

        // [MỚI] Tự động trừ Tồn kho NPL của NCC dựa trên Định mức (BOM)
        if (supplierId && sourcePoType === POType.OUTSOURCING) {
          const prodForBom = product ?? (await productRepo.findOne({ where: { id: item.product_id } }));
          if (prodForBom) {
            const boms = await this.getReceiptMaterialBom(
              receipt, item, poItem, linkedPo, supplierId, prodForBom.sku, lockedProductionOrders, manager,
            );
            const vendorSupplied = await this.findVendorSuppliedMaterialIds(
              receipt, item, poItem, linkedPo, lockedProductionOrders, manager,
            );
            for (const bom of boms || []) {
              const materialId = Number(bom.material_id);
              // NPL do NCC tự cấp (VENDOR_SUPPLIED) không nằm trong tồn NPL công ty gửi NCC.
              if (vendorSupplied.has(materialId)) continue;
              const qtyConsumed = Math.round(productionMaterialQuantity(item.quantity, bom) * 1000) / 1000;
              if (materialId > 0 && qtyConsumed > 0) {
                supplierConsumption.push({
                  materialId,
                  quantity: qtyConsumed,
                  note: `Khấu trừ NPL sản xuất ${prodForBom.sku} (SL: ${item.quantity})`,
                });
              }
            }
          }
        }
      }

      if (item.product_id) {
        item.receipt_cost_snapshot = {
          unit_price: receivedUnitPrice,
          shipping_fee: allocatedShipping[idx] ?? 0,
        };
      }
      // Calculate Debt: Find PO Price & snapshot giá trả hàng
      if (receipt.po_id && item.po_item_id && poItem) {
        item.return_snapshot = {
          unit_price: Number(poItem.unit_price),
          vat_rate: lineVatRate,
          product_id: item.product_id || null,
        };
        const lineSubtotal = Number(item.quantity) * item.return_snapshot.unit_price;
        totalValue += lineSubtotal;
        if (isPooledPo) {
          const groupKey = childPo?.id != null ? `child:${childPo.id}` : `fallback:${lineVatRate}`;
          const groupVatBasis = pickPurchaseVatBasis(
            [childPo?.vat_basis, receipt.vat_basis, receipt.purchase_order?.vat_basis],
            'POST_VAT',
          );
          const existing = pooledDebtGroups.get(groupKey);
          if (existing) {
            existing.preVatAmount += lineSubtotal;
          } else {
            pooledDebtGroups.set(groupKey, {
              childPoId: childPo?.id ?? null,
              preVatAmount: lineSubtotal,
              vatRate: lineVatRate,
              vatBasis: groupVatBasis,
            });
          }
        }
      }
      if ((item.product_id || (receipt.po_id && item.po_item_id && poItem)) && typeof receiptItemRepo?.save === 'function') {
        await receiptItemRepo.save(item);
      }
    }

    if (supplierId && supplierConsumption.length > 0) {
      // Khoá SupplierStock sau tồn kho nội bộ, theo material_id tăng dần cho cả phiếu.
      supplierConsumption.sort((a, b) => a.materialId - b.materialId);
      for (const { materialId, quantity, note } of supplierConsumption) {
        await this.adjustSupplierStock(
          supplierId,
          materialId,
          -quantity,
          SupplierTransactionType.CONSUME_NPL,
          receipt.code,
          note,
          manager,
          updated_by,
        );
      }
    }

    // 2. Update Supplier Debt (không cộng phí vận chuyển của phiếu nhập kho vào tổng PO và công nợ NCC)
    let vatBasis: PurchaseVatBasis | null = pickPurchaseVatBasis(
      [receipt.vat_basis, receipt.purchase_order?.vat_basis],
      'POST_VAT',
    );
    let totalAmount: number;
    let settledPerChild = false;
    if (isPooledPo && pooledDebtGroups.size > 0) {
      totalAmount = 0;
      const groupBases = new Set<PurchaseVatBasis>();
      const settledByChild = new Map<number, number>();
      let allHaveChildInfo = true;
      for (const group of pooledDebtGroups.values()) {
        groupBases.add(group.vatBasis);
        const groupCalc = calculatePurchaseAmountByVatBasis({
          preVatGoodsAmount: group.preVatAmount,
          vatRate: group.vatRate,
          vatBasis: group.vatBasis,
        }).totalAmount;
        const childInfo = group.childPoId != null ? childRoundingInfo.get(group.childPoId) : undefined;
        if (childInfo) {
          const settlesChild =
            Math.abs(groupCalc - childInfo.remainingPayable) <= childInfo.tolerance &&
            (childInfo.fullyReceived || groupCalc > childInfo.remainingPayable);
          const groupAmount = settlesChild ? childInfo.remainingPayable : groupCalc;
          totalAmount += groupAmount;
          settledByChild.set(group.childPoId!, (settledByChild.get(group.childPoId!) ?? 0) + groupAmount);
        } else {
          allHaveChildInfo = false;
          totalAmount += groupCalc;
        }
      }
      settledPerChild = allHaveChildInfo;
      if (settledPerChild) {
        for (const item of sortedItems) {
          const childId = item.po_item_id != null ? childPoByItemId.get(item.po_item_id)?.id : undefined;
          if (childId == null || !item.return_snapshot || !settledByChild.has(childId)) continue;
          item.return_snapshot = { ...item.return_snapshot, child_payable_amount: settledByChild.get(childId)! };
          settledByChild.delete(childId);
          if (typeof receiptItemRepo?.save === 'function') await receiptItemRepo.save(item);
        }
      }
      vatBasis = groupBases.size === 1 ? groupBases.values().next().value! : null;
    } else {
      const vatRate = Number(receipt.purchase_order?.vat_rate || 0);
      totalAmount = calculatePurchaseAmountByVatBasis({
        preVatGoodsAmount: totalValue,
        vatRate,
        vatBasis,
      }).totalAmount;
    }
    // Bám tổng PO chỉ để khử lệch làm tròn (tối đa 1 đồng mỗi phiếu). Lệch lớn hơn có lý do khác
    // (nhập bù sau khi trả hàng, phí hoặc chiết khấu của PO) nên giữ giá trị hàng của chính phiếu.
    const settlesRounding = !settledPerChild
      && remainingPayable != null
      && Math.abs(totalAmount - remainingPayable) <= roundingTolerance
      && (fullyReceived || totalAmount > remainingPayable);
    const totalDebt = settlesRounding ? remainingPayable! : totalAmount;

    if (receipt.purchase_order && receipt.purchase_order.supplier_id && totalDebt > 0) {
      const supplier = await supplierRepo.findOne({
        where: { id: receipt.purchase_order.supplier_id },
        ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });
      if (supplier) {
        supplier.debt = this.round2(Number(supplier.debt || 0) + totalDebt);
        await supplierRepo.save(supplier);
      }
    }

    // 3. Update Receipt Status
    receipt.vat_basis = vatBasis;
    receipt.payable_amount = totalDebt;
    receipt.delivery_date = todayVN();
    receipt.status = GoodsReceiptStatus.COMPLETED;
    await receiptRepo.save(receipt);

    // 4. --- MỚI: Auto-detect Partial / Full Delivery → Update PO Status ---
    if (receipt.po_id && receipt.purchase_order) {
      await this.updatePODeliveryStatus(receipt.po_id, manager);
    }

    // 5. Tính lại trạng thái ProductionOrder liên kết trong cùng transaction (33-09)
    if (manager) {
      const affectedOrderIds = sortUniqueNumericIds([
        ...Array.from(lockedProductionOrders.keys()),
        receipt.production_order_id,
        ...(receipt.items || []).map((it) => it.production_order_id),
      ]);
      for (const orderId of affectedOrderIds) {
        await recalculateProductionOrderStatus(orderId, manager);
      }
    }

    return { message: 'Đã nhập kho thành công', receipt };
  }

  /**
   * GOLIVE-FIX6-REVIEW: NPL mà NCC tự cấp (supply_method = VENDOR_SUPPLIED trên mọi dòng nhu cầu NPL của KHSX
   * liên quan) — không khấu trừ khỏi tồn NPL công ty gửi tại NCC. Không có dòng nhu cầu: coi là công ty cấp.
   */
  private async findVendorSuppliedMaterialIds(
    receipt: GoodsReceipt,
    item: GoodsReceiptItem,
    poItem: PurchaseOrderItem | null,
    po: PurchaseOrder | null,
    lockedOrders: Map<number, ReceiptProductionOrder>,
    manager?: EntityManager,
  ): Promise<Set<number>> {
    const vendorSupplied = new Set<number>();
    if (!manager || typeof manager.getRepository !== 'function') return vendorSupplied;
    const orderId = item.production_order_id ?? receipt.production_order_id;
    const order = orderId == null ? undefined : lockedOrders.get(orderId);
    let pfoIds = sortUniqueNumericIds([order?.pfo_id ?? poItem?.pfo_id ?? receipt.pfo_id ?? po?.pfo_id]);
    if (!pfoIds.length && po?.type === POType.POOLED) {
      const children = await manager.getRepository(PurchaseOrder).find({
        where: { parent_po_id: po.id, type: POType.OUTSOURCING, status: Not(POStatus.CANCELLED) },
      });
      pfoIds = sortUniqueNumericIds((children || []).map((child) => child.pfo_id));
    }
    if (!pfoIds.length) return vendorSupplied;

    let reqRepo: Repository<any> | null = null;
    try {
      reqRepo = manager.getRepository<any>('PfoMaterialRequirement');
    } catch {
      return vendorSupplied; // test cô lập không có metadata PfoMaterialRequirement
    }
    if (typeof reqRepo?.find !== 'function') return vendorSupplied;
    const requirements: Array<{ material_id: number | null; supply_method: string }> =
      (await reqRepo.find({ where: { pfo_id: In(pfoIds) } })) || [];
    const allVendor = new Map<number, boolean>();
    for (const requirement of requirements) {
      if (requirement.material_id == null) continue;
      const materialId = Number(requirement.material_id);
      const isVendor = requirement.supply_method === 'VENDOR_SUPPLIED'; // SupplyMethod.VENDOR_SUPPLIED (planning), tránh import entity khác gói
      allVendor.set(materialId, (allVendor.get(materialId) ?? true) && isVendor);
    }
    for (const [materialId, isVendor] of allVendor) {
      if (isVendor) vendorSupplied.add(materialId);
    }
    return vendorSupplied;
  }

  private async getReceiptMaterialBom(
    receipt: GoodsReceipt,
    item: GoodsReceiptItem,
    poItem: PurchaseOrderItem | null,
    po: PurchaseOrder | null,
    supplierId: number,
    sku: string,
    lockedOrders: Map<number, ReceiptProductionOrder>,
    manager?: EntityManager,
  ) {
    const orderId = item.production_order_id ?? receipt.production_order_id;
    const explicitOrder = orderId == null ? undefined : lockedOrders.get(orderId);
    if (explicitOrder && Number(explicitOrder.product_id) !== Number(item.product_id)) {
      throw new BadRequestException(`Sản phẩm trên dòng nhập không khớp lệnh sản xuất #${orderId}`);
    }
    if (explicitOrder?.bom_snapshot != null) return explicitOrder.bom_snapshot;

    let candidates: ReceiptProductionOrder[] = [];
    if (orderId == null && manager) {
      const pfoId = poItem?.pfo_id ?? receipt.pfo_id ?? po?.pfo_id;
      let pfoIds = sortUniqueNumericIds([pfoId]);
      if (!pfoIds.length && po?.type === POType.POOLED) {
        const children = await manager.getRepository(PurchaseOrder).find({
          where: { parent_po_id: po.id, type: POType.OUTSOURCING, status: Not(POStatus.CANCELLED) },
          relations: ['items'],
        });
        pfoIds = sortUniqueNumericIds(children
          .filter((child) => child.items?.some((line) => Number(line.product_id) === Number(item.product_id)) ||
            child.semi_finished_products?.some((line) => Number(line.product_id) === Number(item.product_id)))
          .map((child) => child.pfo_id));
      }
      if (pfoIds.length) {
        candidates = await manager.getRepository<ReceiptProductionOrder>('ProductionOrder').find({
          where: {
            pfo_id: In(pfoIds),
            product_id: item.product_id,
            assigned_supplier_id: supplierId,
            status: Not('CANCELLED'),
          },
        });
      }
    }

    const snapshots = candidates.map((order) => order.bom_snapshot);
    if (snapshots.some((bom) => bom != null)) {
      // Phiếu gộp dùng được cùng định mức. Khi định mức khác nhau cần gắn lệnh cho từng dòng nhập.
      const bomKey = (bom: Array<{ material_id: number; quantity: number; waste_percent?: number }>) =>
        bom.filter((line) => line.material_id != null)
          .map((line) => `${line.material_id}:${productionMaterialQuantity(1, line)}`).sort().join('|');
      const currentBom = snapshots.some((bom) => bom == null) ? await this.productsService.getProductBOM(sku) : [];
      const effectiveBoms = snapshots.map((bom) => bom ?? currentBom);
      if (new Set(effectiveBoms.map(bomKey)).size > 1) {
        throw new BadRequestException(`Có nhiều lệnh sản xuất với BOM khác nhau cho ${sku}. Vui lòng gắn lệnh cho dòng nhập.`);
      }
      return effectiveBoms[0];
    }
    // Phiếu không gắn lệnh hoặc lệnh cũ chưa có snapshot tiếp tục dùng BOM hiện hành.
    return this.productsService.getProductBOM(sku);
  }

  // --- MỚI: Kiểm tra và cập nhật PO delivery status (đã trừ hàng trả NCC) ---
  async updatePODeliveryStatus(poId: number, manager?: EntityManager) {
    try {
      const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
      const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
      const returnItemRepo = manager
        ? manager.getRepository(PurchaseReturnItem)
        : this.purchaseReturnItemRepo;
      const po = await poRepo.findOne({
        where: { id: poId },
        relations: ['items', 'child_pos', 'child_pos.items'],
      });
      if (!po) return;

      if (po.type === POType.POOLED || po.parent_po_id) {
        const pooledId = po.type === POType.POOLED ? po.id : po.parent_po_id!;
        const pooledPo = po.type === POType.POOLED
          ? po
          : await poRepo.findOne({
              where: { id: pooledId },
              relations: ['items', 'child_pos', 'child_pos.items'],
            });
        if (pooledPo && pooledPo.type === POType.POOLED) {
          await this.updatePooledDeliveryStatus(pooledPo, poRepo, receiptRepo, returnItemRepo);
          return;
        }
      }

      // PO gia công có cấu hình đầu ra BTP/TP: tiến độ giao tính theo đầu ra (dòng nhập không gắn dòng PO), kể cả khi PO không có dòng hàng.
      const outputLimits = getOutsourcingOutputLimits(po);
      const hasOutputs = outputLimits.size > 0;
      if ((!po.items || po.items.length === 0) && !hasOutputs) return;
      if ([POStatus.COMPLETED, POStatus.CANCELLED].includes(po.status)) return;
      po.items = po.items || [];

      // Lấy tất cả phiếu nhập đã confirmed cho PO này
      const allReceipts = await receiptRepo.find({
        where: { po_id: poId, status: GoodsReceiptStatus.COMPLETED },
        relations: ['items']
      });

      // Tính tổng đã nhận per PO item
      const totalReceived = new Map<number, number>();
      const outputReceived = new Map<number, number>();
      for (const gr of allReceipts) {
        for (const ri of (gr.items || [])) {
          if (hasOutputs && isOutsourcingOutputLine(ri, outputLimits)) {
            outputReceived.set(
              Number(ri.product_id),
              (outputReceived.get(Number(ri.product_id)) || 0) + Math.round(Number(ri.quantity) * 100),
            );
          } else if (ri.po_item_id) {
            totalReceived.set(
              ri.po_item_id,
              (totalReceived.get(ri.po_item_id) || 0) + Number(ri.quantity)
            );
          }
        }
      }

      // Trừ phần đã xác nhận xuất trả NCC (STOCK_CONFIRMED / COMPLETED)
      const totalReturned = new Map<number, number>();
      const poItemIds = po.items.map((item) => item.id).filter(Boolean);
      if (returnItemRepo && poItemIds.length > 0) {
        const returnItems = await returnItemRepo.find({
          where: { po_item_id: In(poItemIds) },
          relations: ['purchase_return'],
        });
        for (const retItem of returnItems) {
          const parent = retItem.purchase_return;
          if (
            retItem.po_item_id &&
            parent &&
            parent.return_type === 'VENDOR_RETURN' &&
            ['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status)
          ) {
            totalReturned.set(
              retItem.po_item_id,
              (totalReturned.get(retItem.po_item_id) || 0) + Number(retItem.quantity || 0),
            );
          }
        }
      }

      // So sánh net_received = total_received - total_returned vs PO items
      let allDelivered = true;
      let anyDelivered = false;

      if (hasOutputs) {
        // Trừ phần đã xác nhận xuất trả NCC của đầu ra gia công (child_po_id = PO này, không gắn dòng PO)
        const outputReturned = new Map<number, number>();
        if (returnItemRepo) {
          const outputReturns = (await returnItemRepo.find({
            where: {
              child_po_id: poId,
              po_item_id: IsNull(),
              material_id: IsNull(),
              product_id: In(Array.from(outputLimits.keys())),
            },
            relations: ['purchase_return'],
          })) || [];
          for (const retItem of outputReturns) {
            const parent = retItem.purchase_return;
            if (
              retItem.po_item_id || retItem.material_id || !retItem.product_id || !outputLimits.has(Number(retItem.product_id)) ||
              !parent || parent.return_type !== 'VENDOR_RETURN' || !['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status)
            ) continue;
            outputReturned.set(
              Number(retItem.product_id),
              (outputReturned.get(Number(retItem.product_id)) || 0) + Math.round(Number(retItem.quantity || 0) * 100),
            );
          }
        }
        for (const [productId, limitUnits] of outputLimits) {
          const netUnits = Math.max(0, (outputReceived.get(productId) || 0) - (outputReturned.get(productId) || 0));
          if (netUnits > 0) anyDelivered = true;
          if (netUnits < limitUnits) allDelivered = false;
        }
      } else {
        for (const poItem of po.items) {
          const received = totalReceived.get(poItem.id) || 0;
          const returned = totalReturned.get(poItem.id) || 0;
          const netReceived = Math.max(0, received - returned);
          const netUnits = Math.round(netReceived * 1000);
          const orderedUnits = Math.round(Number(poItem.quantity) * 1000);
          if (netUnits > 0) anyDelivered = true;
          if (netUnits < orderedUnits) allDelivered = false;
        }
      }

      // Update PO status
      if (allDelivered) {
        po.status = POStatus.DELIVERED;
      } else if (anyDelivered) {
        po.status = POStatus.PARTIAL_DELIVERED;
      } else if ([POStatus.DELIVERED, POStatus.PARTIAL_DELIVERED].includes(po.status)) {
        po.status = POStatus.ORDERED;
      }
      // Nếu chưa giao gì và chưa ở trạng thái giao hàng thì giữ nguyên status

      await poRepo.save(po);
    } catch (e) {
      console.error('Auto-update PO delivery status failed:', e);
      if (manager) throw e;
    }
  }

  private async updatePooledDeliveryStatus(
    pooledPo: PurchaseOrder,
    poRepo: Repository<PurchaseOrder>,
    receiptRepo: Repository<GoodsReceipt>,
    returnItemRepo?: Repository<PurchaseReturnItem>,
  ) {
    let children = Array.isArray(pooledPo.child_pos) && pooledPo.child_pos.length > 0
      ? pooledPo.child_pos
      : typeof poRepo.find === 'function'
        ? (await poRepo.find({ where: { parent_po_id: pooledPo.id }, relations: ['items'] })) || []
        : [];
    const activeChildren = children.filter((c) => c.status !== POStatus.CANCELLED);
    if (activeChildren.length === 0) return;

    const childById = new Map(activeChildren.map((c) => [c.id, c]));
    const scopePoIds = Array.from(new Set([pooledPo.id, ...activeChildren.map((c) => c.id)]));
    const allReceipts = (await receiptRepo.find({
      where: {
        po_id: scopePoIds.length > 1 ? In(scopePoIds) : pooledPo.id,
        status: GoodsReceiptStatus.COMPLETED,
      },
      relations: ['items'],
    })) || [];

    const totalReceived = new Map<number, number>();
    const outputReceivedByChild = new Map<number, Map<number, number>>();
    for (const gr of allReceipts) {
      const childOwner = gr.po_id !== pooledPo.id ? childById.get(gr.po_id) : undefined;
      const childOutputLimits = childOwner ? getOutsourcingOutputLimits(childOwner) : new Map<number, number>();
      for (const ri of gr.items || []) {
        if (childOwner && childOutputLimits.size > 0 && isOutsourcingOutputLine(ri, childOutputLimits)) {
          let map = outputReceivedByChild.get(childOwner.id);
          if (!map) {
            map = new Map<number, number>();
            outputReceivedByChild.set(childOwner.id, map);
          }
          map.set(
            Number(ri.product_id),
            (map.get(Number(ri.product_id)) || 0) + Math.round(Number(ri.quantity) * 100),
          );
        } else if (ri.po_item_id) {
          totalReceived.set(
            ri.po_item_id,
            (totalReceived.get(ri.po_item_id) || 0) + Number(ri.quantity),
          );
        }
      }
    }

    const allPoItemIds = activeChildren.flatMap((c) => (c.items || []).map((it) => it.id)).filter(Boolean);
    const totalReturned = new Map<number, number>();
    if (returnItemRepo && allPoItemIds.length > 0) {
      const returnItems = (await returnItemRepo.find({
        where: { po_item_id: In(allPoItemIds) },
        relations: ['purchase_return'],
      })) || [];
      for (const retItem of returnItems) {
        const parent = retItem.purchase_return;
        if (
          retItem.po_item_id &&
          parent &&
          parent.return_type === 'VENDOR_RETURN' &&
          ['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status)
        ) {
          totalReturned.set(
            retItem.po_item_id,
            (totalReturned.get(retItem.po_item_id) || 0) + Number(retItem.quantity || 0),
          );
        }
      }
    }

    let poolAllDelivered = true;
    let poolAnyDelivered = false;
    let hasAnyTrackableLine = false;

    for (const child of activeChildren) {
      child.items = child.items || [];
      const outputLimits = getOutsourcingOutputLimits(child);
      const childOutputReceived = outputReceivedByChild.get(child.id);
      const useOutputs = outputLimits.size > 0;
      if (child.items.length === 0 && !useOutputs) continue;

      hasAnyTrackableLine = true;
      let childAllDelivered = true;
      let childAnyDelivered = false;

      if (useOutputs) {
        const outputReturned = new Map<number, number>();
        if (returnItemRepo) {
          const outputReturns = (await returnItemRepo.find({
            where: {
              child_po_id: child.id,
              po_item_id: IsNull(),
              material_id: IsNull(),
              product_id: In(Array.from(outputLimits.keys())),
            },
            relations: ['purchase_return'],
          })) || [];
          for (const retItem of outputReturns) {
            const parent = retItem.purchase_return;
            if (
              retItem.po_item_id || retItem.material_id || !retItem.product_id || !outputLimits.has(Number(retItem.product_id)) ||
              !parent || parent.return_type !== 'VENDOR_RETURN' || !['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status)
            ) continue;
            outputReturned.set(
              Number(retItem.product_id),
              (outputReturned.get(Number(retItem.product_id)) || 0) + Math.round(Number(retItem.quantity || 0) * 100),
            );
          }
        }
        for (const [productId, limitUnits] of outputLimits) {
          const netUnits = Math.max(0, (childOutputReceived?.get(productId) || 0) - (outputReturned.get(productId) || 0));
          if (netUnits > 0) childAnyDelivered = true;
          if (netUnits < limitUnits) childAllDelivered = false;
        }
      } else {
        for (const poItem of child.items) {
          const received = totalReceived.get(poItem.id) || 0;
          const returned = totalReturned.get(poItem.id) || 0;
          const netReceived = Math.max(0, received - returned);
          const netUnits = Math.round(netReceived * 1000);
          const orderedUnits = Math.round(Number(poItem.quantity) * 1000);
          if (netUnits > 0) childAnyDelivered = true;
          if (netUnits < orderedUnits) childAllDelivered = false;
        }
      }

      if (childAnyDelivered) poolAnyDelivered = true;
      if (!childAllDelivered) poolAllDelivered = false;

      if (![POStatus.COMPLETED, POStatus.CANCELLED].includes(child.status)) {
        if (childAllDelivered) {
          child.status = POStatus.DELIVERED;
        } else if (childAnyDelivered) {
          child.status = POStatus.PARTIAL_DELIVERED;
        } else if ([POStatus.DELIVERED, POStatus.PARTIAL_DELIVERED].includes(child.status)) {
          child.status = POStatus.ORDERED;
        }
        await poRepo.save(child);
      }
    }

    if (hasAnyTrackableLine && ![POStatus.COMPLETED, POStatus.CANCELLED].includes(pooledPo.status)) {
      if (poolAllDelivered) {
        pooledPo.status = POStatus.DELIVERED;
      } else if (poolAnyDelivered) {
        pooledPo.status = POStatus.PARTIAL_DELIVERED;
      } else if ([POStatus.DELIVERED, POStatus.PARTIAL_DELIVERED].includes(pooledPo.status)) {
        pooledPo.status = POStatus.ORDERED;
      }
      await poRepo.save(pooledPo);
    }
  }

  // --- SALES DELIVERY CONFIRMATION FLOW ---

  async getPendingDeliveries(paging?: PendingPageQuery) {
    const pendingWhere = this.pendingDeliveryWhere();
    if (!paging) {
      return this.deliveryRepo.find({
        where: pendingWhere,
        relations: PENDING_DELIVERY_RELATIONS,
        order: { created_at: 'DESC' }
      });
    }

    const base = this.deliveryRepo
      .createQueryBuilder('delivery')
      .where('delivery.status = :pendingStatus', { pendingStatus: pendingWhere.status });

    const q = paging.q ?? '';
    if (q.trim()) {
      const like = `%${escapeSqlLike(q.trim())}%`;
      // Chỉ lọc trên các cột không mã hoá (không đụng email/phone/tax_code/legal_name).
      base
        .leftJoin('delivery.sales_order', 'so')
        .leftJoin('so.customer', 'customer')
        .andWhere(
          "(LOWER(delivery.code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(so.order_code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(so.customer_name) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(customer.name) LIKE LOWER(:pq) ESCAPE '\\')",
          { pq: like },
        );
    }

    const total = await base.clone().getCount();
    const idRows = await base
      .clone()
      .select('delivery.id', 'id')
      .orderBy('delivery.created_at', 'DESC')
      .addOrderBy('delivery.id', 'DESC')
      .offset((paging.page - 1) * paging.limit)
      .limit(paging.limit)
      .getRawMany<{ id: number | string }>();

    const ids = idRows.map(r => Number(r.id));
    if (!ids.length) return { items: [], total };

    const items = await this.deliveryRepo.find({
      where: { ...pendingWhere, id: In(ids) },
      relations: PENDING_DELIVERY_RELATIONS,
      order: { created_at: 'DESC', id: 'DESC' },
    });
    return { items, total };
  }

  async getCompletedDeliveries(limited = false) {
    const options = {
      where: { status: In(EXPORTED_DELIVERY_STATUSES) },
      relations: ['sales_order', 'sales_order.customer', 'items'],
    };
    if (!limited) return this.deliveryRepo.find({ ...options, order: { created_at: 'DESC' } });

    const rows = await this.deliveryRepo.find({
      ...options,
      order: { delivery_date: 'DESC', id: 'DESC' },
      take: ISSUE_LIST_LIMIT + 1,
    });
    return limitedIssues(rows);
  }

  async confirmStockExport(deliveryId: number, warehouseCode: string = 'KHO_TP', updated_by: string = 'System', options: { isFreeReplacement?: boolean } = {}) {
    return this.deliveryRepo.manager.transaction(async manager => {
      const deliveries = manager.getRepository(SalesDelivery);
      const orders = manager.getRepository<any>('SalesOrder');
      const products = manager.getRepository(Product);
      const entry = await deliveries.findOne({ where: { id: deliveryId } });
      if (!entry) throw new BadRequestException('Phiếu xuất không tồn tại');

      const businessDate = todayVN();
      const accounting = await this.financeService.resolveAccountingDate?.(businessDate, manager);
      // Serialize exports for the same order, then lock the delivery before reading its items.
      const order = await lockFinanceRow(orders, { id: entry.order_id });
      if (!order) throw new BadRequestException('Đơn hàng không tồn tại');
      if (order.status === SalesOrderStatus.CANCELLED) {
        if (await isSystemFlagEnabled(this.systemService, 'SALES_CANCEL_REQUIRE_REVERSAL', true)) {
          throw new BadRequestException('Đơn bán đã hủy');
        }
        throw new BadRequestException('Không thể xác nhận xuất kho: đơn hàng đã bị hủy (CANCELLED)');
      }
      if (order.status === SalesOrderStatus.COMPLETED) {
        throw new BadRequestException('Không thể xác nhận xuất kho: đơn hàng đã hoàn thành (COMPLETED)');
      }

      const lockedDelivery = await deliveries.findOne({
        where: { id: deliveryId },
        lock: { mode: 'pessimistic_write' },
      });
      if (lockedDelivery?.status !== 'PENDING_EXPORT') {
        throw new BadRequestException('Phiếu đã xử lý hoặc không ở trạng thái chờ xuất');
      }

      const delivery = await deliveries.findOneOrFail({
        where: { id: deliveryId },
        relations: ['items', 'sales_order'],
      });
      // T2: Xác thực kho đang hoạt động và cho phép PRODUCT trong cùng transaction trước khi xuất tồn
      const requestedWarehouse = warehouseCode === undefined ? 'KHO_TP' : warehouseCode;
      const effectiveWarehouse = typeof requestedWarehouse === 'string' ? requestedWarehouse.trim() : '';
      await this.assertWarehouseInTx(effectiveWarehouse, 'PRODUCT', manager);

      const itemsRepo = manager.getRepository(SalesOrderItem);
      const orderItems = await itemsRepo.find({ where: { order_id: order.id }, order: { position: 'ASC', id: 'ASC' } });
      const priorExports = await deliveries.find({
        where: { order_id: order.id, status: In(EXPORTED_DELIVERY_STATUSES), id: Not(deliveryId) },
        relations: ['items'],
      });
      const openByLine = await this.getOpenDeliveryQuantities(manager, order.id, orderItems, priorExports);

      // Hàng đổi có tính tiền phải lập đơn mới: đơn đã có trả hàng thì phần xuất vượt số đặt cần cờ bảo hành miễn phí.
      const returned = await loadReturnedQuantities(manager, order.id);
      if (returned) {
        const otherDeliveries = await deliveries.find({
          where: { order_id: order.id, id: Not(deliveryId) },
          relations: ['items'],
        });
        const excess = computeReplacementExcess(orderItems, otherDeliveries, delivery.items || []);
        if (excess.length > 0) {
          const authorized = isFreeReplacementFlag(options?.isFreeReplacement)
            || hasFreeReplacementNote(delivery.note);
          if (!authorized) throw freeReplacementError();
          assertWithinReturned(excess, returned);
          if (!hasFreeReplacementNote(delivery.note)) {
            await deliveries.update(deliveryId, { note: withFreeReplacementNote(delivery.note) });
          }
          await this.systemService?.logAction(
            'SALES_ORDERS', 'FREE_REPLACEMENT_DELIVERY',
            `Xuất bảo hành miễn phí ${delivery.code} (đơn ${order.order_code}): ${describeExcess(excess)}`,
            undefined, updated_by, String(order.id),
            { new: { delivery: delivery.code, excess } }, undefined, undefined, manager,
          );
        }
      }

      // C6: Resolve toàn bộ SKU / thành phần combo trước và khoá Master + InventoryStock theo thứ tự chuẩn
      const resolvedLines: Array<{
        item: any;
        product: Product;
        quantity: number;
        stockItemMeta: Array<{
          id: number;
          quantity: number;
          sku: string;
          isComboComponent: boolean;
          comboRatio: number;
          costPrice: number;
        }>;
      }> = [];
      for (const item of delivery.items || []) {
        if (!item.sku) continue;
        const product = await products.findOne({
          where: { sku: item.sku },
          relations: ['components', 'components.child_product'],
        });
        if (!product) throw new BadRequestException(`Không tìm thấy sản phẩm ${item.sku}`);
        const components = product.components;
        const quantity = Number(item.quantity);
        const stockItemMeta = components?.length
          ? components.flatMap(component => component.child_product
            ? [{
                id: component.child_product.id,
                quantity: quantity * Number(component.quantity),
                sku: component.child_product.sku || item.sku,
                isComboComponent: true,
                comboRatio: Number(component.quantity),
                costPrice: Number(component.child_product.cost_price || 0),
              }]
            : [])
          : [{
              id: product.id,
              quantity,
              sku: product.sku || item.sku,
              isComboComponent: false,
              comboRatio: 1,
              costPrice: Number(product.cost_price || 0),
            }];
        resolvedLines.push({ item, product, quantity, stockItemMeta });
      }

      const allMasterTargets: MasterLockTarget[] = resolvedLines.flatMap((r) =>
        r.stockItemMeta.map((si) => ({ itemType: 'PRODUCT' as const, itemId: Number(si.id) })),
      );
      const allStockTargets: StockLockTarget[] = resolvedLines.flatMap((r) =>
        r.stockItemMeta.map((si) => ({
          warehouseCode: effectiveWarehouse,
          itemType: 'PRODUCT' as const,
          itemId: Number(si.id),
        })),
      );
      if (allMasterTargets.length > 0) {
        await this.lockMastersInOrder(allMasterTargets, manager);
        await lockStocksInOrder(allStockTargets, manager);
      }

      let totalCogs = 0;
      const exportLines: DeliveryExportLineInput[] = [];
      for (const resolved of resolvedLines) {
        const { item, product, quantity, stockItemMeta } = resolved;
        try {
          let approvedQuantity = 0;
          let temporaryReleaseQuantity = 0;
          let remaining = quantity;
          const lineAllocations: Array<{ salesOrderItemId: number | null; soldQuantity: number }> = [];
          let lastMatchingLine: SalesOrderItem | null = null;
          for (const line of orderItems) {
            if (remaining <= 0) break;
            if (line.sku !== item.sku) continue;
            lastMatchingLine = line;
            const open = openByLine.get(line) ?? 0;
            const shipped = Math.min(open, remaining);
            openByLine.set(line, open - shipped);
            remaining -= shipped;
            if (shipped > 0 && line.id !== undefined) {
              lineAllocations.push({ salesOrderItemId: line.id, soldQuantity: shipped });
            }
            const booked = Number(line.booked_quantity || 0);
            if (line.booking_status === BookingStatus.CONFIRMED) {
              const released = Math.min(shipped, booked);
              if (released <= 0) continue;
              const bookedQuantity = booked - released;
              await itemsRepo.update(line.id, { booked_quantity: bookedQuantity });
              line.booked_quantity = bookedQuantity;
              approvedQuantity += released;
            } else if (line.booking_status === BookingStatus.TEMPORARY) {
              const openAfter = open - shipped;
              const excess = Math.max(0, booked - openAfter);
              if (excess <= 0) continue;
              const bookedQuantity = booked - excess;
              await itemsRepo.update(line.id, {
                booked_quantity: bookedQuantity,
                ...(bookedQuantity === 0 ? { booking_status: BookingStatus.NONE, booking_expires_at: null } : {}),
              });
              line.booked_quantity = bookedQuantity;
              if (bookedQuantity === 0) {
                line.booking_status = BookingStatus.NONE;
                line.booking_expires_at = null as any;
              }
              temporaryReleaseQuantity += excess;
            }
          }
          if (remaining > 0) {
            if (lastMatchingLine && lastMatchingLine.id !== undefined) {
              const existingLast = lineAllocations.find(a => a.salesOrderItemId === lastMatchingLine!.id);
              if (existingLast) {
                existingLast.soldQuantity += remaining;
              } else {
                lineAllocations.push({ salesOrderItemId: lastMatchingLine.id, soldQuantity: remaining });
              }
            } else {
              lineAllocations.push({ salesOrderItemId: null, soldQuantity: remaining });
            }
          }
          const recordedComponents: ExportComponentSnapshotInput[] = [];
          for (const stockItem of stockItemMeta) {
            const history = await this.adjustStock(
              'EXPORT', 'PRODUCT', stockItem.id, stockItem.quantity, delivery.code,
              `Xuất ${item.sku} (Đơn ${order.order_code})`, effectiveWarehouse, updated_by, manager,
            );
            const totalBookingRelease = approvedQuantity + temporaryReleaseQuantity;
            if (totalBookingRelease > 0) {
              const qb = products.createQueryBuilder().update();
              if (temporaryReleaseQuantity === 0) {
                qb.set({
                  booking_stock: () => 'GREATEST(0, COALESCE(booking_stock, 0) - :approvedQuantity)',
                  approved_booking_stock: () => 'GREATEST(0, COALESCE(approved_booking_stock, 0) - :approvedQuantity)',
                })
                  .where('id = :id', { id: stockItem.id })
                  .setParameter('approvedQuantity', approvedQuantity * stockItem.comboRatio);
              } else {
                const setFields: Record<string, any> = {
                  booking_stock: () => 'GREATEST(0, COALESCE(booking_stock, 0) - :bookingRelease)',
                };
                if (approvedQuantity > 0) {
                  setFields.approved_booking_stock = () => 'GREATEST(0, COALESCE(approved_booking_stock, 0) - :approvedQuantity)';
                }
                qb.set(setFields)
                  .where('id = :id', { id: stockItem.id })
                  .setParameter('bookingRelease', totalBookingRelease * stockItem.comboRatio);
                if (approvedQuantity > 0) {
                  qb.setParameter('approvedQuantity', approvedQuantity * stockItem.comboRatio);
                }
              }
              await qb.execute();
            }

            recordedComponents.push({
              componentProductId: stockItem.id,
              componentSku: stockItem.sku,
              isComboComponent: stockItem.isComboComponent,
              comboRatio: stockItem.comboRatio,
              componentQuantity: stockItem.quantity,
              componentUnitCostHint: stockItem.costPrice,
              stockHistoryId: history?.id ?? null,
            });
          }
          totalCogs += quantity * Number(product.cost_price || 0);
          exportLines.push({
            deliveryItemId: (item as any).id ?? null,
            sku: item.sku,
            soldQuantity: quantity,
            productId: product.id,
            soldUnitCost: Number(product.cost_price || 0),
            lineAllocations,
            components: recordedComponents,
          });
        } catch (e) {
          if (isDeadlockError(e)) throw e;
          throw new BadRequestException(`Lỗi xuất kho ${item.sku}: ${e.message}`);
        }
      }

      if (this.salesReturnSourceService && exportLines.length > 0) {
        await this.salesReturnSourceService.recordDeliveryExport(manager, {
          orderId: order.id,
          deliveryId: delivery.id,
          deliveryCode: delivery.code,
          warehouseCode: effectiveWarehouse,
          lines: exportLines,
        });
      }

      await deliveries.update(deliveryId, { status: 'SHIPPED' });
      delivery.status = 'SHIPPED';
      if (order.status !== SalesOrderStatus.COMPLETED && order.status !== SalesOrderStatus.CANCELLED) {
        const exported = await deliveries.find({
          where: { order_id: order.id, status: In(EXPORTED_DELIVERY_STATUSES) },
          relations: ['items'],
        });
        const orderedBySku = new Map<string, number>();
        const exportedBySku = new Map<string, number>();
        for (const item of orderItems) {
          orderedBySku.set(item.sku, (orderedBySku.get(item.sku) ?? 0) + Number(item.quantity));
        }
        for (const shipped of exported) {
          for (const item of shipped.items) {
            exportedBySku.set(item.sku, (exportedBySku.get(item.sku) ?? 0) + Number(item.quantity));
          }
        }
        const fullyExported = orderedBySku.size > 0 && [...orderedBySku].every(
          ([sku, quantity]) => (exportedBySku.get(sku) ?? 0) >= quantity,
        );
        const status = fullyExported ? SalesOrderStatus.DELIVERED : SalesOrderStatus.PARTIAL_DELIVERY;
        if (order.status !== status) {
          await orders.save({ id: order.id, status });
          await promoteLeadToCustomer(manager, order.customer_id ?? (delivery.sales_order as any)?.customer?.id);
          (delivery.sales_order as any).status = status;
        }
      }

      if (totalCogs > 0) {
        await this.financeService.createTransaction({
          date: accounting?.date ?? businessDate,
          business_date: businessDate,
          accounting_note: accounting?.adjustedFromDate ? `Điều chỉnh từ kỳ đã khóa ${accounting.adjustedFromPeriod} (${businessDate}) sang kỳ mở ${accounting.date}` : undefined,
          type: 'EXPENSE',
          amount: totalCogs,
          reference_code: delivery.code,
          reference_type: 'GOODS_ISSUE_PRODUCT',
          description: `Giá vốn xuất kho sản phẩm (Phiếu ${delivery.code})`,
          allocations: [{ refCode: order.order_code, amount: totalCogs }],
          partner_name: delivery.sales_order.customer?.name || order.customer_name || 'Khách hàng',
          _autoAdjustClosedPeriod: true,
        }, manager);
      }

      return { message: 'Đã xuất kho thành công', delivery };
    });
  }

  // ==========================================
  // --- GOODS ISSUE (PHIẾU XUẤT KHO NPL) ---
  // ==========================================

  async createGoodsIssue(data: any, req?: any, manager?: EntityManager) {
    if (data?.items && data.items.length > 0) {
      for (const item of data.items) {
        this.parsePositiveQuantity(item?.quantity, 'Số lượng xuất');
      }
    }

    const effectivePfoId = data?.pfo_id ?? data?.plan_id ?? null;
    const productionOrderId = data?.production_order_id ? Number(data.production_order_id) : null;
    const poId = data?.po_id ? Number(data.po_id) : null;
    const rawIdempotencyHdr = req?.headers?.['x-idempotency-key'];
    const idempotencyHdrVal = Array.isArray(rawIdempotencyHdr) ? rawIdempotencyHdr[0] : rawIdempotencyHdr;
    const rawRequestKey =
      extractClientRequestId(data, req) ??
      (data?.idempotency_key != null ? String(data.idempotency_key) : undefined) ??
      (data?.idempotencyKey != null ? String(data.idempotencyKey) : undefined) ??
      (typeof idempotencyHdrVal === 'string' && idempotencyHdrVal.trim() ? idempotencyHdrVal.trim() : undefined);
    const clientRequestId = normalizeClientRequestId(rawRequestKey);
    // Giữ yêu cầu khoá chống lặp cho phiếu gắn lệnh SX/PFO/PO (đã bắt buộc trước go-live).
    const requiresClientRequestId = Boolean(
      effectivePfoId || productionOrderId || poId || data?.type === GoodsIssueType.PRODUCTION,
    );
    if (requiresClientRequestId && !clientRequestId) {
      throw new BadRequestException('Cần client_request_id để lập phiếu xuất kho NPL cho lệnh sản xuất/PFO');
    }

    const normalizedItems = Array.isArray(data?.items)
      ? data.items.map((item: any) => ({
          material_id: item?.material_id ?? null,
          product_id: item?.product_id ?? null,
          quantity: Number(item?.quantity),
          material_category: item?.material_category || null,
          note: item?.note || null,
          supplier_id: item?.supplier_id || null,
        }))
      : [];
    const fingerprint = clientRequestId
      ? canonicalClientRequestFingerprint({
          type: fingerprintText(data?.type) || GoodsIssueType.OUTSOURCING,
          delivery_mode: fingerprintText(data?.delivery_mode) || GoodsIssueDeliveryMode.PER_ORDER,
          po_id: fingerprintId(poId),
          supplier_id: fingerprintId(data?.supplier_id),
          pfo_id: fingerprintId(effectivePfoId),
          production_order_id: fingerprintId(productionOrderId),
          issue_date: fingerprintText(data?.issue_date),
          vehicle: fingerprintText(data?.vehicle),
          note: fingerprintText(data?.note),
          items: normalizedItems.map((item: any) => ({
            material_id: fingerprintId(item.material_id),
            product_id: fingerprintId(item.product_id),
            quantity: item.quantity,
            material_category: fingerprintText(item.material_category),
            note: fingerprintText(item.note),
            supplier_id: fingerprintId(item.supplier_id),
          })),
        })
      : null;

    if (!manager && typeof this.goodsIssueRepo?.manager?.transaction === 'function') {
      return this.goodsIssueRepo.manager.transaction((txManager) =>
        this.createGoodsIssue(data, req, txManager),
      );
    }

    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    if (clientRequestId) {
      if (manager) {
        await acquireClientRequestLock(
          manager,
          GOODS_ISSUE_CREATE_LOCK_NAMESPACE,
          clientRequestId,
          manager.connection?.options?.type,
        );
      }
      const existing = await giRepo.findOne({
        where: { client_request_id: clientRequestId },
        relations: ['items', 'items.material', 'supplier'],
      });
      if (existing && existing.client_request_id === clientRequestId) {
        if (
          existing.client_request_fingerprint &&
          fingerprint &&
          existing.client_request_fingerprint !== fingerprint
        ) {
          throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu xuất kho khác');
        }
        return existing;
      }
    }

    const gi = giRepo.create({
      code: data.code || `PXK-${todayVN().slice(2).replace(/-/g, '')}-${randomCodeSuffix()}`,
      type: data.type || 'OUTSOURCING',
      delivery_mode: data.delivery_mode || 'PER_ORDER',
      po_id: poId,
      supplier_id: data.supplier_id || null,
      pfo_id: effectivePfoId,
      production_order_id: productionOrderId,
      issue_date: data.issue_date || todayVN(),
      vehicle: data.vehicle || null,
      note: data.note || null,
      status: GoodsIssueStatus.DRAFT,
      client_request_id: clientRequestId,
      client_request_fingerprint: fingerprint,
    });
    const saved = await giRepo.save(gi);

    if (data.items && data.items.length > 0) {
      for (const item of data.items) {
        const giItem = giItemRepo.create({
          issue_id: saved.id,
          material_id: item.material_id,
          quantity: Number(item.quantity),
          material_category: item.material_category || null,
          note: item.note || null,
          supplier_id: item.supplier_id || null,
        });
        await giItemRepo.save(giItem);
      }
    }

    return giRepo.findOne({ where: { id: saved.id }, relations: ['items', 'items.material', 'supplier'] });
  }

  private async validateGoodsIssueParents(
    pfoId?: number | null,
    poId?: number | null,
    manager?: EntityManager,
  ) {
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const pfoMgr = manager || this.goodsIssueRepo.manager;

    let po: PurchaseOrder | null = null;
    if (poId) {
      po = await poRepo.findOne({ where: { id: poId } });
      if (!po) throw new BadRequestException('PO liên kết không tồn tại');
      if (InventoryService.BLOCKED_GI_PO_STATUSES.includes(po.status)) {
        throw new BadRequestException(`Không thể thao tác phiếu xuất NPL: PO liên kết đang ở trạng thái ${po.status}`);
      }
    }

    const effectivePfoId = pfoId || po?.pfo_id || null;
    if (effectivePfoId) {
      const pfo: any = await pfoMgr.findOne('ProductionFulfillmentOrder', { where: { id: effectivePfoId } });
      if (!pfo) throw new BadRequestException('Lệnh SX (PFO) liên kết không tồn tại');
      if (InventoryService.BLOCKED_GI_PFO_STATUSES.includes(pfo.status)) {
        throw new BadRequestException(`Không thể thao tác phiếu xuất NPL: Lệnh SX (PFO) đã qua giai đoạn sản xuất (${pfo.status})`);
      }
    }

    return { po, effectivePfoId };
  }

  private async withGoodsIssueTransaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.goodsIssueRepo.manager.transaction(work);
      } catch (error) {
        if (!(error instanceof GoodsIssueContextChanged)) throw error;
      }
    }
    throw new ConflictException('Liên kết phiếu xuất kho vừa thay đổi. Vui lòng thử lại.');
  }

  private async lockGoodsIssueContext(
    giId: number,
    manager: EntityManager,
    extraPfoIds: Array<number | null | undefined> = [],
    extraPoIds: Array<number | null | undefined> = [],
    extraOrderIds: Array<number | null | undefined> = [],
    confirmationRef?: GoodsIssue,
  ): Promise<GoodsIssue> {
    const giRepo = manager.getRepository(GoodsIssue);
    const poRepo = manager.getRepository(PurchaseOrder);

    const refGi = confirmationRef ?? await giRepo.findOne({
      where: { id: giId },
      select: ['id', 'pfo_id', 'po_id', 'production_order_id'],
    });
    if (!refGi) throw new BadRequestException('Phiếu xuất kho không tồn tại');

    const poIdsToLock = sortUniqueNumericIds([refGi.po_id, ...extraPoIds]);
    const pfoIdsToCollect: Array<number | null | undefined> = [refGi.pfo_id, ...extraPfoIds];
    const poPfoSnapshot = new Map<number, number | null>();
    for (const pid of poIdsToLock) {
      const poRef = await poRepo.findOne({ where: { id: pid }, select: ['id', 'pfo_id'] });
      poPfoSnapshot.set(pid, poRef?.pfo_id ?? null);
      if (poRef?.pfo_id) pfoIdsToCollect.push(poRef.pfo_id);
    }

    const pfoIdsToLock = sortUniqueNumericIds(pfoIdsToCollect);
    const lockedPfos = await lockRowsByIdInOrder<any>('ProductionFulfillmentOrder', pfoIdsToLock, manager);

    await lockRowsByIdInOrder('ProductionOrder', [refGi.production_order_id, ...extraOrderIds], manager);

    // Lock SalesOrder + SalesOrderItem before PO/GoodsIssue/Master (global lock order C7)
    const soIds = sortUniqueNumericIds(Array.from(lockedPfos.values()).map((p: any) => p?.sales_order_id));
    if (soIds.length > 0) {
      try {
        await lockRowsByIdInOrder('SalesOrder', soIds, manager);
        const soItemRepo = manager.getRepository(SalesOrderItem);
        if (soItemRepo && typeof soItemRepo.find === 'function') {
          for (const soId of soIds) {
            await soItemRepo.find({
              where: { order_id: soId },
              order: { id: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            });
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated tests without SalesOrder/SalesOrderItem repository
      }
    }

    if (poIdsToLock.length > 0) {
      const lockedPos = await lockRowsByIdInOrder<PurchaseOrder>(PurchaseOrder, poIdsToLock, manager);
      for (const [poId, po] of lockedPos) {
        if ((po.pfo_id ?? null) !== poPfoSnapshot.get(poId)) throw new GoodsIssueContextChanged();
      }
    }

    const lockedGi = await giRepo.findOne({
      where: { id: giId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!lockedGi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    if ((confirmationRef && lockedGi.issue_date !== refGi.issue_date) ||
        (lockedGi.pfo_id ?? null) !== (refGi.pfo_id ?? null) ||
        (lockedGi.po_id ?? null) !== (refGi.po_id ?? null) ||
        (lockedGi.production_order_id ?? null) !== (refGi.production_order_id ?? null)) {
      throw new GoodsIssueContextChanged();
    }
    return lockedGi;
  }

  async updateGoodsIssue(id: number, data: any, manager?: EntityManager) {
    if (!manager && typeof this.goodsIssueRepo?.manager?.transaction === 'function') {
      return this.withGoodsIssueTransaction((txManager) =>
        this.updateGoodsIssue(id, data, txManager),
      );
    }

    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    if (manager) {
      await this.lockGoodsIssueContext(id, manager, [data?.pfo_id], [data?.po_id], [data?.production_order_id]);
    }

    const gi = await giRepo.findOne({ where: { id }, relations: ['items'] });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    if (data.status !== undefined && data.status !== gi.status) {
      throw new BadRequestException('Vui lòng dùng thao tác riêng để đổi trạng thái phiếu xuất kho.');
    }

    // Kiểm tra trạng thái cha hiện tại trước khi sửa
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id, manager);

    // Không cho đổi liên kết PFO / PO / NCC sau khi phiếu đã xác nhận
    if (gi.status !== GoodsIssueStatus.DRAFT) {
      if (data.pfo_id !== undefined && (data.pfo_id ?? null) !== (gi.pfo_id ?? null)) {
        throw new BadRequestException('Không thể thay đổi Lệnh SX (PFO) khi phiếu xuất đã xác nhận');
      }
      if (data.po_id !== undefined && (data.po_id ?? null) !== (gi.po_id ?? null)) {
        throw new BadRequestException('Không thể thay đổi PO liên kết khi phiếu xuất đã xác nhận');
      }
      if (data.supplier_id !== undefined && (data.supplier_id ?? null) !== (gi.supplier_id ?? null)) {
        throw new BadRequestException('Không thể thay đổi Nhà gia công khi phiếu xuất đã xác nhận');
      }
    }

    const nextPfoId = data.pfo_id !== undefined ? data.pfo_id : gi.pfo_id;
    const nextPoId = data.po_id !== undefined ? data.po_id : gi.po_id;
    if ((nextPfoId ?? null) !== (gi.pfo_id ?? null) || (nextPoId ?? null) !== (gi.po_id ?? null)) {
      await this.validateGoodsIssueParents(nextPfoId, nextPoId, manager);
    }

    // Có thể cập nhật metadata khi cha chưa đóng/hủy (liên kết chỉ đổi khi DRAFT)
    if (data.note !== undefined) gi.note = data.note;
    if (data.vehicle !== undefined) gi.vehicle = data.vehicle;
    if (gi.status === GoodsIssueStatus.DRAFT) {
      if (data.supplier_id !== undefined) gi.supplier_id = data.supplier_id;
      if (data.pfo_id !== undefined) gi.pfo_id = data.pfo_id;
      if (data.production_order_id !== undefined) {
        gi.production_order_id = data.production_order_id ? Number(data.production_order_id) : null;
      }
      if (data.po_id !== undefined) gi.po_id = data.po_id;
      if (data.type !== undefined) gi.type = data.type;
      if (data.delivery_mode !== undefined) gi.delivery_mode = data.delivery_mode;
    }
    if (data.issue_date !== undefined) gi.issue_date = data.issue_date;

    await giRepo.save(gi);

    // CHỈ CHO PHÉP sửa danh sách NPL nếu phiếu còn nháp
    if (data.items && gi.status === GoodsIssueStatus.DRAFT) {
      for (const item of data.items) {
        this.parsePositiveQuantity(item?.quantity, 'Số lượng xuất');
      }
      // Xóa hết item cũ
      if (gi.items && gi.items.length > 0) {
        await giItemRepo.remove(gi.items);
      }
      // Tạo lại item mới
      for (const item of data.items) {
        const giItem = giItemRepo.create({
          issue_id: gi.id,
          material_id: item.material_id,
          quantity: Number(item.quantity),
          material_category: item.material_category || null,
          note: item.note || null,
          supplier_id: item.supplier_id || null
        });
        await giItemRepo.save(giItem);
      }
    }

    return giRepo.findOne({ where: { id }, relations: ['items', 'items.material', 'supplier'] });
  }

  private goodsIssueWhere(query?: { po_id?: number; supplier_id?: number }) {
    const where: { po_id?: number; supplier_id?: number } = {};
    if (query?.po_id) where.po_id = query.po_id;
    if (query?.supplier_id) where.supplier_id = query.supplier_id;
    return where;
  }

  async countDraftGoodsIssues(query?: { po_id?: number; supplier_id?: number }) {
    const where = { ...this.goodsIssueWhere(query), status: GoodsIssueStatus.DRAFT };
    return { count: await this.goodsIssueRepo.count({ where }) };
  }

  async getGoodsIssues(query?: { po_id?: number; supplier_id?: number }, limited = false) {
    const where = this.goodsIssueWhere(query);

    const relations = [
      'items',
      'items.material',
      'supplier',
      'purchase_order',
      'purchase_order.pfo',
      'purchase_order.pfo.sales_order',
      'purchase_order.pfo.sales_order.customer',
      'purchase_order.child_pos',
      'purchase_order.child_pos.pfo',
      'purchase_order.child_pos.pfo.sales_order',
      'purchase_order.child_pos.pfo.sales_order.customer'
    ];
    if (!limited) return this.goodsIssueRepo.find({ where, relations, order: { created_at: 'DESC' } });

    const order = { updated_at: 'DESC', id: 'DESC' } as const;
    const draftWhere = { ...where, status: GoodsIssueStatus.DRAFT };
    const [drafts, draft_count] = await Promise.all([
      this.goodsIssueRepo.find({ where: draftWhere, relations, order, take: ISSUE_LIST_LIMIT + 1 }),
      this.goodsIssueRepo.count({ where: draftWhere }),
    ]);
    // Reserve space for every draft before filling the remaining slots and one lookahead row.
    // Lấy dư đúng số nháp vì một nháp vừa được xác nhận giữa hai lần đọc có thể xuất hiện lại ở nhóm này.
    const remaining = ISSUE_LIST_LIMIT + 1 - drafts.length;
    const others = remaining > 0 ? await this.goodsIssueRepo.find({
      where: { ...where, status: Not(GoodsIssueStatus.DRAFT) },
      relations, order, take: remaining + drafts.length,
    }) : [];
    // Phiếu vừa được xác nhận giữa hai lần đọc có thể xuất hiện ở cả hai nhóm: giữ một dòng.
    const draftIds = new Set(drafts.map((d) => d.id));
    return { ...limitedIssues([...drafts, ...others.filter((o) => !draftIds.has(o.id))]), draft_count };
  }

  async getUnlinkedIssues(pfoId: number, supplierId?: number) {
    if (supplierId !== undefined && (!Number.isSafeInteger(supplierId) || supplierId <= 0)) {
      throw new BadRequestException('supplierId phải là số nguyên dương');
    }

    const baseWhere = {
      pfo_id: pfoId,
      po_id: IsNull(),
      type: GoodsIssueType.OUTSOURCING,
      status: In([GoodsIssueStatus.DRAFT, GoodsIssueStatus.CONFIRMED]),
    };

    const where = supplierId !== undefined
      ? [
          { ...baseWhere, supplier_id: supplierId },
          { ...baseWhere, supplier_id: IsNull() },
        ]
      : baseWhere;

    return this.goodsIssueRepo.find({
      where,
      relations: ['items', 'items.material', 'supplier'],
      order: { created_at: 'DESC' },
    });
  }

  async linkGoodsIssueToPo(id: number, poId: number | string, manager?: EntityManager) {
    if (!manager && Number.isSafeInteger(id) && id > 0 && typeof this.goodsIssueRepo?.manager?.transaction === 'function') {
      return this.withGoodsIssueTransaction((txManager) =>
        this.linkGoodsIssueToPo(id, poId, txManager),
      );
    }

    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;

    const purchaseOrderId = typeof poId === 'number' || typeof poId === 'string' ? Number(poId) : NaN;
    let gi: GoodsIssue | null = null;
    if (manager && Number.isSafeInteger(id) && id > 0) {
      try {
        gi = await this.lockGoodsIssueContext(
          id,
          manager,
          [],
          Number.isSafeInteger(purchaseOrderId) && purchaseOrderId > 0 ? [purchaseOrderId] : [],
        );
      } catch (e) {
        if (e instanceof BadRequestException && e.message === 'Phiếu xuất kho không tồn tại') {
          throw new NotFoundException('Phiếu xuất kho không tồn tại');
        }
        throw e;
      }
    } else {
      gi = Number.isSafeInteger(id) && id > 0
        ? await giRepo.findOne({ where: { id } })
        : null;
    }
    if (!gi) throw new NotFoundException('Phiếu xuất kho không tồn tại');

    const po = Number.isSafeInteger(purchaseOrderId) && purchaseOrderId > 0
      ? await poRepo.findOne({
        where: { id: purchaseOrderId },
        relations: ['items', 'child_pos', 'child_pos.items'],
      })
      : null;
    if (!po) throw new NotFoundException('Đơn mua hàng không tồn tại');
    if (po.status === POStatus.CANCELLED) {
      throw new BadRequestException('Đơn mua hàng đã bị huỷ');
    }
    if (gi.supplier_id != null && gi.supplier_id !== po.supplier_id) {
      throw new BadRequestException('Nhà cung cấp của đơn mua hàng không khớp phiếu xuất kho');
    }

    const orders = po.type === POType.POOLED ? po.child_pos : [po];
    const matchesIssue = orders.some(order =>
      order.status !== POStatus.CANCELLED
      && (gi.type !== GoodsIssueType.OUTSOURCING || order.type === POType.OUTSOURCING)
      && (gi.pfo_id == null || order.pfo_id === gi.pfo_id
        || order.items?.some(item => item.pfo_id === gi.pfo_id))
    );
    if (!matchesIssue) {
      throw new BadRequestException('Loại đơn mua hàng hoặc lệnh sản xuất không khớp phiếu xuất kho');
    }

    // S5 (#106): kiểm trạng thái PFO/PO cũ và mới trước khi đổi liên kết
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id, manager);
    await this.validateGoodsIssueParents(gi.pfo_id, po.id, manager);

    gi.po_id = po.id;
    return giRepo.save(gi);
  }

  async getGoodsIssueDetail(id: number) {
    const gi = await this.goodsIssueRepo.findOne({
      where: { id },
      relations: ['items', 'items.material', 'supplier', 'purchase_order']
    });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    return gi;
  }

  async prepareIssueAccounting(
    businessDate: string, pfoId?: number | null, manager?: EntityManager,
  ): Promise<IssueAccounting> {
    if (!pfoId) return { businessDate };
    return this.prepareMaterialAccounting(businessDate, manager);
  }

  async prepareMaterialAccounting(businessDate: string, manager?: EntityManager): Promise<IssueAccounting> {
    try {
      const accounting = await this.financeService?.resolveAccountingDate?.(businessDate, manager);
      return { businessDate, accounting };
    } catch (error) {
      // Chỉ báo lỗi kỳ nếu chi phí sau khi khóa hàng thực sự phải ghi sổ.
      if (!(error instanceof BadRequestException)) throw error;
      return { businessDate, periodError: error };
    }
  }

  private async applyGoodsIssueConfirmationEffects(
    gi: GoodsIssue,
    period: IssueAccounting,
    updated_by: string = 'System',
    manager?: EntityManager,
  ): Promise<GoodsIssue> {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;
    const supplierRepo = manager ? manager.getRepository(Supplier) : this.supplierRepo;
    const txManager = manager || giRepo.manager;

    const sortedItems = [...(gi.items || [])].sort(
      (a, b) => Number(a.material_id || 0) - Number(b.material_id || 0),
    );

    if (manager && sortedItems.some((it) => Number(it.material_id) > 0)) {
      await this.assertWarehouseInTx('KHO_NPL', 'MATERIAL', manager);
      const distinctMatIds = sortUniqueNumericIds(sortedItems.map((it) => it.material_id));
      if (distinctMatIds.length > 1) {
        const matTargets: MasterLockTarget[] = distinctMatIds.map((id) => ({
          itemType: 'MATERIAL',
          itemId: id,
        }));
        const stockTargets: StockLockTarget[] = distinctMatIds.map((id) => ({
          warehouseCode: 'KHO_NPL',
          itemType: 'MATERIAL',
          itemId: id,
        }));
        await this.lockMastersInOrder(matTargets, manager);
        await lockStocksInOrder(stockTargets, manager);
      }
    }

    // Xuất kho thực tế từng NPL (cùng thứ tự khoá Master -> Stock)
    let totalNplCost = 0;
    const issueCosts: Array<{ issueItemId: number; quantity: number; amount: number }> = [];
    for (const item of sortedItems) {
      if (item.material_id) {
        let issuePrice = snapshotPrice(item.material?.cost_price);
        if (!manager && !item.material && typeof materialRepo?.findOne === 'function') {
          const mat = await materialRepo.findOne({ where: { id: item.material_id } });
          issuePrice = snapshotPrice(mat?.cost_price);
        }
        const quantity = Number(item.quantity);

        const history = await this.adjustStock(
          'EXPORT', 'MATERIAL', item.material_id,
          quantity, gi.code,
          `Xuất cho GC: ${gi.note || gi.code}`,
          'KHO_NPL',
          updated_by,
          manager,
        );
        // Đọc lại cost_price sau khi Material đã được khoá theo thứ tự chuẩn trong adjustStock.
        if (manager && typeof materialRepo?.findOne === 'function') {
          const lockedMat = await materialRepo.findOne({ where: { id: item.material_id } });
          issuePrice = snapshotPrice(lockedMat?.cost_price) ?? issuePrice;
        }
        const unitCost = issuePrice ?? 0;
        const amount = quantity * unitCost;
        totalNplCost += amount;
        issueCosts.push({ issueItemId: item.id, quantity, amount });
        if (history) {
          await recordCostOnStockHistory(
            manager ? manager.getRepository(StockHistory) : this.historyRepo, history, {
              unitCost,
              costBefore: unitCost,
              costAfter: unitCost,
              formulaVersionId: null,
              snapshot: { goods_issue_item_id: item.id, ...(issuePrice == null && { missing_material_price: true }) },
            },
          );
        }

        // [MỚI] Tự động cộng Tồn kho NPL cho NCC khi xuất kho giao NCC
        const actualSupplierId = item.supplier_id || gi.supplier_id;
        if (actualSupplierId && gi.type === GoodsIssueType.OUTSOURCING) {
          await this.adjustSupplierStock(
            actualSupplierId,
            item.material_id,
            quantity,
            SupplierTransactionType.RECEIVE_NPL,
            gi.code,
            `Nhận NPL từ Phiếu xuất ${gi.code}`,
            manager,
          );
        }
      }
    }

    // --- Cập nhật Finance / SO Profit (ngày kế toán theo kỳ mở, không nuốt lỗi kỳ khoá) ---
    if (totalNplCost > 0 && gi.pfo_id) {
      const plan = await this.planningService?.findOne?.(gi.pfo_id);
      if (plan?.sales_order) {
        if (period.periodError) throw period.periodError;
        const { businessDate, accounting } = period;
        let partnerName = gi.supplier?.name;
        if (!partnerName && gi.supplier_id && typeof supplierRepo?.findOne === 'function') {
          const sup = await supplierRepo.findOne({ where: { id: gi.supplier_id } });
          partnerName = sup?.name;
        }
        await this.financeService.createTransaction({
          date: accounting?.date ?? businessDate,
          business_date: businessDate,
          accounting_note: accounting?.adjustedFromDate ? `Điều chỉnh từ kỳ đã khóa ${accounting.adjustedFromPeriod} (${businessDate}) sang kỳ mở ${accounting.date}` : undefined,
          type: 'EXPENSE',
          amount: totalNplCost,
          reference_code: gi.code,
          reference_type: 'GOODS_ISSUE_NPL',
          description: `Chi phí NPL xuất kho KHSX ${plan.code} (Phiếu ${gi.code})`,
          allocations: [{ refCode: plan.sales_order.order_code, amount: totalNplCost, issueCosts }],
          partner_name: partnerName || 'Kho Nội Bộ',
          _autoAdjustClosedPeriod: true,
        }, manager);
      }
    }

    gi.status = GoodsIssueStatus.CONFIRMED;
    const saved = await giRepo.save(gi);
    if (!saved.items && gi.items) {
      saved.items = gi.items;
    }

    // [AUTO-UPDATE PFO] Cập nhật lượng đã xuất trên PfoMaterialRequirement, KHSX sang IN_PRODUCTION và duyệt Booking tạm thời trong cùng transaction
    let effectivePfoId = gi.pfo_id ?? null;
    if (!effectivePfoId && txManager) {
      if (gi.po_id) {
        const poForPfo = await txManager.getRepository(PurchaseOrder).findOne({ where: { id: gi.po_id } });
        if (poForPfo?.pfo_id) effectivePfoId = poForPfo.pfo_id;
      }
      if (!effectivePfoId && gi.production_order_id) {
        try {
          const orderForPfo = await txManager.getRepository<any>('ProductionOrder').findOne({
            where: { id: gi.production_order_id },
          });
          if (orderForPfo?.pfo_id) effectivePfoId = orderForPfo.pfo_id;
        } catch (error) {
          if (isDeadlockError(error)) throw error;
          // Ignore in isolated tests without ProductionOrder metadata
        }
      }
    }

    if (effectivePfoId && txManager) {
      try {
        const pfoReqRepo = typeof txManager.getRepository === 'function'
          ? txManager.getRepository<any>('PfoMaterialRequirement')
          : null;
        if (pfoReqRepo && typeof pfoReqRepo.findOne === 'function' && typeof pfoReqRepo.save === 'function') {
          for (const item of sortedItems) {
            if (item.material_id && Number(item.quantity) > 0) {
              const pfoReq = await pfoReqRepo.findOne({
                where: { pfo_id: effectivePfoId, material_id: item.material_id },
              });
              if (pfoReq) {
                pfoReq.issued_quantity = this.round2(
                  Number(pfoReq.issued_quantity || 0) + Number(item.quantity),
                );
                await pfoReqRepo.save(pfoReq);
              }
            }
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated inventory unit tests without PfoMaterialRequirement metadata
      }

      try {
        const pfo: any = await txManager.findOne('ProductionFulfillmentOrder', { where: { id: effectivePfoId } });
        if (pfo) {
          if (InventoryService.ADVANCEABLE_PFO_STATUSES.includes(pfo.status)) {
            await txManager.update('ProductionFulfillmentOrder', effectivePfoId, { status: PfoStatus.IN_PRODUCTION });
          }
          if (pfo.sales_order_id) {
            await txManager.update(
              SalesOrderItem,
              { order_id: pfo.sales_order_id, booking_status: BookingStatus.TEMPORARY },
              { booking_status: BookingStatus.CONFIRMED, booking_expires_at: null },
            );
          }
        }
      } catch (err) {
        console.error('Error auto-updating PFO and bookings on material issue:', err);
      }
    }

    return saved;
  }

  async confirmGoodsIssue(id: number, updated_by: string = 'System', body?: any, manager?: EntityManager) {
    // Kỳ -> PFO -> SO/SOItem -> PO -> GoodsIssue (không relations) và kiểm lại DRAFT.
    if (!manager && typeof this.goodsIssueRepo?.manager?.transaction === 'function') {
      return this.withGoodsIssueTransaction((txManager) =>
        this.confirmGoodsIssue(id, updated_by, body, txManager),
      );
    }

    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    let period: IssueAccounting | undefined;
    if (manager) {
      const ref = await giRepo.findOne({
        where: { id },
        select: ['id', 'pfo_id', 'po_id', 'production_order_id', 'issue_date', 'status'],
      });
      if (!ref) throw new BadRequestException('Phiếu xuất kho không tồn tại');
      if (ref.status !== GoodsIssueStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');
      period = await this.prepareIssueAccounting(ref.issue_date || todayVN(), ref.pfo_id, manager);
      const lockedHeader = await this.lockGoodsIssueContext(id, manager, [], [], [], ref);
      if (lockedHeader.status !== GoodsIssueStatus.DRAFT) {
        throw new BadRequestException('Phiếu đã xử lý');
      }
      // Khoá GoodsIssueItem theo id ASC trước khi khoá Warehouse -> Master -> InventoryStock (chuẩn C7)
      if (typeof giItemRepo?.find === 'function') {
        await giItemRepo.find({
          where: { issue_id: id },
          order: { id: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        });
      }
    }

    const gi = await giRepo.findOne({
      where: { id },
      relations: ['items', 'items.material']
    });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    if (gi.status !== GoodsIssueStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');
    if (manager && gi.production_order_id != null) {
      const order = await manager.getRepository<ReceiptProductionOrder>('ProductionOrder')
        .findOne({ where: { id: gi.production_order_id } });
      if (order?.status === 'CANCELLED') {
        throw new BadRequestException('Không thể xuất NPL cho lệnh sản xuất đã hủy');
      }
    }

    // Kiểm tra trạng thái PFO & PO liên kết trước khi xuất kho / ghi dữ liệu
    const { po, effectivePfoId } = (await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id, manager)) ?? {};

    // Chặn xuất NPL nếu PO gộp đã hủy hoặc đơn bán đã hủy
    if (po?.parent_po_id) {
      const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
      const parent = await poRepo.findOne({
        where: { id: po.parent_po_id },
        ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });
      if (parent?.status === POStatus.CANCELLED) {
        throw new BadRequestException('PO gộp đã hủy');
      }
    }
    if (effectivePfoId) {
      const txMgr = manager || this.goodsIssueRepo.manager;
      if (txMgr && typeof txMgr.findOne === 'function') {
        const pfo: any = await txMgr.findOne('ProductionFulfillmentOrder', { where: { id: effectivePfoId } });
        if (pfo?.sales_order_id) {
          const order: any = await txMgr.findOne('SalesOrder', { where: { id: pfo.sales_order_id } });
          if (order?.status === SalesOrderStatus.CANCELLED) {
            throw new BadRequestException('Đơn bán đã hủy');
          }
        }
      }
    }

    // Cập nhật số lượng và nhà gia công cho từng item
    if (body?.items && body.items.length > 0) {
      for (const inputItem of body.items) {
        const matchedItem = gi.items.find(i => i.id === inputItem.id);
        if (matchedItem) {
          if (inputItem.quantity !== undefined) {
            const qty = Number(inputItem.quantity);
            if (!Number.isFinite(qty) || qty <= 0) {
              throw new BadRequestException('Số lượng xuất kho phải lớn hơn 0');
            }
            matchedItem.quantity = qty;
          }
          if (inputItem.supplier_id !== undefined) matchedItem.supplier_id = inputItem.supplier_id;
          await giItemRepo.save(matchedItem);
        }
      }
    }

    if (body?.supplier_id) {
      gi.supplier_id = body.supplier_id;
      await giRepo.save(gi);
    }

    period ??= await this.prepareIssueAccounting(gi.issue_date || todayVN(), gi.pfo_id, manager);
    const confirmed = await this.applyGoodsIssueConfirmationEffects(gi, period, updated_by, manager);
    if (manager) {
      await this.allocateDirectGoodsIssue(confirmed, manager);
      if (confirmed.production_order_id != null) {
        await recalculateProductionOrderStatus(confirmed.production_order_id, manager);
      }
    }
    const warnings = await this.collectGoodsIssueBomWarnings(confirmed, manager || giRepo?.manager);
    if (warnings.length > 0) {
      return Object.assign(confirmed, { warnings });
    }
    return confirmed;
  }

  private async collectGoodsIssueBomWarnings(
    gi: GoodsIssue,
    txManager?: EntityManager | null,
  ): Promise<string[]> {
    if (!txManager || typeof txManager.getRepository !== 'function') return [];
    const distinctMatIds = sortUniqueNumericIds(
      (gi.items || [])
        .filter((it) => it?.material_id && Number(it.quantity) > 0)
        .map((it) => it.material_id),
    );
    if (distinctMatIds.length === 0) return [];

    const warnings: string[] = [];
    const warnedMaterials = new Set<number>();

    let effectivePfoId = gi.pfo_id ?? null;
    let linkedOrder: any = null;
    if (gi.production_order_id != null) {
      try {
        const prodRepo = txManager.getRepository<any>('ProductionOrder');
        if (prodRepo && typeof prodRepo.findOne === 'function') {
          linkedOrder = await prodRepo.findOne({ where: { id: gi.production_order_id } });
          if (!effectivePfoId && linkedOrder?.pfo_id) {
            effectivePfoId = linkedOrder.pfo_id;
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated tests without ProductionOrder metadata
      }
    }
    if (!effectivePfoId && gi.po_id) {
      try {
        const poForPfo = await txManager.getRepository(PurchaseOrder).findOne({ where: { id: gi.po_id } });
        if (poForPfo?.pfo_id) effectivePfoId = poForPfo.pfo_id;
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated tests
      }
    }

    if (effectivePfoId) {
      try {
        const pfoReqRepo = txManager.getRepository<any>('PfoMaterialRequirement');
        if (pfoReqRepo && typeof pfoReqRepo.findOne === 'function') {
          for (const matId of distinctMatIds) {
            const pfoReq = await pfoReqRepo.findOne({
              where: { pfo_id: effectivePfoId, material_id: matId },
            });
            if (!pfoReq) continue;
            const issuedQty = this.round2(Number(pfoReq.issued_quantity || 0));
            const plannedQty = this.round2(Number(pfoReq.planned_quantity || 0));
            if (issuedQty > plannedQty) {
              warnedMaterials.add(matId);
              const matLabel = pfoReq.material_code || pfoReq.material_name || `#${matId}`;
              warnings.push(
                `Vật tư ${matLabel} đã xuất ${issuedQty}, vượt định mức kế hoạch PFO (${plannedQty})`,
              );
            }
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated tests without PfoMaterialRequirement metadata
      }
    }

    if (linkedOrder) {
      try {
        let bomLines: any[] = Array.isArray(linkedOrder.bom_snapshot) ? linkedOrder.bom_snapshot : [];
        if (bomLines.length === 0 && linkedOrder.bom_snapshot == null && linkedOrder.product_id) {
          const productRepo = txManager.getRepository(Product);
          const prod = productRepo && typeof productRepo.findOne === 'function'
            ? await productRepo.findOne({ where: { id: linkedOrder.product_id } })
            : null;
          if (prod?.sku && typeof this.productsService?.getProductBOM === 'function') {
            bomLines = (await this.productsService.getProductBOM(prod.sku)) || [];
          }
        }

        if (bomLines.length > 0) {
          const issuedByMaterial = new Map<number, number>();
          const allocRepo = this.getOptionalRepo<ProductionOrderIssueAllocation>(
            ProductionOrderIssueAllocation,
            txManager,
          );
          if (allocRepo) {
            const allocs = await allocRepo.find({ where: { production_order_id: linkedOrder.id } });
            for (const al of allocs || []) {
              if (al?.material_id && Number(al.allocated_quantity) > 0) {
                const mId = Number(al.material_id);
                issuedByMaterial.set(
                  mId,
                  this.round2((issuedByMaterial.get(mId) || 0) + Number(al.allocated_quantity)),
                );
              }
            }
          }
          if (issuedByMaterial.size === 0) {
            const giRepo = txManager.getRepository(GoodsIssue);
            if (giRepo && typeof giRepo.find === 'function') {
              const orderIssues = await giRepo.find({
                where: {
                  production_order_id: linkedOrder.id,
                  status: In([GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED]),
                },
                relations: ['items'],
              });
              for (const oGi of orderIssues || []) {
                for (const it of oGi.items || []) {
                  if (it?.material_id && Number(it.quantity) > 0) {
                    const mId = Number(it.material_id);
                    issuedByMaterial.set(
                      mId,
                      this.round2((issuedByMaterial.get(mId) || 0) + Number(it.quantity)),
                    );
                  }
                }
              }
            }
          }

          for (const matId of distinctMatIds) {
            if (warnedMaterials.has(matId)) continue;
            const matchingBom = bomLines.filter((b) => Number(b?.material_id) === Number(matId));
            if (matchingBom.length === 0) continue;
            const bomLimit = this.round2(
              matchingBom.reduce(
                (sum, b) => sum + productionMaterialQuantity(linkedOrder.quantity, b),
                0,
              ),
            );
            const issuedTotal = issuedByMaterial.get(matId) || 0;
            if (issuedTotal > bomLimit) {
              warnedMaterials.add(matId);
              const matchedItem = (gi.items || []).find((it) => Number(it.material_id) === matId);
              const matLabel = matchedItem?.material?.code || matchedItem?.material?.name || `#${matId}`;
              warnings.push(
                `Vật tư ${matLabel} xuất cho lệnh ${linkedOrder.code || `#${linkedOrder.id}`} (${issuedTotal}) vượt định mức BOM (${bomLimit})`,
              );
            }
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated tests
      }
    }

    return warnings;
  }

  async markGoodsIssueDelivered(id: number, manager?: EntityManager) {
    if (!manager && typeof this.goodsIssueRepo?.manager?.transaction === 'function') {
      return this.withGoodsIssueTransaction((txManager) =>
        this.markGoodsIssueDelivered(id, txManager),
      );
    }
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const gi = manager
      ? await this.lockGoodsIssueContext(id, manager)
      : await giRepo.findOne({ where: { id } });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    if (gi.status !== GoodsIssueStatus.CONFIRMED) {
      throw new BadRequestException('Chỉ có thể đánh dấu đã giao cho phiếu đã xác nhận xuất kho (CONFIRMED)');
    }
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id, manager);
    gi.status = GoodsIssueStatus.DELIVERED;
    return giRepo.save(gi);
  }

  async deleteGoodsIssue(id: number, manager?: EntityManager) {
    if (!manager && typeof this.goodsIssueRepo?.manager?.transaction === 'function') {
      return this.withGoodsIssueTransaction((txManager) =>
        this.deleteGoodsIssue(id, txManager),
      );
    }
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    if (manager) {
      const locked = await this.lockGoodsIssueContext(id, manager);
      if (locked.status === GoodsIssueStatus.CONFIRMED || locked.status === GoodsIssueStatus.DELIVERED) {
        throw new BadRequestException('Phiếu đã xuất — lập phiếu nhập hoàn trả NPL');
      }
      if (locked.status !== GoodsIssueStatus.DRAFT) {
        throw new BadRequestException('Chỉ xóa được phiếu nháp');
      }
    }

    const gi = await giRepo.findOne({
      where: { id },
      relations: ['items', 'items.material']
    });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');

    // Chặn xóa phiếu đã xác nhận xuất kho hoặc đã giao
    if (gi.status === GoodsIssueStatus.CONFIRMED || gi.status === GoodsIssueStatus.DELIVERED) {
      throw new BadRequestException('Phiếu đã xuất — lập phiếu nhập hoàn trả NPL');
    }
    if (gi.status !== GoodsIssueStatus.DRAFT) {
      throw new BadRequestException('Chỉ xóa được phiếu nháp');
    }

    if (gi.items && gi.items.length > 0) {
      await giItemRepo.delete({ issue_id: id });
    }
    const delRes = await giRepo.delete(
      manager ? ({ id, status: GoodsIssueStatus.DRAFT } as any) : id,
    );
    if (manager && delRes && typeof delRes.affected === 'number' && delRes.affected === 0) {
      throw new BadRequestException('Chỉ xóa được phiếu nháp');
    }
    return { success: true, message: 'Đã xóa phiếu xuất kho' };
  }

  // ==========================================================
  // --- PRODUCTION ORDER INTEGRATION HELPERS (PRD-019/028) ---
  // ==========================================================

  async createConfirmedProductionIssue(
    params: {
      productionOrderId: number;
      productionOrderCode: string;
      pfoId?: number | null;
      supplierId?: number | null;
      type?: GoodsIssueType;
      issueDate?: string;
      issueAccounting?: IssueAccounting;
      note?: string;
      updatedBy?: string;
      items: Array<{ material_id: number; quantity: number; note?: string | null }>;
    },
    manager?: EntityManager,
  ): Promise<GoodsIssue | null> {
    const validItems = (params.items || []).filter(
      (i) => Number(i.material_id) > 0 && Number(i.quantity) > 0,
    );
    if (validItems.length === 0) return null;

    const period = params.issueAccounting ?? await this.prepareIssueAccounting(
      params.issueDate || todayVN(), params.pfoId, manager,
    );

    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    const baseCode = `PXK-${params.productionOrderCode}`;
    const existing = await giRepo.findOne({ where: { code: baseCode } });
    const code = existing
      ? `${baseCode}-${String(Math.floor(100 + Math.random() * 900))}`
      : baseCode;

    const gi = giRepo.create({
      code,
      type: params.type || GoodsIssueType.PRODUCTION,
      delivery_mode: GoodsIssueDeliveryMode.PER_ORDER,
      status: GoodsIssueStatus.DRAFT,
      production_order_id: params.productionOrderId,
      pfo_id: params.pfoId ?? null,
      supplier_id: params.supplierId ?? null,
      issue_date: period.businessDate,
      note: params.note || `Xuất kho NPL khi bắt đầu lệnh ${params.productionOrderCode}`,
    });
    const savedGi = await giRepo.save(gi);

    const giItems = validItems.map((item) =>
      giItemRepo.create({
        issue_id: savedGi.id,
        material_id: Number(item.material_id),
        quantity: Number(item.quantity),
        note: item.note || `Xuất sản xuất lệnh ${params.productionOrderCode}`,
      }),
    );
    savedGi.items = await giItemRepo.save(giItems);

    const confirmedGi = await this.applyGoodsIssueConfirmationEffects(savedGi, period, params.updatedBy || 'System', manager);

    await this.allocateDirectGoodsIssue(confirmedGi, manager);
    if (manager) {
      await recalculateProductionOrderStatus(params.productionOrderId, manager);
    }
    return confirmedGi;
  }

  /**
   * Gộp đường cập nhật lượng đã xuất trên PfoMaterialRequirement vào giao dịch lập + xác nhận PXK NPL.
   */
  async issueMaterialForPfoRequirement(params: {
    reqId: number;
    issueQty: number;
    client_request_id?: string | null;
    updated_by?: string;
    supplier_id?: number | null;
    note?: string | null;
  }) {
    const qty = this.parsePositiveQuantity(params?.issueQty, 'Số lượng xuất kho');
    const clientRequestId = normalizeClientRequestId(params?.client_request_id);
    if (!clientRequestId) {
      throw new BadRequestException('Cần client_request_id để xuất kho NPL cho yêu cầu vật tư PFO');
    }

    const fingerprint = canonicalClientRequestFingerprint({
      scope: 'PFO_MATERIAL_REQUIREMENT_ISSUE',
      reqId: fingerprintId(params.reqId),
      issueQty: this.round2(qty),
      supplier_id: fingerprintId(params.supplier_id),
      note: fingerprintText(params.note),
    });

    return this.withGoodsIssueTransaction(async (manager) => {
      await acquireClientRequestLock(
        manager,
        GOODS_ISSUE_CREATE_LOCK_NAMESPACE,
        clientRequestId,
        manager.connection?.options?.type,
      );

      const giRepo = manager.getRepository(GoodsIssue);
      const giItemRepo = manager.getRepository(GoodsIssueItem);
      const reqRepo = manager.getRepository<any>('PfoMaterialRequirement');
      const pfoRepo = manager.getRepository<any>('ProductionFulfillmentOrder');

      const existingGi = await giRepo.findOne({
        where: { client_request_id: clientRequestId },
        relations: ['items', 'items.material', 'supplier'],
      });
      if (existingGi && existingGi.client_request_id === clientRequestId) {
        if (
          existingGi.client_request_fingerprint &&
          existingGi.client_request_fingerprint !== fingerprint
        ) {
          throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu xuất kho khác');
        }
        const currentReq = await reqRepo.findOne({ where: { id: params.reqId }, relations: ['pfo'] });
        return {
          ...(currentReq || {}),
          idempotent: true,
          goods_issue_id: existingGi.id,
          goods_issue_code: existingGi.code,
        };
      }

      const reqRef = await reqRepo.findOne({ where: { id: params.reqId } });
      if (!reqRef) throw new NotFoundException('Yêu cầu vật tư không tồn tại');
      if (!reqRef.material_id) {
        throw new BadRequestException('Yêu cầu vật tư chưa gắn mã nguyên phụ liệu (material_id)');
      }

      const period = await this.prepareIssueAccounting(todayVN(), reqRef.pfo_id, manager);
      const lockedPfo = reqRef.pfo_id
        ? await pfoRepo.findOne({ where: { id: reqRef.pfo_id }, lock: { mode: 'pessimistic_write' } })
        : null;
      if (lockedPfo?.sales_order_id) {
        try {
          await lockRowsByIdInOrder('SalesOrder', [lockedPfo.sales_order_id], manager);
          const soItemRepo = manager.getRepository(SalesOrderItem);
          if (soItemRepo && typeof soItemRepo.find === 'function') {
            await soItemRepo.find({
              where: { order_id: lockedPfo.sales_order_id },
              order: { id: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            });
          }
        } catch (error) {
          if (isDeadlockError(error)) throw error;
          // Ignore in isolated tests
        }
      }

      const req = await reqRepo.findOne({
        where: { id: params.reqId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!req) throw new NotFoundException('Yêu cầu vật tư không tồn tại');
      if (req.pfo_id !== reqRef.pfo_id || req.material_id !== reqRef.material_id) {
        throw new GoodsIssueContextChanged();
      }
      if (lockedPfo && InventoryService.BLOCKED_GI_PFO_STATUSES.includes(lockedPfo.status)) {
        throw new BadRequestException(
          `Không thể thao tác phiếu xuất NPL: Lệnh SX (PFO) đã qua giai đoạn sản xuất (${lockedPfo.status})`,
        );
      }

      const plannedQty = this.round2(Number(req.planned_quantity || 0));
      const newTotal = this.round2(Number(req.issued_quantity || 0) + qty);
      const warnings: string[] = [];
      // Giữ chặn cứng vượt định mức kế hoạch PFO (đã có trước go-live; xuất bù cần phê duyệt riêng).
      if (newTotal > plannedQty) {
        throw new BadRequestException('Số lượng xuất kho vượt quá định mức BOM. Yêu cầu phê duyệt đặc biệt.');
      }

      const supplierId = params.supplier_id ?? req.supplier_id ?? null;
      const gi = giRepo.create({
        code: `PXK-REQ-${req.id}-${timestampVN().slice(2)}`,
        type: supplierId ? GoodsIssueType.OUTSOURCING : GoodsIssueType.PRODUCTION,
        delivery_mode: GoodsIssueDeliveryMode.PER_ORDER,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: req.pfo_id,
        supplier_id: supplierId,
        issue_date: period.businessDate,
        note: params.note || `Xuất kho NPL theo yêu cầu #${req.id}`,
        client_request_id: clientRequestId,
        client_request_fingerprint: fingerprint,
      });
      const savedGi = await giRepo.save(gi);

      const giItem = giItemRepo.create({
        issue_id: savedGi.id,
        material_id: req.material_id,
        quantity: qty,
        supplier_id: supplierId,
        note: params.note || null,
      });
      savedGi.items = [await giItemRepo.save(giItem)];

      const confirmedGi = await this.applyGoodsIssueConfirmationEffects(
        savedGi,
        period,
        params.updated_by || 'System',
        manager,
      );
      const updatedReq = await reqRepo.findOne({ where: { id: req.id }, relations: ['pfo'] });
      return {
        ...(updatedReq || req),
        goods_issue_id: confirmedGi.id,
        goods_issue_code: confirmedGi.code,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    });
  }

  private async allocateDirectGoodsIssue(issue: GoodsIssue, manager: EntityManager): Promise<void> {
    if (issue.production_order_id == null) return;
    const allocRepo = this.getOptionalRepo<ProductionOrderIssueAllocation>(ProductionOrderIssueAllocation, manager);
    if (!allocRepo) return;

    const issueItemRepo = manager.getRepository(GoodsIssueItem);
    const items = (issue.items || []).filter((item) => item.id && item.material_id && Number(item.quantity) > 0);
    if (items.length === 0) return;

    const itemIds = sortUniqueNumericIds(items.map((item) => item.id));
    const existingAllocs = itemIds.length > 0
      ? await allocRepo.find({ where: { goods_issue_item_id: In(itemIds) } })
      : [];

    const existingTotalByItem = new Map<number, number>();
    const existingOwnByItem = new Map<number, ProductionOrderIssueAllocation>();
    for (const al of existingAllocs || []) {
      const itemId = Number(al.goods_issue_item_id);
      existingTotalByItem.set(
        itemId,
        this.round2((existingTotalByItem.get(itemId) || 0) + Number(al.allocated_quantity || 0)),
      );
      if (Number(al.production_order_id) === Number(issue.production_order_id)) {
        existingOwnByItem.set(itemId, al);
      }
    }

    const itemsToSave: GoodsIssueItem[] = [];
    const allocsToSave: ProductionOrderIssueAllocation[] = [];
    for (const item of items) {
      const lineQty = this.round2(Number(item.quantity));
      if (lineQty <= 0) continue;

      const existingTotal = existingTotalByItem.get(item.id) || 0;
      const existingOwn = existingOwnByItem.get(item.id);
      const existingOwnQty = existingOwn ? this.round2(Number(existingOwn.allocated_quantity || 0)) : 0;
      const otherQty = this.round2(Math.max(0, existingTotal - existingOwnQty));
      const targetOwnQty = this.round2(Math.max(0, lineQty - otherQty));
      const nextTotalQty = this.round2(Math.min(lineQty, otherQty + targetOwnQty));

      if (this.round2(Number(item.allocated_quantity || 0)) !== nextTotalQty) {
        item.allocated_quantity = nextTotalQty;
        itemsToSave.push(item);
      }

      if (existingOwn) {
        if (targetOwnQty > existingOwnQty) {
          existingOwn.allocated_quantity = targetOwnQty;
          allocsToSave.push(existingOwn);
        }
      } else if (targetOwnQty > 0) {
        allocsToSave.push(
          allocRepo.create({
            production_order_id: issue.production_order_id!,
            goods_issue_id: issue.id,
            goods_issue_item_id: item.id,
            material_id: item.material_id,
            supplier_id: item.supplier_id ?? issue.supplier_id ?? null,
            allocated_quantity: targetOwnQty,
          }),
        );
      }
    }

    if (itemsToSave.length > 0) {
      await issueItemRepo.save(itemsToSave);
    }
    if (allocsToSave.length > 0) {
      await allocRepo.save(allocsToSave);
    }
  }

  private getOptionalRepo<T>(entity: any, manager?: EntityManager): Repository<T> | null {
    try {
      const repo = manager
        ? manager.getRepository<T>(entity)
        : this.receiptRepo?.manager?.getRepository?.<T>(entity);
      return repo && typeof repo.find === 'function' ? repo : null;
    } catch {
      return null;
    }
  }

  private isIssueItemEligibleForOrderSupplier(
    gi: GoodsIssue,
    item: GoodsIssueItem,
    assignedSupplierId: number | null | undefined,
  ): boolean {
    const effectiveSupplierId =
      item.supplier_id != null
        ? Number(item.supplier_id)
        : gi.supplier_id != null
          ? Number(gi.supplier_id)
          : null;

    if (assignedSupplierId != null) {
      return (
        gi.type === GoodsIssueType.OUTSOURCING &&
        effectiveSupplierId !== null &&
        effectiveSupplierId === Number(assignedSupplierId)
      );
    }
    return gi.type !== GoodsIssueType.OUTSOURCING && effectiveSupplierId === null;
  }

  /**
   * C3 & C4: Khoá & phân bổ NPL từ các PXK đã xác nhận (theo từng dòng, đúng loại phiếu & NCC đích),
   * tránh hai lệnh cùng lấy một phần dùng chung và đối chiếu theo số lượng ngay cả khi PXK gắn trực tiếp lệnh.
   */
  async allocateProductionOrderIssuePool(
    params: {
      productionOrderId: number;
      pfoId?: number | null;
      assignedSupplierId?: number | null;
      plannedItems: Array<{ material_id: number; quantity: number; note?: string | null }>;
      legacySiblingNeeds?: Array<{
        orderId: number;
        assignedSupplierId?: number | null;
        items: Array<{ material_id: number; quantity: number }>;
      }>;
    },
    manager: EntityManager,
  ): Promise<{
    itemsToIssue: Array<{ material_id: number; quantity: number; note?: string | null }>;
    allocatedFromExisting: Array<{
      goods_issue_id: number;
      goods_issue_item_id: number;
      material_id: number;
      quantity: number;
    }>;
  }> {
    const plannedItems = params.plannedItems || [];
    if (plannedItems.length === 0) {
      return { itemsToIssue: [], allocatedFromExisting: [] };
    }

    const candidateIssues = await this.getProductionOrderConfirmedIssues(
      { productionOrderId: params.productionOrderId, pfoId: params.pfoId ?? null },
      manager,
    );
    if (!candidateIssues || candidateIssues.length === 0) {
      return { itemsToIssue: plannedItems, allocatedFromExisting: [] };
    }

    const giRepo = manager.getRepository(GoodsIssue);
    const giItemRepo = manager.getRepository(GoodsIssueItem);

    const issueIds = sortUniqueNumericIds(candidateIssues.map((g) => g.id));
    const lockedIssues: GoodsIssue[] = [];
    for (const issueId of issueIds) {
      const locked = await giRepo.findOne({
        where: { id: issueId },
        lock: { mode: 'pessimistic_write' },
      });
      if (locked) lockedIssues.push(locked);
    }

    const itemIds = sortUniqueNumericIds(
      candidateIssues.flatMap((g) => (g.items || []).map((it) => it.id)),
    );
    const lockedItems: GoodsIssueItem[] = [];
    for (const itemId of itemIds) {
      const locked = await giItemRepo.findOne({
        where: { id: itemId },
        lock: { mode: 'pessimistic_write' },
      });
      if (locked) lockedItems.push(locked);
    }

    const issueMap = new Map<number, GoodsIssue>(lockedIssues.map((g) => [g.id, g]));
    for (const item of lockedItems) {
      const issue = issueMap.get(item.issue_id);
      if (
        issue?.production_order_id != null &&
        Number(issue.production_order_id) === Number(params.productionOrderId) &&
        [GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED].includes(issue.status) &&
        item.material_id != null &&
        Number(item.quantity) > 0 &&
        !this.isIssueItemEligibleForOrderSupplier(issue, item, params.assignedSupplierId)
      ) {
        throw new BadRequestException('Lệnh sản xuất đã được cấp NPL cho kho hoặc nhà cung cấp khác. Vui lòng xử lý lượng NPL đã xuất trước khi tiếp tục.');
      }
    }
    const allocRepo = this.getOptionalRepo<ProductionOrderIssueAllocation>(
      ProductionOrderIssueAllocation,
      manager,
    );
    const existingAllocs =
      allocRepo && itemIds.length > 0
        ? await allocRepo.find({ where: { goods_issue_item_id: In(itemIds) } })
        : [];

    const allocatedByItem = new Map<number, number>();
    const allocatedOrderSet = new Set<number>();
    const allocatedByThisOrderItem = new Map<number, ProductionOrderIssueAllocation>();
    for (const al of existingAllocs || []) {
      const itemId = Number(al.goods_issue_item_id);
      allocatedByItem.set(itemId, this.round2((allocatedByItem.get(itemId) || 0) + Number(al.allocated_quantity || 0)));
      allocatedOrderSet.add(Number(al.production_order_id));
      if (Number(al.production_order_id) === Number(params.productionOrderId)) {
        allocatedByThisOrderItem.set(itemId, al);
      }
    }

    // Legacy fallback: deduct sibling orders that already started without allocation rows
    const legacySiblings = (params.legacySiblingNeeds || []).filter(
      (sib) => !allocatedOrderSet.has(Number(sib.orderId)),
    );
    const itemsSorted = [...lockedItems].sort((a, b) => {
      const giA = issueMap.get(a.issue_id);
      const giB = issueMap.get(b.issue_id);
      const ownA = giA?.production_order_id != null && Number(giA.production_order_id) === Number(params.productionOrderId) ? 0 : 1;
      const ownB = giB?.production_order_id != null && Number(giB.production_order_id) === Number(params.productionOrderId) ? 0 : 1;
      if (ownA !== ownB) return ownA - ownB;
      if (a.issue_id !== b.issue_id) return a.issue_id - b.issue_id;
      return a.id - b.id;
    });

    const remainingByItem = new Map<number, number>();
    for (const it of itemsSorted) {
      const used = Math.max(
        allocatedByItem.get(it.id) || 0,
        Number(it.allocated_quantity || 0),
      );
      remainingByItem.set(it.id, Math.max(0, this.round2(Number(it.quantity || 0) - used)));
    }

    for (const sib of legacySiblings) {
      for (const req of sib.items || []) {
        let need = this.round2(req.quantity);
        if (need <= 0) continue;
        for (const it of itemsSorted) {
          if (need <= 0) break;
          if (Number(it.material_id) !== Number(req.material_id)) continue;
          const gi = issueMap.get(it.issue_id);
          if (!gi) continue;
          if (gi.production_order_id != null) continue;
          if (!this.isIssueItemEligibleForOrderSupplier(gi, it, sib.assignedSupplierId)) continue;
          const avail = remainingByItem.get(it.id) || 0;
          if (avail <= 0) continue;
          const take = Math.min(need, avail);
          remainingByItem.set(it.id, this.round2(avail - take));
          need = this.round2(need - take);
        }
      }
    }

    const ownAllocatedRemainingByItem = new Map<number, number>();
    for (const it of itemsSorted) {
      const gi = issueMap.get(it.issue_id);
      const lineCap = Math.max(0, this.round2(Number(it.quantity || 0)));
      const fromRow = this.round2(Number(allocatedByThisOrderItem.get(it.id)?.allocated_quantity || 0));
      if (fromRow > 0) {
        ownAllocatedRemainingByItem.set(it.id, Math.min(lineCap, fromRow));
      } else if (
        gi?.production_order_id != null &&
        Number(gi.production_order_id) === Number(params.productionOrderId) &&
        (allocatedByItem.get(it.id) || 0) === 0 &&
        Number(it.allocated_quantity || 0) > 0
      ) {
        ownAllocatedRemainingByItem.set(it.id, Math.min(lineCap, this.round2(Number(it.allocated_quantity || 0))));
      }
    }

    const itemsToIssue: Array<{ material_id: number; quantity: number; note?: string | null }> = [];
    const allocatedFromExisting: Array<{
      goods_issue_id: number;
      goods_issue_item_id: number;
      material_id: number;
      quantity: number;
    }> = [];
    const allocsToSave: ProductionOrderIssueAllocation[] = [];
    const itemsToUpdate = new Map<number, GoodsIssueItem>();

    for (const planned of plannedItems) {
      let need = this.round2(planned.quantity);
      if (need <= 0) continue;

      // F1: Trừ trước phần đã phân bổ cho chính lệnh (vd: PXK gắn production_order_id xác nhận trước startProduction)
      for (const it of itemsSorted) {
        if (need <= 0) break;
        if (Number(it.material_id) !== Number(planned.material_id)) continue;
        const gi = issueMap.get(it.issue_id);
        if (!gi) continue;
        if (gi.status !== GoodsIssueStatus.CONFIRMED && gi.status !== GoodsIssueStatus.DELIVERED) continue;
        if (!this.isIssueItemEligibleForOrderSupplier(gi, it, params.assignedSupplierId)) continue;

        const ownAvail = ownAllocatedRemainingByItem.get(it.id) || 0;
        if (ownAvail <= 0) continue;

        const takeOwn = this.round2(Math.min(need, ownAvail));
        if (takeOwn <= 0) continue;

        ownAllocatedRemainingByItem.set(it.id, this.round2(ownAvail - takeOwn));
        need = this.round2(need - takeOwn);
        allocatedFromExisting.push({
          goods_issue_id: gi.id,
          goods_issue_item_id: it.id,
          material_id: Number(planned.material_id),
          quantity: takeOwn,
        });
      }

      for (const it of itemsSorted) {
        if (need <= 0) break;
        if (Number(it.material_id) !== Number(planned.material_id)) continue;
        const gi = issueMap.get(it.issue_id);
        if (!gi) continue;
        if (gi.status !== GoodsIssueStatus.CONFIRMED && gi.status !== GoodsIssueStatus.DELIVERED) continue;
        if (!this.isIssueItemEligibleForOrderSupplier(gi, it, params.assignedSupplierId)) continue;

        const avail = remainingByItem.get(it.id) || 0;
        if (avail <= 0) continue;

        const take = this.round2(Math.min(need, avail));
        if (take <= 0) continue;

        remainingByItem.set(it.id, this.round2(avail - take));
        need = this.round2(need - take);

        const nextAllocatedTotal = this.round2(
          Math.max(allocatedByItem.get(it.id) || 0, Number(it.allocated_quantity || 0)) + take,
        );
        allocatedByItem.set(it.id, nextAllocatedTotal);
        it.allocated_quantity = nextAllocatedTotal;
        itemsToUpdate.set(it.id, it);

        allocatedFromExisting.push({
          goods_issue_id: gi.id,
          goods_issue_item_id: it.id,
          material_id: Number(planned.material_id),
          quantity: take,
        });

        if (allocRepo) {
          const existingOwn = allocatedByThisOrderItem.get(it.id);
          if (existingOwn) {
            existingOwn.allocated_quantity = this.round2(Number(existingOwn.allocated_quantity || 0) + take);
            allocsToSave.push(existingOwn);
          } else {
            const effectiveSupplierId =
              it.supplier_id != null
                ? Number(it.supplier_id)
                : gi.supplier_id != null
                  ? Number(gi.supplier_id)
                  : null;
            const createdAlloc = allocRepo.create({
              production_order_id: params.productionOrderId,
              goods_issue_id: gi.id,
              goods_issue_item_id: it.id,
              material_id: Number(planned.material_id),
              supplier_id: effectiveSupplierId,
              allocated_quantity: take,
            });
            allocatedByThisOrderItem.set(it.id, createdAlloc);
            allocsToSave.push(createdAlloc);
          }
        }
      }

      if (need > 0) {
        itemsToIssue.push({ ...planned, quantity: need });
      }
    }

    if (itemsToUpdate.size > 0) {
      for (const updatedItem of itemsToUpdate.values()) {
        await giItemRepo.save(updatedItem);
      }
    }
    if (allocRepo && allocsToSave.length > 0) {
      await allocRepo.save(allocsToSave);
    }

    return { itemsToIssue, allocatedFromExisting };
  }

  private async getPoScopeForPfo(
    pfoId?: number | null,
    manager?: EntityManager,
  ): Promise<{
    poIds: number[];
    directPoIds: Set<number>;
    pooledPoIds: Set<number>;
    poItemIds: Set<number>;
  }> {
    if (!pfoId) {
      return { poIds: [], directPoIds: new Set(), pooledPoIds: new Set(), poItemIds: new Set() };
    }
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const pos = (await poRepo.find({ where: { pfo_id: pfoId }, relations: ['items'] })) || [];
    const allIds = new Set<number>();
    const directPoIds = new Set<number>();
    const pooledPoIds = new Set<number>();
    const poItemIds = new Set<number>();
    const missingItemPoIds: number[] = [];

    for (const po of pos) {
      if (po?.id) {
        const id = Number(po.id);
        allIds.add(id);
        if (po.type === POType.POOLED) {
          pooledPoIds.add(id);
        } else {
          directPoIds.add(id);
        }
        if (Array.isArray(po.items)) {
          for (const item of po.items) {
            if (item?.id != null) poItemIds.add(Number(item.id));
          }
        } else {
          missingItemPoIds.push(id);
        }
      }
      if (po?.parent_po_id) {
        const parentId = Number(po.parent_po_id);
        allIds.add(parentId);
        if (!directPoIds.has(parentId)) {
          pooledPoIds.add(parentId);
        }
      }
    }

    if (missingItemPoIds.length > 0) {
      const poItemRepo =
        this.getOptionalRepo<PurchaseOrderItem>(PurchaseOrderItem, manager) ??
        (!manager ? this.poItemRepo : null);
      if (poItemRepo && typeof poItemRepo.find === 'function') {
        const items = (await poItemRepo.find({
          where: { purchase_order: { id: In(missingItemPoIds) } },
        })) || [];
        for (const item of items) {
          if (item?.id != null) poItemIds.add(Number(item.id));
        }
      }
    }

    return { poIds: Array.from(allIds), directPoIds, pooledPoIds, poItemIds };
  }

  private async getPoIdsForPfo(
    pfoId?: number | null,
    manager?: EntityManager,
  ): Promise<number[]> {
    const scope = await this.getPoScopeForPfo(pfoId, manager);
    return scope.poIds;
  }

  private isGoodsIssueEligibleForOrder(
    gi: GoodsIssue,
    productionOrderId: number,
    pfoId: number | null | undefined,
    pfoPoIds: Set<number>,
  ): boolean {
    if (gi.production_order_id != null) {
      return Number(gi.production_order_id) === Number(productionOrderId);
    }
    if (pfoId != null) {
      if (gi.pfo_id != null && Number(gi.pfo_id) === Number(pfoId)) return true;
      if (gi.po_id != null && pfoPoIds.has(Number(gi.po_id))) return true;
    }
    return false;
  }

  async getProductionOrderConfirmedIssues(
    params: { productionOrderId: number; pfoId?: number | null },
    manager?: EntityManager,
  ): Promise<GoodsIssue[]> {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);
    const poIdSet = new Set(poIds);

    const confirmedStatuses = [GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED];
    const where: any[] = [
      { production_order_id: params.productionOrderId, status: In(confirmedStatuses) },
    ];
    if (params.pfoId != null) {
      where.push({ pfo_id: params.pfoId, status: In(confirmedStatuses) });
    }
    if (poIds.length > 0) {
      where.push({ po_id: In(poIds), status: In(confirmedStatuses) });
    }

    const issues = await giRepo.find({
      where,
      relations: ['items', 'items.material', 'items.product'],
      order: { created_at: 'ASC', id: 'ASC' },
    });

    const seen = new Set<number>();
    return (issues || []).filter((gi) => {
      if (seen.has(gi.id)) return false;
      seen.add(gi.id);
      return this.isGoodsIssueEligibleForOrder(
        gi,
        params.productionOrderId,
        params.pfoId,
        poIdSet,
      );
    });
  }

  async getProductionOrderAllocatedIssues(
    params: { productionOrderId: number; pfoId?: number | null; includeComponents?: boolean },
    manager?: EntityManager,
  ): Promise<GoodsIssue[]> {
    const issues = await this.getProductionOrderConfirmedIssues(params, manager);
    const itemIds = issues.flatMap((issue) => (issue.items || []).map((item) => item.id));
    const quantities = await this.getIssueAllocationQuantities(itemIds, params.productionOrderId, manager);
    // Count the full issue before filtering allocations to this order.
    const materialCounts = new Map<string, number>();
    if (params.includeComponents) {
      for (const issue of issues) for (const item of issue.items || []) {
        const key = issue.id + '/' + item.material_id;
        materialCounts.set(key, (materialCounts.get(key) ?? 0) + 1);
      }
    }
    return issues.map((issue) => ({
      ...issue,
      items: (issue.items || []).filter((item) => quantities.has(item.id) ||
        (params.includeComponents && item.product_id && !item.material_id && issue.production_order_id === params.productionOrderId))
        .map((item) => ({ ...item, quantity: quantities.get(item.id) ?? item.quantity,
          ...(params.includeComponents && { issueMaterialCount: materialCounts.get(issue.id + '/' + item.material_id) }),
        })),
    }));
  }

  readonly settleProductionCost = settleProductionCost;

  async markProductionImport(id: number, orderId: number, manager: EntityManager) {
    await manager.getRepository(StockHistory).update(id, {
      production_cost_snapshot: { production_order_id: orderId, cost_status: 'PROVISIONAL' },
    });
  }

  /**
   * GOLIVE-FIX18: Giá trị NPL thực xuất cho một lệnh sản xuất, theo đơn giá đã ghi trên StockHistory lúc xuất.
   * Phần NPL nhập trả về kho gắn mã lệnh (reference_code = mã lệnh) được trừ ra. Chỉ đọc, không ghi.
   */
  async getProductionOrderActualMaterialCost(
    order: { id: number; code: string; pfo_id?: number | null },
    manager: EntityManager,
  ): Promise<{
    components: Charge[];
    materials: ProductionMaterialCostLine[];
    returns: ProductionMaterialCostLine[];
    issued_material_cost: number;
    returned_material_cost: number;
    actual_material_cost: number;
  }> {
    const round4 = (v: number) => Math.round(v * 10000) / 10000;
    const issues = await this.getProductionOrderAllocatedIssues(
      { productionOrderId: order.id, pfoId: order.pfo_id ?? null, includeComponents: true }, manager,
    );
    const issueLines = issues.flatMap((issue) => (issue.items || [])
      .filter((item) => item.material_id && Number(item.quantity) > 0)
      .map((item) => ({ issue, item })))
      .sort((a, b) => a.item.material_id - b.item.material_id || a.item.id - b.item.id);

    const historyRepo = manager.getRepository(StockHistory);
    const issueCodes = [...new Set(issueLines.map(({ issue }) => issue.code).filter(Boolean))];
    const exports = issueCodes.length > 0
      ? await historyRepo.find({ where: { reference_code: In(issueCodes), type: 'EXPORT', item_type: 'MATERIAL' } })
      : [];
    const returnRows = order.code
      ? await historyRepo.find({ where: { reference_code: order.code, type: 'IMPORT', item_type: 'MATERIAL' } })
      : [];

    const materialIds = sortUniqueNumericIds([
      ...issueLines.map(({ item }) => item.material_id),
      ...returnRows.map((row) => Number(row.item_id)),
    ]);
    const materials = materialIds.length > 0
      ? await manager.getRepository(Material).find({ where: { id: In(materialIds) } })
      : [];
    const knownPrices = new Set(materials.filter(m => m.cost_price != null).map(m => Number(m.id)));
    const currentCost = new Map(materials.map((m) => [Number(m.id), Number(m.cost_price || 0)]));
    const hasCost = (h: StockHistory | undefined) => h != null &&
      !h.cost_inputs_snapshot?.missing_material_price && snapshotPrice(h.unit_cost) != null;

    const exportByItem = new Map<number, StockHistory>();
    const exportById = new Map<number, StockHistory>();
    for (const h of exports) {
      exportById.set(Number(h.id), h);
      const itemId = Number((h.cost_inputs_snapshot as any)?.goods_issue_item_id);
      if (Number.isSafeInteger(itemId) && itemId > 0 && hasCost(h)) exportByItem.set(itemId, h);
    }

    const materialLines: ProductionMaterialCostLine[] = issueLines.map(({ issue, item }) => {
      let source = exportByItem.get(item.id);
      if (!source) {
        // Dữ liệu cũ chưa ghi goods_issue_item_id: chỉ nhận khi phiếu có đúng một dòng xuất cùng NPL.
        const sameMaterial = exports.filter((h) => h.reference_code === issue.code &&
          Number(h.item_id) === Number(item.material_id));
        const count = (item as typeof item & { issueMaterialCount?: number }).issueMaterialCount ??
          issue.items.filter(line => line.material_id === item.material_id).length;
        const legacy = sameMaterial[0];
        if (count === 1 && sameMaterial.length === 1 &&
          legacy.cost_inputs_snapshot?.goods_issue_item_id == null && hasCost(legacy)) source = legacy;
      }
      const qty = this.round2(Number(item.quantity));
      const unitCost = source ? Number(source.unit_cost) : currentCost.get(Number(item.material_id)) ?? 0;
      return {
        material_id: Number(item.material_id),
        reference_code: issue.code ?? null,
        goods_issue_item_id: item.id,
        stock_history_id: source?.id ?? null,
        ...(!source && { estimated_amount: knownPrices.has(Number(item.material_id)) ? round4(qty * unitCost) : null }),
        qty,
        unit_cost: round4(unitCost),
        amount: round4(qty * unitCost),
        cost_source: source ? 'STOCK_HISTORY' : 'MATERIAL_CURRENT',
      };
    });

    const returnLines: ProductionMaterialCostLine[] = returnRows
      .filter((row) => Number(row.quantity) > 0)
      .sort((a, b) => Number(a.item_id) - Number(b.item_id) || Number(a.id) - Number(b.id))
      .map((row) => {
        const snap = (row.cost_inputs_snapshot || {}) as any;
        const exportRow = exportById.get(Number(snap.export_stock_history_id));
        const source = exportRow?.cost_inputs_snapshot?.missing_material_price ? undefined
          : hasCost(row) ? row : hasCost(exportRow) ? exportRow : undefined;
        const qty = this.round2(Number(row.quantity));
        const unitCost = source ? Number(source.unit_cost) : currentCost.get(Number(row.item_id)) ?? 0;
        const itemId = Number(snap.goods_issue_item_id);
        return {
          material_id: Number(row.item_id),
          reference_code: row.reference_code ?? null,
          goods_issue_item_id: Number.isSafeInteger(itemId) && itemId > 0 ? itemId : null,
          stock_history_id: row.id,
          ...(!source && { estimated_amount: knownPrices.has(Number(row.item_id)) ? round4(qty * unitCost) : null }),
          qty,
          unit_cost: round4(unitCost),
          amount: round4(qty * unitCost),
          cost_source: source ? 'STOCK_HISTORY' : 'MATERIAL_CURRENT',
        };
      });

    // A component needs an order-specific issue and a matching priced product movement.
    const parts = issues.flatMap(issue => (issue.items || [])
      .filter(item => item.product_id && Number(item.quantity) > 0)
      .map(item => ({ issue, item })));
    const movements = parts.length ? await historyRepo.find({
      where: { type: 'EXPORT', item_type: 'PRODUCT', reference_code: In(parts.map(p => p.issue.code)) },
    }) : [];
    const components: Charge[] = parts.map(({ issue, item }) => {
      const sameProduct = movements.filter(h => h.reference_code === issue.code &&
        Number(h.item_id) === Number(item.product_id));
      const uniqueLine = parts.filter(p => p.issue.id === issue.id && p.item.product_id === item.product_id).length === 1;
      const matches = sameProduct.filter(h => h.cost_inputs_snapshot?.goods_issue_item_id != null
        ? Number(h.cost_inputs_snapshot.goods_issue_item_id) === item.id
        : uniqueLine && sameProduct.length === 1 && Number(h.quantity) === Number(item.quantity));
      return { kind: 'COMPONENT', document_id: issue.id, item_id: item.id, product_id: item.product_id,
        quantity: Number(item.quantity), amount: matches.length === 1 && hasCost(matches[0])
          ? round4(Number(item.quantity) * Number(matches[0].unit_cost)) : null };
    });
    const issued = round4(materialLines.reduce((s, l) => s + l.amount, 0));
    const returned = round4(returnLines.reduce((s, l) => s + l.amount, 0));
    return {
      components,
      materials: materialLines,
      returns: returnLines,
      issued_material_cost: issued,
      returned_material_cost: returned,
      actual_material_cost: round4(Math.max(0, issued - returned)),
    };
  }

  async getReceivedProductionQuantity(
    order: { id: number; code: string; product_id: number; completion_receipt_id?: number | null },
    manager: EntityManager,
  ): Promise<number> {
    const completed = { status: GoodsReceiptStatus.COMPLETED };
    const pattern = this.exactOrderCodePattern(order.code);
    const receipts = await manager.getRepository(GoodsReceipt).find({
      where: [
        { ...completed, production_order_id: order.id },
        { ...completed, items: { production_order_id: order.id } },
        ...(order.completion_receipt_id != null ? [{ ...completed, id: order.completion_receipt_id }] : []),
        ...(pattern ? [{
          ...completed, po_id: IsNull(), pfo_id: IsNull(), production_order_id: IsNull(),
          note: Raw((alias) => `${alias} ~* :pattern`, { pattern }),
        }] : []),
      ],
      relations: ['items'],
    });
    const allocations = await manager.getRepository(ProductionOrderReceiptAllocation).find({
      where: { production_order_id: order.id, product_id: order.product_id },
    });
    const quantities = new Map(allocations.map((row) =>
      [row.goods_receipt_item_id, Number(row.allocated_quantity)],
    ));
    for (const receipt of receipts) {
      const legacyReceipt = receipt.id === order.completion_receipt_id ||
        (receipt.pfo_id == null && receipt.po_id == null && receipt.production_order_id == null &&
          this.noteContainsExactCode(receipt.note, order.code));
      for (const item of receipt.items || []) {
        if (Number(item.product_id) !== Number(order.product_id)) continue;
        const linkedOrder = item.production_order_id ?? receipt.production_order_id;
        if (linkedOrder === order.id ||
            (legacyReceipt && linkedOrder == null && Number(item.allocated_quantity || 0) === 0)) {
          quantities.set(item.id, Number(item.quantity));
        }
      }
    }
    const imports = await manager.getRepository(StockHistory).find({
      where: { type: 'IMPORT', item_type: 'PRODUCT', item_id: order.product_id, reference_code: order.code },
    });
    return this.round2([...quantities.values(), ...imports.map((row) => Number(row.quantity))]
      .reduce((sum, quantity) => sum + quantity, 0));
  }

  async returnCancelledProductionMaterials(
    order: { id: number; code: string; pfo_id?: number | null },
    consumedByIssueItem: ReadonlyMap<number, number>,
    actor: string,
    manager: EntityManager,
    period: IssueAccounting,
  ): Promise<void> {
    const issues = await this.getProductionOrderAllocatedIssues(
      { productionOrderId: order.id, pfoId: order.pfo_id }, manager,
    );
    // Giữ nguyên phân bổ nguồn để phần đã hoàn không quay lại pool NPL đã xuất của PFO.
    const returns = issues.flatMap((issue) => (issue.items || [])
      .filter((item) => item.material_id && this.isIssueItemEligibleForOrderSupplier(issue, item, null))
      .map((item) => ({
        issue,
        item,
        quantity: this.round2(Number(item.quantity) - (consumedByIssueItem.get(item.id) || 0)),
      }))).filter((line) => line.quantity > 0)
      .sort((a, b) => a.item.material_id - b.item.material_id || a.item.id - b.item.id);
    if (!returns.length) return;
    await lockRowsByIdInOrder(GoodsIssue, returns.map(({ issue }) => issue.id), manager);
    await lockRowsByIdInOrder(GoodsIssueItem, returns.map(({ item }) => item.id), manager);

    const issueCodes = [...new Set(returns.map(({ issue }) => issue.code))];
    const historyRepo = manager.getRepository(StockHistory);
    const exports = await historyRepo.find({
      where: { reference_code: In(issueCodes), type: 'EXPORT', item_type: 'MATERIAL', warehouse: 'KHO_NPL' },
    });
    const historyByItem = new Map(exports
      .filter((history) => history.unit_cost != null && history.cost_inputs_snapshot?.goods_issue_item_id != null)
      .map((history) => [Number(history.cost_inputs_snapshot.goods_issue_item_id), history]));
    const transactions =
      typeof this.financeService?.getTransactionsByRefCodes === 'function'
        ? await this.financeService.getTransactionsByRefCodes(issueCodes, manager)
        : [];
    const expenses = transactions
      .filter((tx) => tx.reference_type === 'GOODS_ISSUE_NPL' && tx.status === 'COMPLETED' && tx.type === 'EXPENSE');

    const reversalAmounts = new Map<number, number>();
    const valuedReturns = returns.map((line) => {
      const { issue, item, quantity } = line;
      const sources = expenses.filter((tx) => tx.reference_code === issue.code);
      if (sources.length > 1) {
        throw new BadRequestException(`Cần đối chiếu các bút toán xuất NPL của phiếu ${issue.code}`);
      }
      const source = sources[0];
      const sourceLine = source?.allocations?.flatMap((allocation) => allocation.issueCosts ?? [])
        .find((cost) => Number(cost.issueItemId) === item.id);
      const issueExport = historyByItem.get(item.id);
      const issueLines = exports.filter((history) => history.reference_code === issue.code);
      // Bút toán cũ chỉ có tổng vẫn xác định được đơn giá nếu phiếu chỉ xuất một dòng.
      const sourceUnitCost = sourceLine && Number(sourceLine.quantity) > 0
        ? Number(sourceLine.amount) / Number(sourceLine.quantity)
        : source && issueLines.length === 1 && Number(issueLines[0].quantity) > 0
          ? Number(source.amount) / Number(issueLines[0].quantity)
          : undefined;
      const unitCost = issueExport?.unit_cost ?? sourceUnitCost;
      if (unitCost == null || !Number.isFinite(Number(unitCost)) || Number(unitCost) < 0) {
        throw new BadRequestException(`Thiếu giá xuất gốc của phiếu ${issue.code}, dòng #${item.id}. Cần đối chiếu trước khi hủy.`);
      }
      if (source) {
        reversalAmounts.set(source.id, (reversalAmounts.get(source.id) || 0) + quantity * (sourceUnitCost ?? Number(unitCost)));
      }
      return { ...line, unitCost: Number(unitCost), sourceHistoryId: issueExport?.id ?? null };
    });

    const targets: StockLockTarget[] = valuedReturns.map(({ item }) => ({
      warehouseCode: 'KHO_NPL', itemType: 'MATERIAL', itemId: item.material_id,
    }));
    await this.assertWarehouseInTx('KHO_NPL', 'MATERIAL', manager);
    await this.lockMastersInOrder(targets, manager);
    await lockStocksInOrder(targets, manager);
    const materialRepo = manager.getRepository(Material);
    const stockRepo = manager.getRepository(InventoryStock);
    for (const { item, issue, quantity, unitCost, sourceHistoryId } of valuedReturns) {
      const material = await materialRepo.findOneByOrFail({ id: item.material_id });
      const costBefore = Number(material.cost_price || 0);
      const { stockBefore } = await computeGoodStockBefore(stockRepo, 'MATERIAL', item.material_id);
      const positiveStock = Math.max(0, stockBefore);
      const costAfter = this.round2((positiveStock * costBefore + quantity * unitCost) / (positiveStock + quantity));
      const history = await this.adjustStock(
        'IMPORT', 'MATERIAL', item.material_id, quantity, order.code,
        `Hoàn NPL khi hủy lệnh ${order.code} (phiếu xuất ${issue.code})`, 'KHO_NPL', actor, manager,
      );
      await materialRepo.update(item.material_id, { cost_price: costAfter });
      await recordCostOnStockHistory(historyRepo, history, {
        unitCost,
        costBefore,
        costAfter,
        formulaVersionId: null,
        snapshot: { goods_issue_item_id: item.id, export_stock_history_id: sourceHistoryId, production_order_id: order.id },
      });
      // GOLIVE-FIX6-REVIEW: NPL hoàn về kho khi huỷ lệnh → giảm issued_quantity (tăng returned_quantity)
      // trên nhu cầu NPL của KHSX, cùng chiều với luồng xác nhận hoàn NPL gia công.
      const pfoId = issue.pfo_id ?? order.pfo_id ?? null;
      if (pfoId != null && this.pfoExecutionService) {
        await this.pfoExecutionService.adjustIssuedQuantityOnMaterialReturn(
          Number(pfoId), item.material_id, quantity, manager,
        );
      }
    }

    const { businessDate, accounting } = period;
    for (const source of expenses) {
      const returnedAmount = transactions.filter((tx) => tx.reference_code === source.reference_code &&
        tx.reference_type === 'GOODS_RETURN_NPL' && tx.status === 'COMPLETED')
        .reduce((sum, tx) => sum + Number(tx.amount), 0);
      const amount = this.round2(Math.min(Number(source.amount) - returnedAmount, reversalAmounts.get(source.id) || 0));
      if (amount <= 0) continue;
      const allocations = (source.allocations || []).filter((allocation) => allocation.refCode && Number(allocation.amount) > 0);
      const shares = allocateShippingFee(amount, allocations.map((allocation) => ({ value: Number(allocation.amount), quantity: 0 })));
      if (period.periodError) throw period.periodError;
      await this.financeService.createTransaction({
        date: businessDate,
        business_date: businessDate,
        _resolvedPeriod: accounting,
        type: 'INCOME',
        status: 'COMPLETED',
        amount,
        reference_code: source.reference_code,
        reference_type: 'GOODS_RETURN_NPL',
        description: `Hoàn chi phí NPL của lệnh ${order.code} (phiếu xuất ${source.reference_code})`,
        allocations: allocations.map((allocation, index) => ({
          refCode: allocation.refCode,
          amount: shares[index],
          goodsIssueCode: source.reference_code,
          productionOrderId: order.id,
          nonCash: true,
        })),
        partner_name: 'Kho Nội Bộ',
        is_accounting: false,
        _autoAdjustClosedPeriod: true,
      }, manager);
    }
  }

  private async getIssueAllocationQuantities(
    itemIds: number[],
    orderId: number,
    manager?: EntityManager,
  ): Promise<Map<number, number>> {
    const repo = this.getOptionalRepo<ProductionOrderIssueAllocation>(ProductionOrderIssueAllocation, manager);
    const rows = repo && itemIds.length > 0 ? await repo.find({
      where: { production_order_id: orderId, goods_issue_item_id: In(itemIds) },
    }) : [];
    return new Map(rows.map((row) => [Number(row.goods_issue_item_id), Number(row.allocated_quantity)]));
  }

  async lockAndFetchConfirmedIssueItemsForOrder(
    itemIds: number[],
    params: { productionOrderId: number; pfoId?: number | null },
    manager: EntityManager,
  ): Promise<Map<number, { item: GoodsIssueItem; issue: GoodsIssue; lineQuantity?: number }>> {
    const uniqueSortedIds = Array.from(
      new Set(itemIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)),
    ).sort((a, b) => a - b);

    const result = new Map<number, { item: GoodsIssueItem; issue: GoodsIssue; lineQuantity?: number }>();
    if (uniqueSortedIds.length === 0) return result;

    const giItemRepo = manager.getRepository(GoodsIssueItem);
    const giRepo = manager.getRepository(GoodsIssue);
    const materialRepo = manager.getRepository(Material);
    const productRepo = manager.getRepository(Product);

    const lockedItems = await giItemRepo.find({
      where: { id: In(uniqueSortedIds) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    const issueIds = Array.from(new Set(lockedItems.map((i) => i.issue_id)));
    const issues =
      issueIds.length > 0
        ? await giRepo.find({ where: { id: In(issueIds) } })
        : [];
    const issueMap = new Map<number, GoodsIssue>(issues.map((g) => [g.id, g]));

    const materialIds = Array.from(
      new Set(lockedItems.map((i) => i.material_id).filter((id): id is number => Boolean(id))),
    );
    const productIds = Array.from(
      new Set(lockedItems.map((i) => i.product_id).filter((id): id is number => Boolean(id))),
    );
    const [materials, products] = await Promise.all([
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
    ]);
    const materialMap = new Map<number, Material>(materials.map((m) => [m.id, m]));
    const productMap = new Map<number, Product>(products.map((p) => [p.id, p]));

    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);
    const poIdSet = new Set(poIds);

    const quantities = await this.getIssueAllocationQuantities(uniqueSortedIds, params.productionOrderId, manager);
    for (const item of lockedItems) {
      const issue = issueMap.get(item.issue_id);
      if (!issue) continue;
      if (
        issue.status !== GoodsIssueStatus.CONFIRMED &&
        issue.status !== GoodsIssueStatus.DELIVERED
      ) {
        throw new BadRequestException(
          `Phiếu xuất ${issue.code} chưa xác nhận xuất kho (trạng thái: ${issue.status}), không thể dùng làm nguồn tiêu hao`,
        );
      }
      if (
        !this.isGoodsIssueEligibleForOrder(
          issue,
          params.productionOrderId,
          params.pfoId,
          poIdSet,
        )
      ) {
        throw new BadRequestException(
          `Dòng xuất #${item.id} (${issue.code}) không thuộc lệnh sản xuất này`,
        );
      }
      if (item.material_id && !item.material) {
        item.material = materialMap.get(item.material_id) as Material;
      }
      if (item.product_id && !item.product) {
        item.product = productMap.get(item.product_id) as Product;
      }
      const quantity = quantities.get(item.id);
      if (quantity !== undefined) result.set(item.id, { item: { ...item, quantity }, issue, lineQuantity: Number(item.quantity) });
    }

    return result;
  }

  async findDraftGoodsIssuesForProductionOrder(
    params: { productionOrderId: number; pfoId?: number | null },
    manager?: EntityManager,
  ): Promise<GoodsIssue[]> {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);
    const poIdSet = new Set(poIds);

    const where: any[] = [
      { production_order_id: params.productionOrderId, status: GoodsIssueStatus.DRAFT },
    ];
    if (params.pfoId != null) {
      where.push({ pfo_id: params.pfoId, status: GoodsIssueStatus.DRAFT });
    }
    if (poIds.length > 0) {
      where.push({ po_id: In(poIds), status: GoodsIssueStatus.DRAFT });
    }

    const drafts = await giRepo.find({ where });
    const seen = new Set<number>();
    return (drafts || []).filter((gi) => {
      if (seen.has(gi.id)) return false;
      seen.add(gi.id);
      return this.isGoodsIssueEligibleForOrder(
        gi,
        params.productionOrderId,
        params.pfoId,
        poIdSet,
      );
    });
  }

  async findReceiptsAndImportsForProductionOrder(
    params: {
      productionOrderId?: number;
      productionOrderCode: string;
      productId: number;
      pfoId?: number | null;
      excludeReceiptIds?: number[];
    },
    manager?: EntityManager,
  ): Promise<{
    draftReceipts: Array<{ id: number; code: string; status: string; product_quantity: number }>;
    completedReceipts: Array<{
      id: number;
      code: string;
      status: string;
      actual_receive_date: string | null;
      delivery_date: string | null;
      product_quantity: number;
    }>;
    existingStockImports: StockHistory[];
  }> {
    const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    const { poIds, directPoIds, pooledPoIds, poItemIds: pfoPoItemIds } =
      await this.getPoScopeForPfo(params.pfoId, manager);

    const legacyExcludedIds = new Set<number>(
      (params.excludeReceiptIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id)),
    );
    if (params.excludeReceiptIds === undefined) {
      try {
        const prodRepo = manager
          ? manager.getRepository<any>('ProductionOrder')
          : receiptRepo.manager?.getRepository?.<any>('ProductionOrder');
        if (prodRepo && typeof prodRepo.createQueryBuilder === 'function') {
          const linkedQb = prodRepo
            .createQueryBuilder('po')
            .select(['po.id', 'po.product_id', 'po.completion_receipt_id'])
            .where('po.completion_receipt_id IS NOT NULL')
            .andWhere('po.product_id = :productId', { productId: params.productId });
          if (params.productionOrderId != null) {
            linkedQb.andWhere('po.id != :orderId', { orderId: params.productionOrderId });
          }
          const linkedOrders = await linkedQb.getMany();
          for (const lo of linkedOrders || []) {
            if (lo?.completion_receipt_id != null) {
              legacyExcludedIds.add(Number(lo.completion_receipt_id));
            }
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated inventory unit tests without ProductionOrder metadata
      }
    }

    let candidateReceipts: GoodsReceipt[] = [];
    const hasOrderId = params.productionOrderId != null;
    const hasPfoId = params.pfoId != null;
    const hasPoIds = poIds.length > 0;
    const legacyOrderCodePattern = this.exactOrderCodePattern(params.productionOrderCode);
    if (hasOrderId || hasPfoId || hasPoIds || legacyOrderCodePattern) {
      const qb = receiptRepo
        .createQueryBuilder('r')
        .leftJoinAndSelect('r.items', 'items')
        .where('r.status IN (:...statuses)', {
          statuses: [GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED],
        });

      const clauses: string[] = [];
      const bindParams: Record<string, any> = {};
      if (hasOrderId) {
        clauses.push('items.production_order_id = :productionOrderId');
        clauses.push('(r.production_order_id = :productionOrderId AND (items.production_order_id IS NULL OR items.production_order_id = :productionOrderId))');
        bindParams.productionOrderId = params.productionOrderId;
      }
      if (hasPfoId) {
        clauses.push('(r.pfo_id = :pfoId AND r.production_order_id IS NULL AND items.production_order_id IS NULL)');
        bindParams.pfoId = params.pfoId;
      }
      if (hasPoIds) {
        clauses.push('(r.po_id IN (:...poIds) AND r.production_order_id IS NULL AND items.production_order_id IS NULL)');
        bindParams.poIds = poIds;
      }
      if (legacyOrderCodePattern) {
        clauses.push('(r.po_id IS NULL AND r.pfo_id IS NULL AND r.production_order_id IS NULL AND items.production_order_id IS NULL AND r.note ~* :legacyOrderCodePattern)');
        bindParams.legacyOrderCodePattern = legacyOrderCodePattern;
      }
      qb.andWhere(`(${clauses.join(' OR ')})`, bindParams);
      candidateReceipts = await qb.orderBy('r.id', 'ASC').getMany();
    }

    const candidateItemIds = sortUniqueNumericIds(
      (candidateReceipts || []).flatMap((r) => (r.items || []).map((it) => it.id)),
    );
    const allocRepo = this.getOptionalRepo<ProductionOrderReceiptAllocation>(
      ProductionOrderReceiptAllocation,
      manager,
    );
    const allocRows =
      allocRepo && candidateItemIds.length > 0
        ? await allocRepo.find({ where: { goods_receipt_item_id: In(candidateItemIds) } })
        : [];
    const allocatedByItem = new Map<number, number>();
    const receiptsWithAllocationsForSku = new Set<number>();
    for (const al of allocRows || []) {
      const itemId = Number(al.goods_receipt_item_id);
      allocatedByItem.set(itemId, this.round2((allocatedByItem.get(itemId) || 0) + Number(al.allocated_quantity || 0)));
      if (Number(al.product_id) === Number(params.productId)) {
        receiptsWithAllocationsForSku.add(Number(al.goods_receipt_id));
      }
    }

    const draftReceipts: Array<{ id: number; code: string; status: string; product_quantity: number }> = [];
    const completedReceipts: Array<{
      id: number;
      code: string;
      status: string;
      actual_receive_date: string | null;
      delivery_date: string | null;
      product_quantity: number;
    }> = [];

    for (const receipt of candidateReceipts || []) {
      const isPooledReceiptOnly =
        receipt.production_order_id == null &&
        (receipt.pfo_id == null || Number(receipt.pfo_id) !== Number(params.pfoId)) &&
        receipt.po_id != null &&
        pooledPoIds.has(Number(receipt.po_id)) &&
        !directPoIds.has(Number(receipt.po_id));
      const matchingItems = (receipt.items || []).filter((it) => {
        if (Number(it.product_id) !== Number(params.productId)) return false;
        if (it.production_order_id != null) {
          return params.productionOrderId == null || Number(it.production_order_id) === Number(params.productionOrderId);
        }
        if (receipt.production_order_id != null) {
          return params.productionOrderId == null || Number(receipt.production_order_id) === Number(params.productionOrderId);
        }
        if (isPooledReceiptOnly) {
          // Phiếu cũ chưa gắn dòng PO con: giữ cách đối chiếu theo PO gộp.
          return it.po_item_id == null || pfoPoItemIds.has(Number(it.po_item_id));
        }
        return true;
      });
      if (matchingItems.length === 0) continue;

      if (receipt.status === GoodsReceiptStatus.DRAFT) {
        const productQty = matchingItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
        draftReceipts.push({
          id: receipt.id,
          code: receipt.code,
          status: receipt.status,
          product_quantity: this.round2(productQty),
        });
      } else if (receipt.status === GoodsReceiptStatus.COMPLETED) {
        const hasAllocations =
          receiptsWithAllocationsForSku.has(Number(receipt.id)) ||
          matchingItems.some((it) => Number(it.allocated_quantity || 0) > 0);
        if (!hasAllocations && legacyExcludedIds.has(Number(receipt.id))) {
          continue;
        }
        const remainingQty = matchingItems.reduce((sum, it) => {
          const used = Math.max(
            allocatedByItem.get(it.id) || 0,
            Number(it.allocated_quantity || 0),
          );
          const rem = Math.max(0, this.round2(Number(it.quantity || 0) - used));
          return sum + rem;
        }, 0);
        const roundedRemaining = this.round2(remainingQty);
        if (roundedRemaining > 0) {
          completedReceipts.push({
            id: receipt.id,
            code: receipt.code,
            status: receipt.status,
            actual_receive_date: receipt.actual_receive_date || null,
            delivery_date: receipt.delivery_date || null,
            product_quantity: roundedRemaining,
          });
        }
      }
    }

    const existingStockImports = await historyRepo.find({
      where: {
        type: 'IMPORT',
        item_type: 'PRODUCT',
        item_id: params.productId,
        reference_code: params.productionOrderCode,
      },
      order: { id: 'ASC' },
    });

    return {
      draftReceipts,
      completedReceipts,
      existingStockImports: existingStockImports || [],
    };
  }

  async findProductionStockImportByRequest(clientRequestId: string, manager: EntityManager) {
    return manager.getRepository(StockHistory).findOne({
      where: { client_request_id: clientRequestId, type: 'IMPORT', item_type: 'PRODUCT' },
    });
  }

  /**
   * C1, C2, C10: Khoá GoodsReceipt + GoodsReceiptItems, kiểm tra điều kiện hợp lệ & số lượng còn lại
   * theo từng dòng/SKU, và ghi nhận phân bổ vào production_order_receipt_allocations.
   */
  async claimReceiptForProductionOrder(
    params: {
      receiptId: number;
      productionOrderId: number;
      productionOrderCode: string;
      productId: number;
      pfoId?: number | null;
      orderQuantity: number;
      explicitQuantity?: number | null;
      hasUncompletedSameSkuSiblings?: boolean;
      /** Trần lượng được nhận từ phiếu này (ngân sách còn lại của lệnh khi đối chiếu nhiều phiếu). */
      maxQuantity?: number | null;
    },
    manager: EntityManager,
  ): Promise<{ receiptId: number; receiptCode: string; allocatedQuantity: number }> {
    const receiptRepo = manager.getRepository(GoodsReceipt);
    const receiptItemRepo = manager.getRepository(GoodsReceiptItem);

    const receipt = await receiptRepo.findOne({
      where: { id: params.receiptId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!receipt || receipt.status !== GoodsReceiptStatus.COMPLETED) {
      throw new BadRequestException(
        `Phiếu nhập thành phẩm #${params.receiptId} không hợp lệ, chưa hoàn tất, hoặc không thuộc sản phẩm/lệnh này`,
      );
    }

    const allItems = await receiptItemRepo.find({
      where: { receipt_id: receipt.id },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    const { directPoIds, pooledPoIds, poItemIds: pfoPoItemIds } =
      await this.getPoScopeForPfo(params.pfoId, manager);

    const isPooledReceiptOnly =
      receipt.production_order_id == null &&
      (receipt.pfo_id == null || Number(receipt.pfo_id) !== Number(params.pfoId)) &&
      receipt.po_id != null &&
      pooledPoIds.has(Number(receipt.po_id)) &&
      !directPoIds.has(Number(receipt.po_id));

    const matchingItems = (allItems || []).filter((it) => {
      if (Number(it.product_id) !== Number(params.productId)) return false;
      if (it.production_order_id != null) {
        return Number(it.production_order_id) === Number(params.productionOrderId);
      }
      if (receipt.production_order_id != null) {
        return Number(receipt.production_order_id) === Number(params.productionOrderId);
      }
      if (isPooledReceiptOnly) {
        // Phiếu cũ chưa gắn dòng PO con: giữ cách đối chiếu theo PO gộp.
        return it.po_item_id == null || pfoPoItemIds.has(Number(it.po_item_id));
      }
      return true;
    });
    if (matchingItems.length === 0) {
      throw new BadRequestException(
        `Phiếu nhập thành phẩm #${params.receiptId} không hợp lệ, chưa hoàn tất, hoặc không thuộc sản phẩm/lệnh này`,
      );
    }

    const linkedByItemOrder = matchingItems.some(
      (it) => it.production_order_id != null && Number(it.production_order_id) === Number(params.productionOrderId),
    );
    const linkedByHeaderOrder =
      receipt.production_order_id != null && Number(receipt.production_order_id) === Number(params.productionOrderId);
    const linkedByPfo =
      receipt.production_order_id == null &&
      params.pfoId != null &&
      receipt.pfo_id != null &&
      Number(receipt.pfo_id) === Number(params.pfoId);
    const linkedByDirectPo =
      receipt.production_order_id == null &&
      receipt.po_id != null &&
      directPoIds.has(Number(receipt.po_id)) &&
      (receipt.pfo_id == null || Number(receipt.pfo_id) === Number(params.pfoId));
    const linkedByPooledPo =
      isPooledReceiptOnly &&
      (receipt.pfo_id == null || Number(receipt.pfo_id) === Number(params.pfoId));
    const explicitLegacyMatch =
      receipt.po_id == null &&
      receipt.production_order_id == null &&
      receipt.pfo_id == null &&
      this.noteContainsExactCode(receipt.note, params.productionOrderCode);

    if (!linkedByItemOrder && !linkedByHeaderOrder && !linkedByPfo && !linkedByDirectPo && !linkedByPooledPo && !explicitLegacyMatch) {
      throw new BadRequestException(
        `Phiếu nhập thành phẩm #${params.receiptId} không hợp lệ, chưa hoàn tất, hoặc không thuộc sản phẩm/lệnh này`,
      );
    }

    const matchingItemIds = matchingItems.map((it) => it.id);
    const allocRepo = this.getOptionalRepo<ProductionOrderReceiptAllocation>(
      ProductionOrderReceiptAllocation,
      manager,
    );
    const existingAllocs =
      allocRepo && matchingItemIds.length > 0
        ? await allocRepo.find({ where: { goods_receipt_item_id: In(matchingItemIds) } })
        : [];
    const allocatedByItem = new Map<number, number>();
    for (const al of existingAllocs || []) {
      allocatedByItem.set(
        Number(al.goods_receipt_item_id),
        this.round2((allocatedByItem.get(Number(al.goods_receipt_item_id)) || 0) + Number(al.allocated_quantity || 0)),
      );
    }

    // Legacy guard when completion_receipt_id was stored without allocation table rows
    if (!allocRepo || existingAllocs.length === 0) {
      try {
        const prodRepo = manager.getRepository<any>('ProductionOrder');
        if (prodRepo && typeof prodRepo.find === 'function') {
          const legacyLinked = await prodRepo.find({
            where: { completion_receipt_id: receipt.id },
          });
          const otherSameSku = (legacyLinked || []).find(
            (o: any) =>
              Number(o.id) !== Number(params.productionOrderId) &&
              Number(o.product_id) === Number(params.productId),
          );
          if (otherSameSku) {
            throw new ConflictException(
              `Phiếu nhập #${receipt.id} đã được đối chiếu cho lệnh sản xuất ${otherSameSku.code}`,
            );
          }
        }
      } catch (e) {
        if (e instanceof ConflictException) throw e;
      }
    }

    const remainingPerItem = matchingItems.map((it) => {
      const used = Math.max(allocatedByItem.get(it.id) || 0, Number(it.allocated_quantity || 0));
      const remaining = Math.max(0, this.round2(Number(it.quantity || 0) - used));
      return { item: it, used, remaining };
    });

    const availableQty = this.round2(
      remainingPerItem.reduce((sum, entry) => sum + entry.remaining, 0),
    );
    if (availableQty <= 0) {
      throw new ConflictException(
        `Phiếu nhập #${receipt.id} (${receipt.code}) đã được đối chiếu hết cho lệnh sản xuất khác`,
      );
    }

    const explicitQty =
      params.explicitQuantity !== undefined && params.explicitQuantity !== null
        ? this.round2(params.explicitQuantity)
        : null;
    const plannedQty = this.round2(params.orderQuantity);

    let targetQty = availableQty;
    if (explicitQty !== null) {
      if (!Number.isFinite(explicitQty) || explicitQty <= 0 || explicitQty > availableQty) {
        throw new BadRequestException(
          `Lượng thực nhận (${explicitQty}) không khớp lượng còn lại trên phiếu ${receipt.code} (${availableQty})`,
        );
      }
      if (explicitQty !== availableQty) {
        const isPartialSplitForOrder =
          explicitQty < availableQty && explicitQty === plannedQty;
        if (!isPartialSplitForOrder) {
          throw new BadRequestException(
            `Lượng thực nhận (${explicitQty}) không khớp lượng đã nhập trên phiếu ${receipt.code} (${availableQty})`,
          );
        }
      }
      targetQty = explicitQty;
    } else if (params.hasUncompletedSameSkuSiblings && plannedQty > 0 && availableQty > plannedQty) {
      targetQty = plannedQty;
    }
    if (params.maxQuantity !== undefined && params.maxQuantity !== null && Number.isFinite(Number(params.maxQuantity))) {
      const cap = this.round2(Math.max(0, Number(params.maxQuantity)));
      if (cap <= 0) {
        throw new BadRequestException(
          `Lệnh sản xuất ${params.productionOrderCode} đã nhận đủ số lượng, không cần đối chiếu thêm phiếu ${receipt.code}`,
        );
      }
      targetQty = this.round2(Math.min(targetQty, cap));
    }

    let left = targetQty;
    const allocsToSave: ProductionOrderReceiptAllocation[] = [];
    for (const entry of remainingPerItem) {
      if (left <= 0) break;
      if (entry.remaining <= 0) continue;
      const take = this.round2(Math.min(left, entry.remaining));
      if (take <= 0) continue;

      entry.item.allocated_quantity = this.round2(entry.used + take);
      await receiptItemRepo.save(entry.item);

      if (allocRepo) {
        allocsToSave.push(
          allocRepo.create({
            production_order_id: params.productionOrderId,
            goods_receipt_id: receipt.id,
            goods_receipt_item_id: entry.item.id,
            product_id: params.productId,
            allocated_quantity: take,
            cost_status: 'PROVISIONAL',
          }),
        );
      }
      left = this.round2(left - take);
    }

    if (allocRepo && allocsToSave.length > 0) {
      await allocRepo.save(allocsToSave);
    }

    return {
      receiptId: receipt.id,
      receiptCode: receipt.code,
      allocatedQuantity: this.round2(targetQty - left),
    };
  }

  async hasOpenPurchaseOrdersForPfo(
    pfoId?: number | null,
    manager?: EntityManager,
  ): Promise<boolean> {
    if (!pfoId) return false;
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const pos = await poRepo.find({ where: { pfo_id: pfoId } });
    return (pos || []).some(
      (po) =>
        po.status !== POStatus.CANCELLED &&
        po.status !== POStatus.DELIVERED &&
        po.status !== POStatus.COMPLETED,
    );
  }

  async getMaterialWarehouseStocks(
    materialIds: number[],
    warehouseCode = 'KHO_NPL',
    manager?: EntityManager,
  ): Promise<Record<number, number>> {
    const cleanIds = Array.from(
      new Set(materialIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)),
    );
    const result: Record<number, number> = {};
    if (cleanIds.length === 0) return result;

    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const rows = await stockRepo.find({
      where: {
        item_type: 'MATERIAL',
        item_id: In(cleanIds),
        warehouse_code: warehouseCode,
      },
    });
    for (const r of rows || []) {
      result[Number(r.item_id)] = Number(r.quantity || 0);
    }
    return result;
  }
  async getExportStockHistoryByReferenceCodes(
    referenceCodes: string[],
    manager?: EntityManager,
  ): Promise<StockHistory[]> {
    if (!referenceCodes || referenceCodes.length === 0) return [];
    const repo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    return repo.find({
      where: {
        type: 'EXPORT',
        item_type: 'PRODUCT',
        reference_code: In(referenceCodes),
      },
      order: { id: 'ASC' },
    });
  }

  async getPosCheckoutStockHistories(
    fromDate: Date,
    toDate: Date,
    manager?: EntityManager,
  ): Promise<StockHistory[]> {
    const repo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    return repo.find({
      where: {
        type: 'EXPORT',
        item_type: 'PRODUCT',
        reference_code: 'POS-CHECKOUT',
        warehouse: 'KHO_TP',
        created_at: Between(fromDate, toDate),
      },
      order: { id: 'ASC' },
    });
  }

  /** Sum PRODUCT stock quantities per item_id across internal warehouses, excluding KHO_MAU. */
  async getProductStockTotals(productIds: number[]): Promise<Map<number, number>> {
    const ids = [...new Set(productIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    const stockMap = new Map<number, number>();
    if (ids.length === 0) return stockMap;

    const batchSize = 1000;
    for (let offset = 0; offset < ids.length; offset += batchSize) {
      const batchIds = ids.slice(offset, offset + batchSize);
      const rows = await this.stockRepo
        .createQueryBuilder('s')
        .select('s.item_id', 'item_id')
        .addSelect('COALESCE(SUM(s.quantity), 0)', 'total_quantity')
        .where('s.item_type = :itemType', { itemType: 'PRODUCT' })
        .andWhere('s.item_id IN (:...ids)', { ids: batchIds })
        .andWhere('s.warehouse_code <> :sampleWarehouse', { sampleWarehouse: 'KHO_MAU' })
        .groupBy('s.item_id')
        .getRawMany<{ item_id: string | number; total_quantity: string | number }>();

      for (const row of rows) {
        stockMap.set(Number(row.item_id), Number(row.total_quantity || 0));
      }
    }
    return stockMap;
  }

  private pendingReceiptWhere() {
    return { status: GoodsReceiptStatus.DRAFT };
  }

  async countPendingReceipts() {
    return { count: await this.receiptRepo.countBy(this.pendingReceiptWhere()) };
  }

  private pendingDeliveryWhere() {
    return { status: 'PENDING_EXPORT' } as const;
  }

  async countPendingDeliveries() {
    return { count: await this.deliveryRepo.countBy(this.pendingDeliveryWhere()) };
  }

  /** Sum PRODUCT stock quantities per item_id for KHO_TP and all internal warehouses excluding KHO_MAU. */
  async getProductStockTotalsWithTp(
    productIds: number[],
  ): Promise<{ tp: Map<number, number>; all: Map<number, number> }> {
    const ids = [...new Set(productIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    const tp = new Map<number, number>();
    const all = new Map<number, number>();
    if (ids.length === 0) return { tp, all };

    const batchSize = 1000;
    for (let offset = 0; offset < ids.length; offset += batchSize) {
      const batchIds = ids.slice(offset, offset + batchSize);
      const rows = await this.stockRepo
        .createQueryBuilder('s')
        .select('s.item_id', 'item_id')
        .addSelect(
          'COALESCE(SUM(CASE WHEN s.warehouse_code = :tpWarehouse THEN s.quantity ELSE 0 END), 0)',
          'tp_quantity',
        )
        .addSelect('COALESCE(SUM(s.quantity), 0)', 'all_quantity')
        .where('s.item_type = :itemType', { itemType: 'PRODUCT' })
        .andWhere('s.item_id IN (:...ids)', { ids: batchIds })
        .andWhere('s.warehouse_code <> :sampleWarehouse', { sampleWarehouse: 'KHO_MAU' })
        .setParameter('tpWarehouse', 'KHO_TP')
        .groupBy('s.item_id')
        .getRawMany<{
          item_id: string | number;
          tp_quantity: string | number;
          all_quantity: string | number;
        }>();

      for (const row of rows) {
        const itemId = Number(row.item_id);
        tp.set(itemId, Number(row.tp_quantity || 0));
        all.set(itemId, Number(row.all_quantity || 0));
      }
    }
    return { tp, all };
  }
}
