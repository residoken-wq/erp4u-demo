export type SalesReturnStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'RECEIVED'
  | 'COMPLETED'
  | 'CANCELLED';

export type SalesReturnQualityStatus =
  | 'GOOD'
  | 'DEFECTIVE'
  | 'SCRAP'
  | 'QUARANTINE';

export type OrderReturnProgressStatus =
  | 'NONE'
  | 'PARTIAL_RETURNED'
  | 'FULLY_RETURNED';

export const RETURN_STATUS_META: Record<
  SalesReturnStatus,
  { label: string; color: string }
> = {
  DRAFT: { label: 'Nháp', color: 'default' },
  PENDING_APPROVAL: { label: 'Chờ duyệt', color: 'orange' },
  APPROVED: { label: 'Đã duyệt (Chờ nhập kho)', color: 'blue' },
  RECEIVED: { label: 'Đã nhập kho', color: 'cyan' },
  COMPLETED: { label: 'Hoàn tất', color: 'green' },
  CANCELLED: { label: 'Đã hủy', color: 'red' },
};

export const ORDER_RETURN_PROGRESS_META: Record<
  OrderReturnProgressStatus,
  { label: string; color: string } | null
> = {
  NONE: null,
  PARTIAL_RETURNED: { label: 'Đã trả một phần', color: 'orange' },
  FULLY_RETURNED: { label: 'Đã trả hết', color: 'purple' },
};

export const RETURN_QUALITY_OPTIONS: Array<{
  value: SalesReturnQualityStatus;
  label: string;
  defaultWarehouse: string;
}> = [
  { value: 'GOOD', label: 'Hàng đạt (nhập kho bán)', defaultWarehouse: 'KHO_TP' },
  { value: 'DEFECTIVE', label: 'Hàng lỗi', defaultWarehouse: 'KHO_LOI' },
  { value: 'QUARANTINE', label: 'Cách ly kiểm tra', defaultWarehouse: 'KHO_LOI' },
  { value: 'SCRAP', label: 'Hỏng / Thanh lý', defaultWarehouse: 'KHO_THANH_LY' },
];

export const RETURN_WAREHOUSE_OPTIONS = [
  { value: 'KHO_TP', label: 'Kho Thành Phẩm (KHO_TP)' },
  { value: 'KHO_LOI', label: 'Kho Hàng Lỗi (KHO_LOI)' },
  { value: 'KHO_BTP', label: 'Kho Bán Thành Phẩm (KHO_BTP)' },
  { value: 'KHO_THANH_LY', label: 'Kho Thanh Lý (KHO_THANH_LY)' },
];

export function getDefaultWarehouseForQuality(
  quality?: SalesReturnQualityStatus | string | null,
): string {
  const found = RETURN_QUALITY_OPTIONS.find((o) => o.value === quality);
  return found ? found.defaultWarehouse : 'KHO_TP';
}

export function getOrderReturnProgressTag(
  progress?: OrderReturnProgressStatus | string | null,
): { label: string; color: string } | null {
  if (!progress || progress === 'NONE') return null;
  if (progress === 'FULLY_RETURNED') {
    return ORDER_RETURN_PROGRESS_META.FULLY_RETURNED;
  }
  if (progress === 'PARTIAL_RETURNED') {
    return ORDER_RETURN_PROGRESS_META.PARTIAL_RETURNED;
  }
  return null;
}

export function canOrderCreateReturn(orderStatus?: string | null): boolean {
  if (!orderStatus) return false;
  return orderStatus !== 'QUOTATION' && orderStatus !== 'CANCELLED';
}

export interface ReturnSelectionLineInput {
  issue_group_key: string;
  sold_sku: string;
  is_combo?: boolean;
  returnable_sold_quantity: number;
  selected: boolean;
  requested_quantity: number;
}

export function validateReturnDraftSelection(
  lines: ReturnSelectionLineInput[],
  reason: string,
): string | null {
  if (!reason || !reason.trim()) {
    return 'Vui lòng nhập lý do trả hàng';
  }
  const selected = lines.filter((l) => l.selected && Number(l.requested_quantity) > 0);
  if (selected.length === 0) {
    return 'Vui lòng chọn ít nhất 1 dòng sản phẩm và nhập số lượng trả > 0';
  }
  for (const line of selected) {
    const qty = Number(line.requested_quantity || 0);
    const maxQty = Number(line.returnable_sold_quantity || 0);
    if (qty <= 0) {
      return `Số lượng trả cho ${line.sold_sku} phải lớn hơn 0`;
    }
    if (line.is_combo && Math.abs(qty - Math.round(qty)) > 1e-6) {
      return `Sản phẩm combo ${line.sold_sku} phải trả theo bộ nguyên`;
    }
    if (qty > maxQty + 1e-6) {
      return `Số lượng trả cho ${line.sold_sku} (${qty}) vượt quá số còn được trả (${maxQty})`;
    }
  }
  return null;
}

