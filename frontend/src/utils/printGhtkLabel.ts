import type { AxiosRequestConfig } from 'axios';

type LabelApi = {
    get(url: string, config: AxiosRequestConfig): Promise<{ data: Blob; status: number }>;
};

const pending = new Set<string>();
const fallback = 'Không thể tải nhãn in GHTK. Vui lòng thử lại.';

async function labelError(data: unknown, status?: number): Promise<string> {
    const defaultMessage = status === 403 ? 'Bạn không có quyền in nhãn GHTK.' : fallback;
    if (data instanceof Blob) {
        const plain = data.type.startsWith('text/plain');
        const text = (await data.slice(0, 65536).text()).trim();
        if (text.startsWith('<')) {
            // renderErrorHtml places the reason in .msg. Never load the HTML into a document.
            const reason = /<div\s+class=["']msg["']\s*>([^<]*)/i.exec(text)?.[1];
            return reason?.trim() || defaultMessage;
        }
        try {
            data = JSON.parse(text);
        } catch {
            return plain && text ? text : defaultMessage;
        }
    }
    const reason = (data as { message?: unknown } | undefined)?.message;
    if (Array.isArray(reason)) return reason.filter(item => typeof item === 'string').join(', ') || defaultMessage;
    return typeof reason === 'string' && reason.trim() ? reason.trim() : defaultMessage;
}

export async function printGhtkLabel(
    deliveryId: number | string,
    api: LabelApi,
    message: { error(text: string): void },
): Promise<void> {
    const id = String(deliveryId);
    if (pending.has(id)) return;
    const tab = window.open('', '_blank');
    if (!tab) {
        message.error('Vui lòng cho phép cửa sổ bật lên để in nhãn GHTK.');
        return;
    }

    pending.add(id);
    try {
        tab.opener = null;
        const { data, status } = await api.get(`/shipping/delivery/${id}/print-label?pageSize=A6`, {
            responseType: 'blob',
            // Decode blob errors here to avoid duplicate global toasts. Keep 401 handling.
            validateStatus: status => status !== 401,
        });
        if (tab.closed) return;
        if (status < 200 || status >= 300 || data.type.split(';')[0] !== 'application/pdf' || !data.size) {
            tab.close();
            message.error(await labelError(data, status));
            return;
        }
        const url = URL.createObjectURL(data);
        try {
            tab.location.replace(url);
        } finally {
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
    } catch (error) {
        tab.close();
        const response = (error as { response?: { data?: unknown; status?: number } })?.response;
        message.error(await labelError(response?.data, response?.status));
    } finally {
        pending.delete(id);
    }
}
