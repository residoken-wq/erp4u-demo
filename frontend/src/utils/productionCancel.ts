export interface CancelProductionOrderPayload {
  reason: string;
  return_materials: boolean;
}

/**
 * Xác định lệnh sản xuất có được phép huỷ trên UI hay không.
 * Chỉ hiện khi người dùng có quyền PRODUCTION:update và lệnh chưa COMPLETED/CANCELLED.
 */
export function canCancelProductionOrder(
  status?: string | null,
  canUpdate = false,
): boolean {
  if (!canUpdate) return false;
  const normalized = (status || '').trim().toUpperCase();
  if (!normalized) return false;
  return normalized !== 'COMPLETED' && normalized !== 'CANCELLED';
}

/**
 * Kiểm tra đầu vào hợp lệ cho form huỷ lệnh sản xuất trên UI.
 */
export function getCancelProductionValidationError(input: {
  reason?: string | null;
}): string | null {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason) {
    return 'Vui lòng nhập lý do huỷ lệnh sản xuất';
  }
  return null;
}

/**
 * Dựng payload đúng với CancelProductionOrderDto của backend.
 */
export function buildCancelProductionBody(input: {
  reason?: string | null;
  return_materials?: boolean | null;
}): CancelProductionOrderPayload {
  return {
    reason: typeof input.reason === 'string' ? input.reason.trim() : '',
    return_materials:
      input.return_materials === undefined || input.return_materials === null
        ? true
        : Boolean(input.return_materials),
  };
}

/**
 * Trả về lý do huỷ (đã trim) để hiển thị tooltip khi lệnh ở trạng thái CANCELLED.
 */
export function getCancelledOrderReason(
  order?: { status?: string | null; cancellation_reason?: string | null } | null,
): string | null {
  if (!order) return null;
  if ((order.status || '').trim().toUpperCase() !== 'CANCELLED') return null;
  const reason =
    typeof order.cancellation_reason === 'string' ? order.cancellation_reason.trim() : '';
  return reason || null;
}