export interface ReturnReceiveLineInput {
  sku: string;
  is_combo?: boolean;
  approved_quantity: number;
  received_quantity: number;
}

export function validateReturnReceiveItems(
  items: ReturnReceiveLineInput[],
): string | null {
  if (!items || items.length === 0) {
    return 'Phiếu trả không có dòng hàng để nhập kho';
  }
  let totalReceived = 0;
  for (const item of items) {
    const recv = Number(item.received_quantity || 0);
    const approved = Number(item.approved_quantity || 0);
    if (recv < 0) {
      return `Số lượng thực nhận cho ${item.sku} không được âm`;
    }
    if (recv > approved + 1e-6) {
      return `Số lượng thực nhận cho ${item.sku} (${recv}) vượt quá số đã duyệt (${approved})`;
    }
    if (recv > 0 && item.is_combo && Math.abs(recv - Math.round(recv)) > 1e-6) {
      return `Sản phẩm combo ${item.sku} phải nhập lại theo bộ nguyên`;
    }
    totalReceived += recv;
  }
  if (totalReceived <= 1e-6) {
    return 'Tổng số lượng thực nhận phải lớn hơn 0';
  }
  return null;
}

export type SalesReturnSettlementType =
  | 'REFUND'
  | 'CREDIT'
  | 'RECEIVABLE_OFFSET';

export type SalesReturnVatHandlingStatus =
  | 'NEEDS_ACTION'
  | 'DRAFT_NEEDS_UPDATE'
  | 'WAITING_SYNC'
  | 'RESOLVED'
  | 'NOT_APPLICABLE';

export const RETURN_SETTLEMENT_TYPE_META: Record<
  SalesReturnSettlementType,
  { label: string; color: string }
> = {
  REFUND: { label: 'Hoàn tiền theo phương thức gốc', color: 'volcano' },
  CREDIT: { label: 'Ghi có số dư khách hàng', color: 'purple' },
  RECEIVABLE_OFFSET: { label: 'Cấn trừ công nợ', color: 'blue' },
};

export const RETURN_VAT_STATUS_META: Record<
  SalesReturnVatHandlingStatus,
  { label: string; color: string }
> = {
  NEEDS_ACTION: { label: 'Cần lập HĐ điều chỉnh/thay thế', color: 'red' },
  DRAFT_NEEDS_UPDATE: { label: 'HĐ nháp cần cập nhật/xóa', color: 'orange' },
  WAITING_SYNC: { label: 'Chờ đồng bộ EasyInvoice', color: 'gold' },
  RESOLVED: { label: 'Đã xử lý VAT', color: 'green' },
  NOT_APPLICABLE: { label: 'Không áp dụng VAT', color: 'default' },
};

export function validateReturnSettlementInput(params: {
  settlementType: SalesReturnSettlementType;
  amount: number;
  maxRefundable: number;
  canCreditCustomer: boolean;
  customerAgreed: boolean;
}): string | null {
  const maxRef = Number(params.maxRefundable || 0);
  const amt = Number(params.amount || 0);

  if (maxRef <= 1e-6) {
    if (amt > 1e-6) {
      return 'Đơn hàng không có số dư đủ điều kiện hoàn tiền/ghi có';
    }
    return null;
  }

  if (params.settlementType !== 'REFUND' && params.settlementType !== 'CREDIT') {
    return 'Vui lòng chọn Hoàn tiền hoặc Ghi có';
  }
  if (!Number.isFinite(amt) || amt <= 1e-6) {
    return 'Số tiền hoàn / ghi có phải lớn hơn 0';
  }
  if (amt > maxRef + 0.01) {
    return `Số tiền hoàn / ghi có (${amt.toLocaleString()}đ) vượt quá giới hạn tối đa (${maxRef.toLocaleString()}đ)`;
  }
  if (params.settlementType === 'CREDIT') {
    if (!params.canCreditCustomer) {
      return 'Đơn khách lẻ chưa định danh — chỉ được hoàn tiền theo phương thức gốc';
    }
    if (!params.customerAgreed) {
      return 'Vui lòng xác nhận khách hàng đồng ý nhận ghi có';
    }
  }
  return null;
}
