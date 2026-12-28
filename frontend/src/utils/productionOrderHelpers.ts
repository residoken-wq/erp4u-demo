import dayjs from 'dayjs';
import { classifyListError, getListErrorResponse } from './fetchFallback.ts';

export function classifyProductionListError(error: unknown): {
  data: [];
  lockedMessage: string | null;
} {
  if (getListErrorResponse(error)?.status !== 402) {
    return { data: [], lockedMessage: null };
  }
  const { data, unavailableMessage } = classifyListError(error);
  return { data, lockedMessage: unavailableMessage };
}

export const PRODUCTION_ORDER_STATUS_META: Record<
  string,
  { label: string; color: string }
> = {
  PLANNED: { label: 'Đã lên kế hoạch', color: 'geekblue' },
  IN_PROGRESS: { label: 'Đang sản xuất', color: 'processing' },
  COMPLETED: { label: 'Hoàn thành', color: 'green' },
  CANCELLED: { label: 'Đã hủy', color: 'red' },
};

export const WORK_ORDER_STATUS_META: Record<
  string,
  { label: string; color: string }
> = {
  PENDING: { label: 'Chờ thực hiện', color: 'default' },
  IN_PROGRESS: { label: 'Đang chạy', color: 'blue' },
  COMPLETED: { label: 'Hoàn thành', color: 'green' },
  CANCELLED: { label: 'Đã hủy', color: 'red' },
};

export function getProductionOrderStatusMeta(status?: string | null) {
  const key = (status || 'PLANNED').toUpperCase();
  return PRODUCTION_ORDER_STATUS_META[key] || { label: key, color: 'default' };
}

export function getWorkOrderStatusMeta(status?: string | null) {
  const key = (status || 'PENDING').toUpperCase();
  return WORK_ORDER_STATUS_META[key] || { label: key, color: 'default' };
}

export function canStartProductionOrder(status?: string | null): boolean {
  return (status || '').toUpperCase() === 'PLANNED';
}

export function canCompleteProductionOrder(status?: string | null): boolean {
  return (status || '').toUpperCase() === 'IN_PROGRESS';
}

export function canRecordConsumptionForOrder(
  order?: { status?: string | null; assigned_supplier_id?: number | null } | null,
): boolean {
  if (!order) return false;
  return (order.status || '').toUpperCase() === 'IN_PROGRESS' && order.assigned_supplier_id == null;
}

export function getConsumptionLineValidationError(input: {
  goods_issue_item_id?: number | null;
  quantity?: number | null;
  remaining_quantity?: number | null;
}): string | null {
  const sourceId = Number(input.goods_issue_item_id);
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0) {
    return 'Vui lòng chọn dòng xuất kho NPL nguồn đã xác nhận';
  }
  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    return 'Số lượng tiêu hao phải lớn hơn 0';
  }
  if (input.remaining_quantity !== undefined && input.remaining_quantity !== null) {
    const remaining = Number(input.remaining_quantity);
    if (Number.isFinite(remaining) && qty - remaining > 0.001) {
      return `Số lượng tiêu hao (${qty}) vượt quá lượng đã xuất còn lại (${remaining}). Nếu dùng vượt, vui lòng lập phiếu xuất bổ sung.`;
    }
  }
  return null;
}

export function getCompletionValidationError(input: {
  received_quantity?: number | null;
  warehouse_code?: string | null;
  requires_reconciliation?: boolean;
  receipt_id?: number | null;
  receipt_ids?: number[] | null;
  block_reasons?: string[];
}): string | null {
  if (Array.isArray(input.block_reasons) && input.block_reasons.length > 0) {
    return input.block_reasons[0];
  }
  if (input.requires_reconciliation) {
    const validIds = Array.isArray(input.receipt_ids)
      ? input.receipt_ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
      : [];
    const rId = Number(input.receipt_id);
    const hasSingleId = Number.isSafeInteger(rId) && rId > 0;
    if (validIds.length === 0 && !hasSingleId) {
      return 'Đã có phiếu nhập thành phẩm cho lệnh này — vui lòng chọn ít nhất một phiếu nhập để đối chiếu thay vì nhập tồn lần hai';
    }
    return null;
  }
  const qty = Number(input.received_quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    return 'Lượng thực nhận thành phẩm phải lớn hơn 0';
  }
  if (!input.warehouse_code || !String(input.warehouse_code).trim()) {
    return 'Vui lòng chọn kho nhập thành phẩm';
  }
  return null;
}

export const CLOSE_SHORT_REASON_MIN_LENGTH = 5;

/**
 * GOLIVE-FIX6-REVIEW: kiểm tra "Đóng lệnh thiếu". Không nhập thêm (SL trống/0) cần can_close_short;
 * nhập thêm phần cuối cần can_complete. Lý do bắt buộc, tối thiểu 5 ký tự.
 */
export function getCloseShortValidationError(input: {
  reason?: string | null;
  received_quantity?: number | null;
  can_close_short?: boolean;
  can_complete?: boolean;
}): string | null {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length < CLOSE_SHORT_REASON_MIN_LENGTH) {
    return `Vui lòng nhập lý do đóng lệnh thiếu (tối thiểu ${CLOSE_SHORT_REASON_MIN_LENGTH} ký tự)`;
  }
  const qty = Number(input.received_quantity ?? 0);
  if (!Number.isFinite(qty) || qty < 0) return 'Lượng thực nhận thành phẩm không hợp lệ';
  if (qty > 0 && !input.can_complete) return 'Lệnh chưa đủ điều kiện nhập thêm thành phẩm';
  if (qty === 0 && !input.can_close_short) return 'Lệnh chưa đủ điều kiện đóng thiếu';
  return null;
}

