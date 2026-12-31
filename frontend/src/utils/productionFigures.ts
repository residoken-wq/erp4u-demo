import { toVnDateString } from './dateUtils.ts';

interface PlanRow {
    status?: string | null;
    vendor_id?: number | null;
    committed_finish_date?: string | null;
}

interface PurchaseRow {
    id?: number;
    parent_po_id?: number | null;
    type?: string | null;
    status?: string | null;
    total_amount?: number | string | null;
    paid_amount?: number | string | null;
    expected_delivery_date?: string | null;
}

// Trạng thái theo PfoStatus trên máy chủ. COMPLETED, CANCELLED chỉ còn ở dữ liệu cũ.
const RUNNING = ['MATERIAL_PREP', 'IN_PRODUCTION', 'QC', 'READY_TO_SHIP', 'RECEIVING', 'RECONCILIATION'];
const FINISHED = ['CLOSED', 'COMPLETED'];
const ENDED = [...FINISHED, 'CANCELLED'];
const UNDELIVERED = ['SENT', 'CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'];

const has = (list: string[], status?: string | null) => list.includes(String(status ?? ''));

/** Số ngày trễ so với hạn (theo ngày Việt Nam); đúng ngày hẹn chưa tính là trễ. */
export function daysLate(due: string | null | undefined, now: unknown = new Date()): number {
    const from = toVnDateString(due);
    const to = toVnDateString(now);
    if (!from || !to) return 0;
    return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));
}

export function planDaysLate(plan: PlanRow, now?: unknown): number {
    return has(ENDED, plan.status) ? 0 : daysLate(plan.committed_finish_date, now);
}

export function summarizePlans<T extends PlanRow>(plans: readonly T[], now?: unknown) {
    return {
        running: plans.filter(p => has(RUNNING, p.status)),
        finished: plans.filter(p => has(FINISHED, p.status)),
        overdue: plans.filter(p => planDaysLate(p, now) > 0),
        needDecision: plans.filter(p => !has(ENDED, p.status) && (p.status === 'WAITING_VENDOR' || !p.vendor_id)),
    };
}

/** Đơn gộp chỉ là tổng của các đơn con nên không cộng; đơn đã hủy cũng không cộng. */
export function summarizePurchases<T extends PurchaseRow>(orders: readonly T[], now?: unknown) {
    const counted = orders.filter(o => o.type !== 'POOLED' && o.status !== 'CANCELLED');
    // Chờ nhận hàng tính theo đơn gửi nhà cung cấp: đơn gộp là một đơn, trễ khi nó hoặc một đơn con quá hẹn.
    const lateParents = new Set(counted
        .filter(o => o.parent_po_id && daysLate(o.expected_delivery_date, now) > 0)
        .map(o => o.parent_po_id));
    const sum = (rows: readonly T[], key: 'total_amount' | 'paid_amount') =>
        rows.reduce((total, o) => total + Number(o[key] || 0), 0);
    return {
        total: sum(counted, 'total_amount'),
        paid: sum(counted, 'paid_amount'),
        material: sum(counted.filter(o => o.type === 'MATERIAL'), 'total_amount'),
        outsourcing: sum(counted.filter(o => o.type === 'OUTSOURCING'), 'total_amount'),
        overdue: orders.filter(o => !o.parent_po_id && has(UNDELIVERED, o.status)
            && (daysLate(o.expected_delivery_date, now) > 0 || lateParents.has(o.id))),
    };
}
