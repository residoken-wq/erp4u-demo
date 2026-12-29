import { summarizeOrderPaymentHistory, type OrderPaymentHistoryItem } from './orderPayment.ts';
import { calculateDeliveryLineValue } from './deliveryValue.ts';

export interface OrderPaymentSummaryApi {
  total_amount?: number | string | null;
  paid_amount?: number | string | null;
  remaining_amount?: number | string | null;
  returned_amount?: number | string | null;
  refunded_amount?: number | string | null;
  credited_amount?: number | string | null;
}

export interface SummarizeOrderPaymentsInput {
  orderStatus?: string | null;
  totalAmount?: number | string | null;
  paymentSummary?: OrderPaymentSummaryApi | null;
  history?: OrderPaymentHistoryItem[] | null;
  historyLoaded: boolean;
  financeCanView: boolean;
  returnedOrderAmount?: number | string | null;
  returnRefundAmount?: number;
  creditedOrderAmount?: number;
}

export interface OrderPaymentsDisplaySummary {
  totalOrderAmount: number | null;
  paidCompletedAmount: number | null;
  draftPendingAmount: number | null;
  draftCount: number;
  remainingAmount: number | null;
  isCancelled: boolean;
  remainingHint: string | null;
}

export interface PaymentTransactionPreview {
  txAmount: number;
  afterPaid: number | null;
  afterRemaining: number | null;
  overpayment: number;
}

export interface WarehouseStockBreakdown {
  warehouseCode: string;
  warehouseName?: string;
  quantity: number;
}

export interface DeliveryLineInput {
  ordered?: number | string | null;
  booked?: number | string | null;
  pending?: number | string | null;
  delivered?: number | string | null;
  stock?: number | string | null;
  stockLoaded: boolean;
  unit?: string | null;
  unitPrice?: number | string | null;
  warehouseStocks?: Array<{
    warehouse_code?: string;
    warehouseCode?: string;
    warehouse_name?: string;
    warehouseName?: string;
    quantity?: number | string | null;
  }> | null;
}

export interface DeliveryLineProgress {
  ordered: number;
  booked: number;
  pending: number;
  delivered: number;
  remaining: number;
  availableStock: number | null;
  unit: string;
  totalVal: number;
  deliveredVal: number;
  pendingVal: number;
  remainingVal: number;
  warehouseStocks: WarehouseStockBreakdown[];
}

export interface DeliveryTotalsSummary {
  lineCount: number;
  totalOrdered: number;
  totalBooked: number;
  totalPending: number;
  totalDelivered: number;
  totalRemaining: number;
  totalAmount: number;
  deliveredAmount: number;
  pendingAmount: number;
  remainingAmount: number;
  commonUnit: string;
}

export interface BookStockLockInput {
  canCreateSales: boolean;
  orderStatus?: string | null;
  bookingStatus?: string | null;
  remaining: number;
  stockLoaded: boolean;
  availableStock: number | null;
  requireWarehouse?: boolean;
  warehouseSelected?: boolean;
}

export interface OfficialExportSummaryInput {
  warehouseName?: string | null;
  items: Array<{ sku?: string; quantity?: number | string | null; unit?: string | null }>;
  defaultUnit?: string;
}

export interface OfficialExportSummary {
  warehouseName: string;
  lineCount: number;
  totalQuantity: number;
  unit: string;
}

export function toFiniteNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Summarize order payments separating confirmed (COMPLETED) receipts from DRAFT receipts.
 * Returns null for fields lacking reliable data so UI can render "—".
 */
