/**
 * Địa chỉ IP client của request.
 *
 * Dùng `req.ip` do Express tính theo cấu hình `trust proxy` (src/bootstrap/configure-app.ts),
 * nên không tự đọc X-Forwarded-For hay header khác ở đây. Không có `req.ip` thì lấy địa chỉ
 * socket. Bỏ tiền tố IPv4-mapped IPv6 `::ffff:`. Không xác định được thì trả ''.
 */
export function getRequestClientIp(req: any): string {
    if (!req) return '';
    const candidates = [req.ip, req.socket?.remoteAddress, req.connection?.remoteAddress];
    for (const value of candidates) {
        if (typeof value === 'string') {
            const ip = value.trim().replace(/^::ffff:/i, '');
            if (ip) return ip;
        }
    }
    return '';
}
