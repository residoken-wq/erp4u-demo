import { clearPosReturnDrafts } from './posReturn.ts';

export const PUBLIC_AUTH_PATH_RE = /^\/(?:forgot-password|reset-password|activate)\/?$/i;
export const PUBLIC_PORTAL_PATH_RE = /^\/portal(?:\/|$)/i;

export function isPublicAppRoute(pathname: string): boolean {
  return PUBLIC_PORTAL_PATH_RE.test(pathname) || PUBLIC_AUTH_PATH_RE.test(pathname);
}

export function readAppSession(pathname: string, storage: Pick<Storage, 'getItem'>) {
  if (isPublicAppRoute(pathname)) return null;
  const token = storage.getItem('token');
  const user = storage.getItem('user');
  return token && user ? { user } : null;
}

export function clearStoredSession(): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      clearPosReturnDrafts(localStorage);
    } catch {
      // Bỏ qua lỗi truy cập storage
    }
  }
}

/** Xóa phiên không hợp lệ và điều hướng về trang đăng nhập. */
export function handleUnauthorized(): void {
  clearStoredSession();
  if (typeof window !== 'undefined' && window.location) {
    try {
      window.location.href = '/login';
    } catch {
      // Bỏ qua lỗi trong môi trường không có điều hướng
    }
  }
}