export function summarizeOrderPayments(input: SummarizeOrderPaymentsInput): OrderPaymentsDisplaySummary {
  const summaryTotal = toFiniteNumber(input.paymentSummary?.total_amount);
  const propTotal = toFiniteNumber(input.totalAmount);
  const rawTotal = summaryTotal ?? propTotal;
  const totalOrderAmount = rawTotal !== null ? Math.round(rawTotal) : null;

  const historyList = Array.isArray(input.history) ? input.history : [];
  const draftRows = historyList.filter(
    (item) => item?.type === 'INCOME' && item?.status === 'DRAFT',
  );
  const draftCount = draftRows.length;
  const draftPendingAmount =
    input.financeCanView && input.historyLoaded
      ? Math.round(
          draftRows.reduce(
            (sum, item) => sum + Math.max(0, Number(item.allocated_amount ?? item.amount) || 0),
            0,
          ),
        )
      : null;

  const summaryPaid = toFiniteNumber(input.paymentSummary?.paid_amount);
  let paidCompletedAmount: number | null = null;
  if (summaryPaid !== null) {
    paidCompletedAmount = Math.max(0, Math.round(summaryPaid));
  } else if (input.financeCanView && input.historyLoaded) {
    const returnRefund = Math.round(Number(input.returnRefundAmount || 0));
    const credited = Math.round(Number(input.creditedOrderAmount || 0));
    paidCompletedAmount = Math.max(
      0,
      summarizeOrderPaymentHistory(historyList) - returnRefund - credited,
    );
  }

  const summaryRemaining = toFiniteNumber(input.paymentSummary?.remaining_amount);
  const returnedAmount = Math.max(
    0,
    Math.round(
      toFiniteNumber(input.paymentSummary?.returned_amount) ??
        toFiniteNumber(input.returnedOrderAmount) ??
        0,
    ),
  );

  const isCancelled = input.orderStatus === 'CANCELLED';

  let remainingAmount: number | null = null;
  if (!isCancelled) {
    if (summaryRemaining !== null) {
      remainingAmount = Math.max(0, Math.round(summaryRemaining));
    } else if (totalOrderAmount !== null && paidCompletedAmount !== null) {
      remainingAmount = Math.max(0, Math.round(totalOrderAmount - returnedAmount - paidCompletedAmount));
    }
  }

  return {
    totalOrderAmount,
    paidCompletedAmount,
    draftPendingAmount,
    draftCount,
    remainingAmount,
    isCancelled,
    remainingHint: isCancelled ? 'Đơn đã huỷ' : null,
  };
}

/**
 * Compute post-transaction paid/remaining preview inside the record-payment modal.
 */
export function computePaymentTransactionPreview(input: {
  paidCompletedAmount: number | null;
  remainingAmount: number | null;
  txAmount: number | string | null | undefined;
}): PaymentTransactionPreview {
  const parsedAmount = toFiniteNumber(input.txAmount);
  const txAmount = parsedAmount !== null ? Math.max(0, Math.round(parsedAmount)) : 0;

  const afterPaid =
    input.paidCompletedAmount !== null ? input.paidCompletedAmount + txAmount : null;
  const afterRemaining =
    input.remainingAmount !== null ? Math.max(0, input.remainingAmount - txAmount) : null;
  const overpayment =
    input.remainingAmount !== null ? Math.max(0, txAmount - input.remainingAmount) : 0;

  return {
    txAmount,
    afterPaid,
    afterRemaining,
    overpayment,
  };
}

export interface AvailableStockInput {
  availableStock?: number | string | null;
  totalStock?: number | string | null;
  bookingStock?: number | string | null;
  approvedBookingStock?: number | string | null;
}

export interface ProductStockFields {
  available_stock?: number | string | null;
  quantity_in_stock?: number | string | null;
  booking_stock?: number | string | null;
  approved_booking_stock?: number | string | null;
}

export interface InventoryStockApiRow {
  item_type?: string;
  item_id?: number | string | null;
  warehouse_code?: string | null;
  quantity?: number | string | null;
}

export interface WarehouseInfoApiRow {
  code?: string | null;
  name?: string | null;
  type?: string | null;
}

export interface BuildWarehouseStockInput {
  productId?: number | string | null;
  isCombo?: boolean;
  comboComponents?: Array<{
    childProductId?: number | string | null;
    quantityPerCombo?: number | string | null;
  }>;
  inventoryStocks: InventoryStockApiRow[];
  warehouses?: WarehouseInfoApiRow[];
}
export function buildWarehouseStockQueries(
  lines: Pick<BuildWarehouseStockInput, 'productId' | 'isCombo' | 'comboComponents'>[],
) {
  const ids = new Set<number>();
  const add = (value: number | string | null | undefined) => {
    const id = Number(value);
    if (Number.isSafeInteger(id) && id > 0) ids.add(id);
  };
  for (const line of lines) {
    add(line.productId);
    if (!line.isCombo) continue;
    for (const component of line.comboComponents || []) {
      if (Number(component.quantityPerCombo) > 0) add(component.childProductId);
    }
  }

  const uniqueIds = [...ids];
  const queries = [];
  for (let i = 0; i < uniqueIds.length; i += 200) {
    queries.push({ item_type: 'PRODUCT', item_ids: uniqueIds.slice(i, i + 200).join(',') });
  }
  return queries;
}


