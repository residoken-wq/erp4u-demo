import dayjs from 'dayjs';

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
    const steps = Array.isArray(wo?.steps) ? wo.steps : [];
    totalSteps += steps.length;
    for (const s of steps) {
      if (s?.status === 'COMPLETED') completedSteps++;
      else if (s?.status === 'IN_PROGRESS') inProgressSteps++;
    }
  }

  return {
    workOrderCount: list.length,
    totalSteps,
    completedSteps,
    inProgressSteps,
  };
}
