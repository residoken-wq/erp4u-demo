// Hàm thuần cho BodDashboard: định nghĩa thẻ KPI, định dạng tiền/thời điểm/phạm vi.

export const KPI_DEFINITIONS = {
    paidRevenue: 'Tiền thực thu trong kỳ (theo ngày thu), gồm cả thu nợ đơn kỳ trước.',
    actualRevenue: 'Doanh số thực tế: doanh số bán ròng của các đơn hợp lệ trong kỳ; không tính báo giá và đơn hủy.',
    expectedRevenue: 'Doanh số dự kiến: tổng giá trị các báo giá (trạng thái Báo giá) có ngày đơn trong kỳ.',
    conversionRate: 'Tỷ lệ chốt: phần trăm lead tạo trong kỳ có ít nhất một đơn hợp lệ có ngày đơn trong cùng kỳ (cùng mã khách hàng). Không có lead thì hiện N/A.',
    totalLeads: 'Tổng lead: số lead được tạo trong kỳ, kể cả lead đã chuyển thành khách.',
    pipelineValue: 'Giá trị phễu: tổng giá trị tiềm năng của các lead tạo trong kỳ còn đang mở (chưa Thành công/Thất bại).',
} as const;

export type KpiKey = keyof typeof KPI_DEFINITIONS;

export function fmtFullVND(v: number | null | undefined): string {
    if (v == null || !Number.isFinite(v)) return '—';
    return `${v.toLocaleString('vi-VN')}₫`;
}

// Viết tắt tr/tỷ cho thẻ; null/undefined/NaN là "chưa có dữ liệu" (—), khác với 0.
export function fmtShortVND(v: number | null | undefined): string {
    if (v == null || !Number.isFinite(v)) return '—';
    const abs = Math.abs(v);
    if (abs >= 1e9) return `${(v / 1e9).toFixed(1)} tỷ`;
    if (abs >= 1e6) return `${(v / 1e6).toFixed(1)}tr`;
    if (abs >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
    return v.toLocaleString('vi-VN');
}

export interface KpiCardInput {
    key: KpiKey;
    title: string;
    raw: number | null | undefined;
    kind: 'money' | 'percent' | 'count';
}

export interface KpiCardView {
    key: KpiKey;
    title: string;
    display: string;
    fullTitle: string;
    definition: string;
}

export function buildKpiCard(input: KpiCardInput): KpiCardView {
    const { key, title, raw, kind } = input;
    const missing = raw == null || !Number.isFinite(raw);
    let display: string;
    let fullTitle: string;
    if (missing) {
        display = kind === 'percent' ? 'N/A' : '—';
        fullTitle = 'Chưa có dữ liệu';
    } else if (kind === 'percent') {
        display = `${raw}%`;
        fullTitle = display;
    } else if (kind === 'count') {
        display = String(raw);
        fullTitle = display;
    } else {
        display = fmtShortVND(raw);
        fullTitle = fmtFullVND(raw);
    }
    return { key, title, display, fullTitle, definition: KPI_DEFINITIONS[key] };
}

// "Dữ liệu đến HH:mm DD/MM/YYYY · Kỳ DD/MM/YYYY–DD/MM/YYYY · Nhân viên: ..."
export function scopeLine(
    now: Date | null, start: Date, end: Date, repName?: string | null,
): string {
    const p = (n: number) => String(n).padStart(2, '0');
    const d = (x: Date) => `${p(x.getDate())}/${p(x.getMonth() + 1)}/${x.getFullYear()}`;
    const time = now ? `${p(now.getHours())}:${p(now.getMinutes())} ${d(now)}` : '—';
    return `Dữ liệu đến ${time} · Kỳ ${d(start)}–${d(end)} · Nhân viên: ${repName || 'Tất cả'}`;
}

export function compareLabel(prevStart: Date, prevEnd: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    const d = (x: Date) => `${p(x.getDate())}/${p(x.getMonth() + 1)}`;
    return `so với kỳ trước (${d(prevStart)}–${d(prevEnd)})`;
}

export function priorLeadConversionLine(count: number | null | undefined): string {
    return `Khách chốt từ lead cũ: ${count == null || !Number.isFinite(count) ? '—' : count}`;
}

export function leadLink(id: number): string {
    return `/sales?customer=${encodeURIComponent(String(id))}`;
}

// Gợi ý bước kế tiếp cho lead (chỉ gợi ý, người dùng quyết định).
export function nextActionHint(status: string, daysIdle: number): string {
    if (daysIdle > 7) return 'Quá 7 ngày chưa tác động: liên hệ lại ngay';
    switch (status) {
        case 'NEGOTIATION': return 'Chốt điều khoản và gửi báo giá cuối';
        case 'SAMPLE_APPROVED': return 'Gửi báo giá sau khi duyệt mẫu';
        case 'QUALIFIED': return 'Hẹn gặp hoặc gửi mẫu';
        case 'CONTACTED': return 'Đánh giá nhu cầu';
        default: return 'Liên hệ lần đầu';
    }
}
