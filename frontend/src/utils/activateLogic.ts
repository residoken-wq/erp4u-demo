/**
 * Pure logic for tenant activation flow.
 * Extracted for testability with node:test.
 */

export interface ValidationResult {
  valid: boolean;
  message?: string;
}

/**
 * Validates that the password meets the minimum 10-character length requirement.
 */
export function validatePassword(password?: string | null): ValidationResult {
  if (!password || typeof password !== 'string') {
    return { valid: false, message: 'Vui lòng nhập mật khẩu mới.' };
  }
  if (password.length < 10) {
    return { valid: false, message: 'Mật khẩu phải có ít nhất 10 ký tự.' };
  }
  return { valid: true };
}

/**
 * Validates that confirm password matches the new password.
 */
export function validatePasswordMatch(
  password?: string | null,
  confirmPassword?: string | null,
): ValidationResult {
  if (!confirmPassword || typeof confirmPassword !== 'string') {
    return { valid: false, message: 'Vui lòng xác nhận mật khẩu mới.' };
  }
  if (password !== confirmPassword) {
    return { valid: false, message: 'Mật khẩu xác nhận không khớp.' };
  }
  return { valid: true };
}

/**
 * Extracts the activation token from a query string.
 * Returns null if token is missing or empty.
 */
export function extractTokenFromQuery(searchQuery: string): string | null {
  if (!searchQuery || typeof searchQuery !== 'string') {
    return null;
  }
  const query = searchQuery.startsWith('?') ? searchQuery.slice(1) : searchQuery;
  const params = new URLSearchParams(query);
  const token = params.get('token');
  if (!token || !token.trim()) {
    return null;
  }
  return token.trim();
}

/**
 * Clears the 'token' query param from window URL using history.replaceState without reloading.
 * Preserves other query params if present.
 */
export function clearTokenFromUrl(
  win?: {
    history?: { replaceState: (data: any, unused: string, url?: string | URL | null) => void };
    location?: { pathname: string; search: string };
    document?: { title: string };
  },
): void {
  const targetWin = win || (typeof window !== 'undefined' ? window : undefined);
  if (!targetWin?.location || !targetWin?.history?.replaceState) {
    return;
  }

  const search = targetWin.location.search || '';
  if (!search) return;

  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.has('token')) {
    params.delete('token');
    const remaining = params.toString();
    const cleanUrl = remaining
      ? `${targetWin.location.pathname}?${remaining}`
      : targetWin.location.pathname;
    targetWin.history.replaceState({}, targetWin.document?.title || '', cleanUrl);
  }
}

/**
 * Maps API errors from POST /auth/activate into user-friendly Vietnamese messages.
 * Handles 404 (standalone core without cloud API), 400 (invalid/expired token or password),
 * 429 (rate limited), and generic network failures.
 */
export function mapActivationApiError(
  statusCode?: number,
  responseData?: { message?: string | string[]; error?: string; retryAfter?: number } | null,
): string {
  if (statusCode === 404) {
    return 'Hệ thống core độc lập chưa hỗ trợ kích hoạt trực tuyến hoặc máy chủ không tìm thấy API kích hoạt. Vui lòng liên hệ quản trị viên.';
  }

  if (statusCode === 429) {
    const retryAfter = responseData?.retryAfter;
    return retryAfter
      ? `Bạn đã gửi yêu cầu quá nhiều lần. Vui lòng thử lại sau ${retryAfter} giây.`
      : 'Bạn đã gửi yêu cầu quá nhiều lần. Vui lòng thử lại sau ít phút.';
  }

  if (statusCode === 400) {
    const msg = Array.isArray(responseData?.message)
      ? responseData?.message.join(', ')
      : responseData?.message || '';

    const lower = msg.toLowerCase();
    if (lower.includes('invalid or expired') || lower.includes('token')) {
      return 'Mã kích hoạt không hợp lệ, đã hết hạn hoặc đã được sử dụng. Vui lòng liên hệ quản trị viên để nhận mã mới.';
    }
    if (lower.includes('at least 10 characters') || lower.includes('password')) {
      return 'Mật khẩu phải có ít nhất 10 ký tự.';
    }
    if (lower.includes('subdomain') || lower.includes('tenant')) {
      return 'Kích hoạt tài khoản phải được thực hiện từ đúng tên miền của tổ chức. Vui lòng kiểm tra lại liên kết.';
    }
    if (msg) {
      return msg;
    }
    return 'Thông tin kích hoạt không hợp lệ. Vui lòng kiểm tra lại.';
  }

  if (responseData?.message) {
    return Array.isArray(responseData.message)
      ? responseData.message.join(', ')
      : responseData.message;
  }

  return 'Kích hoạt tài khoản thất bại. Vui lòng thử lại sau hoặc liên hệ quản trị viên.';
}
