export const DASHBOARD_GRID_COLUMNS = 12;
export const DASHBOARD_MAX_ITEMS = 24;

/** Khoá widget hợp lệ (phải khớp registry FE `frontend/src/dashboard/widgets.ts`). */
export const DASHBOARD_WIDGET_KEYS = [
  'header',
  'alerts_summary',
  'kpi_orders_today',
  'kpi_revenue_month',
  'kpi_low_stock',
  'kpi_pending_receipts',
  'my_tasks',
  'leads_care',
  'quick_actions',
  'recent_activity',
  'kpi_receivables',
  'kpi_payables',
  'kpi_packing_orders',
  'kpi_pending_po',
] as const;
export type DashboardWidgetKey = (typeof DASHBOARD_WIDGET_KEYS)[number];

export type DashboardPeriod = '7d' | '30d' | 'month' | 'quarter' | 'year';
const PERIODS: DashboardPeriod[] = ['7d', '30d', 'month', 'quarter', 'year'];

export interface DashboardLayoutItem {
  i: string;
  widget: string;
  x: number;
  y: number;
  w: number;
  h: number;
  params?: { period?: DashboardPeriod; warehouse?: string };
}
export interface DashboardLayoutSchema {
  version: 1;
  items: DashboardLayoutItem[];
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Trả về danh sách lỗi (rỗng = hợp lệ). Cloud (PUT /dashboard-layouts/:roleId) dùng lại hàm này. */
export function validateDashboardLayout(input: unknown): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['layout phải là object'];
  const layout = input as Record<string, unknown>;
  if (layout.version !== 1) errors.push('version phải là 1');
  if (!Array.isArray(layout.items)) return [...errors, 'items phải là mảng'];
  if (layout.items.length > DASHBOARD_MAX_ITEMS) {
    errors.push(`tối đa ${DASHBOARD_MAX_ITEMS} widget`);
  }
  const ids = new Set<string>();
  layout.items.slice(0, DASHBOARD_MAX_ITEMS + 1).forEach((raw, idx) => {
    const p = `items[${idx}]`;
    if (!raw || typeof raw !== 'object') return void errors.push(`${p} không hợp lệ`);
    const it = raw as Record<string, unknown>;
    if (typeof it.i !== 'string' || !it.i || it.i.length > 64) errors.push(`${p}.i không hợp lệ`);
    else if (ids.has(it.i)) errors.push(`${p}.i bị trùng`);
    else ids.add(it.i);
    if (typeof it.widget !== 'string' || !(DASHBOARD_WIDGET_KEYS as readonly string[]).includes(it.widget)) {
      errors.push(`${p}.widget không hợp lệ`);
    }
    if (![it.x, it.y, it.w, it.h].every(isInt)) {
      errors.push(`${p}: x/y/w/h phải là số nguyên`);
    } else {
      const { x, y, w, h } = it as { x: number; y: number; w: number; h: number };
      if (x < 0 || y < 0) errors.push(`${p}: x/y phải >= 0`);
      if (w < 1 || h < 1) errors.push(`${p}: w/h phải >= 1`);
      if (x + w > DASHBOARD_GRID_COLUMNS) errors.push(`${p}: vượt lưới ${DASHBOARD_GRID_COLUMNS} cột`);
      if (h > 100 || y > 1000) errors.push(`${p}: h/y quá lớn`);
    }
    if (it.params !== undefined) {
      const pr = it.params as Record<string, unknown> | null;
      if (!pr || typeof pr !== 'object' || Array.isArray(pr)) errors.push(`${p}.params không hợp lệ`);
      else {
        if (pr.period !== undefined && !PERIODS.includes(pr.period as DashboardPeriod)) errors.push(`${p}.params.period không hợp lệ`);
        if (pr.warehouse !== undefined && (typeof pr.warehouse !== 'string' || pr.warehouse.length > 64)) {
          errors.push(`${p}.params.warehouse không hợp lệ`);
        }
      }
    }
  });
  if (errors.length === 0) errors.push(...findOverlapErrors(layout.items as DashboardLayoutItem[]));
  return errors;
}

/** Giao nhau từng cặp hình chữ nhật (x,y,w,h); chung cạnh là hợp lệ. Chỉ gọi khi từng mục đã hợp lệ. */
function findOverlapErrors(items: DashboardLayoutItem[]): string[] {
  const errors: string[] = [];
  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length; b++) {
      const p = items[a];
      const q = items[b];
      if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) {
        errors.push(`widget "${p.i}" và "${q.i}" chồng lên nhau`);
      }
    }
  }
  return errors;
}

const item = (widget: DashboardWidgetKey, x: number, y: number, w: number, h: number): DashboardLayoutItem => ({
  i: widget, widget, x, y, w, h,
});

/** Bố cục mặc định — tái tạo DashboardPage trước P13 (widget lọc theo quyền lúc render). */
export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayoutSchema = {
  version: 1,
  items: [
    item('header', 0, 0, 12, 2),
    item('alerts_summary', 0, 2, 12, 2),
    item('kpi_orders_today', 0, 4, 3, 2),
    item('kpi_revenue_month', 3, 4, 3, 2),
    item('kpi_low_stock', 6, 4, 3, 2),
    item('kpi_pending_receipts', 9, 4, 3, 2),
    item('my_tasks', 0, 6, 6, 6),
    item('leads_care', 6, 6, 6, 6),
    item('quick_actions', 0, 12, 8, 5),
    item('recent_activity', 8, 12, 4, 5),
  ],
};

/** Mặc định theo vai trò (tên nhóm quyền). Chưa có vai trò đặc thù → dùng bố cục chung. */
export const DEFAULT_DASHBOARD_LAYOUT_BY_ROLE: Record<string, DashboardLayoutSchema> = {};

export function getDefaultDashboardLayout(roleName?: string | null): DashboardLayoutSchema {
  const found = roleName ? DEFAULT_DASHBOARD_LAYOUT_BY_ROLE[roleName] : undefined;
  return JSON.parse(JSON.stringify(found ?? DEFAULT_DASHBOARD_LAYOUT));
}
