import axios from 'axios';
import { API_URL } from '../config';
import { getPackageLabel } from '../config/packages';
import { handleUnauthorized } from './authSession';
import { shouldShowPackageWarning } from './packageWarning';
import { applyGetTimeout, isTimeoutError, SLOW_SERVER_MESSAGE } from './requestTimeout';

export { handleUnauthorized };

const last402ByPackage = new Map<string, number>();
let last403ToastTime = 0;
const THROTTLE_403_MS = 3000;
let lastTimeoutToastTime = 0;
const THROTTLE_TIMEOUT_MS = 3000;

export function reset403Throttle(): void {
    last403ToastTime = 0;
}

export function isRequestTimeoutError(err: unknown): boolean {
    return isTimeoutError(err);
}

const api = axios.create({
    baseURL: API_URL,
    headers: {
        'Content-Type': 'application/json',
    },
});

// Interceptor: Attach Token
api.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return applyGetTimeout(config);
    },
    (error) => Promise.reject(error)
);

// Interceptor: Handle Errors (Global)
api.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response?.status === 401) {
            // Token expired or invalid
            handleUnauthorized();
        }
        // Finance can display the saved partner when the reference lookup fails.
        if (error.config?.url === '/lookups/sales-orders' && error.config.params?.codes) {
            return Promise.reject(error);
        }
        if (error.config?.silent) return Promise.reject(error);
        if (error.response?.status === 402) {
            const rawPkg = error.response?.data?.package || error.response?.data?.requiredPackage;
            const pkgLabel = rawPkg ? getPackageLabel(rawPkg) : '';
            const msg = pkgLabel
                ? `Tính năng thuộc gói ${pkgLabel} chưa được kích hoạt. Liên hệ quản trị viên để nâng cấp.`
                : (error.response?.data?.message || 'Tính năng yêu cầu nâng cấp gói dịch vụ. Liên hệ quản trị viên để nâng cấp.');
            const now = Date.now();
            const pkg = String(rawPkg || '');
            if (shouldShowPackageWarning(last402ByPackage, pkg, now)) {
                last402ByPackage.set(pkg, now);
                import('antd').then(({ message }) => message.warning(msg));
            }
        }
        if (error.response?.status === 403) {
            // Permission denied - show server message (gộp nhiều 403 cùng lúc thành 1 thông báo trong ~3s)
            const now = Date.now();
            if (now - last403ToastTime > THROTTLE_403_MS) {
                last403ToastTime = now;
                const msg = error.response?.data?.message || 'Bạn không có quyền thực hiện thao tác này. Vui lòng liên hệ Quản trị viên tenant.';
                import('antd').then(({ message }) => message.error(msg));
            }
        }
        if (error.response?.status === 429) {
            // Rate limited - display friendly notice
            const isLogin = error.config?.url?.includes('/auth/login');
            if (!isLogin) {
                const retryAfter = error.response?.data?.retryAfter;
                const msg = retryAfter
                    ? `Bạn đã gửi yêu cầu quá nhiều lần. Vui lòng thử lại sau ${retryAfter} giây.`
                    : (error.response?.data?.message || 'Quá nhiều yêu cầu, vui lòng thử lại sau.');
                import('antd').then(({ message }) => message.error(msg));
            }
        }
        if (isTimeoutError(error)) {
            // GET quá hạn: báo rõ, không tự thử lại (gộp nhiều lỗi cùng lúc thành 1 thông báo)
            const now = Date.now();
            if (now - lastTimeoutToastTime > THROTTLE_TIMEOUT_MS) {
                lastTimeoutToastTime = now;
                import('antd').then(({ message }) => message.error(SLOW_SERVER_MESSAGE));
            }
        }
        return Promise.reject(error);
    }
);

export default api;
