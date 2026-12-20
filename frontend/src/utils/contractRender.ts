import { sanitizeClientHtml } from './sanitizeHtml.ts';

/** Thoát ký tự HTML cho giá trị người dùng/khách hàng chèn vào mẫu hợp đồng. */
export function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Thay {{key}} trong mẫu. Giá trị được thoát HTML (trừ khoá nằm trong rawKeys, vd. text_content_* đã đổi \n thành <br/>);
 * dùng hàm thay thế nên chuỗi như "$&" trong tên khách không bị diễn giải; khoá được thoát regex.
 */
export function fillContractTemplate(
    content: string,
    data: Record<string, unknown>,
    rawKeys: readonly string[] = [],
): string {
    let out = content;
    for (const key of Object.keys(data)) {
        const v = data[key];
        if (v === undefined || v === null) continue;
        const str = rawKeys.includes(key) ? String(v) : escapeHtml(v);
        out = out.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(key)}\\s*\\}\\}`, 'g'), () => str);
    }
    return out;
}

/** Xuống dòng -> <br/> sau khi đã thoát HTML (dùng cho text_content_*). */
export function textToHtml(value: unknown): string {
    return escapeHtml(value).replace(/\r?\n/g, '<br/>');
}

/** Tài liệu HTML để in hợp đồng; nội dung luôn được làm sạch trước khi ghi vào cửa sổ cùng origin. */
export function buildContractPrintDocument(title: string, bodyHtml: string, css: string): string {
    const safeBody = sanitizeClientHtml(bodyHtml, 'rich');
    return `<html><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title><style>${css}</style></head><body>${safeBody}</body></html>`;
}