/**
 * Compute available stock matching backend `bookItems`:
 * uses `availableStock` when provided, otherwise falls back to
 * `totalStock - Math.max(booking_stock, approved_booking_stock)`, clamped at >= 0.
 */
export function calculateAvailableStock(input: AvailableStockInput): number {
  const precomputed = toFiniteNumber(input.availableStock);
  if (precomputed !== null) {
    return Math.max(0, precomputed);
  }
  const hasBooking =
    toFiniteNumber(input.bookingStock) !== null ||
    toFiniteNumber(input.approvedBookingStock) !== null;
  const total = Math.max(0, Number(input.totalStock) || 0);
  if (!hasBooking) {
    return total;
  }
  const tempBooking = Math.max(0, Number(input.bookingStock) || 0);
  const approvedBooking = Math.max(0, Number(input.approvedBookingStock) || 0);
  const effectiveBooking = Math.max(tempBooking, approvedBooking);
  return Math.max(0, total - effectiveBooking);
}

/**
 * Resolve available stock from a product row (`available_stock` first; only falls back
 * to `quantity_in_stock - max(booking_stock, approved_booking_stock)` when booking fields are present).
 * Returns `null` when neither `available_stock` nor booking fields are present.
 */
export function resolveProductAvailableStock(
  product: ProductStockFields | null | undefined,
): number | null {
  if (!product) return null;
  const precomputed = toFiniteNumber(product.available_stock);
  if (precomputed !== null) {
    return Math.max(0, precomputed);
  }
  const hasBooking =
    toFiniteNumber(product.booking_stock) !== null ||
    toFiniteNumber(product.approved_booking_stock) !== null;
  if (!hasBooking) {
    return null;
  }
  return calculateAvailableStock({
    totalStock: product.quantity_in_stock,
    bookingStock: product.booking_stock,
    approvedBookingStock: product.approved_booking_stock,
  });
}

/**
 * Build per-warehouse stock breakdown for a product (or combo) from
 * `/inventory/stocks` and `/inventory/warehouses`, excluding sample warehouses.
 */
export function buildWarehouseStockBreakdown(input: BuildWarehouseStockInput): WarehouseStockBreakdown[] {
  const rows = Array.isArray(input.inventoryStocks) ? input.inventoryStocks : [];
  if (rows.length === 0) return [];

  const warehouseMap = new Map<string, WarehouseInfoApiRow>();
  const sampleCodes = new Set<string>(['KHO_MAU']);
  for (const wh of input.warehouses || []) {
    const code = String(wh?.code || '').trim();
    if (!code) continue;
    if (wh?.type === 'SAMPLE' || code === 'KHO_MAU') {
      sampleCodes.add(code);
      continue;
    }
    warehouseMap.set(code, wh);
  }

  const productRows = rows.filter(
    (s) =>
      s?.item_type === 'PRODUCT' &&
      s.warehouse_code &&
      !sampleCodes.has(String(s.warehouse_code).trim()),
  );

  if (input.isCombo) {
    const components = (input.comboComponents || []).filter(
      (c) => Number(c.childProductId) > 0 && Number(c.quantityPerCombo) > 0,
    );
    if (components.length === 0) return [];

    const candidateCodes = new Set<string>();
    for (const wh of warehouseMap.keys()) candidateCodes.add(wh);
    for (const r of productRows) {
      const code = String(r.warehouse_code || '').trim();
      if (code) candidateCodes.add(code);
    }

    const result: WarehouseStockBreakdown[] = [];
    for (const whCode of candidateCodes) {
      let minCombo = Infinity;
      for (const comp of components) {
        const cid = Number(comp.childProductId);
        const reqQty = Number(comp.quantityPerCombo) || 1;
        const found = productRows.find(
          (r) => Number(r.item_id) === cid && String(r.warehouse_code).trim() === whCode,
        );
        const childQty = found ? Math.max(0, Number(found.quantity) || 0) : 0;
        const possible = Math.floor(childQty / reqQty);
        if (possible < minCombo) minCombo = possible;
      }
      if (minCombo > 0 && minCombo !== Infinity) {
        result.push({
          warehouseCode: whCode,
          warehouseName: warehouseMap.get(whCode)?.name || whCode,
          quantity: minCombo,
        });
      }
    }
    return result.sort((a, b) => b.quantity - a.quantity || a.warehouseCode.localeCompare(b.warehouseCode));
  }

  const pid = Number(input.productId);
  if (!Number.isFinite(pid) || pid <= 0) return [];

  const result: WarehouseStockBreakdown[] = [];
  for (const r of productRows) {
    if (Number(r.item_id) !== pid) continue;
    const qty = Number(r.quantity) || 0;
    if (qty <= 0) continue;
    const whCode = String(r.warehouse_code || '').trim();
    result.push({
      warehouseCode: whCode,
      warehouseName: warehouseMap.get(whCode)?.name || whCode,
      quantity: qty,
    });
  }

  return result.sort((a, b) => b.quantity - a.quantity || a.warehouseCode.localeCompare(b.warehouseCode));
}

