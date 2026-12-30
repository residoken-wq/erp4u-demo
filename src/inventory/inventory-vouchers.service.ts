import { isDeadlockError } from '../common/deadlock.filter';
import { randomCodeSuffix } from '../common/utils/document-code.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';

export const VOUCHER_LIST_LIMIT = 500;
import * as dayjs from 'dayjs';
import {
  InventoryVoucher,
  InventoryVoucherStatus,
  InventoryVoucherType,
} from './entities/inventory-voucher.entity';
import { InventoryVoucherItem } from './entities/inventory-voucher-item.entity';
import { InventoryStock } from './inventory-stock.entity';
import { StockHistory } from './stock-history.entity';
import { Warehouse } from './entities/warehouse.entity';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { Category } from '../categories/category.entity';
import { InventoryService } from './inventory.service';
import { InventoryAdjustmentRequestsService } from './inventory-adjustment-requests.service';
import { WarehousesService } from './warehouses.service';
import { assertNotComboProduct, lockMastersInOrder } from './inventory-lock.helper';
import { FinanceService } from '../finance/finance.service';
import {
  STOCKTAKE_SHORTAGE_REFERENCE_TYPE,
  STOCKTAKE_SURPLUS_REFERENCE_TYPE,
} from '../finance/cash-account.utils';
import { todayVN, toBusinessDate } from '../common/business-date';
import { resolveMaterialUnitCost } from './material-unit-cost';
import { SystemService } from '../system/system.service';
import { InventoryAdjustmentRequest } from './entities/inventory-adjustment-request.entity';
import { INVENTORY_REVERSAL_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { acquireClientRequestLock } from '../common/utils/client-request-id.util';

export interface ReverseInventoryVoucherDto {
  reason?: string | null;
  note?: string | null;
  effective_date?: string;
}

export type StocktakeScopeType = 'ALL' | 'PRODUCT' | 'MATERIAL' | 'CATEGORY' | 'CUSTOM';

export interface VoucherItemInput {
  warehouse_code?: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  quantity?: number;
  counted_quantity?: number | null;
  unit_cost?: number;
  note?: string | null;
}

export interface CreateInventoryVoucherDto {
  code?: string;
  voucher_type?: InventoryVoucherType | string;
  warehouse_code: string;
  effective_date?: string;
  import_batch_key?: string | null;
  scope_type?: StocktakeScopeType | string | null;
  scope_category?: string | null;
  only_in_stock?: boolean;
  note?: string | null;
  items?: VoucherItemInput[];
}

export interface UpdateInventoryVoucherDto {
  warehouse_code?: string;
  effective_date?: string;
  import_batch_key?: string | null;
  note?: string | null;
  items?: VoucherItemInput[];
}

export interface UpdateVoucherCountsDto {
  note?: string | null;
  items: Array<{
    id?: number;
    warehouse_code?: string;
    item_type: 'PRODUCT' | 'MATERIAL';
    item_id: number;
    counted_quantity: number | null;
    note?: string | null;
  }>;
}

export interface StocktakeLineInput {
  id?: number;
  warehouse_code: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code?: string | null;
  item_name?: string | null;
  unit?: string | null;
  book_quantity: number | null;
  counted_quantity: number | null;
  unit_cost?: number;
  snapshot_at?: Date | string | null;
  snapshot_history_id?: number | null;
  note?: string | null;
}

export interface StocktakeLineResult {
  id?: number;
  line_no: number;
  warehouse_code: string;
  warehouse_name: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  item_name: string;
  unit: string;
  book_quantity: number;
  counted_quantity: number | null;
  is_counted: boolean;
  variance_qty: number | null;
  unit_cost: number;
  variance_value: number;
  current_live_warehouse_qty: number;
  snapshot_at: Date | string | null;
  snapshot_history_id: number | null;
  latest_history_id: number;
  latest_history_at: Date | string | null;
  has_moved_after_snapshot: boolean;
  eligible: boolean;
  conflict_reason: string | null;
  note: string | null;
}

export interface StocktakeReconciliationResult {
  voucher_type: 'COUNT';
  status: string;
  snapshot_at: Date | string | null;
  lines: StocktakeLineResult[];
  summary: {
    total_lines: number;
    counted_lines: number;
    uncounted_lines: number;
    changed_after_snapshot_lines: number;
    eligible_lines: number;
    conflict_lines: number;
    total_book_qty: number;
    total_counted_qty: number;
    total_variance_qty: number;
    surplus_lines: number;
    shortage_lines: number;
    matched_lines: number;
    can_post: boolean;
    can_post_by_viewer?: boolean;
    post_block_reason?: string | null;
  };
}

export interface StocktakeBookingWarning {
  warehouse_code: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  item_name: string;
  new_quantity: number;
  total_stock_after: number;
  reserved_quantity: number;
  shortage_vs_reserved: number;
  message: string;
}

export interface VoucherActor {
  id?: number | null;
  name?: string;
  can_view_cost?: boolean;
}

export interface ReconciliationLineInput {
  warehouse_code: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code?: string | null;
  item_name?: string | null;
  unit?: string | null;
  quantity: number;
  unit_cost: number;
  book_quantity?: number | null;
  note?: string | null;
}

export interface ReconciliationLineResult {
  line_no: number;
  warehouse_code: string;
  warehouse_name: string;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  item_name: string;
  unit: string;
  opening_qty: number;
  unit_cost: number;
  line_value: number;
  before_warehouse_qty: number;
  projected_warehouse_qty: number;
  current_live_warehouse_qty: number;
  before_total_qty: number;
  projected_total_qty: number;
  has_history: boolean;
  history_count: number;
  eligible: boolean;
  conflict_reason: string | null;
  note: string | null;
}

export interface OpeningReconciliationResult {
  status: string;
  lines: ReconciliationLineResult[];
  summary: {
    total_lines: number;
    eligible_lines: number;
    conflict_lines: number;
    total_quantity: number;
    total_value: number;
    before_warehouse_total_qty: number;
    after_warehouse_total_qty: number;
    delta_qty: number;
    can_post: boolean;
  };
}

function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function buildStockKey(
  warehouseCode: string,
  itemType: 'PRODUCT' | 'MATERIAL',
  itemId: number,
): string {
  return `${warehouseCode}::${itemType}::${Number(itemId)}`;
}

export function buildMasterKey(
  itemType: 'PRODUCT' | 'MATERIAL',
  itemId: number,
): string {
  return `${itemType}::${Number(itemId)}`;
}

export function buildLatestHistoryMapFromRows(
  rows: Array<{
    warehouse: string;
    item_type: 'PRODUCT' | 'MATERIAL';
    item_id: number;
    id?: number;
    created_at?: Date | string | null;
  }>,
): Map<string, { max_id: number; latest_at: Date | null }> {
  const latestHistoryMap = new Map<string, { max_id: number; latest_at: Date | null }>();
  for (const h of rows) {
    const key = buildStockKey(h.warehouse, h.item_type, h.item_id);
    const prev = latestHistoryMap.get(key);
    const hId = Number(h.id || 0);
    const hAt = h.created_at ? new Date(h.created_at) : null;
    if (!prev) {
      latestHistoryMap.set(key, { max_id: hId, latest_at: hAt });
    } else {
      const nextMaxId = Math.max(prev.max_id, hId);
      const nextLatestAt =
        hAt && (!prev.latest_at || hAt.getTime() > prev.latest_at.getTime()) ? hAt : prev.latest_at;
      latestHistoryMap.set(key, { max_id: nextMaxId, latest_at: nextLatestAt });
    }
  }
  return latestHistoryMap;
}

export function buildLatestHistoryMapFromAggregated(
  rows: Array<{
    warehouse: string;
    item_type: 'PRODUCT' | 'MATERIAL';
    item_id: number | string;
    max_id: number | string | null;
    latest_at: Date | string | null;
  }>,
): Map<string, { max_id: number; latest_at: Date | null }> {
  const latestHistoryMap = new Map<string, { max_id: number; latest_at: Date | null }>();
  for (const r of rows) {
    if (!r?.warehouse || !r?.item_type || r?.item_id === undefined || r?.item_id === null) continue;
    const key = buildStockKey(r.warehouse, r.item_type, Number(r.item_id));
    latestHistoryMap.set(key, {
      max_id: Number(r.max_id || 0),
      latest_at: r.latest_at ? new Date(r.latest_at) : null,
    });
  }
  return latestHistoryMap;
}

/**
 * Q5: Kiểm tra biến động sau mốc chụp số sổ.
 * Khi đã có snapshot_history_id, chỉ dựa vào chênh lệch tồn hoặc StockHistory.id mới hơn
 * để tránh báo nhầm khi đồng hồ DB lệch với đồng hồ app. Chỉ fallback theo timestamp khi snapshot_history_id == null.
 */
export function hasStocktakeLineMoved(params: {
  liveQty: number;
  bookQty: number;
  snapshotHistoryId: number | null;
  latestHistoryId: number;
  snapshotAt: Date | string | null;
  latestHistoryAt: Date | string | null;
}): boolean {
  const liveQty = round2(params.liveQty);
  const bookQty = round2(params.bookQty);
  if (liveQty !== bookQty) return true;

  if (params.snapshotHistoryId !== null && params.snapshotHistoryId !== undefined) {
    return Number(params.latestHistoryId || 0) > Number(params.snapshotHistoryId);
  }

  const snapMs = params.snapshotAt ? new Date(params.snapshotAt).getTime() : NaN;
  const latestMs = params.latestHistoryAt ? new Date(params.latestHistoryAt).getTime() : NaN;
  return Number.isFinite(snapMs) && Number.isFinite(latestMs) && latestMs > snapMs;
}

/**
 * Pure helper computing before/after stock reconciliation & conflict detection for OPENING vouchers.
 */
export function computeOpeningReconciliation(params: {
  status: string;
  lines: ReconciliationLineInput[];
  warehouseStockMap: Map<string, number>;
  masterStockMap: Map<string, { code: string; name: string; unit: string; quantity_in_stock: number }>;
  historyCountMap: Map<string, number>;
  warehouseMap: Map<string, { name: string; is_active: boolean }>;
}): OpeningReconciliationResult {
  const { status, lines, warehouseStockMap, masterStockMap, historyCountMap, warehouseMap } = params;
  const isPosted = status === InventoryVoucherStatus.POSTED;

  const seenKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  for (const line of lines) {
    const key = buildStockKey(line.warehouse_code, line.item_type, line.item_id);
    if (seenKeys.has(key)) {
      duplicateKeys.add(key);
    }
    seenKeys.add(key);
  }

  const distinctBeforeWhTotals = new Map<string, number>();
  const distinctAfterWhTotals = new Map<string, number>();

  const resultLines: ReconciliationLineResult[] = lines.map((line, index) => {
    const stockKey = buildStockKey(line.warehouse_code, line.item_type, line.item_id);
    const masterKey = buildMasterKey(line.item_type, line.item_id);
    const master = masterStockMap.get(masterKey);
    const wh = warehouseMap.get(line.warehouse_code);

    const openingQty = round2(Number(line.quantity || 0));
    const unitCost = round2(Number(line.unit_cost || 0));
    const lineValue = round2(openingQty * unitCost);
    const liveWhQty = round2(warehouseStockMap.get(stockKey) ?? 0);
    const historyCount = historyCountMap.get(stockKey) ?? 0;
    const hasHistory = historyCount > 0;
    const liveTotalQty = round2(master?.quantity_in_stock ?? 0);

    const beforeWhQty = isPosted
      ? round2(line.book_quantity !== null && line.book_quantity !== undefined ? Number(line.book_quantity) : 0)
      : liveWhQty;
    const projectedWhQty = round2(beforeWhQty + openingQty);

    const beforeTotalQty = isPosted ? round2(liveTotalQty - (line.warehouse_code === 'KHO_MAU' ? 0 : openingQty)) : liveTotalQty;
    const projectedTotalQty = isPosted
      ? liveTotalQty
      : round2(liveTotalQty + (line.warehouse_code === 'KHO_MAU' ? 0 : openingQty));

    let conflictReason: string | null = null;
    if (!isPosted) {
      if (!master) {
        conflictReason = 'Mã hàng không tồn tại';
      } else if (!wh) {
        conflictReason = `Kho ${line.warehouse_code} không tồn tại`;
      } else if (!wh.is_active) {
        conflictReason = `Kho ${wh.name} (${line.warehouse_code}) đã ngừng hoạt động`;
      } else if (duplicateKeys.has(stockKey)) {
        conflictReason = 'Dòng bị trùng kho và mã hàng trong cùng phiếu';
      } else if (openingQty < 0 || unitCost < 0) {
        conflictReason = 'Số lượng hoặc đơn giá vốn không được âm';
      } else if (hasHistory) {
        conflictReason = `Đã có ${historyCount} giao dịch StockHistory tại kho ${line.warehouse_code}`;
      } else if (liveWhQty !== 0) {
        conflictReason = `Kho ${line.warehouse_code} đã có số dư tồn hiện tại (${liveWhQty})`;
      }
    }

    if (!distinctBeforeWhTotals.has(stockKey)) {
      distinctBeforeWhTotals.set(stockKey, beforeWhQty);
      distinctAfterWhTotals.set(stockKey, projectedWhQty);
    } else if (!isPosted) {
      // Accumulate if malformed duplicate lines exist in preview
      distinctAfterWhTotals.set(stockKey, round2((distinctAfterWhTotals.get(stockKey) ?? 0) + openingQty));
    }

    return {
      line_no: index + 1,
      warehouse_code: line.warehouse_code,
      warehouse_name: wh?.name || line.warehouse_code,
      item_type: line.item_type,
      item_id: Number(line.item_id),
      item_code: line.item_code || master?.code || `#${line.item_id}`,
      item_name: line.item_name || master?.name || '',
      unit: line.unit || master?.unit || '',
      opening_qty: openingQty,
      unit_cost: unitCost,
      line_value: lineValue,
      before_warehouse_qty: beforeWhQty,
      projected_warehouse_qty: projectedWhQty,
      current_live_warehouse_qty: liveWhQty,
      before_total_qty: beforeTotalQty,
      projected_total_qty: projectedTotalQty,
      has_history: hasHistory,
      history_count: historyCount,
      eligible: conflictReason === null,
      conflict_reason: conflictReason,
      note: line.note ?? null,
    };
  });

  const eligibleLines = resultLines.filter((l) => l.eligible).length;
  const conflictLines = resultLines.length - eligibleLines;
  const totalQuantity = round2(resultLines.reduce((sum, l) => sum + l.opening_qty, 0));
  const totalValue = round2(resultLines.reduce((sum, l) => sum + l.line_value, 0));
  const beforeWarehouseTotalQty = round2(
    Array.from(distinctBeforeWhTotals.values()).reduce((sum, v) => sum + v, 0),
  );
  const afterWarehouseTotalQty = round2(
    Array.from(distinctAfterWhTotals.values()).reduce((sum, v) => sum + v, 0),
  );
  const deltaQty = round2(afterWarehouseTotalQty - beforeWarehouseTotalQty);

  return {
    status,
    lines: resultLines,
    summary: {
      total_lines: resultLines.length,
      eligible_lines: eligibleLines,
      conflict_lines: conflictLines,
      total_quantity: totalQuantity,
      total_value: totalValue,
      before_warehouse_total_qty: beforeWarehouseTotalQty,
      after_warehouse_total_qty: afterWarehouseTotalQty,
      delta_qty: deltaQty,
      can_post:
        status === InventoryVoucherStatus.DRAFT &&
        resultLines.length > 0 &&
        conflictLines === 0,
    },
  };
}

/**
 * Pure helper computing stocktake variance & Q5 movement-after-snapshot conflict detection for COUNT vouchers.
 */
export function computeStocktakeReconciliation(params: {
  status: string;
  voucherSnapshotAt?: Date | string | null;
  lines: StocktakeLineInput[];
  warehouseStockMap: Map<string, number>;
  masterStockMap: Map<string, { code: string; name: string; unit: string; quantity_in_stock: number }>;
  latestHistoryMap: Map<string, { max_id: number; latest_at: Date | string | null }>;
  warehouseMap: Map<string, { name: string; is_active: boolean }>;
}): StocktakeReconciliationResult {
  const {
    status,
    voucherSnapshotAt = null,
    lines,
    warehouseStockMap,
    masterStockMap,
    latestHistoryMap,
    warehouseMap,
  } = params;
  const isPosted = status === InventoryVoucherStatus.POSTED;

  const seenKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  for (const line of lines) {
    const key = buildStockKey(line.warehouse_code, line.item_type, line.item_id);
    if (seenKeys.has(key)) {
      duplicateKeys.add(key);
    }
    seenKeys.add(key);
  }

  const resultLines: StocktakeLineResult[] = lines.map((line, index) => {
    const stockKey = buildStockKey(line.warehouse_code, line.item_type, line.item_id);
    const masterKey = buildMasterKey(line.item_type, line.item_id);
    const master = masterStockMap.get(masterKey);
    const wh = warehouseMap.get(line.warehouse_code);

    const bookQty = round2(Number(line.book_quantity ?? 0));
    const hasCounted = line.counted_quantity !== null && line.counted_quantity !== undefined;
    const countedQty = hasCounted ? round2(Number(line.counted_quantity)) : null;
    const varianceQty = countedQty !== null ? round2(countedQty - bookQty) : null;
    const unitCost = round2(Number(line.unit_cost || 0));
    const varianceValue = varianceQty !== null ? round2(varianceQty * unitCost) : 0;
    const liveWhQty = round2(warehouseStockMap.get(stockKey) ?? 0);
    const lineSnapAt = line.snapshot_at || voucherSnapshotAt || null;
    const lineSnapHistId =
      line.snapshot_history_id !== null && line.snapshot_history_id !== undefined
        ? Number(line.snapshot_history_id)
        : null;
    const latestHist = latestHistoryMap.get(stockKey);
    const latestHistId = latestHist?.max_id ?? 0;
    const latestHistAt = latestHist?.latest_at ?? null;

    let hasMoved = false;
    if (!isPosted && status === InventoryVoucherStatus.DRAFT) {
      hasMoved = hasStocktakeLineMoved({
        liveQty: liveWhQty,
        bookQty,
        snapshotHistoryId: lineSnapHistId,
        latestHistoryId: latestHistId,
        snapshotAt: lineSnapAt,
        latestHistoryAt: latestHistAt,
      });
    }

    let conflictReason: string | null = null;
    if (!isPosted) {
      if (!master) {
        conflictReason = 'Mã hàng không tồn tại';
      } else if (!wh) {
        conflictReason = `Kho ${line.warehouse_code} không tồn tại`;
      } else if (!wh.is_active) {
        conflictReason = `Kho ${wh.name} (${line.warehouse_code}) đã ngừng hoạt động`;
      } else if (duplicateKeys.has(stockKey)) {
        conflictReason = 'Dòng bị trùng kho và mã hàng trong cùng phiếu';
      } else if (hasMoved) {
        conflictReason = `Kho đã biến động sau lúc chụp số sổ (Sổ chụp: ${bookQty}, Hiện tại: ${liveWhQty}) — cần chụp lại và đếm lại`;
      } else if (countedQty !== null && (!Number.isFinite(countedQty) || countedQty < 0)) {
        conflictReason = 'Số đếm thực tế không được âm';
      } else if (countedQty === null) {
        conflictReason = 'Chưa nhập số đếm thực tế (nhập 0 nếu thực tế bằng 0)';
      }
    }

    return {
      id: line.id,
      line_no: index + 1,
      warehouse_code: line.warehouse_code,
      warehouse_name: wh?.name || line.warehouse_code,
      item_type: line.item_type,
      item_id: Number(line.item_id),
      item_code: line.item_code || master?.code || `#${line.item_id}`,
      item_name: line.item_name || master?.name || '',
      unit: line.unit || master?.unit || '',
      book_quantity: bookQty,
      counted_quantity: countedQty,
      is_counted: countedQty !== null,
      variance_qty: varianceQty,
      unit_cost: unitCost,
      variance_value: varianceValue,
      current_live_warehouse_qty: liveWhQty,
      snapshot_at: lineSnapAt,
      snapshot_history_id: lineSnapHistId,
      latest_history_id: latestHistId,
      latest_history_at: latestHistAt,
      has_moved_after_snapshot: hasMoved,
      eligible: conflictReason === null,
      conflict_reason: conflictReason,
      note: line.note ?? null,
    };
  });

  const countedLines = resultLines.filter((l) => l.is_counted).length;
  const uncountedLines = resultLines.length - countedLines;
  const changedAfterSnapshotLines = resultLines.filter((l) => l.has_moved_after_snapshot).length;
  const eligibleLines = resultLines.filter((l) => l.eligible).length;
  const conflictLines = resultLines.length - eligibleLines;
  const totalBookQty = round2(resultLines.reduce((sum, l) => sum + l.book_quantity, 0));
  const totalCountedQty = round2(
    resultLines.reduce((sum, l) => sum + (l.counted_quantity ?? 0), 0),
  );
  const totalVarianceQty = round2(
    resultLines.reduce((sum, l) => sum + (l.variance_qty ?? 0), 0),
  );
  const surplusLines = resultLines.filter((l) => (l.variance_qty ?? 0) > 0).length;
  const shortageLines = resultLines.filter((l) => (l.variance_qty ?? 0) < 0).length;
  const matchedLines = resultLines.filter((l) => l.is_counted && l.variance_qty === 0).length;

  return {
    voucher_type: 'COUNT',
    status,
    snapshot_at: voucherSnapshotAt,
    lines: resultLines,
    summary: {
      total_lines: resultLines.length,
      counted_lines: countedLines,
      uncounted_lines: uncountedLines,
      changed_after_snapshot_lines: changedAfterSnapshotLines,
      eligible_lines: eligibleLines,
      conflict_lines: conflictLines,
      total_book_qty: totalBookQty,
      total_counted_qty: totalCountedQty,
      total_variance_qty: totalVarianceQty,
      surplus_lines: surplusLines,
      shortage_lines: shortageLines,
      matched_lines: matchedLines,
      can_post:
        status === InventoryVoucherStatus.DRAFT &&
        resultLines.length > 0 &&
        uncountedLines === 0 &&
        conflictLines === 0,
    },
  };
}

export interface StocktakeVarianceValueLine {
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  item_code: string;
  warehouse_code: string;
  variance: number;
  unit_cost: number;
  value: number;
}

/** Giá vốn hiện hành của mặt hàng (SP: cost_price; NPL: cost_price, dự phòng cost_per_unit). */
export function resolveCurrentUnitCost(master: any): number | null {
  if (!master) return null;
  const raw = 'cost_per_unit' in master ? resolveMaterialUnitCost(master) : master.cost_price;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

/** Tổng giá trị thiếu/thừa của phiếu kiểm kê, kèm chi tiết từng dòng để lưu vào bút toán. */
export function summarizeStocktakeVarianceValue(lines: StocktakeVarianceValueLine[]) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const shortage_lines = lines.filter((l) => l.variance < 0).map((l) => ({ ...l, value: r2(Math.abs(l.value)) }));
  const surplus_lines = lines.filter((l) => l.variance > 0).map((l) => ({ ...l, value: r2(Math.abs(l.value)) }));
  return {
    shortage_value: r2(shortage_lines.reduce((sum, l) => sum + l.value, 0)),
    surplus_value: r2(surplus_lines.reduce((sum, l) => sum + l.value, 0)),
    shortage_lines,
    surplus_lines,
  };
}

export const STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY = 'STOCKTAKE_REQUIRE_SEPARATE_POSTER';

@Injectable()
export class InventoryVouchersService {
  constructor(
    @InjectRepository(InventoryVoucher)
    private readonly voucherRepo: Repository<InventoryVoucher>,
    @InjectRepository(InventoryVoucherItem)
    private readonly voucherItemRepo: Repository<InventoryVoucherItem>,
    @InjectRepository(InventoryStock)
    private readonly stockRepo: Repository<InventoryStock>,
    @InjectRepository(StockHistory)
    private readonly historyRepo: Repository<StockHistory>,
    @InjectRepository(Warehouse)
    private readonly warehouseRepo: Repository<Warehouse>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Material)
    private readonly materialRepo: Repository<Material>,
    private readonly inventoryService: InventoryService,
    private readonly warehousesService: WarehousesService,
    @Optional() @Inject(forwardRef(() => FinanceService))
    private readonly financeService?: FinanceService,
    @Optional() private readonly adjustmentRequests?: InventoryAdjustmentRequestsService,
    @Optional() private readonly systemService?: SystemService,
  ) {}

  /**
   * Đọc cài đặt tách người đếm và người chốt kiểm kê.
   * Mặc định tắt; lỗi đọc cài đặt → 503 để tránh âm thầm bỏ qua kiểm soát.
   */
  async isSeparatePosterRequired(): Promise<boolean> {
    if (!this.systemService || typeof this.systemService.getValue !== 'function') return false;
    let raw: string | null | undefined;
    try {
      raw = await this.systemService.getValue(STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY);
    } catch {
      throw new ServiceUnavailableException(
        'Không đọc được cài đặt tách người đếm và người chốt kiểm kê, vui lòng thử lại sau',
      );
    }
    const normalized = String(raw ?? '').trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }

  private isSameVoucherActor(
    targetId: number | null | undefined,
    targetName: string | null | undefined,
    actor: VoucherActor,
  ): boolean {
    if (
      targetId !== null &&
      targetId !== undefined &&
      actor?.id !== null &&
      actor?.id !== undefined
    ) {
      return Number(targetId) === Number(actor.id);
    }
    const left = String(targetName ?? '').trim().toLowerCase();
    const right = String(actor?.name ?? '').trim().toLowerCase();
    if (!left || !right || left === 'system' || right === 'system') {
      return false;
    }
    return left === right;
  }

  /**
   * Điền lại người đếm cũ từ đầu phiếu cho dòng dữ liệu trước migration còn thiếu người đếm trên dòng.
   */
  private applyLegacyLineCounterFallback(
    item: Partial<Pick<InventoryVoucherItem, 'counted_quantity' | 'counted_by_id' | 'counted_by'>>,
    headerCountedById: number | null | undefined,
    headerCountedBy: string | null | undefined,
  ): void {
    if (item.counted_quantity === null || item.counted_quantity === undefined) {
      return;
    }
    const hasLineCounter =
      (item.counted_by_id !== null && item.counted_by_id !== undefined) ||
      Boolean(String(item.counted_by ?? '').trim());
    if (hasLineCounter) {
      return;
    }
    const fallbackId = headerCountedById ?? null;
    const fallbackName = String(headerCountedBy ?? '').trim() ? (headerCountedBy ?? null) : null;
    if (fallbackId !== null || fallbackName !== null) {
      item.counted_by_id = fallbackId;
      item.counted_by = fallbackName;
    }
  }

  private async stocktakePostBlockReason(
    voucher: InventoryVoucher,
    items: InventoryVoucherItem[],
    actor: VoucherActor,
  ): Promise<string | null> {
    if (voucher.voucher_type !== InventoryVoucherType.COUNT || !(await this.isSeparatePosterRequired())) {
      return null;
    }
    const sameCreator = this.isSameVoucherActor(voucher.created_by_id, voucher.created_by, actor);
    const sameHeaderCounter = this.isSameVoucherActor(
      voucher.counted_by_id,
      voucher.counted_by,
      actor,
    );
    const sameLineCounter = items.some((item) =>
      this.isSameVoucherActor(item.counted_by_id, item.counted_by, actor),
    );
    return sameCreator || sameHeaderCounter || sameLineCounter
      ? 'Người lập phiếu hoặc người nhập số đếm không được tự chốt phiếu kiểm kê'
      : null;
  }

  private normalizeDate(input?: string): string {
    const raw = (input || todayVN()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !dayjs(raw, 'YYYY-MM-DD', true).isValid()) {
      throw new BadRequestException('Ngày hiệu lực không hợp lệ (định dạng YYYY-MM-DD)');
    }
    return raw;
  }

  private generateCode(voucherType: string): string {
    const prefix =
      voucherType === InventoryVoucherType.COUNT_REVERSAL
        ? 'KKD'
        : voucherType === InventoryVoucherType.COUNT
          ? 'KK'
          : 'TDK';
    const stamp = todayVN().replace(/-/g, '');
    const rand = randomCodeSuffix();
    return `${prefix}-${stamp}-${rand}`;
  }

  private assertWarehouseAllowsType(wh: Warehouse, itemType: 'PRODUCT' | 'MATERIAL'): void {
    if (typeof this.warehousesService?.assertWarehouseAllowsItemType === 'function') {
      this.warehousesService.assertWarehouseAllowsItemType(wh, itemType);
      return;
    }
    const allowed =
      Array.isArray(wh.allowed_types) && wh.allowed_types.length > 0
        ? wh.allowed_types
        : ['PRODUCT', 'MATERIAL'];
    if (!allowed.includes(itemType)) {
      const label = itemType === 'PRODUCT' ? 'Sản phẩm (PRODUCT)' : 'Nguyên phụ liệu (MATERIAL)';
      throw new BadRequestException(
        `Kho ${wh.code} (${wh.name}) không cho phép lưu trữ ${label}`,
      );
    }
  }

  private async resolveDbNow(manager: EntityManager): Promise<Date> {
    if (typeof (manager as any)?.query === 'function') {
      try {
        const rows = await manager.query('SELECT NOW() AS now');
        if (Array.isArray(rows) && rows[0]?.now) {
          const parsed = new Date(rows[0].now);
          if (!Number.isNaN(parsed.getTime())) return parsed;
        }
      } catch {
        // Fallback to Node clock in mocked unit-test managers
      }
    }
    return new Date();
  }

  private async normalizeAndValidateItems(
    headerWarehouseCode: string,
    items: VoucherItemInput[],
    manager?: EntityManager,
    options?: {
      isCount?: boolean;
      headerWarehouse?: Warehouse;
      existingCostMap?: Map<string, number>;
      canEditCost?: boolean;
    },
  ): Promise<Partial<InventoryVoucherItem>[]> {
    const isCount = Boolean(options?.isCount);
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('Phiếu phải có ít nhất 1 dòng hàng hóa');
    }

    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;

    const productIds = Array.from(
      new Set(items.filter((i) => i.item_type === 'PRODUCT').map((i) => Number(i.item_id))),
    );
    const materialIds = Array.from(
      new Set(items.filter((i) => i.item_type === 'MATERIAL').map((i) => Number(i.item_id))),
    );

    const [products, materials] = await Promise.all([
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
    ]);

    const productMap = new Map<number, Product>(products.map((p) => [p.id, p]));
    const materialMap = new Map<number, Material>(materials.map((m) => [m.id, m]));
    const seenLineKeys = new Set<string>();
    const warehouseMap = new Map<string, Warehouse>();
    if (options?.headerWarehouse) {
      warehouseMap.set(options.headerWarehouse.code, options.headerWarehouse);
    }

    // Lock distinct line warehouses in deterministic code ASC order (T1)
    const distinctLineWhs = Array.from(
      new Set(
        items
          .map((raw) => (raw.warehouse_code || headerWarehouseCode).trim())
          .filter((code) => Boolean(code) && !warehouseMap.has(code)),
      ),
    ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const whCode of distinctLineWhs) {
      const whEntity = await this.warehousesService.assertActiveWarehouse(whCode, manager);
      warehouseMap.set(whCode, whEntity);
    }

    const normalized: Partial<InventoryVoucherItem>[] = [];
    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      if (raw.item_type !== 'PRODUCT' && raw.item_type !== 'MATERIAL') {
        throw new BadRequestException(`Dòng ${i + 1}: item_type phải là PRODUCT hoặc MATERIAL`);
      }

      const itemId = Number(raw.item_id);
      if (!Number.isSafeInteger(itemId) || itemId <= 0) {
        throw new BadRequestException(`Dòng ${i + 1}: item_id không hợp lệ`);
      }

      const lineWh = (raw.warehouse_code || headerWarehouseCode).trim();
      let lineWhEntity = warehouseMap.get(lineWh);
      if (!lineWhEntity) {
        lineWhEntity = await this.warehousesService.assertActiveWarehouse(lineWh, manager);
        warehouseMap.set(lineWh, lineWhEntity);
      }
      this.assertWarehouseAllowsType(lineWhEntity, raw.item_type);

      const lineKey = buildStockKey(lineWh, raw.item_type, itemId);
      if (seenLineKeys.has(lineKey)) {
        throw new BadRequestException(
          `Dòng ${i + 1}: bị trùng mã hàng tại kho ${lineWh} trong cùng phiếu`,
        );
      }
      seenLineKeys.add(lineKey);

      let countedQty: number | null = null;
      let qty = 0;
      if (isCount) {
        if (raw.counted_quantity !== undefined && raw.counted_quantity !== null && raw.counted_quantity !== ('' as any)) {
          const parsedCount = Number(raw.counted_quantity);
          if (!Number.isFinite(parsedCount) || parsedCount < 0) {
            throw new BadRequestException(`Dòng ${i + 1}: số đếm thực tế phải >= 0`);
          }
          countedQty = round2(parsedCount);
        }
      } else {
        qty = Number(raw.quantity);
        if (!Number.isFinite(qty) || qty < 0) {
          throw new BadRequestException(`Dòng ${i + 1}: số lượng phải >= 0`);
        }
      }

      let defaultCost = 0;
      let itemCode = '';
      let itemName = '';
      let unit = '';
      if (raw.item_type === 'PRODUCT') {
        const prod = productMap.get(itemId);
        if (!prod) {
          throw new BadRequestException(`Dòng ${i + 1}: sản phẩm #${itemId} không tồn tại`);
        }
        assertNotComboProduct(prod);
        itemCode = prod.sku;
        itemName = prod.name;
        unit = prod.unit || '';
        defaultCost = resolveCurrentUnitCost(prod) ?? 0;
      } else {
        const mat = materialMap.get(itemId);
        if (!mat) {
          throw new BadRequestException(`Dòng ${i + 1}: nguyên phụ liệu #${itemId} không tồn tại`);
        }
        itemCode = mat.code;
        itemName = mat.name;
        unit = mat.unit || '';
        defaultCost = resolveCurrentUnitCost(mat) ?? 0;
      }

      const existingCost = options?.existingCostMap?.get(lineKey);
      const canEditCost = Boolean(options?.canEditCost);
      // Người không có quyền giá vốn: bỏ qua raw.unit_cost cho cả COUNT lẫn phiếu khác,
      // giữ đơn giá đã có trên dòng (nếu có); dòng mới lấy giá vốn hiện hành từ master.
      const unitCost = !canEditCost
        ? existingCost ?? defaultCost
        : raw.unit_cost !== undefined
          ? Number(raw.unit_cost)
          : existingCost !== undefined
            ? existingCost
            : isCount
              ? defaultCost
              : 0;
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        throw new BadRequestException(`Dòng ${i + 1}: đơn giá vốn phải >= 0`);
      }

      const roundedQty = round2(qty);
      const roundedCost = round2(unitCost);
      normalized.push({
        warehouse_code: lineWh,
        item_type: raw.item_type,
        item_id: itemId,
        item_code: itemCode,
        item_name: itemName,
        unit,
        quantity: roundedQty,
        counted_quantity: isCount ? countedQty : null,
        counted_by_id: null,
        counted_by: null,
        unit_cost: roundedCost,
        total_value: round2(roundedQty * roundedCost),
        note: raw.note ? String(raw.note).trim() : null,
        line_no: i + 1,
      });
    }

    return normalized;
  }

  private async resolveScopeItemsForCount(
    warehouse: Warehouse,
    scopeType: StocktakeScopeType,
    scopeCategory: string | null,
    onlyInStock: boolean,
    manager: EntityManager,
  ): Promise<VoucherItemInput[]> {
    const allowedTypes = Array.isArray(warehouse.allowed_types) && warehouse.allowed_types.length > 0
      ? warehouse.allowed_types
      : ['PRODUCT', 'MATERIAL'];

    const productRepo = manager.getRepository(Product);
    const materialRepo = manager.getRepository(Material);
    const stockRepo = manager.getRepository(InventoryStock);

    const stockMap = new Map<string, number>();
    const stocks = await stockRepo.find({ where: { warehouse_code: warehouse.code } });
    for (const s of stocks) {
      stockMap.set(buildStockKey(s.warehouse_code, s.item_type, s.item_id), Number(s.quantity || 0));
    }

    const wantProducts =
      allowedTypes.includes('PRODUCT') &&
      (scopeType === 'ALL' || scopeType === 'PRODUCT' || scopeType === 'CATEGORY');
    const wantMaterials =
      allowedTypes.includes('MATERIAL') &&
      (scopeType === 'ALL' || scopeType === 'MATERIAL' || scopeType === 'CATEGORY');

    const normalizedCategory = scopeCategory ? scopeCategory.trim().toLowerCase() : null;
    let resolvedCategoryId: string | null = null;
    let resolvedCategoryName: string | null = null;
    if (scopeType === 'CATEGORY' && normalizedCategory) {
      try {
        const catRepo = manager.getRepository(Category);
        if (catRepo && typeof catRepo.findOne === 'function') {
          if (/^\d+$/.test(normalizedCategory)) {
            const cat = await catRepo.findOne({ where: { id: Number(normalizedCategory) } });
            if (cat) {
              resolvedCategoryId = String(cat.id);
              resolvedCategoryName = (cat.name || '').trim().toLowerCase() || null;
            }
          } else if (typeof catRepo.find === 'function') {
            const allCats = await catRepo.find();
            const matchedCat = (allCats || []).find(
              (c) => (c.name || '').trim().toLowerCase() === normalizedCategory,
            );
            if (matchedCat) {
              resolvedCategoryId = String(matchedCat.id);
              resolvedCategoryName = (matchedCat.name || '').trim().toLowerCase() || null;
            }
          }
        }
      } catch (error) {
        if (isDeadlockError(error)) throw error;
        // Ignore in isolated tests without Category repository
      }
    }
    const collected: VoucherItemInput[] = [];

    if (wantProducts) {
      const products = await productRepo.find({ order: { sku: 'ASC' } });
      for (const p of products) {
        if (p.is_active === false) continue;
        if (p.product_type === 'COMBO') continue;
        if (scopeType === 'CATEGORY' && normalizedCategory) {
          const catText = (p.category || '').trim().toLowerCase();
          const catIdText = p.category_id ? String(p.category_id) : '';
          const matchesId =
            catIdText === normalizedCategory ||
            (resolvedCategoryId !== null && catIdText === resolvedCategoryId);
          const matchesText =
            catText === normalizedCategory ||
            (resolvedCategoryName !== null && catText === resolvedCategoryName);
          if (!matchesId && !matchesText) continue;
        }
        const qty = stockMap.get(buildStockKey(warehouse.code, 'PRODUCT', p.id)) ?? 0;
        if (onlyInStock && qty === 0) continue;
        collected.push({
          warehouse_code: warehouse.code,
          item_type: 'PRODUCT',
          item_id: p.id,
          unit_cost: Number(p.cost_price || 0),
          counted_quantity: null,
        });
      }
    }

    if (wantMaterials) {
      const materials = await materialRepo.find({ order: { code: 'ASC' } });
      for (const m of materials) {
        if (scopeType === 'CATEGORY' && normalizedCategory) {
          const catText = (m.category || '').trim().toLowerCase();
          const matType = (m.material_type || '').trim().toLowerCase();
          const matchesText =
            catText === normalizedCategory ||
            matType === normalizedCategory ||
            (resolvedCategoryName !== null &&
              (catText === resolvedCategoryName || matType === resolvedCategoryName));
          if (!matchesText) continue;
        }
        const qty = stockMap.get(buildStockKey(warehouse.code, 'MATERIAL', m.id)) ?? 0;
        if (onlyInStock && qty === 0) continue;
        collected.push({
          warehouse_code: warehouse.code,
          item_type: 'MATERIAL',
          item_id: m.id,
          unit_cost: resolveMaterialUnitCost(m),
          counted_quantity: null,
        });
      }
    }

    if (collected.length === 0) {
      throw new BadRequestException(
        `Không tìm thấy mặt hàng nào thuộc phạm vi kiểm kê tại kho ${warehouse.code}`,
      );
    }

    return collected;
  }

  private applyItemTargetsFilter(
    qb: any,
    alias: string,
    targets?: Array<{ item_type: 'PRODUCT' | 'MATERIAL'; item_id: number }>,
  ): void {
    if (!targets || targets.length === 0) return;
    const productIds = Array.from(
      new Set(targets.filter((t) => t.item_type === 'PRODUCT').map((t) => Number(t.item_id))),
    );
    const materialIds = Array.from(
      new Set(targets.filter((t) => t.item_type === 'MATERIAL').map((t) => Number(t.item_id))),
    );
    if (productIds.length > 0 && materialIds.length > 0) {
      qb.andWhere(
        `((${alias}.item_type = :targetPt AND ${alias}.item_id IN (:...targetProductIds)) OR (${alias}.item_type = :targetMt AND ${alias}.item_id IN (:...targetMaterialIds)))`,
        {
          targetPt: 'PRODUCT',
          targetProductIds: productIds,
          targetMt: 'MATERIAL',
          targetMaterialIds: materialIds,
        },
      );
    } else if (productIds.length > 0) {
      qb.andWhere(`${alias}.item_type = :targetPt AND ${alias}.item_id IN (:...targetProductIds)`, {
        targetPt: 'PRODUCT',
        targetProductIds: productIds,
      });
    } else if (materialIds.length > 0) {
      qb.andWhere(`${alias}.item_type = :targetMt AND ${alias}.item_id IN (:...targetMaterialIds)`, {
        targetMt: 'MATERIAL',
        targetMaterialIds: materialIds,
      });
    }
  }

  private async fetchWarehouseStockMap(
    stockRepo: Repository<InventoryStock>,
    whCodes: string[],
    targets?: Array<{ item_type: 'PRODUCT' | 'MATERIAL'; item_id: number }>,
  ): Promise<Map<string, number>> {
    const stockMap = new Map<string, number>();
    if (whCodes.length === 0) return stockMap;

    if (
      targets &&
      targets.length > 0 &&
      typeof (stockRepo as any).createQueryBuilder === 'function'
    ) {
      const qb = stockRepo
        .createQueryBuilder('s')
        .select('s.warehouse_code', 'warehouse_code')
        .addSelect('s.item_type', 'item_type')
        .addSelect('s.item_id', 'item_id')
        .addSelect('COALESCE(SUM(s.quantity), 0)', 'quantity')
        .where('s.warehouse_code IN (:...whCodes)', { whCodes });
      this.applyItemTargetsFilter(qb, 's', targets);
      qb.groupBy('s.warehouse_code').addGroupBy('s.item_type').addGroupBy('s.item_id');
      const rows = await qb.getRawMany();
      for (const r of rows) {
        stockMap.set(
          buildStockKey(r.warehouse_code, r.item_type, Number(r.item_id)),
          round2(Number(r.quantity || 0)),
        );
      }
      return stockMap;
    }

    const stocks = await stockRepo.find({ where: { warehouse_code: In(whCodes) } });
    for (const s of stocks) {
      stockMap.set(
        buildStockKey(s.warehouse_code, s.item_type, s.item_id),
        round2(Number(s.quantity || 0)),
      );
    }
    return stockMap;
  }

  private async fetchLatestHistoryMap(
    historyRepo: Repository<StockHistory>,
    whCodes: string[],
    targets?: Array<{ item_type: 'PRODUCT' | 'MATERIAL'; item_id: number }>,
  ): Promise<Map<string, { max_id: number; latest_at: Date | null }>> {
    if (whCodes.length === 0) return new Map();

    if (typeof (historyRepo as any).createQueryBuilder === 'function') {
      const qb = historyRepo
        .createQueryBuilder('h')
        .select('h.warehouse', 'warehouse')
        .addSelect('h.item_type', 'item_type')
        .addSelect('h.item_id', 'item_id')
        .addSelect('MAX(h.id)', 'max_id')
        .addSelect('MAX(h.created_at)', 'latest_at')
        .where('h.warehouse IN (:...whCodes)', { whCodes });
      this.applyItemTargetsFilter(qb, 'h', targets);
      qb.groupBy('h.warehouse').addGroupBy('h.item_type').addGroupBy('h.item_id');
      const rawRows = await qb.getRawMany();
      return buildLatestHistoryMapFromAggregated(rawRows);
    }

    // Fallback for unit-test repository mocks without createQueryBuilder
    const historyRows = await historyRepo.find({ where: { warehouse: In(whCodes) } });
    const targetSet =
      targets && targets.length > 0
        ? new Set(targets.map((t) => buildMasterKey(t.item_type, t.item_id)))
        : null;
    const filtered = targetSet
      ? historyRows.filter((h) => targetSet.has(buildMasterKey(h.item_type, h.item_id)))
      : historyRows;
    return buildLatestHistoryMapFromRows(filtered);
  }

  private async fetchHistoryCountMap(
    historyRepo: Repository<StockHistory>,
    whCodes: string[],
    targets?: Array<{ item_type: 'PRODUCT' | 'MATERIAL'; item_id: number }>,
  ): Promise<Map<string, number>> {
    const historyCountMap = new Map<string, number>();
    if (whCodes.length === 0) return historyCountMap;

    if (typeof (historyRepo as any).createQueryBuilder === 'function') {
      const qb = historyRepo
        .createQueryBuilder('h')
        .select('h.warehouse', 'warehouse')
        .addSelect('h.item_type', 'item_type')
        .addSelect('h.item_id', 'item_id')
        .addSelect('COUNT(*)', 'history_count')
        .where('h.warehouse IN (:...whCodes)', { whCodes });
      this.applyItemTargetsFilter(qb, 'h', targets);
      qb.groupBy('h.warehouse').addGroupBy('h.item_type').addGroupBy('h.item_id');
      const rawRows = await qb.getRawMany();
      for (const r of rawRows) {
        historyCountMap.set(
          buildStockKey(r.warehouse, r.item_type, Number(r.item_id)),
          Number(r.history_count || 0),
        );
      }
      return historyCountMap;
    }

    const historyRows = await historyRepo.find({ where: { warehouse: In(whCodes) } });
    for (const h of historyRows) {
      const key = buildStockKey(h.warehouse, h.item_type, h.item_id);
      historyCountMap.set(key, (historyCountMap.get(key) || 0) + 1);
    }
    return historyCountMap;
  }

  private async getSnapshotContextMap(
    whCodes: string[],
    manager: EntityManager,
    targets?: Array<{ item_type: 'PRODUCT' | 'MATERIAL'; item_id: number }>,
  ): Promise<{
    stockMap: Map<string, number>;
    latestHistoryMap: Map<string, { max_id: number; latest_at: Date | null }>;
  }> {
    const stockRepo = manager.getRepository(InventoryStock);
    const historyRepo = manager.getRepository(StockHistory);

    const [stockMap, latestHistoryMap] = await Promise.all([
      this.fetchWarehouseStockMap(stockRepo, whCodes, targets),
      this.fetchLatestHistoryMap(historyRepo, whCodes, targets),
    ]);

    return { stockMap, latestHistoryMap };
  }

  private async attachReversalLinks(
    vouchers: InventoryVoucher[],
  ): Promise<InventoryVoucher[]> {
    if (!vouchers.length || typeof this.voucherRepo.find !== 'function') {
      return vouchers;
    }
    const ids = vouchers.map((v) => v.id).filter((id) => Number.isInteger(id) && id > 0);
    const parentIds = vouchers
      .map((v) => v.reversal_of_id)
      .filter((id): id is number => Number.isInteger(id) && id > 0);

    const [children, parents] = await Promise.all([
      ids.length
        ? this.voucherRepo.find({
            where: { reversal_of_id: In(ids) },
            select: ['id', 'code', 'effective_date', 'posted_at', 'posted_by', 'posted_by_id', 'reversal_of_id', 'reversal_reason'],
          })
        : Promise.resolve([]),
      parentIds.length
        ? this.voucherRepo.find({
            where: { id: In(parentIds) },
            select: ['id', 'code', 'effective_date'],
          })
        : Promise.resolve([]),
    ]);

    const childByOriginId = new Map<number, InventoryVoucher>();
    for (const ch of children || []) {
      if (ch.reversal_of_id) childByOriginId.set(ch.reversal_of_id, ch);
    }
    const parentById = new Map<number, InventoryVoucher>();
    for (const p of parents || []) {
      parentById.set(p.id, p);
    }

    for (const v of vouchers) {
      const reversedBy = childByOriginId.get(v.id);
      // Giữ thông tin đảo trên API mà không cập nhật bản ghi gốc.
      if (reversedBy) {
        v.is_reversed = true;
        v.reversed_by = reversedBy.posted_by;
        v.reversed_by_id = reversedBy.posted_by_id;
        v.reversed_at = reversedBy.posted_at;
        v.reversal_reason = reversedBy.reversal_reason ?? v.reversal_reason;
      }
      const reversalOf = v.reversal_of_id ? parentById.get(v.reversal_of_id) : undefined;
      (v as any).reversed_by_voucher = reversedBy
        ? {
            id: reversedBy.id,
            code: reversedBy.code,
            effective_date: reversedBy.effective_date,
            posted_at: reversedBy.posted_at,
            posted_by: reversedBy.posted_by,
          }
        : null;
      (v as any).reversal_of_voucher = reversalOf
        ? {
            id: reversalOf.id,
            code: reversalOf.code,
            effective_date: reversalOf.effective_date,
          }
        : null;
    }
    return vouchers;
  }

  async list(query?: {
    type?: string;
    status?: string;
    warehouse_code?: string;
  }): Promise<InventoryVoucher[]> {
    const qb = this.voucherRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.items', 'items')
      .orderBy('v.created_at', 'DESC')
      .addOrderBy('items.line_no', 'ASC');
    this.applyListFilters(qb, query);
    const rows = await qb.getMany();
    return this.attachReversalLinks(rows);
  }

  /**
   * Bản có trần: tối đa VOUCHER_LIST_LIMIT phiếu. Phiếu nháp (còn cần xử lý)
   * luôn được lấy trước, sau đó bù phiếu khác mới nhất trước.
   */
  async listLimited(query?: {
    type?: string;
    status?: string;
    warehouse_code?: string;
  }): Promise<{ items: InventoryVoucher[]; truncated: boolean; limit: number }> {
    const limit = VOUCHER_LIST_LIMIT;
    const fetchIds = async (draft: boolean, take: number): Promise<number[]> => {
      const qb = this.voucherRepo
        .createQueryBuilder('v')
        .select('v.id', 'id')
        .addSelect('v.created_at', 'created_at')
        .orderBy('v.created_at', 'DESC')
        .addOrderBy('v.id', 'DESC')
        .limit(take);
      this.applyListFilters(qb, query);
      if (draft) {
        qb.andWhere('v.status = :pendingStatus', { pendingStatus: InventoryVoucherStatus.DRAFT });
      } else {
        qb.andWhere('v.status <> :pendingStatus', { pendingStatus: InventoryVoucherStatus.DRAFT });
      }
      const raw = await qb.getRawMany();
      return raw.map((r: any) => Number(r.id));
    };

    const pendingIds = await fetchIds(true, limit + 1);
    let ids = pendingIds;
    if (pendingIds.length <= limit) {
      const restIds = await fetchIds(false, limit + 1 + pendingIds.length);
      const seen = new Set(pendingIds);
      ids = [...pendingIds];
      for (const id of restIds) {
        if (!seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
    }
    const truncated = ids.length > limit;
    ids = ids.slice(0, limit);
    if (ids.length === 0) {
      return { items: [], truncated: false, limit };
    }
    const rows = await this.voucherRepo
      .createQueryBuilder('v')
      .leftJoinAndSelect('v.items', 'items')
      .where('v.id IN (:...ids)', { ids })
      .getMany();
    const order = new Map(ids.map((id, i) => [id, i]));
    rows.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
    for (const r of rows) {
      r.items?.sort((x, y) => (x.line_no ?? 0) - (y.line_no ?? 0));
    }
    return { items: await this.attachReversalLinks(rows), truncated, limit };
  }

  private applyListFilters(
    qb: SelectQueryBuilder<InventoryVoucher>,
    query?: { type?: string; status?: string; warehouse_code?: string },
  ) {
    if (query?.type) {
      const types = query.type
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      if (types.length === 1) {
        qb.andWhere('v.voucher_type = :type', { type: types[0] });
      } else if (types.length > 1) {
        qb.andWhere('v.voucher_type IN (:...types)', { types });
      }
    }
    if (query?.status) {
      qb.andWhere('v.status = :status', { status: query.status });
    }
    if (query?.warehouse_code) {
      qb.andWhere('v.warehouse_code = :warehouse_code', {
        warehouse_code: query.warehouse_code,
      });
    }
    return qb;
  }

  async getById(id: number): Promise<InventoryVoucher> {
    const voucher = await this.voucherRepo.findOne({
      where: { id },
      relations: ['items'],
      order: { items: { line_no: 'ASC' } },
    });
    if (!voucher) {
      throw new NotFoundException('Phiếu kho không tồn tại');
    }
    await this.attachReversalLinks([voucher]);
    return voucher;
  }

  async create(
    dto: CreateInventoryVoucherDto,
    actor: VoucherActor = {},
  ): Promise<InventoryVoucher> {
    const voucherType = (dto.voucher_type || InventoryVoucherType.OPENING).trim().toUpperCase();
    if (
      voucherType !== InventoryVoucherType.OPENING &&
      voucherType !== InventoryVoucherType.COUNT
    ) {
      throw new BadRequestException(
        'Loại phiếu kho không hợp lệ (chỉ hỗ trợ OPENING hoặc COUNT)',
      );
    }
    const isCount = voucherType === InventoryVoucherType.COUNT;

    if (!dto.warehouse_code || typeof dto.warehouse_code !== 'string' || !dto.warehouse_code.trim()) {
      throw new BadRequestException('Chưa chọn kho');
    }
    const requestedWarehouseCode = dto.warehouse_code.trim();
    const effectiveDate = this.normalizeDate(dto.effective_date);
    const code = (dto.code || this.generateCode(voucherType)).trim().toUpperCase();
    const batchKey = dto.import_batch_key ? dto.import_batch_key.trim() : null;

    if (batchKey) {
      const existingBatch = await this.voucherRepo.findOne({
        where: { import_batch_key: batchKey },
      });
      if (existingBatch) {
        throw new ConflictException(`Khóa lần nhập "${batchKey}" đã tồn tại (${existingBatch.code})`);
      }
    }

    const existingCode = await this.voucherRepo.findOne({ where: { code } });
    if (existingCode) {
      throw new ConflictException(`Mã phiếu "${code}" đã tồn tại`);
    }

    let scopeType: StocktakeScopeType | null = null;
    let scopeCategory: string | null = null;
    if (isCount) {
      const rawScope = (dto.scope_type || (dto.items && dto.items.length > 0 ? 'CUSTOM' : 'ALL'))
        .trim()
        .toUpperCase();
      if (!['ALL', 'PRODUCT', 'MATERIAL', 'CATEGORY', 'CUSTOM'].includes(rawScope)) {
        throw new BadRequestException(
          'Phạm vi kiểm kê không hợp lệ (ALL, PRODUCT, MATERIAL, CATEGORY, CUSTOM)',
        );
      }
      scopeType = rawScope as StocktakeScopeType;
      scopeCategory = dto.scope_category ? dto.scope_category.trim() : null;
      if (scopeType === 'CATEGORY' && (!dto.items || dto.items.length === 0) && !scopeCategory) {
        throw new BadRequestException('Vui lòng chọn nhóm hàng cần kiểm kê');
      }
    }

    const actorName = actor.name || 'System';

    return this.voucherRepo.manager.transaction(async (manager) => {
      // Khoá Warehouse trong cùng transaction cho tới khi commit (T1)
      const wh = await this.warehousesService.assertActiveWarehouse(requestedWarehouseCode, manager);

      let rawItems = Array.isArray(dto.items) ? dto.items : [];
      if (isCount && rawItems.length === 0) {
        if (scopeType === 'CUSTOM') {
          throw new BadRequestException('Vui lòng chọn ít nhất 1 mặt hàng cần kiểm kê');
        }
        rawItems = await this.resolveScopeItemsForCount(
          wh,
          scopeType || 'ALL',
          scopeCategory,
          Boolean(dto.only_in_stock),
          manager,
        );
      }

      const normalizedItems = await this.normalizeAndValidateItems(
        wh.code,
        rawItems,
        manager,
        {
          isCount,
          headerWarehouse: wh,
          canEditCost: Boolean(actor?.can_view_cost),
        },
      );

      let snapshotAt: Date | null = null;
      let anyCounted = false;

      if (isCount) {
        const whCodes = Array.from(
          new Set(normalizedItems.map((i) => i.warehouse_code || wh.code)),
        );
        const targets = normalizedItems.map((i) => ({
          item_type: i.item_type as 'PRODUCT' | 'MATERIAL',
          item_id: Number(i.item_id),
        }));
        const { stockMap, latestHistoryMap } = await this.getSnapshotContextMap(
          whCodes,
          manager,
          targets,
        );
        snapshotAt = await this.resolveDbNow(manager);

        for (const item of normalizedItems) {
          const stockKey = buildStockKey(
            item.warehouse_code || wh.code,
            item.item_type as 'PRODUCT' | 'MATERIAL',
            Number(item.item_id),
          );
          const bookQty = round2(stockMap.get(stockKey) ?? 0);
          const latestHist = latestHistoryMap.get(stockKey);
          const countedQty =
            item.counted_quantity !== null && item.counted_quantity !== undefined
              ? round2(Number(item.counted_quantity))
              : null;

          if (countedQty !== null) {
            anyCounted = true;
          }

          const varianceQty = countedQty !== null ? round2(countedQty - bookQty) : 0;
          item.book_quantity = bookQty;
          item.counted_quantity = countedQty;
          item.counted_by_id = countedQty !== null ? (actor.id ?? null) : null;
          item.counted_by = countedQty !== null ? actorName : null;
          item.quantity = varianceQty;
          item.total_value = round2(varianceQty * Number(item.unit_cost || 0));
          item.snapshot_at = snapshotAt;
          item.snapshot_history_id = latestHist?.max_id ?? 0;
        }
      }

      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);

      const voucher = vRepo.create({
        code,
        voucher_type: voucherType,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: wh.code,
        effective_date: effectiveDate,
        import_batch_key: batchKey,
        scope_type: scopeType,
        scope_category: scopeCategory,
        snapshot_at: snapshotAt,
        note: dto.note ? dto.note.trim() : null,
        created_by: actorName,
        created_by_id: actor.id ?? null,
        updated_by: actorName,
        counted_by: anyCounted ? actorName : null,
        counted_by_id: anyCounted ? (actor.id ?? null) : null,
        counted_at: anyCounted ? snapshotAt : null,
      });

      const savedVoucher = await vRepo.save(voucher);
      const itemEntities = normalizedItems.map((item) =>
        itemRepo.create({
          ...item,
          voucher_id: savedVoucher.id,
        }),
      );
      await itemRepo.save(itemEntities);

      return vRepo.findOneOrFail({
        where: { id: savedVoucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });
  }

  async update(
    id: number,
    dto: UpdateInventoryVoucherDto,
    actor: VoucherActor = {},
  ): Promise<InventoryVoucher> {
    const actorName = actor.name || 'System';

    return this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);

      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException('Chỉ được sửa phiếu ở trạng thái Nháp (DRAFT)');
      }

      const isCount = voucher.voucher_type === InventoryVoucherType.COUNT;

      const headerWh =
        dto.warehouse_code !== undefined
          ? await this.warehousesService.assertActiveWarehouse(dto.warehouse_code, manager)
          : await this.warehousesService.assertActiveWarehouse(voucher.warehouse_code, manager);
      if (dto.warehouse_code !== undefined) {
        if (isCount && dto.warehouse_code.trim() !== voucher.warehouse_code) {
          throw new BadRequestException(
            'Không thể đổi kho của phiếu kiểm kê đã chụp số sổ — vui lòng tạo phiếu mới',
          );
        }
        voucher.warehouse_code = headerWh.code;
      }

      const effectiveDate = dto.effective_date === undefined
        ? voucher.effective_date
        : this.normalizeDate(dto.effective_date);
      const refreshSnapshot = isCount && effectiveDate !== voucher.effective_date;
      voucher.effective_date = effectiveDate;

      if (dto.import_batch_key !== undefined) {
        const nextBatchKey = dto.import_batch_key ? dto.import_batch_key.trim() : null;
        if (nextBatchKey) {
          const dup = await vRepo.findOne({ where: { import_batch_key: nextBatchKey } });
          if (dup && dup.id !== voucher.id) {
            throw new ConflictException(`Khóa lần nhập "${nextBatchKey}" đã tồn tại (${dup.code})`);
          }
        }
        voucher.import_batch_key = nextBatchKey;
      }

      if (dto.note !== undefined) {
        voucher.note = dto.note ? dto.note.trim() : null;
      }
      voucher.updated_by = actorName;

      if (dto.items !== undefined || refreshSnapshot) {
        // Nạp đơn giá cũ cho cả OPENING lẫn COUNT để người không có quyền giá vốn sửa SL không làm mất giá cũ (T3)
        const existingItems = await itemRepo.find({ where: { voucher_id: voucher.id } });
        const existingMap = new Map<string, InventoryVoucherItem>(
          existingItems.map((ei) => [
            buildStockKey(ei.warehouse_code || voucher.warehouse_code, ei.item_type, ei.item_id),
            ei,
          ]),
        );
        const existingCostMap = new Map<string, number>(
          existingItems.map((ei) => [
            buildStockKey(ei.warehouse_code || voucher.warehouse_code, ei.item_type, ei.item_id),
            Number(ei.unit_cost || 0),
          ]),
        );

        const normalizedItems = dto.items === undefined ? existingItems : await this.normalizeAndValidateItems(
          voucher.warehouse_code,
          dto.items,
          manager,
          {
            isCount,
            headerWarehouse: headerWh,
            existingCostMap,
            canEditCost: Boolean(actor?.can_view_cost),
          },
        );

        if (isCount) {
          const newLineKeys = normalizedItems.filter(
            (item) =>
              refreshSnapshot || !existingMap.has(
                buildStockKey(
                  item.warehouse_code || voucher.warehouse_code,
                  item.item_type as 'PRODUCT' | 'MATERIAL',
                  Number(item.item_id),
                ),
              ),
          );
          let snapshotCtx: {
            stockMap: Map<string, number>;
            latestHistoryMap: Map<string, { max_id: number; latest_at: Date | null }>;
          } | null = null;
          if (newLineKeys.length > 0) {
            const whCodes = Array.from(
              new Set(newLineKeys.map((i) => i.warehouse_code || voucher.warehouse_code)),
            );
            const targets = newLineKeys.map((i) => ({
              item_type: i.item_type as 'PRODUCT' | 'MATERIAL',
              item_id: Number(i.item_id),
            }));
            snapshotCtx = await this.getSnapshotContextMap(whCodes, manager, targets);
          }

          const prevHeaderCountedById = voucher.counted_by_id ?? null;
          const prevHeaderCountedBy = voucher.counted_by ?? null;
          const now = await this.resolveDbNow(manager);
          let hasCountChange = false;
          for (const item of normalizedItems) {
            const stockKey = buildStockKey(
              item.warehouse_code || voucher.warehouse_code,
              item.item_type as 'PRODUCT' | 'MATERIAL',
              Number(item.item_id),
            );
            const prev = refreshSnapshot ? undefined : existingMap.get(stockKey);
            const bookQty = prev
              ? round2(Number(prev.book_quantity ?? 0))
              : round2(snapshotCtx?.stockMap.get(stockKey) ?? 0);
            const countedQty =
              !refreshSnapshot && item.counted_quantity !== null && item.counted_quantity !== undefined
                ? round2(Number(item.counted_quantity))
                : null;
            const prevCountedQty =
              prev && prev.counted_quantity !== null && prev.counted_quantity !== undefined
                ? round2(Number(prev.counted_quantity))
                : null;
            if (!refreshSnapshot && prevCountedQty !== countedQty) {
              hasCountChange = true;
            }
            if (countedQty === null) {
              item.counted_by_id = null;
              item.counted_by = null;
            } else if (!prev || prevCountedQty !== countedQty) {
              item.counted_by_id = actor.id ?? null;
              item.counted_by = actorName;
            } else {
              item.counted_by_id = prev.counted_by_id ?? null;
              item.counted_by = prev.counted_by ?? null;
            }
            const varianceQty = countedQty !== null ? round2(countedQty - bookQty) : 0;

            item.book_quantity = bookQty;
            item.counted_quantity = countedQty;
            if (!refreshSnapshot) {
              this.applyLegacyLineCounterFallback(
                item,
                prevHeaderCountedById,
                prevHeaderCountedBy,
              );
            }
            item.quantity = varianceQty;
            item.total_value = round2(varianceQty * Number(item.unit_cost || 0));
            item.snapshot_at = prev ? prev.snapshot_at ?? voucher.snapshot_at ?? now : now;
            item.snapshot_history_id = prev
              ? prev.snapshot_history_id
              : snapshotCtx?.latestHistoryMap.get(stockKey)?.max_id ?? 0;
          }

          if (!refreshSnapshot && !hasCountChange && dto.items !== undefined) {
            const nextKeys = new Set(
              normalizedItems.map((item) =>
                buildStockKey(
                  item.warehouse_code || voucher.warehouse_code,
                  item.item_type as 'PRODUCT' | 'MATERIAL',
                  Number(item.item_id),
                ),
              ),
            );
            hasCountChange = existingItems.some(
              (ei) =>
                ei.counted_quantity !== null &&
                ei.counted_quantity !== undefined &&
                !nextKeys.has(
                  buildStockKey(
                    ei.warehouse_code || voucher.warehouse_code,
                    ei.item_type,
                    ei.item_id,
                  ),
                ),
            );
          }

          if (refreshSnapshot) {
            voucher.snapshot_at = now;
            voucher.counted_by = null;
            voucher.counted_by_id = null;
            voucher.counted_at = null;
          } else if (hasCountChange) {
            voucher.counted_by = actorName;
            voucher.counted_by_id = actor.id ?? null;
            voucher.counted_at = now;
          }
        }

        await vRepo.save(voucher);
        if (dto.items === undefined) {
          await itemRepo.save(existingItems);
        } else {
          await itemRepo.delete({ voucher_id: voucher.id });
          await itemRepo.save(normalizedItems.map((item) =>
            itemRepo.create({ ...item, voucher_id: voucher.id }),
          ));
        }
      } else {
        await vRepo.save(voucher);
      }

      return vRepo.findOneOrFail({
        where: { id: voucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });
  }

  /**
   * Cập nhật số đếm thực tế cho phiếu kiểm kê (COUNT) mà vẫn giữ nguyên snapshot số sổ.
   */
  async updateCounts(
    id: number,
    dto: UpdateVoucherCountsDto,
    actor: VoucherActor = {},
  ): Promise<InventoryVoucher> {
    const actorName = actor.name || 'System';
    if (!dto || !Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('Cần cung cấp danh sách dòng số đếm');
    }

    return this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);

      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.voucher_type !== InventoryVoucherType.COUNT) {
        throw new BadRequestException('Chỉ áp dụng cập nhật số đếm cho phiếu kiểm kê (COUNT)');
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException('Chỉ được nhập số đếm cho phiếu ở trạng thái Nháp (DRAFT)');
      }

      const items = await itemRepo.find({
        where: { voucher_id: voucher.id },
        order: { line_no: 'ASC' },
      });
      const byId = new Map<number, InventoryVoucherItem>(items.map((i) => [i.id, i]));
      const byKey = new Map<string, InventoryVoucherItem>(
        items.map((i) => [
          buildStockKey(i.warehouse_code || voucher.warehouse_code, i.item_type, i.item_id),
          i,
        ]),
      );

      const prevHeaderCountedById = voucher.counted_by_id ?? null;
      const prevHeaderCountedBy = voucher.counted_by ?? null;
      let hasCountChange = false;
      for (const patch of dto.items) {
        const target =
          (patch.id ? byId.get(Number(patch.id)) : undefined) ||
          byKey.get(
            buildStockKey(
              (patch.warehouse_code || voucher.warehouse_code).trim(),
              patch.item_type,
              Number(patch.item_id),
            ),
          );
        if (!target) {
          throw new BadRequestException(
            `Không tìm thấy dòng kiểm kê (${patch.item_type} #${patch.item_id}) trong phiếu ${voucher.code}`,
          );
        }

        const prevCountedQty =
          target.counted_quantity !== null && target.counted_quantity !== undefined
            ? round2(Number(target.counted_quantity))
            : null;

        if (patch.counted_quantity === null || patch.counted_quantity === undefined || patch.counted_quantity === ('' as any)) {
          if (prevCountedQty !== null) {
            hasCountChange = true;
          }
          target.counted_quantity = null;
          target.counted_by_id = null;
          target.counted_by = null;
          target.quantity = 0;
          target.total_value = 0;
        } else {
          const val = Number(patch.counted_quantity);
          if (!Number.isFinite(val) || val < 0) {
            throw new BadRequestException(
              `Số đếm tại ${target.item_code || target.item_id} phải >= 0`,
            );
          }
          const counted = round2(val);
          const bookQty = round2(Number(target.book_quantity ?? 0));
          const variance = round2(counted - bookQty);
          target.counted_quantity = counted;
          target.quantity = variance;
          target.total_value = round2(variance * Number(target.unit_cost || 0));
          if (prevCountedQty !== counted) {
            target.counted_by_id = actor.id ?? null;
            target.counted_by = actorName;
            hasCountChange = true;
          }
        }

        if (patch.note !== undefined) {
          target.note = patch.note ? String(patch.note).trim() : null;
        }
      }

      for (const item of items) {
        this.applyLegacyLineCounterFallback(item, prevHeaderCountedById, prevHeaderCountedBy);
      }
      await itemRepo.save(items);

      if (dto.note !== undefined) {
        voucher.note = dto.note ? dto.note.trim() : null;
      }
      voucher.updated_by = actorName;
      if (hasCountChange) {
        voucher.counted_by = actorName;
        voucher.counted_by_id = actor.id ?? null;
        voucher.counted_at = new Date();
      }
      await vRepo.save(voucher);

      return vRepo.findOneOrFail({
        where: { id: voucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });
  }

  /**
   * Chụp lại số sổ cho các dòng đã biến động (hoặc toàn bộ phiếu) và xóa số đếm cũ để yêu cầu đếm lại (Q5).
   */
  async resnapshot(
    id: number,
    options: { only_changed?: boolean } = {},
    actor: VoucherActor = {},
  ): Promise<{
    message: string;
    refreshed_count: number;
    voucher: InventoryVoucher;
    reconciliation: StocktakeReconciliationResult;
  }> {
    const onlyChanged = options.only_changed !== false;
    const actorName = actor.name || 'System';

    const result = await this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);

      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.voucher_type !== InventoryVoucherType.COUNT) {
        throw new BadRequestException('Chỉ áp dụng chụp lại số sổ cho phiếu kiểm kê (COUNT)');
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException('Chỉ chụp lại số sổ khi phiếu đang ở trạng thái Nháp (DRAFT)');
      }

      const items = await itemRepo.find({
        where: { voucher_id: voucher.id },
        order: { line_no: 'ASC' },
      });
      if (items.length === 0) {
        throw new BadRequestException('Phiếu kiểm kê chưa có dòng hàng hóa');
      }

      const whCodes = Array.from(
        new Set(items.map((i) => i.warehouse_code || voucher.warehouse_code)),
      );
      const targets = items.map((i) => ({
        item_type: i.item_type as 'PRODUCT' | 'MATERIAL',
        item_id: Number(i.item_id),
      }));
      const { stockMap, latestHistoryMap } = await this.getSnapshotContextMap(
        whCodes,
        manager,
        targets,
      );
      const now = await this.resolveDbNow(manager);

      const productRepo = manager.getRepository(Product);
      const materialRepo = manager.getRepository(Material);
      const productIds = Array.from(
        new Set(items.filter((i) => i.item_type === 'PRODUCT').map((i) => Number(i.item_id))),
      );
      const materialIds = Array.from(
        new Set(items.filter((i) => i.item_type === 'MATERIAL').map((i) => Number(i.item_id))),
      );
      const [products, materials] = await Promise.all([
        productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
        materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
      ]);
      const productMap = new Map<number, Product>(products.map((p) => [p.id, p]));
      const materialMap = new Map<number, Material>(materials.map((m) => [m.id, m]));

      let refreshedCount = 0;

      for (const item of items) {
        const lineWh = item.warehouse_code || voucher.warehouse_code;
        const stockKey = buildStockKey(lineWh, item.item_type, item.item_id);
        const liveQty = round2(stockMap.get(stockKey) ?? 0);
        const bookQty = round2(Number(item.book_quantity ?? 0));
        const latestHist = latestHistoryMap.get(stockKey);
        const latestHistId = latestHist?.max_id ?? 0;
        const latestHistAt = latestHist?.latest_at ?? null;

        const snapAt = item.snapshot_at || voucher.snapshot_at || null;
        const snapHistId =
          item.snapshot_history_id !== null && item.snapshot_history_id !== undefined
            ? Number(item.snapshot_history_id)
            : null;
        const hasMoved = hasStocktakeLineMoved({
          liveQty,
          bookQty,
          snapshotHistoryId: snapHistId,
          latestHistoryId: latestHistId,
          snapshotAt: snapAt,
          latestHistoryAt: latestHistAt,
        });

        if (!onlyChanged || hasMoved) {
          if (item.item_type === 'PRODUCT') {
            const prod = productMap.get(Number(item.item_id));
            if (prod && prod.cost_price !== undefined && prod.cost_price !== null) {
              item.unit_cost = round2(Number(prod.cost_price));
            }
          } else {
            const mat = materialMap.get(Number(item.item_id));
            if (mat) {
              item.unit_cost = round2(resolveMaterialUnitCost(mat));
            }
          }
          item.book_quantity = liveQty;
          item.snapshot_at = now;
          item.snapshot_history_id = latestHistId;
          item.counted_quantity = null;
          item.counted_by_id = null;
          item.counted_by = null;
          item.quantity = 0;
          item.total_value = 0;
          refreshedCount++;
        }
      }

      if (refreshedCount > 0) {
        await itemRepo.save(items);
        voucher.snapshot_at = now;
        voucher.updated_by = actorName;
        await vRepo.save(voucher);
      }

      const saved = await vRepo.findOneOrFail({
        where: { id: voucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });

      return { saved, refreshedCount };
    });

    const preview = await this.previewSavedVoucher(result.saved.id);
    return {
      message:
        result.refreshedCount > 0
          ? `Đã chụp lại số sổ cho ${result.refreshedCount} dòng và đặt lại trạng thái chờ đếm lại`
          : 'Không có dòng nào biến động cần chụp lại',
      refreshed_count: result.refreshedCount,
      voucher: result.saved,
      reconciliation: preview.reconciliation as StocktakeReconciliationResult,
    };
  }

  async deleteDraft(id: number): Promise<{ success: boolean; message: string }> {
    return this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException(
          'Không thể xóa phiếu đã chốt — vui lòng lập phiếu điều chỉnh có kiểm soát',
        );
      }
      const res = await vRepo.delete({ id, status: InventoryVoucherStatus.DRAFT } as any);
      if (res && typeof res.affected === 'number' && res.affected === 0) {
        throw new BadRequestException(
          'Không thể xóa phiếu đã chốt — vui lòng lập phiếu điều chỉnh có kiểm soát',
        );
      }
      return { success: true, message: `Đã xóa phiếu nháp ${voucher.code}` };
    });
  }

  private async buildReconciliationForLines(
    status: string,
    lines: ReconciliationLineInput[],
    manager?: EntityManager,
  ): Promise<OpeningReconciliationResult> {
    if (lines.length === 0) {
      return computeOpeningReconciliation({
        status,
        lines: [],
        warehouseStockMap: new Map(),
        masterStockMap: new Map(),
        historyCountMap: new Map(),
        warehouseMap: new Map(),
      });
    }

    const whRepo = manager ? manager.getRepository(Warehouse) : this.warehouseRepo;
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;

    const whCodes = Array.from(new Set(lines.map((l) => l.warehouse_code)));
    const productIds = Array.from(
      new Set(lines.filter((l) => l.item_type === 'PRODUCT').map((l) => Number(l.item_id))),
    );
    const materialIds = Array.from(
      new Set(lines.filter((l) => l.item_type === 'MATERIAL').map((l) => Number(l.item_id))),
    );

    const targets = lines.map((l) => ({
      item_type: l.item_type,
      item_id: Number(l.item_id),
    }));
    const [warehouses, warehouseStockMap, products, materials, historyCountMap] = await Promise.all([
      whCodes.length > 0 ? whRepo.find({ where: { code: In(whCodes) } }) : Promise.resolve([]),
      this.fetchWarehouseStockMap(stockRepo, whCodes, targets),
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
      this.fetchHistoryCountMap(historyRepo, whCodes, targets),
    ]);

    const warehouseMap = new Map<string, { name: string; is_active: boolean }>(
      warehouses.map((w) => [w.code, { name: w.name, is_active: w.is_active }]),
    );

    const masterStockMap = new Map<
      string,
      { code: string; name: string; unit: string; quantity_in_stock: number }
    >();
    for (const p of products) {
      masterStockMap.set(buildMasterKey('PRODUCT', p.id), {
        code: p.sku,
        name: p.name,
        unit: p.unit || '',
        quantity_in_stock: Number(p.quantity_in_stock || 0),
      });
    }
    for (const m of materials) {
      masterStockMap.set(buildMasterKey('MATERIAL', m.id), {
        code: m.code,
        name: m.name,
        unit: m.unit || '',
        quantity_in_stock: Number(m.quantity_in_stock || 0),
      });
    }

    return computeOpeningReconciliation({
      status,
      lines,
      warehouseStockMap,
      masterStockMap,
      historyCountMap,
      warehouseMap,
    });
  }

  private async buildStocktakeReconciliationForLines(
    status: string,
    voucherSnapshotAt: Date | string | null,
    lines: StocktakeLineInput[],
    manager?: EntityManager,
  ): Promise<StocktakeReconciliationResult> {
    if (lines.length === 0) {
      return computeStocktakeReconciliation({
        status,
        voucherSnapshotAt,
        lines: [],
        warehouseStockMap: new Map(),
        masterStockMap: new Map(),
        latestHistoryMap: new Map(),
        warehouseMap: new Map(),
      });
    }

    const whRepo = manager ? manager.getRepository(Warehouse) : this.warehouseRepo;
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;

    const whCodes = Array.from(new Set(lines.map((l) => l.warehouse_code)));
    const productIds = Array.from(
      new Set(lines.filter((l) => l.item_type === 'PRODUCT').map((l) => Number(l.item_id))),
    );
    const materialIds = Array.from(
      new Set(lines.filter((l) => l.item_type === 'MATERIAL').map((l) => Number(l.item_id))),
    );

    const targets = lines.map((l) => ({
      item_type: l.item_type,
      item_id: Number(l.item_id),
    }));
    const [warehouses, warehouseStockMap, products, materials, latestHistoryMap] = await Promise.all([
      whCodes.length > 0 ? whRepo.find({ where: { code: In(whCodes) } }) : Promise.resolve([]),
      this.fetchWarehouseStockMap(stockRepo, whCodes, targets),
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
      this.fetchLatestHistoryMap(historyRepo, whCodes, targets),
    ]);

    const warehouseMap = new Map<string, { name: string; is_active: boolean }>(
      warehouses.map((w) => [w.code, { name: w.name, is_active: w.is_active }]),
    );

    const masterStockMap = new Map<
      string,
      { code: string; name: string; unit: string; quantity_in_stock: number }
    >();
    for (const p of products) {
      masterStockMap.set(buildMasterKey('PRODUCT', p.id), {
        code: p.sku,
        name: p.name,
        unit: p.unit || '',
        quantity_in_stock: Number(p.quantity_in_stock || 0),
      });
    }
    for (const m of materials) {
      masterStockMap.set(buildMasterKey('MATERIAL', m.id), {
        code: m.code,
        name: m.name,
        unit: m.unit || '',
        quantity_in_stock: Number(m.quantity_in_stock || 0),
      });
    }

    return computeStocktakeReconciliation({
      status,
      voucherSnapshotAt,
      lines,
      warehouseStockMap,
      masterStockMap,
      latestHistoryMap,
      warehouseMap,
    });
  }

  async previewSavedVoucher(id: number, viewer?: VoucherActor): Promise<{
    voucher: InventoryVoucher;
    reconciliation: OpeningReconciliationResult | StocktakeReconciliationResult;
  }> {
    const voucher = await this.getById(id);
    if (
      voucher.voucher_type === InventoryVoucherType.COUNT ||
      voucher.voucher_type === InventoryVoucherType.COUNT_REVERSAL
    ) {
      const stocktakeLines: StocktakeLineInput[] = (voucher.items || []).map((item) => ({
        id: item.id,
        warehouse_code: item.warehouse_code || voucher.warehouse_code,
        item_type: item.item_type,
        item_id: item.item_id,
        item_code: item.item_code,
        item_name: item.item_name,
        unit: item.unit,
        book_quantity:
          item.book_quantity !== null && item.book_quantity !== undefined
            ? Number(item.book_quantity)
            : 0,
        counted_quantity:
          item.counted_quantity !== null && item.counted_quantity !== undefined
            ? Number(item.counted_quantity)
            : null,
        unit_cost: Number(item.unit_cost || 0),
        snapshot_at: item.snapshot_at || voucher.snapshot_at,
        snapshot_history_id: item.snapshot_history_id ?? null,
        note: item.note,
      }));

      const reconciliation = await this.buildStocktakeReconciliationForLines(
        voucher.status,
        voucher.snapshot_at,
        stocktakeLines,
      );
      if (viewer && voucher.voucher_type === InventoryVoucherType.COUNT &&
          voucher.status === InventoryVoucherStatus.DRAFT) {
        const reason = await this.stocktakePostBlockReason(voucher, voucher.items || [], viewer);
        reconciliation.summary.can_post_by_viewer = reason === null;
        reconciliation.summary.post_block_reason = reason;
      }
      return { voucher, reconciliation };
    }

    const lines: ReconciliationLineInput[] = (voucher.items || []).map((item) => ({
      warehouse_code: item.warehouse_code || voucher.warehouse_code,
      item_type: item.item_type,
      item_id: item.item_id,
      item_code: item.item_code,
      item_name: item.item_name,
      unit: item.unit,
      quantity: Number(item.quantity || 0),
      unit_cost: Number(item.unit_cost || 0),
      book_quantity: item.book_quantity,
      note: item.note,
    }));

    const reconciliation = await this.buildReconciliationForLines(voucher.status, lines);
    return { voucher, reconciliation };
  }

  async previewDraftPayload(dto: {
    warehouse_code: string;
    items: VoucherItemInput[];
  }): Promise<OpeningReconciliationResult> {
    const headerWh = (dto.warehouse_code || '').trim();
    if (!headerWh) {
      throw new BadRequestException('Chưa chọn kho');
    }

    const lines: ReconciliationLineInput[] = (dto.items || []).map((item) => ({
      warehouse_code: (item.warehouse_code || headerWh).trim(),
      item_type: item.item_type,
      item_id: Number(item.item_id),
      quantity: Number(item.quantity || 0),
      unit_cost: Number(item.unit_cost || 0),
      note: item.note ?? null,
    }));

    return this.buildReconciliationForLines(InventoryVoucherStatus.DRAFT, lines);
  }

  /**
   * Chốt nguyên tử phiếu kho (INV-004 tồn đầu kỳ & INV-021 kiểm kê kho):
   * - Khoá dòng phiếu ở trạng thái DRAFT (chặn chốt hai lần)
   * - Khoá master item & kiểm tra điều kiện từng (kho, SKU/NPL)
   * - Nếu có bất kỳ dòng nào vi phạm (Q4 có StockHistory / Q5 biến động sau mốc chụp), rollback toàn bộ
   * - Ghi StockHistory với reference_code = mã phiếu
   */
  async post(
    id: number,
    actor: VoucherActor = {},
  ): Promise<{
    message: string;
    voucher: InventoryVoucher;
    reconciliation: OpeningReconciliationResult | StocktakeReconciliationResult;
    pending_approval?: boolean;
    adjustment_request_codes?: string[];
    warnings?: StocktakeBookingWarning[];
  }> {
    const actorName = actor.name || 'System';
    // Mã phiếu điều chỉnh chờ duyệt sinh ra khi chốt kiểm kê lúc bật cài đặt duyệt
    let pendingAdjustmentCodes: string[] = [];
    let bookingWarnings: StocktakeBookingWarning[] = [];

    const postedVoucher = await this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);
      const stockRepo = manager.getRepository(InventoryStock);
      const historyRepo = manager.getRepository(StockHistory);
      const productRepo = manager.getRepository(Product);
      const materialRepo = manager.getRepository(Material);

      // 1. Pessimistic write lock on voucher row (no relations so PostgreSQL FOR UPDATE works safely)
      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (
        voucher.voucher_type !== InventoryVoucherType.OPENING &&
        voucher.voucher_type !== InventoryVoucherType.COUNT
      ) {
        throw new BadRequestException('Loại phiếu kho không hỗ trợ chốt');
      }
      if (voucher.status === InventoryVoucherStatus.POSTED) {
        throw new ConflictException(
          `Phiếu ${voucher.code} đã được chốt trước đó, không thể chốt hai lần`,
        );
      }
      if (voucher.status !== InventoryVoucherStatus.DRAFT) {
        throw new BadRequestException(
          `Không thể chốt phiếu ở trạng thái ${voucher.status}`,
        );
      }

      // 2. Load items & sort deterministically (lineWh ASC, item_type ASC, item_id ASC)
      const rawItems = await itemRepo.find({
        where: { voucher_id: voucher.id },
        order: {
          warehouse_code: 'ASC',
          item_type: 'ASC',
          item_id: 'ASC',
        },
      });

      const postBlockReason = await this.stocktakePostBlockReason(voucher, rawItems, actor);
      if (postBlockReason) {
        throw new ForbiddenException(postBlockReason);
      }

      const requireApproval = voucher.voucher_type === InventoryVoucherType.COUNT && this.adjustmentRequests
        ? await this.adjustmentRequests.isApprovalRequired()
        : false;

      // Kiểm tra kỳ của ngày hiệu lực khi hạch toán chênh lệch ngay lúc chốt.
      if (voucher.voucher_type === InventoryVoucherType.COUNT && !requireApproval && this.financeService) {
        await this.financeService.assertPeriodOpenForDate(voucher.effective_date, manager, {
          contextLabel: 'chốt kiểm kê',
        });
      }

      if (!rawItems || rawItems.length === 0) {
        throw new BadRequestException('Phiếu chưa có dòng hàng hóa nào');
      }
      if (voucher.voucher_type === InventoryVoucherType.COUNT) {
        const snapshots = [voucher.snapshot_at, ...rawItems.map(item => item.snapshot_at)];
        if (snapshots.some(snapshot => snapshot && voucher.effective_date < toBusinessDate(new Date(snapshot)))) {
          throw new BadRequestException('Ngày hiệu lực không được trước ngày chụp số sổ kiểm kê');
        }
      }

      const items = [...rawItems].sort((a, b) => {
        const whA = (a.warehouse_code || voucher.warehouse_code).trim();
        const whB = (b.warehouse_code || voucher.warehouse_code).trim();
        if (whA !== whB) return whA < whB ? -1 : 1;
        if (a.item_type !== b.item_type) return a.item_type < b.item_type ? -1 : 1;
        return Number(a.item_id) - Number(b.item_id);
      });

      const seenLineKeys = new Set<string>();
      const warehouseMap = new Map<string, Warehouse>();
      const distinctWarehouses = Array.from(
        new Set([
          voucher.warehouse_code.trim(),
          ...items.map((i) => (i.warehouse_code || voucher.warehouse_code).trim()),
        ]),
      ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

      for (const whCode of distinctWarehouses) {
        const whEntity = await this.warehousesService.assertActiveWarehouse(whCode, manager);
        warehouseMap.set(whCode, whEntity);
      }

      for (const item of items) {
        const lineWh = (item.warehouse_code || voucher.warehouse_code).trim();
        const lineWhEntity = warehouseMap.get(lineWh)!;
        this.assertWarehouseAllowsType(lineWhEntity, item.item_type);

        const key = buildStockKey(lineWh, item.item_type, item.item_id);
        if (seenLineKeys.has(key)) {
          throw new BadRequestException(
            `Phiếu có dòng trùng tại kho ${lineWh} (${item.item_type} #${item.item_id})`,
          );
        }
        seenLineKeys.add(key);
      }

      // 3. Khoá tất cả Master theo thứ tự chuẩn (MATERIAL -> PRODUCT, id tăng dần) TRƯỚC khi khoá InventoryStock
      const masterTargets = items.map((i) => ({
        itemType: i.item_type as 'PRODUCT' | 'MATERIAL',
        itemId: Number(i.item_id),
      }));
      let lockedProducts = new Map<number, Product>();
      let lockedMaterials = new Map<number, Material>();

      if (typeof this.inventoryService?.lockMastersInOrder === 'function') {
        const locked = await this.inventoryService.lockMastersInOrder(masterTargets, manager);
        lockedProducts = locked.products;
        lockedMaterials = locked.materials;
      } else {
        const locked = await lockMastersInOrder(masterTargets, manager);
        lockedProducts = locked.products;
        lockedMaterials = locked.materials;
      }

      const masterCodeByKey = new Map<string, string>();
      for (const item of items) {
        const itemId = Number(item.item_id);
        if (item.item_type === 'PRODUCT') {
          const prod = lockedProducts.get(itemId);
          if (!prod) {
            throw new BadRequestException(`Sản phẩm #${item.item_id} không tồn tại`);
          }
          assertNotComboProduct(prod);
          masterCodeByKey.set(buildMasterKey('PRODUCT', itemId), prod.sku);
        } else {
          const mat = lockedMaterials.get(itemId);
          if (!mat) {
            throw new BadRequestException(`Nguyên phụ liệu #${item.item_id} không tồn tại`);
          }
          masterCodeByKey.set(buildMasterKey('MATERIAL', itemId), mat.code);
        }
      }

      if (voucher.voucher_type === InventoryVoucherType.COUNT) {
        const changedLines: string[] = [];
        const adjustments: Array<{
          item: InventoryVoucherItem;
          lineWh: string;
          variance: number;
          bookQty: number;
          countedQty: number;
          liveQty: number;
        }> = [];

        for (const item of items) {
          const lineWh = (item.warehouse_code || voucher.warehouse_code).trim();
          const masterCode =
            masterCodeByKey.get(buildMasterKey(item.item_type, Number(item.item_id))) ||
            item.item_code ||
            `#${item.item_id}`;

          if (item.counted_quantity === null || item.counted_quantity === undefined) {
            throw new BadRequestException(
              `Dòng ${item.item_code || item.item_id} chưa nhập số đếm thực tế (nhập 0 nếu thực tế bằng 0)`,
            );
          }
          const countedQty = round2(Number(item.counted_quantity));
          const unitCost = Number(item.unit_cost || 0);
          if (!Number.isFinite(countedQty) || countedQty < 0) {
            throw new BadRequestException(
              `Số đếm thực tế không hợp lệ tại dòng ${item.item_code || item.item_id}`,
            );
          }
          if (!Number.isFinite(unitCost) || unitCost < 0) {
            throw new BadRequestException(
              `Đơn giá vốn không hợp lệ tại dòng ${item.item_code || item.item_id}`,
            );
          }

          const existingStock = await stockRepo.findOne({
            where: {
              item_type: item.item_type,
              item_id: item.item_id,
              warehouse_code: lineWh,
            },
            lock: { mode: 'pessimistic_write' },
          });
          const liveQty = round2(existingStock ? Number(existingStock.quantity) : 0);
          const bookQty = round2(Number(item.book_quantity ?? 0));

          const latestHist = await historyRepo.findOne({
            where: {
              warehouse: lineWh,
              item_type: item.item_type,
              item_id: item.item_id,
            },
            order: { id: 'DESC' },
          });
          const latestHistId = Number(latestHist?.id || 0);
          const latestHistAt = latestHist?.created_at ? new Date(latestHist.created_at) : null;
          const snapAt = item.snapshot_at || voucher.snapshot_at || null;
          const snapHistId =
            item.snapshot_history_id !== null && item.snapshot_history_id !== undefined
              ? Number(item.snapshot_history_id)
              : null;

          const hasMoved = hasStocktakeLineMoved({
            liveQty,
            bookQty,
            snapshotHistoryId: snapHistId,
            latestHistoryId: latestHistId,
            snapshotAt: snapAt,
            latestHistoryAt: latestHistAt,
          });

          if (hasMoved) {
            changedLines.push(`${masterCode} (Sổ chụp: ${bookQty}, Hiện tại: ${liveQty})`);
          } else {
            const variance = round2(countedQty - bookQty);
            adjustments.push({ item, lineWh, variance, bookQty, countedQty, liveQty });
          }
        }

        if (changedLines.length > 0) {
          throw new ConflictException(
            `Từ chối chốt kiểm kê: có ${changedLines.length} dòng biến động sau lúc chụp số sổ [${changedLines.join('; ')}]. Vui lòng chụp lại số sổ và đếm lại các dòng đã thay đổi.`,
          );
        }

        const createdPendingCodes: string[] = [];

        const valueLines: StocktakeVarianceValueLine[] = [];
        for (const adj of adjustments) {
          const { item, lineWh, variance, bookQty, countedQty, liveQty } = adj;
          item.quantity = variance;
          // Giá trị chênh lệch theo giá vốn hiện hành của mặt hàng tại lúc chốt
          const currentCost = resolveCurrentUnitCost(
            item.item_type === 'PRODUCT'
              ? lockedProducts.get(Number(item.item_id))
              : lockedMaterials.get(Number(item.item_id)),
          );
          if (currentCost !== null) {
            item.unit_cost = currentCost;
          }
          item.total_value = round2(variance * Number(item.unit_cost || 0));
          if (variance !== 0) {
            valueLines.push({
              item_type: item.item_type as 'PRODUCT' | 'MATERIAL',
              item_id: Number(item.item_id),
              item_code:
                masterCodeByKey.get(buildMasterKey(item.item_type, Number(item.item_id))) ||
                item.item_code ||
                `#${item.item_id}`,
              warehouse_code: lineWh,
              variance,
              unit_cost: Number(item.unit_cost || 0),
              value: item.total_value,
            });
          }

          if (variance !== 0) {
            const adjustType = variance > 0 ? 'IMPORT' : 'EXPORT';
            const adjustQty = Math.abs(variance);
            const countedInfo = voucher.counted_by ? `, Người đếm: ${voucher.counted_by}` : '';
            const baseNote = `Kiểm kê kho (${voucher.effective_date}) — Sổ: ${bookQty}, Đếm: ${countedQty}, Lệch: ${variance > 0 ? '+' : ''}${variance}${countedInfo}`;
            const noteText = item.note ? `${baseNote} — ${item.note}` : baseNote;

            // Điểm hạch toán chênh lệch kiểm kê: nhánh ghi tồn trực tiếp hạch toán tại đây.
            // Nhánh chờ duyệt chưa đổi tồn; hạch toán phải chạy khi duyệt phiếu điều chỉnh
            // (InventoryAdjustmentRequestsService.approve, ref = mã phiếu kiểm kê).
            if (requireApproval && this.adjustmentRequests) {
              const pending = await this.adjustmentRequests.createPendingInTransaction(
                manager,
                {
                  type: adjustType,
                  itemType: item.item_type as 'PRODUCT' | 'MATERIAL',
                  itemId: Number(item.item_id),
                  quantity: adjustQty,
                  warehouse: lineWh,
                  reason: `Chênh lệch kiểm kê phiếu ${voucher.code}`,
                  ref: voucher.code,
                  note: noteText,
                  stockAtRequest: liveQty,
                  sourceStocktakeVoucherId: voucher.id,
                },
                { id: actor.id ?? null, name: actorName },
              );
              createdPendingCodes.push(pending.code);
            } else {
              await this.inventoryService.adjustStock(
                adjustType,
                item.item_type,
                item.item_id,
                adjustQty,
                voucher.code,
                noteText,
                lineWh,
                actorName,
                manager,
              );
            }
          }
        }
        pendingAdjustmentCodes = createdPendingCodes;

        if (!requireApproval) {
          const totalVarianceByMaster = new Map<string, number>();
          for (const adj of adjustments) {
            if (adj.lineWh === 'KHO_MAU') continue;
            const mKey = buildMasterKey(adj.item.item_type as 'PRODUCT' | 'MATERIAL', Number(adj.item.item_id));
            totalVarianceByMaster.set(mKey, round2((totalVarianceByMaster.get(mKey) || 0) + adj.variance));
          }

          const collectedWarnings: StocktakeBookingWarning[] = [];
          for (const adj of adjustments) {
            if (adj.lineWh === 'KHO_MAU') continue;
            const itemId = Number(adj.item.item_id);
            const mKey = buildMasterKey(adj.item.item_type as 'PRODUCT' | 'MATERIAL', itemId);
            let reservedQty = 0;
            let itemCode = adj.item.item_code || `#${itemId}`;
            let itemName = adj.item.item_name || '';
            let masterStockBefore: number = adj.liveQty;

            if (adj.item.item_type === 'PRODUCT') {
              const prod = lockedProducts.get(itemId);
              reservedQty = round2(
                Math.max(Number(prod?.booking_stock || 0), Number(prod?.approved_booking_stock || 0)),
              );
              itemCode = prod?.sku || itemCode;
              itemName = prod?.name || itemName;
              if (prod?.quantity_in_stock !== undefined && prod?.quantity_in_stock !== null) {
                masterStockBefore = Number(prod.quantity_in_stock);
              }
            } else {
              const mat = lockedMaterials.get(itemId);
              reservedQty = round2(Number(mat?.reserved_stock || 0));
              itemCode = mat?.code || itemCode;
              itemName = mat?.name || itemName;
              if (mat?.quantity_in_stock !== undefined && mat?.quantity_in_stock !== null) {
                masterStockBefore = Number(mat.quantity_in_stock);
              }
            }

            if (reservedQty <= 0) continue;

            const baseStock = Math.max(round2(masterStockBefore), adj.liveQty);
            const totalStockAfter = round2(baseStock + (totalVarianceByMaster.get(mKey) ?? 0));
            if (totalStockAfter < reservedQty) {
              collectedWarnings.push({
                warehouse_code: adj.lineWh,
                item_type: adj.item.item_type as 'PRODUCT' | 'MATERIAL',
                item_id: itemId,
                item_code: itemCode,
                item_name: itemName,
                new_quantity: adj.countedQty,
                total_stock_after: totalStockAfter,
                reserved_quantity: reservedQty,
                shortage_vs_reserved: round2(reservedQty - totalStockAfter),
                message: `Tồn mới của ${itemCode} tại kho ${adj.lineWh} (${totalStockAfter}) thấp hơn lượng đang giữ chỗ (${reservedQty})`,
              });
            }
          }
          bookingWarnings = collectedWarnings;
        }

        await itemRepo.save(items);

        // Phiếu giá trị chênh lệch kiểm kê (bút toán không dùng tiền): thiếu -> chi, thừa -> thu.
        // Hạch toán lúc chốt nếu ghi tồn ngay. Chế độ chờ duyệt hạch toán từng dòng khi duyệt phiếu điều chỉnh.
        if (this.financeService && !requireApproval) {
          const summary = summarizeStocktakeVarianceValue(valueLines);
          const common = {
            date: voucher.effective_date,
            reference_code: voucher.code,
            stocktake_voucher_id: voucher.id,
          };
          if (summary.shortage_value > 0) {
            await this.financeService.createStocktakeTransaction(
              {
                ...common,
                amount: summary.shortage_value,
                reference_type: STOCKTAKE_SHORTAGE_REFERENCE_TYPE,
                description: `Giá trị hàng thiếu khi kiểm kê ${voucher.code} (${voucher.effective_date})`,
                allocations: summary.shortage_lines,
              },
              manager,
            );
          }
          if (summary.surplus_value > 0) {
            await this.financeService.createStocktakeTransaction(
              {
                ...common,
                amount: summary.surplus_value,
                reference_type: STOCKTAKE_SURPLUS_REFERENCE_TYPE,
                description: `Giá trị hàng thừa khi kiểm kê ${voucher.code} (${voucher.effective_date})`,
                allocations: summary.surplus_lines,
              },
              manager,
            );
          }
        }

        voucher.status = InventoryVoucherStatus.POSTED;
        voucher.posted_by = actorName;
        voucher.posted_by_id = actor.id ?? null;
        voucher.posted_at = new Date();
        voucher.updated_by = actorName;
        await vRepo.save(voucher);

        return vRepo.findOneOrFail({
          where: { id: voucher.id },
          relations: ['items'],
          order: { items: { line_no: 'ASC' } },
        });
      }

      // OPENING: Khoá tất cả InventoryStock theo thứ tự (lineWh, item_type, item_id) và kiểm tra Q4 trước khi ghi tồn
      const openingLines: Array<{ item: InventoryVoucherItem; lineWh: string; qty: number }> = [];
      for (const item of items) {
        const lineWh = (item.warehouse_code || voucher.warehouse_code).trim();
        const masterCode =
          masterCodeByKey.get(buildMasterKey(item.item_type, Number(item.item_id))) ||
          item.item_code ||
          `#${item.item_id}`;

        const qty = Number(item.quantity);
        const unitCost = Number(item.unit_cost || 0);
        if (!Number.isFinite(qty) || qty < 0) {
          throw new BadRequestException(
            `Số lượng không hợp lệ tại dòng ${item.item_code || item.item_id}`,
          );
        }
        if (!Number.isFinite(unitCost) || unitCost < 0) {
          throw new BadRequestException(
            `Đơn giá vốn không hợp lệ tại dòng ${item.item_code || item.item_id}`,
          );
        }

        const historyCount = await historyRepo.count({
          where: {
            warehouse: lineWh,
            item_type: item.item_type,
            item_id: item.item_id,
          },
        });
        if (historyCount > 0) {
          throw new ConflictException(
            `Mã hàng ${masterCode} tại kho ${lineWh} đã phát sinh giao dịch (StockHistory), không thể chốt tồn đầu kỳ — vui lòng lập phiếu điều chỉnh`,
          );
        }

        const existingStock = await stockRepo.findOne({
          where: {
            item_type: item.item_type,
            item_id: item.item_id,
            warehouse_code: lineWh,
          },
          lock: { mode: 'pessimistic_write' },
        });
        if (existingStock && Number(existingStock.quantity) !== 0) {
          throw new ConflictException(
            `Mã hàng ${masterCode} tại kho ${lineWh} đang có tồn kho (${existingStock.quantity}), không thể chốt tồn đầu kỳ — vui lòng lập phiếu điều chỉnh`,
          );
        }

        item.book_quantity = existingStock ? Number(existingStock.quantity) : 0;
        openingLines.push({ item, lineWh, qty });
      }

      for (const { item, lineWh, qty } of openingLines) {
        const noteText = item.note
          ? `Tồn đầu kỳ (${voucher.effective_date}): ${item.note}`
          : `Tồn đầu kỳ ngày hiệu lực ${voucher.effective_date}`;

        await this.inventoryService.adjustStock(
          'OPENING',
          item.item_type,
          item.item_id,
          qty,
          voucher.code,
          noteText,
          lineWh,
          actorName,
          manager,
        );
      }

      await itemRepo.save(items);

      voucher.status = InventoryVoucherStatus.POSTED;
      voucher.posted_by = actorName;
      voucher.posted_by_id = actor.id ?? null;
      voucher.posted_at = new Date();
      voucher.updated_by = actorName;
      await vRepo.save(voucher);

      return vRepo.findOneOrFail({
        where: { id: voucher.id },
        relations: ['items'],
        order: { items: { line_no: 'ASC' } },
      });
    });

    const preview = await this.previewSavedVoucher(postedVoucher.id);
    const label =
      postedVoucher.voucher_type === InventoryVoucherType.COUNT
        ? 'kiểm kê kho'
        : 'tồn đầu kỳ';
    if (pendingAdjustmentCodes.length > 0) {
      return {
        message: `Đã chốt phiếu ${label} ${postedVoucher.code}: ${pendingAdjustmentCodes.length} dòng lệch đã tạo phiếu điều chỉnh chờ duyệt, tồn kho thay đổi khi phiếu được duyệt`,
        voucher: postedVoucher,
        reconciliation: preview.reconciliation,
        pending_approval: true,
        adjustment_request_codes: pendingAdjustmentCodes,
      };
    }
    return {
      message: `Đã chốt phiếu ${label} ${postedVoucher.code} thành công`,
      voucher: postedVoucher,
      reconciliation: preview.reconciliation,
      ...(bookingWarnings.length > 0 ? { warnings: bookingWarnings } : {}),
    };
  }

  /**
   * 40-06: Đảo phiếu kiểm kê (COUNT) đã POSTED:
   * - Khoá advisory + pessimistic_write trên phiếu gốc, từ chối đảo lần hai
   * - Chặn nếu kỳ kho gốc hoặc kỳ đảo đã khoá, hoặc nếu có phiếu điều chỉnh chờ duyệt
   * - Chặn nếu đảo làm âm tồn kho bất kỳ mặt hàng nào (báo rõ mặt hàng)
   * - Lưu dấu vết trên COUNT_REVERSAL liên kết qua reversal_of_id, giữ nguyên phiếu gốc
   */
  async reverse(
    id: number,
    dto: ReverseInventoryVoucherDto = {},
    actor: VoucherActor = {},
  ): Promise<{
    message: string;
    voucher: InventoryVoucher;
    reversal_voucher: InventoryVoucher;
    idempotent: boolean;
  }> {
    const actorName = actor.name || 'System';
    const reason = typeof dto?.reason === 'string' ? dto.reason.trim() : '';
    if (!reason) throw new BadRequestException('Vui lòng nhập lý do đảo phiếu kiểm kê');
    const reversalEffectiveDate = this.normalizeDate(dto?.effective_date);

    const txResult = await this.voucherRepo.manager.transaction(async (manager) => {
      const vRepo = manager.getRepository(InventoryVoucher);
      const itemRepo = manager.getRepository(InventoryVoucherItem);
      const stockRepo = manager.getRepository(InventoryStock);

      await acquireClientRequestLock(
        manager,
        INVENTORY_REVERSAL_LOCK_NAMESPACE,
        `STOCKTAKE_REVERSAL:${id}`,
        manager?.connection?.options?.type,
      );

      const finance = this.financeService;
      const before = await vRepo.findOne({
        where: { id },
        select: ['id', 'voucher_type', 'status', 'effective_date'],
      });
      // Khóa tháng tăng dần, giữ thứ tự kiểm tra lỗi kỳ gốc trước kỳ đảo bên dưới.
      const originalDate = before?.voucher_type === InventoryVoucherType.COUNT &&
        before.status === InventoryVoucherStatus.POSTED ? before.effective_date : null;
      if (finance && originalDate) {
        const dates = [originalDate, reversalEffectiveDate].sort();
        await finance.lockTransactionPeriod(dates[0], manager);
        if (dates[1].slice(0, 7) !== dates[0].slice(0, 7)) {
          await finance.lockTransactionPeriod(dates[1], manager);
        }
      }

      const voucher = await vRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!voucher) {
        throw new NotFoundException('Phiếu kho không tồn tại');
      }
      if (voucher.voucher_type !== InventoryVoucherType.COUNT) {
        throw new BadRequestException('Chỉ hỗ trợ đảo phiếu kiểm kê (COUNT)');
      }

      const existingReversal = await vRepo.findOne({
        where: { reversal_of_id: voucher.id },
        select: ['id', 'code'],
      });
      if (existingReversal) {
        throw new ConflictException(`Phiếu ${voucher.code} đã được đảo bằng phiếu ${existingReversal.code}`);
      }

      if (voucher.status !== InventoryVoucherStatus.POSTED) {
        throw new BadRequestException(
          `Chỉ có thể đảo phiếu kiểm kê đã chốt (trạng thái hiện tại: ${voucher.status})`,
        );
      }
      if (voucher.is_reversed) {
        throw new ConflictException(`Phiếu ${voucher.code} đã được đánh dấu đã đảo`);
      }

      if (!finance) {
        throw new ServiceUnavailableException('Không thể kiểm tra kỳ kế toán và đảo bút toán kiểm kê');
      }
      if (voucher.effective_date !== originalDate) {
        throw new ConflictException(`Phiếu ${voucher.code} vừa thay đổi. Vui lòng thử lại.`);
      }
      await finance.assertPeriodOpenForDate(voucher.effective_date, manager, {
        contextLabel: 'đảo phiếu kiểm kê (kỳ phiếu gốc)',
      });
      if (reversalEffectiveDate !== voucher.effective_date) {
        await finance.assertPeriodOpenForDate(reversalEffectiveDate, manager, {
          contextLabel: 'đảo phiếu kiểm kê',
        });
      }

      const rawItems = await itemRepo.find({
        where: { voucher_id: voucher.id },
        order: {
          warehouse_code: 'ASC',
          item_type: 'ASC',
          item_id: 'ASC',
        },
      });
      if (!rawItems || rawItems.length === 0) {
        throw new BadRequestException('Phiếu kiểm kê chưa có dòng hàng hóa nào để đảo');
      }

      const adjRepo =
        typeof manager.getRepository === 'function'
          ? manager.getRepository(InventoryAdjustmentRequest)
          : null;
      const adjRequests =
        adjRepo && typeof adjRepo.find === 'function'
          ? await adjRepo.find({
              where: { source_stocktake_voucher_id: voucher.id },
              lock: { mode: 'pessimistic_write' },
            })
          : [];
      if (adjRequests.some((r) => r.status === 'PENDING')) {
        throw new ConflictException(
          `Phiếu ${voucher.code} đang có phiếu điều chỉnh chờ duyệt — vui lòng duyệt hoặc từ chối hết trước khi đảo`,
        );
      }
      const hasApprovalRequests = adjRequests.length > 0;
      const approvedLineKeys = new Set<string>();
      for (const reqRow of adjRequests) {
        if (reqRow.status === 'APPROVED') {
          approvedLineKeys.add(
            buildStockKey(reqRow.warehouse_code, reqRow.item_type, Number(reqRow.item_id)),
          );
        }
      }

      const items = [...rawItems].sort((a, b) => {
        const whA = (a.warehouse_code || voucher.warehouse_code).trim();
        const whB = (b.warehouse_code || voucher.warehouse_code).trim();
        if (whA !== whB) return whA < whB ? -1 : 1;
        if (a.item_type !== b.item_type) return a.item_type < b.item_type ? -1 : 1;
        return Number(a.item_id) - Number(b.item_id);
      });

      const distinctWarehouses = Array.from(
        new Set([
          voucher.warehouse_code.trim(),
          ...items.map((i) => (i.warehouse_code || voucher.warehouse_code).trim()),
        ]),
      ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

      for (const whCode of distinctWarehouses) {
        await this.warehousesService.assertActiveWarehouse(whCode, manager);
      }

      const masterTargets = items.map((i) => ({
        itemType: i.item_type as 'PRODUCT' | 'MATERIAL',
        itemId: Number(i.item_id),
      }));
      let lockedProducts = new Map<number, Product>();
      let lockedMaterials = new Map<number, Material>();
      if (typeof this.inventoryService?.lockMastersInOrder === 'function') {
        const locked = await this.inventoryService.lockMastersInOrder(masterTargets, manager);
        lockedProducts = locked.products;
        lockedMaterials = locked.materials;
      } else {
        const locked = await lockMastersInOrder(masterTargets, manager);
        lockedProducts = locked.products;
        lockedMaterials = locked.materials;
      }

      const masterCodeByKey = new Map<string, string>();
      for (const item of items) {
        const itemId = Number(item.item_id);
        if (item.item_type === 'PRODUCT') {
          const prod = lockedProducts.get(itemId);
          if (!prod) {
            throw new BadRequestException(`Sản phẩm #${item.item_id} không tồn tại`);
          }
          assertNotComboProduct(prod);
          masterCodeByKey.set(buildMasterKey('PRODUCT', itemId), prod.sku);
        } else {
          const mat = lockedMaterials.get(itemId);
          if (!mat) {
            throw new BadRequestException(`Nguyên phụ liệu #${item.item_id} không tồn tại`);
          }
          masterCodeByKey.set(buildMasterKey('MATERIAL', itemId), mat.code);
        }
      }

      const negativeLines: string[] = [];
      const planLines: Array<{
        origItem: InventoryVoucherItem;
        lineWh: string;
        masterCode: string;
        liveQty: number;
        reverseVariance: number;
        unitCost: number;
        totalValue: number;
      }> = [];

      for (const item of items) {
        const lineWh = (item.warehouse_code || voucher.warehouse_code).trim();
        const masterCode =
          masterCodeByKey.get(buildMasterKey(item.item_type, Number(item.item_id))) ||
          item.item_code ||
          `#${item.item_id}`;

        const existingStock = await stockRepo.findOne({
          where: {
            item_type: item.item_type,
            item_id: item.item_id,
            warehouse_code: lineWh,
          },
          lock: { mode: 'pessimistic_write' },
        });
        const liveQty = round2(existingStock ? Number(existingStock.quantity) : 0);

        const origVariance = round2(
          item.quantity !== null && item.quantity !== undefined
            ? Number(item.quantity)
            : item.counted_quantity !== null &&
                item.counted_quantity !== undefined &&
                item.book_quantity !== null &&
                item.book_quantity !== undefined
              ? Number(item.counted_quantity) - Number(item.book_quantity)
              : 0,
        );

        const lineKey = buildStockKey(lineWh, item.item_type, Number(item.item_id));
        const wasApplied = !hasApprovalRequests || approvedLineKeys.has(lineKey);
        const reverseVariance = wasApplied && origVariance !== 0 ? round2(-origVariance) : 0;

        if (reverseVariance < 0) {
          const afterQty = round2(liveQty + reverseVariance);
          if (afterQty < 0) {
            negativeLines.push(
              `${masterCode} tại kho ${lineWh} (tồn hiện có: ${liveQty}, cần xuất đảo: ${Math.abs(reverseVariance)})`,
            );
          }
        }

        const unitCost = Number(item.unit_cost || 0);
        planLines.push({
          origItem: item,
          lineWh,
          masterCode,
          liveQty,
          reverseVariance,
          unitCost,
          totalValue: round2(reverseVariance * unitCost),
        });
      }

      if (negativeLines.length > 0) {
        throw new BadRequestException(
          `Không thể đảo phiếu kiểm kê vì làm âm tồn kho: ${negativeLines.join('; ')}`,
        );
      }

      const now = new Date();
      const reversalCode = this.generateCode(InventoryVoucherType.COUNT_REVERSAL);
      const reversalNote =
        (dto?.note ? String(dto.note).trim() : '') ||
        `Đảo phiếu kiểm kê ${voucher.code}${reason ? ` — ${reason}` : ''}`;

      const reversalEntity = vRepo.create({
        code: reversalCode,
        voucher_type: InventoryVoucherType.COUNT_REVERSAL,
        status: InventoryVoucherStatus.POSTED,
        warehouse_code: voucher.warehouse_code,
        effective_date: reversalEffectiveDate,
        scope_type: voucher.scope_type,
        scope_category: voucher.scope_category,
        note: reversalNote,
        created_by: actorName,
        created_by_id: actor.id ?? null,
        updated_by: actorName,
        posted_by: actorName,
        posted_by_id: actor.id ?? null,
        posted_at: now,
        reversal_of_id: voucher.id,
        reversal_reason: reason,
        is_reversed: false,
      });
      const savedReversal = await vRepo.save(reversalEntity);

      const reversalValueLines: StocktakeVarianceValueLine[] = [];
      const reversalItemsToSave: InventoryVoucherItem[] = [];

      for (let idx = 0; idx < planLines.length; idx++) {
        const line = planLines[idx];
        const { origItem, lineWh, masterCode, liveQty, reverseVariance, unitCost, totalValue } =
          line;

        if (reverseVariance !== 0) {
          const adjustType = reverseVariance > 0 ? 'IMPORT' : 'EXPORT';
          const adjustQty = Math.abs(reverseVariance);
          const noteText = `Đảo kiểm kê ${voucher.code} (${voucher.effective_date}) — Đảo lệch: ${reverseVariance > 0 ? '+' : ''}${reverseVariance}${reason ? ` — ${reason}` : ''}`;

          await this.inventoryService.adjustStock(
            adjustType,
            origItem.item_type,
            origItem.item_id,
            adjustQty,
            savedReversal.code,
            noteText,
            lineWh,
            actorName,
            manager,
          );

          reversalValueLines.push({
            item_type: origItem.item_type as 'PRODUCT' | 'MATERIAL',
            item_id: Number(origItem.item_id),
            item_code: masterCode,
            warehouse_code: lineWh,
            variance: reverseVariance,
            unit_cost: unitCost,
            value: totalValue,
          });
        }

        reversalItemsToSave.push(
          itemRepo.create({
            voucher_id: savedReversal.id,
            warehouse_code: lineWh,
            item_type: origItem.item_type,
            item_id: origItem.item_id,
            item_code: origItem.item_code || masterCode,
            item_name: origItem.item_name,
            unit: origItem.unit,
            quantity: reverseVariance,
            unit_cost: unitCost,
            total_value: totalValue,
            book_quantity: liveQty,
            counted_quantity: round2(liveQty + reverseVariance),
            snapshot_at: now,
            note: origItem.note,
            line_no: origItem.line_no ?? idx + 1,
          }),
        );
      }

      if (reversalItemsToSave.length > 0) {
        await itemRepo.save(reversalItemsToSave);
      }

      if (reversalValueLines.length > 0) {
        const summary = summarizeStocktakeVarianceValue(reversalValueLines);
        const common = {
          date: reversalEffectiveDate,
          reference_code: savedReversal.code,
          stocktake_voucher_id: savedReversal.id,
        };
        if (summary.shortage_value > 0) {
          await finance.createStocktakeTransaction(
            {
              ...common,
              amount: summary.shortage_value,
              reference_type: STOCKTAKE_SHORTAGE_REFERENCE_TYPE,
              description: `Đảo giá trị chênh lệch kiểm kê ${voucher.code} (${savedReversal.code})`,
              allocations: summary.shortage_lines,
            },
            manager,
          );
        }
        if (summary.surplus_value > 0) {
          await finance.createStocktakeTransaction(
            {
              ...common,
              amount: summary.surplus_value,
              reference_type: STOCKTAKE_SURPLUS_REFERENCE_TYPE,
              description: `Đảo giá trị chênh lệch kiểm kê ${voucher.code} (${savedReversal.code})`,
              allocations: summary.surplus_lines,
            },
            manager,
          );
        }
      }

      if (this.systemService && typeof this.systemService.logAction === 'function') {
        await this.systemService.logAction(
          'INVENTORY',
          'REVERSE_STOCKTAKE',
          `Đảo phiếu kiểm kê ${voucher.code} -> ${savedReversal.code}`,
          actor.id ?? undefined,
          actorName,
          String(voucher.id),
          {
            original_voucher_id: voucher.id,
            original_code: voucher.code,
            reversal_voucher_id: savedReversal.id,
            reversal_code: savedReversal.code,
            reason,
          },
          null,
          actorName,
          manager,
        );
      }

      const [reloadedOriginal, reloadedReversal] = await Promise.all([
        vRepo.findOneOrFail({
          where: { id: voucher.id },
          relations: ['items'],
          order: { items: { line_no: 'ASC' } },
        }),
        vRepo.findOneOrFail({
          where: { id: savedReversal.id },
          relations: ['items'],
          order: { items: { line_no: 'ASC' } },
        }),
      ]);

      return {
        voucher: reloadedOriginal,
        reversal_voucher: reloadedReversal,
        idempotent: false,
      };
    });

    await this.attachReversalLinks([txResult.voucher, txResult.reversal_voucher]);
    return {
      message: `Đã đảo phiếu kiểm kê ${txResult.voucher.code} -> ${txResult.reversal_voucher.code}`,
      voucher: txResult.voucher,
      reversal_voucher: txResult.reversal_voucher,
      idempotent: txResult.idempotent,
    };
  }
}
