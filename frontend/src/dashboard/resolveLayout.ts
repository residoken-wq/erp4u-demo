import type { DashboardLayout, DashboardLayoutItem, WidgetMeta } from './types.ts';

/**
 * Lọc + sắp xếp các mục bố cục để render:
 * - bỏ widget lạ (không có trong registry);
 * - bỏ widget người xem thiếu quyền `view` hoặc thiếu gói;
 * - sắp theo (y, x) — widget bị ẩn không để lại khoảng trống (lưới tự dồn như giao diện cũ).
 */
export function resolveVisibleItems(
    layout: DashboardLayout | null | undefined,
    registry: Record<string, WidgetMeta>,
    canView: (moduleCode: string) => boolean,
    hasPackage: (pkg: string) => boolean = () => true,
): DashboardLayoutItem[] {
    const items = Array.isArray(layout?.items) ? layout!.items : [];
    return items
        .filter((it) => {
            const meta = registry[it.widget];
            if (!meta) return false;
            if (meta.package && !hasPackage(meta.package)) return false;
            return meta.permissions.every((p) => canView(p));
        })
        .slice()
        .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Số cột (trên lưới 12) theo độ rộng màn hình — xs: 1 widget/hàng, sm: nửa hàng cho widget nhỏ. */
export function columnSpan(w: number, bp: { md: boolean; sm: boolean }): number {
    const span = Math.max(1, Math.min(12, Math.round(w)));
    if (bp.md) return span;
    if (bp.sm) return span <= 3 ? 6 : 12;
    return 12;
}

/** Hằng số lưới dùng chung editor (react-grid-layout) và DashboardPage để bố cục lưu hiển thị giống nhau. */
export const DASHBOARD_ROW_HEIGHT = 40;
export const DASHBOARD_GRID_MARGIN = 8;

/** Chiều cao tối thiểu (px) của widget cao `h` hàng: h*row + (h-1)*margin — cùng công thức react-grid-layout. */
export function itemMinHeight(h: number): number {
    const rows = Math.max(1, Math.round(h));
    return rows * DASHBOARD_ROW_HEIGHT + (rows - 1) * DASHBOARD_GRID_MARGIN;
}

/** Vị trí đặt widget trên lưới 12 cột theo toạ độ đã lưu (x,y bắt đầu từ 0; CSS grid bắt đầu từ 1). */
export function placementStyle(it: Pick<DashboardLayoutItem, 'x' | 'y' | 'w' | 'h'>): { gridColumn: string; gridRow: string } {
    const w = Math.max(1, Math.min(12, Math.round(it.w)));
    const x = Math.max(0, Math.min(12 - w, Math.round(it.x)));
    const y = Math.max(0, Math.round(it.y));
    const h = Math.max(1, Math.round(it.h));
    return { gridColumn: `${x + 1} / span ${w}`, gridRow: `${y + 1} / span ${h}` };
}

/** Nhóm các mục (đã lọc/sắp) theo `y` — mỗi nhóm là một hàng riêng (bố cục mặc định, như trước #530). Hàng rỗng không xuất hiện. */
export function groupItemsByRow(items: DashboardLayoutItem[]): DashboardLayoutItem[][] {
    const rows: DashboardLayoutItem[][] = [];
    let lastY: number | null = null;
    for (const it of items) {
        if (lastY === null || it.y !== lastY) {
            rows.push([]);
            lastY = it.y;
        }
        rows[rows.length - 1].push(it);
    }
    return rows;
}

/** Có cặp mục nào giao nhau (x,y,w,h)? Chung cạnh không tính là chồng. */
export function hasOverlap(items: Pick<DashboardLayoutItem, 'x' | 'y' | 'w' | 'h'>[]): boolean {
    for (let a = 0; a < items.length; a++) {
        for (let b = a + 1; b < items.length; b++) {
            const p = items[a];
            const q = items[b];
            if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) return true;
        }
    }
    return false;
}