/**
 * Compute per-line delivery & stock progress quantities and money values.
 */
export function calculateDeliveryLineProgress(input: DeliveryLineInput): DeliveryLineProgress {
  const ordered = Math.max(0, Number(input.ordered) || 0);
  const booked = Math.max(0, Number(input.booked) || 0);
  const pending = Math.max(0, Number(input.pending) || 0);
  const delivered = Math.max(0, Number(input.delivered) || 0);
  const remaining = Math.max(0, ordered - delivered - pending);
  const unitPrice = Math.max(0, Number(input.unitPrice) || 0);
  const unit = String(input.unit || '').trim();

  const availableStock = input.stockLoaded
    ? Math.max(0, Number(input.stock) || 0)
    : null;

  const warehouseStocks: WarehouseStockBreakdown[] = Array.isArray(input.warehouseStocks)
    ? input.warehouseStocks
        .map((ws) => ({
          warehouseCode: String(ws.warehouse_code ?? ws.warehouseCode ?? '').trim(),
          warehouseName: ws.warehouse_name ?? ws.warehouseName,
          quantity: Number(ws.quantity) || 0,
        }))
        .filter((ws) => ws.warehouseCode.length > 0)
    : [];

  return {
    ordered,
    booked,
    pending,
    delivered,
    remaining,
    availableStock,
    unit,
    totalVal: calculateDeliveryLineValue(ordered, unitPrice),
    deliveredVal: calculateDeliveryLineValue(delivered, unitPrice),
    pendingVal: calculateDeliveryLineValue(pending, unitPrice),
    remainingVal: calculateDeliveryLineValue(remaining, unitPrice),
    warehouseStocks,
  };
}

/**
 * Aggregate quantity totals and money totals separately across delivery summary rows.
 */
export function summarizeDeliveryLines(
  lines: Array<
    Pick<
      DeliveryLineProgress,
      | 'ordered'
      | 'booked'
      | 'pending'
      | 'delivered'
      | 'remaining'
      | 'unit'
      | 'totalVal'
      | 'deliveredVal'
      | 'pendingVal'
      | 'remainingVal'
    >
  >,
): DeliveryTotalsSummary {
  let totalOrdered = 0;
  let totalBooked = 0;
  let totalPending = 0;
  let totalDelivered = 0;
  let totalRemaining = 0;
  let totalAmount = 0;
  let deliveredAmount = 0;
  let pendingAmount = 0;
  let remainingAmount = 0;

  const units = new Set<string>();
  for (const line of lines) {
    totalOrdered += Number(line.ordered) || 0;
    totalBooked += Number(line.booked) || 0;
    totalPending += Number(line.pending) || 0;
    totalDelivered += Number(line.delivered) || 0;
    totalRemaining += Number(line.remaining) || 0;
    totalAmount += Number(line.totalVal) || 0;
    deliveredAmount += Number(line.deliveredVal) || 0;
    pendingAmount += Number(line.pendingVal) || 0;
    remainingAmount += Number(line.remainingVal) || 0;
    const u = String(line.unit || '').trim();
    if (u) units.add(u);
  }

  return {
    lineCount: lines.length,
    totalOrdered,
    totalBooked,
    totalPending,
    totalDelivered,
    totalRemaining,
    totalAmount,
    deliveredAmount,
    pendingAmount,
    remainingAmount,
    commonUnit: units.size === 1 ? Array.from(units)[0] : '',
  };
}

