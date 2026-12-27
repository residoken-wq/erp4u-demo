// Thời hạn mặc định cho request đọc (GET/HEAD) để màn hình không chờ vô hạn khi máy chủ treo.
// Request ghi (POST/PUT/PATCH/DELETE) KHÔNG đặt timeout: client không được tự coi là lỗi rồi gửi lại thao tác ghi.
export const DEFAULT_GET_TIMEOUT_MS = 30000;

export const SLOW_SERVER_MESSAGE = 'Máy chủ phản hồi chậm, vui lòng thử lại';

const READ_METHODS = new Set(['get', 'head']);
const FILE_RESPONSE_TYPES = new Set(['blob', 'arraybuffer', 'stream', 'document']);

export interface TimeoutConfigLike {
    method?: string;
    timeout?: number;
    responseType?: string;
    onDownloadProgress?: unknown;
}

// Gán timeout mặc định cho GET/HEAD; giữ nguyên nếu request đã tự đặt timeout hoặc là tải file/stream.
export function applyGetTimeout<T extends TimeoutConfigLike>(config: T): T & TimeoutConfigLike {
    const method = String(config.method || 'get').toLowerCase();
    if (!READ_METHODS.has(method)) return config;
    if (config.timeout) return config; // đã tự đặt (0/undefined = chưa đặt)
    if (config.responseType && FILE_RESPONSE_TYPES.has(config.responseType)) return config;
    if (config.onDownloadProgress) return config;
    config.timeout = DEFAULT_GET_TIMEOUT_MS;
    return config;
}

// Lỗi quá hạn do axios báo (ECONNABORTED / ETIMEDOUT), không phải người dùng hủy.
export function isTimeoutError(error: any): boolean {
    if (!error || error.response) return false;
    const code = error.code;
    return code === 'ECONNABORTED' || code === 'ETIMEDOUT';
}

// Chạy tác vụ tải với cờ loading luôn được tắt trong finally (kể cả khi lỗi).
export async function withLoading<T>(setLoading: (v: boolean) => void, task: () => Promise<T>): Promise<T> {
    setLoading(true);
    try {
        return await task();
    } finally {
        setLoading(false);
    }
}

export const SAVED_BUT_RELOAD_FAILED_MESSAGE = 'Đã lưu, nhưng tải lại danh sách lỗi — bấm Làm mới';
