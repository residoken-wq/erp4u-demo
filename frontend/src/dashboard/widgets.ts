import type React from 'react';
import { WIDGET_META } from './widgetMeta.ts';
import type { WidgetMeta } from './types.ts';
import * as C from './widgetComponents';

export interface WidgetDef extends WidgetMeta {
    Component: React.ComponentType;
}

const COMPONENTS: Record<string, React.ComponentType> = {
    header: C.HeaderWidget,
    alerts_summary: C.AlertsSummaryDashboardWidget,
    kpi_orders_today: C.KpiOrdersToday,
    kpi_revenue_month: C.KpiRevenueMonth,
    kpi_low_stock: C.KpiLowStock,
    kpi_pending_receipts: C.KpiPendingReceipts,
    my_tasks: C.MyTasksWidget,
    leads_care: C.LeadsCareWidget,
    quick_actions: C.QuickActionsWidget,
    recent_activity: C.RecentActivityWidget,
    kpi_receivables: C.KpiReceivables,
    kpi_payables: C.KpiPayables,
    kpi_packing_orders: C.KpiPackingOrders,
    kpi_pending_po: C.KpiPendingPo,
};

/** Registry widget: `{ key, title, permissions, package?, size, params?, Component }`. */
export const WIDGETS: Record<string, WidgetDef> = Object.fromEntries(
    WIDGET_META.map((m) => [m.key, { ...m, Component: COMPONENTS[m.key] }]),
);