/**
 * Return a human-readable lock reason for the "Giữ kho" button, or null if actionable.
 */
export function getBookStockLockReason(input: BookStockLockInput): string | null {
  if (!input.canCreateSales) {
    return 'Bạn không có quyền giữ kho cho đơn bán.';
  }
  if (input.orderStatus === 'CANCELLED') {
    return 'Đơn hàng đã hủy, không thể giữ kho.';
  }
  if (input.orderStatus === 'COMPLETED') {
    return 'Đơn hàng đã hoàn tất, không thể giữ kho.';
  }
  if (input.remaining <= 0) {
    return 'Sản phẩm đã giao hoặc lên phiếu đủ số lượng.';
  }
  if (input.bookingStatus === 'CONFIRMED') {
    return 'Sản phẩm đã được duyệt giữ kho.';
  }
  if (input.bookingStatus === 'TEMPORARY') {
    return 'Sản phẩm đang chờ duyệt giữ kho.';
  }
  if (input.requireWarehouse && !input.warehouseSelected) {
    return 'Chưa chọn kho xuất để giữ hàng.';
  }
  if (input.stockLoaded && input.availableStock !== null) {
    if (input.availableStock <= 0) {
      return 'Không đủ tồn kho khả dụng (hiện có sẵn: 0).';
    }
    if (input.availableStock < input.remaining) {
      return `Không đủ tồn kho khả dụng (có sẵn ${input.availableStock.toLocaleString('vi-VN')}, cần giữ ${input.remaining.toLocaleString('vi-VN')}).`;
    }
  }
  return null;
}

/**
 * Build confirmation summary data before creating or approving an official delivery note.
 */
export function buildOfficialExportSummary(input: OfficialExportSummaryInput): OfficialExportSummary {
  const activeItems = (input.items || []).filter((item) => (Number(item.quantity) || 0) > 0);
  const totalQuantity = activeItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const units = new Set<string>();
  for (const item of activeItems) {
    const u = String(item.unit || input.defaultUnit || '').trim();
    if (u) units.add(u);
  }
  return {
    warehouseName: String(input.warehouseName || '').trim() || 'Kho Thành Phẩm (Trung tâm)',
    lineCount: activeItems.length,
    totalQuantity,
    unit: units.size === 1 ? Array.from(units)[0] : '',
  };
}

const PERMISSION_LABELS: Record<string, string> = {
  'SALES:view': 'xem đơn bán',
  'SALES:create': 'tạo đơn bán / giao hàng',
  'SALES:update': 'cập nhật đơn bán / giao hàng',
  'SALES:delete': 'xóa đơn bán / giao hàng',
  'FINANCE:view': 'xem tài chính',
  'FINANCE:create': 'ghi nhận thanh toán',
  'FINANCE:update': 'cập nhật / duyệt thanh toán',
  'FINANCE:delete': 'xóa thanh toán nháp',
  'PRODUCT:view': 'xem danh mục sản phẩm',
  'SYSTEM:view': 'xem cấu hình hệ thống',
  'SYSTEM:update': 'cập nhật cấu hình hệ thống',
  'INVENTORY:view': 'xem tồn kho',
  'INVENTORY:create': 'thao tác giao vận / kho',
  'INVENTORY:update': 'cập nhật giao vận / kho',
};

/**
 * Strip or translate raw permission codes (e.g. SALES:update, PRODUCT:view, Forbidden)
 * so UI errors never expose raw permission codes to end users.
 */
export function sanitizePermissionMessage(rawMessage: unknown, fallback: string): string {
  const text = Array.isArray(rawMessage)
    ? rawMessage.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()).join(', ')
    : typeof rawMessage === 'string'
      ? rawMessage.trim()
      : '';

  if (!text) return fallback;

  if (/^forbidden(?:\s+resource)?$/i.test(text)) {
    return 'Bạn không có quyền thực hiện thao tác này.';
  }

  let cleaned = text.replace(/\b([A-Z_]+:(?:view|create|update|delete|manage|approve))\b/gi, (match) => {
    const normalized = match.toUpperCase().replace(/:([A-Z_]+)$/, (_, act) => `:${act.toLowerCase()}`);
    return PERMISSION_LABELS[normalized] || 'thao tác tương ứng';
  });

  cleaned = cleaned.replace(/\bcan_(?:view|create|update|delete)\b/gi, 'quyền thao tác');

  return cleaned;
}
