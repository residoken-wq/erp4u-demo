import { formatCurrencyVND } from './alertsHelper.ts';
import { summarizeOrderPaymentHistory } from './orderPayment.ts';
import { calculateOrderDebt, resolveOrderDisplayTotals } from './orderMoneyDisplay.ts';
import { calculateOrderTotals } from './salesCalculation.ts';
import { isDeliveryItemsEditLocked } from './stateGuards.ts';
import { salesOrderStatus } from './salesOrderStatus.ts';

export type OrderHistorySegment = 'quotation' | 'activity';

export interface SalesOrderStatusMeta {
  label: string;
  color: string;
}

// Nhãn trạng thái lấy từ nguồn chung salesOrderStatus.ts để mọi màn hình nhân viên hiện cùng một tên.
export function getSalesOrderStatusMeta(status?: string | null): SalesOrderStatusMeta {
  if (!status) return { label: '—', color: 'default' };
  if (status === 'CUSTOM') return { label: 'Tùy chỉnh', color: 'magenta' };
  const meta = salesOrderStatus(status);
  return meta.label === 'Chưa xác định' ? { label: status, color: 'default' } : meta;
}

const EDITABLE_FOOTER_TABS = new Set(['1', 'invoice', '3']);

/**
 * Footer (Lưu Thông Tin, Xác nhận đơn, Hoàn tất...) chỉ hiện ở tab có form sửa được.
 */
export function shouldShowOrderDetailFooter(activeTab: string): boolean {
  return EDITABLE_FOOTER_TABS.has(activeTab);
}

export interface DetailTabKey { id: number | string | null; open: boolean }

/**
 * Đặt lại tab về 1 chỉ khi mở mới (prev = null, do đóng/khởi tạo) hoặc đổi id đơn — cho cả ngăn kéo lẫn trang.
 * Tải lại CÙNG đơn (initialData đổi object sau lưu thanh toán...) thì giữ tab.
 */
export function shouldResetDetailTab(prev: DetailTabKey | null, next: DetailTabKey, _isPage?: boolean): boolean {
  return prev === null || prev.id !== next.id;
}

/**
 * Giữ nguyên key tab cũ sau khi gộp nhóm:
 * - '5' (Checklist cũ) -> '4' (Công việc & Trao đổi)
 * - 'activity_logs' (Lịch sử hoạt động cũ) -> 'quotation_history' (Lịch sử) + segment 'activity'
 */
export function normalizeSalesOrderTabKey(key: string): {
  tabKey: string;
  historySegment?: OrderHistorySegment;
} {
  if (key === '5') {
    return { tabKey: '4' };
  }
  if (key === 'activity_logs') {
    return { tabKey: 'quotation_history', historySegment: 'activity' };
  }
  return { tabKey: key };
}

/**
 * Tab "Mẫu SX" là nơi duy nhất thêm ảnh mẫu và duyệt mẫu (SO_PENDING hoặc SO_CONFIRMED -> SAMPLE_APPROVED),
 * nên luôn hiện cho đơn đã lưu (có id) và không phải báo giá — giống trước P16.
 */
export function shouldShowProductionSampleTab(order: any, isQuotation = false): boolean {
  return Boolean(order?.id) && !isQuotation;
}

export function hasOrderReturnsOrAllowed(
  order: any,
  canReturnThisOrder: boolean,
  hasLocalReturnCreated = false,
): boolean {
  if (canReturnThisOrder || hasLocalReturnCreated) return true;
  if (!order) return false;
  if (order.return_progress_status && order.return_progress_status !== 'NONE') return true;
  if (Number(order.returned_amount || 0) > 0) return true;
  if (Number(order.returned_quantity || 0) > 0) return true;
  if (Array.isArray(order.returns) && order.returns.length > 0) return true;
  return false;
}

// So sánh theo thứ tự dòng, bỏ qua key hiển thị và thành tiền tính từ SL × đơn giá.
function normalizedOrderLine(item: any) {
  return [
    item.sku ?? '', Number(item.quantity) || 0, Number(item.unit_price) || 0,
    Number(item.discount) || 0, Number(item.discount_rate) || 0, Number(item.discount_amount) || 0,
    Number(item.vat) || 0, Number(item.vat_rate) || 0, Number(item.vat_amount) || 0,
    item.vat_content ?? '', item.sample_image ?? '', item.image_url ?? '',
    item.customer_note ?? '', item.internal_note ?? '',
    (item.price_ranges ?? []).map((range: any) => [Number(range.quantity), Number(range.unit_price)]),
  ];
}