export function generateClientIdempotencyKey(prefix: string, orderId: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${orderId}-${Date.now()}-${rand}`;
}

export function formatConsumptionVariance(variance: number): {
  label: string;
  color: string;
} {
  const rounded = Math.round((Number(variance || 0) + Number.EPSILON) * 100) / 100;
  if (rounded > 0) {
    return { label: `+${rounded.toLocaleString()} (Vượt ĐM)`, color: 'red' };
  }
  if (rounded < 0) {
    return { label: `${rounded.toLocaleString()} (Tiết kiệm)`, color: 'green' };
  }
  return { label: '0 (Khớp ĐM)', color: 'default' };
}

export function getProductionOrderCreateValidationError(input: {
  product_id?: number | null;
  quantity?: number | null;
  start_date?: string | null;
  due_date?: string | null;
}): string | null {
  const productId = Number(input.product_id);
  if (!Number.isSafeInteger(productId) || productId <= 0) {
    return 'Vui lòng chọn sản phẩm cần sản xuất';
  }
  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    return 'Số lượng sản xuất phải lớn hơn 0';
  }
  if (input.start_date && input.due_date) {
    const start = dayjs(input.start_date);
    const due = dayjs(input.due_date);
    if (!start.isValid() || !due.isValid()) {
      return 'Ngày bắt đầu hoặc hạn hoàn thành không hợp lệ';
    }
    if (due.isBefore(start, 'day')) {
      return 'Hạn hoàn thành phải lớn hơn hoặc bằng ngày bắt đầu';
    }
  }
  return null;
}

export function summarizeWorkOrderSteps(workOrders?: any[]) {
  const list = Array.isArray(workOrders) ? workOrders : [];
  let totalSteps = 0;
  let completedSteps = 0;
  let inProgressSteps = 0;

  for (const wo of list) {
    if (Array.isArray(wo?.steps)) {
      totalSteps += wo.steps.length;
      for (const s of wo.steps) {
        if (s?.status === 'COMPLETED') completedSteps++;
        else if (s?.status === 'IN_PROGRESS') inProgressSteps++;
      }
    } else if (wo?.step_summary && typeof wo.step_summary === 'object') {
      totalSteps += Number(wo.step_summary.total || 0);
      completedSteps += Number(wo.step_summary.completed || 0);
      inProgressSteps += Number(wo.step_summary.in_progress || 0);
    }
  }

  return {
    workOrderCount: list.length,
    totalSteps,
    completedSteps,
    inProgressSteps,
  };
}

export interface ProductionActualCostSummary {
  /** Giá vật tư (NPL) thực tế / đơn vị: chỉ gồm NPL đã xuất trừ NPL nhập trả */
  actualUnitCost: number;
  /** Định mức vật tư / đơn vị (snapshot v2); null với snapshot v1 hoặc không tính được */
  standardMaterialUnitCost: number | null;
  /** Giá thành định mức toàn bộ (BOM + gia công + logistics + BTP) lúc bắt đầu hoàn tất, chỉ để tham khảo */
  standardUnitCost: number | null;
  /** Chênh lệch so với định mức vật tư; null khi không có định mức vật tư */
  variance: number | null;
  variancePercent: number | null;
}

function toFiniteOrNull(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * GOLIVE-FIX18 / GOLIVE-COST-REVIEW-FIX: giá vật tư thực tế chốt trên lệnh đã hoàn tất, so với định mức vật tư
 * (cùng loại chi phí). Snapshot v1 không có định mức vật tư nên không tính chênh lệch.
 * Trả null khi lệnh chưa hoàn tất hoặc server đã ẩn trường giá (không có quyền xem giá vốn).
 */
export function getProductionActualCostSummary(order: any): ProductionActualCostSummary | null {
  if (!order || order.status !== 'COMPLETED') return null;
  const actualUnitCost = toFiniteOrNull(order.actual_unit_cost);
  if (actualUnitCost == null) return null;
  const snapshot = order.cost_snapshot;
  const standardUnitCost = toFiniteOrNull(snapshot?.standard_unit_cost);
  const standardMaterialUnitCost =
    Number(snapshot?.version) >= 2 ? toFiniteOrNull(snapshot?.standard_material_unit_cost) : null;
  const missingMaterial = snapshot?.version === 3 && (
    snapshot.settlement?.estimates?.some((entry: string) => entry.startsWith('MATERIAL:')) ||
    [...(snapshot.materials ?? []), ...(snapshot.returns ?? [])].some(line => line.cost_source === 'MATERIAL_CURRENT')
  );
  const variance =
    missingMaterial || standardMaterialUnitCost == null
      ? null
      : Math.round((actualUnitCost - standardMaterialUnitCost) * 10000) / 10000;
  const variancePercent =
    standardMaterialUnitCost == null || standardMaterialUnitCost === 0 || variance == null
      ? null
      : Math.round((variance / standardMaterialUnitCost) * 10000) / 100;
  return { actualUnitCost, standardMaterialUnitCost, standardUnitCost, variance, variancePercent };
}
