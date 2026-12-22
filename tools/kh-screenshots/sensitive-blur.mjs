/**
 * Làm mờ ô nhạy cảm cho các bài được phép quay tab Cài đặt hệ thống (chỉ xem).
 * Quy tắc: input[type=password] và mọi ô có name/id/aria-label/placeholder/nhãn chứa
 * key|secret|token|password|api|smtp (cộng mật khẩu, tài khoản ngân hàng).
 */
export const SENSITIVE_FIELD_SOURCE = 'key|secret|token|password|api|smtp|mật khẩu|mat khau|account|tài khoản';

export function isSensitiveFieldText(text) {
    return new RegExp(SENSITIVE_FIELD_SOURCE, 'i').test(String(text ?? ''));
}

export const SENSITIVE_FIELD_CSS =
    'input[type="password"], [data-kh-sensitive-field] { filter: blur(7px) !important; }';

/** Chạy trong trình duyệt (addInitScript): gắn thuộc tính cho ô nhạy cảm, lặp lại khi DOM đổi. */
export function SENSITIVE_FIELD_SCRIPT({ css, source }) {
    const re = new RegExp(source, 'i');
    const put = () => {
        if (!document.head) return;
        if (!document.querySelector('style[data-kh-sensitive-css]')) {
            const s = document.createElement('style');
            s.setAttribute('data-kh-sensitive-css', '');
            s.textContent = css;
            document.head.append(s);
        }
    };
    const mark = () => {
        put();
        for (const el of document.querySelectorAll('input, textarea')) {
            if (el.type === 'password') continue;
            const id = el.id || '';
            const labelFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent : '';
            const itemLabel = el.closest('.ant-form-item')?.querySelector('label')?.textContent ?? '';
            const text = [el.name, id, el.getAttribute('aria-label'), el.placeholder, labelFor, itemLabel].join(' ');
            if (re.test(text)) el.setAttribute('data-kh-sensitive-field', '');
        }
    };
    mark();
    document.addEventListener('DOMContentLoaded', mark);
    setInterval(mark, 100);
}
