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