export function shouldSendOrderItems(original: any[], current: any[]): boolean {
  return original.length !== current.length || original.some((item, index) =>
    JSON.stringify(normalizedOrderLine(item)) !== JSON.stringify(normalizedOrderLine(current[index])),
  );
}

export interface SalesOrderSummaryInput {
  order?: any;
  items?: any[] | null;
  payments?: any[] | null;
  deliveries?: any[] | null;
  liveTotalAmount?: number | null;
  isQuotation?: boolean;
}

export interface SalesOrderSummary {
  orderValue: number | null;
  paidAmount: number | null;
  remainingAmount: number | null;
  deliveredQuantity: number | null;
  totalQuantity: number | null;
  orderValueText: string;
  paidAmountText: string;
  remainingAmountText: string;
  deliveryProgressText: string;
  statusMeta: SalesOrderStatusMeta;
}

function hasFiniteNumber(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value));
}

function roundQty(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatQty(value: number): string {
  return roundQty(value).toLocaleString('vi-VN');
}

export function buildSalesOrderSummary(input: SalesOrderSummaryInput): SalesOrderSummary {
  const { order, items, payments, deliveries, liveTotalAmount, isQuotation = false } = input;

  const effectiveItems = Array.isArray(items)
    ? items
    : Array.isArray(order?.items)
      ? order.items
      : null;

  let orderValue: number | null = null;
  const cleared = items?.length === 0;
  if (cleared) {
    // Xoá hết dòng: không rơi về tổng đã lưu; vẫn tính phí ship/thuế từ tổng đang sửa.
    orderValue = hasFiniteNumber(liveTotalAmount) ? Math.max(0, Math.round(Number(liveTotalAmount))) : 0;
  } else if (items != null && hasFiniteNumber(liveTotalAmount)) {
    orderValue = Math.max(0, Math.round(Number(liveTotalAmount)));
  } else if (hasFiniteNumber(order?.total_amount)) {
    orderValue = Math.max(0, Math.round(Number(order.total_amount)));
  } else if (effectiveItems && effectiveItems.length > 0) {
    orderValue = resolveOrderDisplayTotals({ ...order, items: effectiveItems }).totalAmount;
  }

  let paidAmount: number | null = null;
  if (!isQuotation) {
    if (Array.isArray(payments)) {
      paidAmount = summarizeOrderPaymentHistory(payments);
    } else if (hasFiniteNumber(order?.paid_amount)) {
      paidAmount = Math.max(0, Math.round(Number(order.paid_amount)));
    }
  }

  let remainingAmount: number | null = null;
  // Đơn đã huỷ không còn công nợ phải thu theo đơn: hiện "—" thay vì cả giá trị đơn.
  if (!isQuotation && order?.status !== 'CANCELLED') {
    if (cleared) {
      remainingAmount = calculateOrderDebt({
        total_amount: orderValue ?? 0,
        paid_amount: paidAmount ?? 0,
        returned_amount: order?.returned_amount,
      });
    } else if (hasFiniteNumber(order?.remaining_debt ?? order?.debt)) {
      remainingAmount = Math.max(0, Math.round(Number(order.remaining_debt ?? order.debt)));
    } else if (orderValue !== null && paidAmount !== null) {
      const useServerNet =
        hasFiniteNumber(order?.net_order_amount) &&
        hasFiniteNumber(order?.total_amount) &&
        orderValue === Math.round(Number(order.total_amount));
      remainingAmount = calculateOrderDebt({
        total_amount: orderValue,
        paid_amount: paidAmount,
        returned_amount: order?.returned_amount,
        net_order_amount: useServerNet ? order.net_order_amount : undefined,
      });
    }
  }

  let totalQuantity: number | null = null;
  if (effectiveItems && effectiveItems.length > 0) {
    const sum = effectiveItems.reduce((acc: number, it: any) => acc + (Number(it?.quantity) || 0), 0);
    if (sum > 0) {
      totalQuantity = roundQty(sum);
    }
  }

  // Đã giao = tổng SL trên phiếu giao đã xuất kho (cùng quy tắc tab Giao hàng & Kho:
  // bỏ phiếu nháp/huỷ, chỉ tính trạng thái đã khoá dòng hàng), khớp theo SKU dòng đơn
  // và không vượt SL đặt của SKU đó. Không có danh sách phiếu giao => null.
  let deliveredQuantity: number | null = null;
  if (!isQuotation && Array.isArray(deliveries)) {
    const orderedBySku = new Map<string, number>();
    for (const it of effectiveItems ?? []) {
      const sku = it?.sku ? String(it.sku) : '';
      if (!sku) continue;
      orderedBySku.set(sku, (orderedBySku.get(sku) ?? 0) + (Number(it?.quantity) || 0));
    }
    const shippedBySku = new Map<string, number>();
    let shippedUnmatched = 0;
    for (const delivery of deliveries) {
      if (!delivery || delivery.status === 'DRAFT' || delivery.status === 'CANCELLED') continue;
      if (!isDeliveryItemsEditLocked(undefined, delivery.status)) continue;
      if (!Array.isArray(delivery.items)) continue;
      for (const dItem of delivery.items) {
        const qty = Number(dItem?.quantity) || 0;
        const sku = dItem?.sku ? String(dItem.sku) : '';
        if (orderedBySku.size === 0) {
          shippedUnmatched += qty;
        } else if (sku && orderedBySku.has(sku)) {
          shippedBySku.set(sku, (shippedBySku.get(sku) ?? 0) + qty);
        }
      }
    }
    let shipped = shippedUnmatched;
    shippedBySku.forEach((qty, sku) => {
      shipped += Math.min(qty, orderedBySku.get(sku) ?? 0);
    });
    deliveredQuantity = Math.max(0, roundQty(shipped));
  }

  const orderValueText = orderValue !== null ? formatCurrencyVND(orderValue) : '—';
  const paidAmountText = paidAmount !== null ? formatCurrencyVND(paidAmount) : '—';
  const remainingAmountText = remainingAmount !== null ? formatCurrencyVND(remainingAmount) : '—';
  const deliveryProgressText =
    deliveredQuantity !== null && totalQuantity !== null && totalQuantity > 0
      ? `${formatQty(deliveredQuantity)}/${formatQty(totalQuantity)}`
      : '—';

  return {
    orderValue,
    paidAmount,
    remainingAmount,
    deliveredQuantity,
    totalQuantity,
    orderValueText,
    paidAmountText,
    remainingAmountText,
    deliveryProgressText,
    statusMeta: getSalesOrderStatusMeta(order?.status ?? (isQuotation ? 'QUOTATION' : undefined)),
  };
}

export interface SalesOrderExcelSummaryInput {
  items: any[];
  discount_rate?: unknown;
  discount_amount?: unknown;
  vat_rate?: unknown;
  shipping_fee?: unknown;
  deposit_amount?: unknown;
}

export interface SalesOrderExcelSummaryResult {
  itemsSubtotal: number;
  discountAmount: number;
  taxableAmount: number;
  vatAmount: number;
  shippingFee: number;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
}

export function normalizeSalesOrderExcelItem(item: any): {
  quantity: number;
  unitPrice: number;
  totalPrice: number;
} {
  return {
    quantity: Number(item?.quantity) || 0,
    unitPrice: Number(item?.unit_price) || 0,
    totalPrice: Number(item?.total_price) || 0,
  };
}

/** Tính tổng và tiền cọc dạng số cho file Excel đơn hàng / báo giá khớp với calculateTotal trên màn hình. */
export function buildSalesOrderExcelSummary(input: SalesOrderExcelSummaryInput): SalesOrderExcelSummaryResult {
  const totals = calculateOrderTotals({
    items: (input.items || []).map((it: any) => ({
      quantity: 1,
      unit_price: Number(it?.total_price) || 0,
    })),
    discount_rate: Number(input.discount_rate) || 0,
    discount_amount: Number(input.discount_amount) || 0,
    vat_rate: Number(input.vat_rate) || 0,
    shipping_fee: Number(input.shipping_fee) || 0,
  });
  const depositAmount = Number(input.deposit_amount) || 0;
  return {
    ...totals,
    depositAmount,
    remainingAmount: totals.totalAmount - depositAmount,
  };
}
