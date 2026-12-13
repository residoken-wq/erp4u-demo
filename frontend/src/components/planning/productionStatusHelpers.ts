export interface WorkOrderStepItem {
    id: number;
    step_name: string;
    order_index: number;
    status: string;
    assigned_to?: string | null;
}

export interface WorkOrderProductionOrderRef {
    id: number;
    code: string;
}

export interface ProductionOrderSummary {
    id: number;
    code: string;
    pfo_id?: number | null;
    pfo?: { id: number; code?: string } | null;
    status?: string;
}

export interface ProductionStatusLoadError {
    status?: number;
    title: string;
    message: string;
}

export interface WorkOrderItem {
    id: number;
    code: string;
    product_sku: string;
    quantity?: number;
    status?: string;
    production_order?: WorkOrderProductionOrderRef | null;
    steps?: WorkOrderStepItem[];
}

export function normalizeWorkOrders(payload: unknown): WorkOrderItem[] {
    if (Array.isArray(payload)) {
        return payload.filter((item): item is WorkOrderItem => Boolean(item && typeof item === 'object'));
    }
    if (payload && typeof payload === 'object' && Array.isArray((payload as { workOrders?: unknown }).workOrders)) {
        return ((payload as { workOrders: unknown[] }).workOrders).filter(
            (item): item is WorkOrderItem => Boolean(item && typeof item === 'object'),
        );
    }
    return [];
}

export function normalizeProductionOrders(payload: unknown): ProductionOrderSummary[] {
    if (Array.isArray(payload)) {
        return payload.filter((item): item is ProductionOrderSummary => Boolean(item && typeof item === 'object'));
    }
    if (payload && typeof payload === 'object' && Array.isArray((payload as { orders?: unknown }).orders)) {
        return ((payload as { orders: unknown[] }).orders).filter(
            (item): item is ProductionOrderSummary => Boolean(item && typeof item === 'object'),
        );
    }
    return [];
}

export function findProductionOrdersForPlan(payload: unknown, planId: number): ProductionOrderSummary[] {
    if (!planId) return [];
    const targetPlanId = Number(planId);
    return normalizeProductionOrders(payload).filter((order) => {
        const orderPlanId = order.pfo_id ?? order.pfo?.id;
        return Number(orderPlanId) === targetPlanId && order.status !== 'CANCELLED';
    });
}

export function resolveProductionStatusError(error: unknown): ProductionStatusLoadError {
    const response = (error as { response?: { status?: number; data?: { message?: unknown } } })?.response;
    const status = typeof response?.status === 'number' ? response.status : undefined;
    const rawMessage = response?.data?.message;
    const serverMessage = typeof rawMessage === 'string' && rawMessage.trim() ? rawMessage.trim() : '';

    if (status === 403) {
        return {
            status,
            title: 'Không có quyền truy cập (403)',
            message: serverMessage || 'Bạn không có quyền xem tiến độ công đoạn sản xuất (PRODUCTION:view).',
        };
    }
    if (status === 404) {
        return {
            status,
            title: 'Không tìm thấy dữ liệu (404)',
            message: serverMessage || 'Không tìm thấy kế hoạch sản xuất hoặc danh sách WorkOrder.',
        };
    }
    if (status !== undefined && status >= 500) {
        return {
            status,
            title: `Lỗi máy chủ (${status})`,
            message: serverMessage || 'Hệ thống gặp lỗi khi tải tiến độ sản xuất. Vui lòng thử lại sau.',
        };
    }
    return {
        status,
        title: status ? `Không thể tải dữ liệu (${status})` : 'Không thể tải dữ liệu',
        message: serverMessage || 'Không thể tải tiến độ sản xuất. Vui lòng thử lại sau.',
    };
}

export function sortWorkOrderSteps(steps: unknown): WorkOrderStepItem[] {
    if (!Array.isArray(steps)) {
        return [];
    }
    return [...steps]
        .filter((item): item is WorkOrderStepItem => Boolean(item && typeof item === 'object'))
        .sort((a, b) => (Number(a.order_index) || 0) - (Number(b.order_index) || 0));
}

export function getWorkOrderStepAntdStatus(stepStatus?: string | null): 'wait' | 'process' | 'finish' {
    if (stepStatus === 'COMPLETED') return 'finish';
    if (stepStatus === 'IN_PROGRESS') return 'process';
    return 'wait';
}

export function getCurrentStepIndex(steps: WorkOrderStepItem[]): number {
    if (steps.length === 0) return 0;
    const idx = steps.findIndex((s) => s.status !== 'COMPLETED');
    return idx === -1 ? steps.length : idx;
}
