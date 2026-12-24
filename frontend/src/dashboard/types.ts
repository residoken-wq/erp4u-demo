export type DashboardPeriod = '7d' | '30d' | 'month' | 'quarter' | 'year';

export interface DashboardLayoutItem {
    i: string;
    widget: string;
    x: number;
    y: number;
    w: number;
    h: number;
    params?: { period?: DashboardPeriod; warehouse?: string };
}

export interface DashboardLayout {
    version: 1;
    items: DashboardLayoutItem[];
}

export interface DashboardLayoutResponse {
    source: 'role' | 'default';
    layout: DashboardLayout;
}

export interface WidgetMeta {
    key: string;
    title: string;
    /** Mã module cần quyền `view`. Rỗng = mọi người dùng đăng nhập. Người xem thiếu quyền → không render. */
    permissions: string[];
    package?: string;
    size: { minW: number; minH: number; w: number; h: number };
    params?: ('period' | 'warehouse')[];
}
