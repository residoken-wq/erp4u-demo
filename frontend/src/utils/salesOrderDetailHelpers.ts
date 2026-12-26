import { formatCurrencyVND } from './alertsHelper.ts';
import { summarizeOrderPaymentHistory } from './orderPayment.ts';
import { calculateOrderDebt, resolveOrderDisplayTotals } from './orderMoneyDisplay.ts';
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

export function hasOrderProductionSample(order: any): boolean {
  if (!order) return false;
  if (order.is_production_sample_approved) return true;
  if (Array.isArray(order.approved_sample_images) && order.approved_sample_images.length > 0) return true;
  if (order.sample_image_url || order.sample_note) return true;
  if (order.status === 'SAMPLE_APPROVED') return true;
  if (Array.isArray(order.items) && order.items.some((item: any) => Boolean(item?.sample_image))) {
    return true;
  }
  return false;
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
  if (Number(order.reserved_quantity || 0) > 0) return true;
  if (Array.isArray(order.returns) && order.returns.length > 0) return true;
  return false;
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
  if (
    hasFiniteNumber(liveTotalAmount) &&
    ((effectiveItems && effectiveItems.length > 0) || !hasFiniteNumber(order?.total_amount))
  ) {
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
  if (!isQuotation) {
    if (hasFiniteNumber(order?.remaining_debt ?? order?.debt)) {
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

  let deliveredQuantity: number | null = null;
  if (!isQuotation) {
    if (Array.isArray(deliveries)) {
      let shipped = 0;
      for (const delivery of deliveries) {
        if (!delivery || delivery.status === 'DRAFT' || delivery.status === 'CANCELLED') continue;
        if (!isDeliveryItemsEditLocked(undefined, delivery.status)) continue;
        if (Array.isArray(delivery.items)) {
          for (const dItem of delivery.items) {
            shipped += Number(dItem?.quantity) || 0;
          }
        }
      }
      deliveredQuantity = roundQty(shipped);
    } else if (hasFiniteNumber(order?.issued_quantity)) {
      deliveredQuantity = Math.max(0, roundQty(Number(order.issued_quantity)));
    }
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
