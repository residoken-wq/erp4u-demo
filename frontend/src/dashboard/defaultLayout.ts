import type { DashboardLayout } from './types.ts';

const it = (widget: string, x: number, y: number, w: number, h: number) => ({ i: widget, widget, x, y, w, h });

/** Bản sao FE của DEFAULT_DASHBOARD_LAYOUT (backend) — dùng khi API lỗi/chưa trả về. Tái tạo DashboardPage cũ. */
export const FALLBACK_DASHBOARD_LAYOUT: DashboardLayout = {
    version: 1,
    items: [
        it('header', 0, 0, 12, 2),
        it('alerts_summary', 0, 2, 12, 2),
        it('kpi_orders_today', 0, 4, 3, 2),
        it('kpi_revenue_month', 3, 4, 3, 2),
        it('kpi_low_stock', 6, 4, 3, 2),
        it('kpi_pending_receipts', 9, 4, 3, 2),
        it('my_tasks', 0, 6, 6, 6),
        it('leads_care', 6, 6, 6, 6),
        it('quick_actions', 0, 12, 8, 5),
        it('recent_activity', 8, 12, 4, 5),
    ],
};
