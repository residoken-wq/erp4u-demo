import type { WidgetMeta } from './types.ts';

// Siêu dữ liệu thuần (không phụ thuộc React) — khoá phải khớp DASHBOARD_WIDGET_KEYS ở backend.
export const WIDGET_META: WidgetMeta[] = [
    { key: 'header', title: 'Lời chào & Bán hàng nhanh', permissions: [], size: { minW: 6, minH: 1, w: 12, h: 2 } },
    { key: 'alerts_summary', title: 'Tóm tắt cảnh báo AI', permissions: [], size: { minW: 6, minH: 1, w: 12, h: 2 } },
    { key: 'kpi_orders_today', title: 'Đơn hàng hôm nay', permissions: ['SALES'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'kpi_revenue_month', title: 'Doanh thu tháng này', permissions: ['SALES'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'kpi_low_stock', title: 'Cảnh báo tồn kho', permissions: ['INVENTORY'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'kpi_pending_receipts', title: 'Phiếu nhập chờ duyệt', permissions: ['INVENTORY'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'my_tasks', title: 'Công việc của tôi', permissions: [], size: { minW: 4, minH: 3, w: 6, h: 6 } },
    { key: 'leads_care', title: 'Leads cần chăm sóc', permissions: ['SALES'], size: { minW: 4, minH: 3, w: 6, h: 6 } },
    { key: 'quick_actions', title: 'Truy cập nhanh', permissions: [], size: { minW: 4, minH: 3, w: 8, h: 5 } },
    { key: 'recent_activity', title: 'Hoạt động gần đây', permissions: ['USERS'], size: { minW: 3, minH: 3, w: 4, h: 5 } },
    { key: 'kpi_receivables', title: 'Công nợ phải thu', permissions: ['FINANCE'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'kpi_payables', title: 'Công nợ phải trả', permissions: ['FINANCE'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'kpi_packing_orders', title: 'Đơn đang sản xuất/đóng gói', permissions: ['SALES'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
    { key: 'kpi_pending_po', title: 'Đơn mua đã gửi chờ nhận', permissions: ['PURCHASE'], size: { minW: 2, minH: 1, w: 3, h: 2 } },
];

export const WIDGET_META_BY_KEY: Record<string, WidgetMeta> = Object.fromEntries(
    WIDGET_META.map((m) => [m.key, m]),
);
