import { isAxiosError } from 'axios';

export function qcApiError(error: unknown, fallback: string) {
    if (!isAxiosError<{ message?: string | string[] }>(error)) return fallback;
    const detail = error.response?.data?.message;
    return Array.isArray(detail) ? detail.join(', ') : detail || fallback;
}
