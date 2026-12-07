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
