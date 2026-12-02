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
