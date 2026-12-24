import type { DashboardLayout, DashboardLayoutItem, WidgetMeta } from './types.ts';

// Bản sao FE của validateDashboardLayout (backend) — giữ đồng bộ khi đổi luật.
export const MAX_DASHBOARD_ITEMS = 24;
export const DASHBOARD_PERIODS = ['7d', '30d', 'month', 'quarter', 'year'] as const;

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

export function validateDashboardLayout(input: unknown, widgetKeys: string[]): string[] {
    const errors: string[] = [];
    const l = input as Partial<DashboardLayout> | null;
    if (!l || typeof l !== 'object') return ['Bố cục không hợp lệ'];
    if (l.version !== 1) errors.push('Phiên bản bố cục phải là 1');
    if (!Array.isArray(l.items)) return [...errors, 'items phải là mảng'];
    if (l.items.length > MAX_DASHBOARD_ITEMS) errors.push(`Tối đa ${MAX_DASHBOARD_ITEMS} widget`);
    const seen = new Set<string>();
    l.items.forEach((it, idx) => {
        const at = `Mục ${idx + 1}`;
        if (!it || typeof it !== 'object') { errors.push(`${at}: không hợp lệ`); return; }
        if (typeof it.i !== 'string' || !it.i) errors.push(`${at}: thiếu id`);
        else if (seen.has(it.i)) errors.push(`${at}: trùng id`);
        else seen.add(it.i);
        if (!widgetKeys.includes(it.widget)) errors.push(`${at}: widget không hợp lệ`);
        if (![it.x, it.y, it.w, it.h].every(isInt)) errors.push(`${at}: toạ độ phải là số nguyên`);
        else {
            if (it.x < 0 || it.y < 0) errors.push(`${at}: toạ độ âm`);
            if (it.w < 1 || it.h < 1) errors.push(`${at}: kích thước phải ≥ 1`);
            if (it.x + it.w > 12) errors.push(`${at}: vượt lưới 12 cột`);
        }
        const p = it.params;
        if (p !== undefined) {
            if (p.period !== undefined && !(DASHBOARD_PERIODS as readonly string[]).includes(p.period)) errors.push(`${at}: period không hợp lệ`);
            if (p.warehouse !== undefined && (typeof p.warehouse !== 'string' || p.warehouse.length > 64)) errors.push(`${at}: warehouse không hợp lệ`);
        }
    });
    return errors;
}

/** Tách widget theo quyền của vai trò: hiển thị được / bị ẩn (kèm lý do). */
export function splitByRolePermissions(
    layout: DashboardLayout,
    registry: Record<string, WidgetMeta>,
    roleCanView: (moduleCode: string) => boolean,
): { visible: DashboardLayoutItem[]; hidden: { item: DashboardLayoutItem; missing: string[] }[] } {
    const visible: DashboardLayoutItem[] = [];
    const hidden: { item: DashboardLayoutItem; missing: string[] }[] = [];
    for (const item of layout.items) {
        const meta = registry[item.widget];
        const missing = meta ? meta.permissions.filter((p) => !roleCanView(p)) : ['?'];
        if (missing.length) hidden.push({ item, missing });
        else visible.push(item);
    }
    return { visible, hidden };
}

/** Thêm widget vào cuối lưới (y = dưới cùng hiện tại), id duy nhất. Trả layout cũ nếu đã đủ 24. */
export function addWidgetToLayout(layout: DashboardLayout, meta: WidgetMeta): DashboardLayout {
    if (layout.items.length >= MAX_DASHBOARD_ITEMS) return layout;
    const used = new Set(layout.items.map((x) => x.i));
    let n = 1;
    let id = meta.key;
    while (used.has(id)) id = `${meta.key}_${++n}`;
    const y = layout.items.reduce((m, x) => Math.max(m, x.y + x.h), 0);
    const item: DashboardLayoutItem = { i: id, widget: meta.key, x: 0, y, w: meta.size.w, h: meta.size.h };
    return { ...layout, items: [...layout.items, item] };
}

export function removeWidgetFromLayout(layout: DashboardLayout, id: string): DashboardLayout {
    return { ...layout, items: layout.items.filter((x) => x.i !== id) };
}

export function updateItemParams(layout: DashboardLayout, id: string, params: DashboardLayoutItem['params']): DashboardLayout {
    return { ...layout, items: layout.items.map((x) => (x.i === id ? { ...x, params } : x)) };
}

/** Áp toạ độ từ react-grid-layout về các mục (giữ widget/params). */
export function applyGridPositions(
    layout: DashboardLayout,
    pos: { i: string; x: number; y: number; w: number; h: number }[],
): DashboardLayout {
    const by = new Map(pos.map((p) => [p.i, p]));
    return {
        ...layout,
        items: layout.items.map((x) => {
            const p = by.get(x.i);
            return p ? { ...x, x: p.x, y: p.y, w: p.w, h: p.h } : x;
        }),
    };
}
