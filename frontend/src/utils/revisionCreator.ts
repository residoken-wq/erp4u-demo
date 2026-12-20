/** Tên người tạo phiên bản báo giá; thiếu dữ liệu (kể cả chuỗi "undefined"/"null" cũ) thì hiện "—". */
export function formatRevisionCreator(value?: string | number | null): string {
    const text = value == null ? '' : String(value).trim();
    if (!text || text === 'undefined' || text === 'null') return '—';
    return text;
}
