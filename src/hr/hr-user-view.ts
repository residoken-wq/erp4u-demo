/** Rút gọn quan hệ User trong phản hồi HR: chỉ { id, full_name, username }. */
export interface HrUserView {
    id: number;
    full_name: string;
    username: string;
}

export function toHrUserView(user: any): HrUserView | null {
    if (!user) return null;
    return { id: user.id, full_name: user.full_name, username: user.username };
}

/** Thay `row[field]` (User) bằng bản rút gọn; giữ nguyên các trường khác. */
export function withSafeUser<T extends Record<string, any>>(row: T, field: string): T {
    if (!row || typeof row !== 'object') return row;
    if (!(field in row) || row[field] == null) return row;
    // Gán tại chỗ để giữ prototype của entity (HrSensitiveInterceptor dùng instanceof).
    (row as any)[field] = toHrUserView(row[field]);
    return row;
}

export function withSafeUsers<T extends Record<string, any>>(rows: T[], field: string): T[] {
    return Array.isArray(rows) ? rows.map((r) => withSafeUser(r, field)) : rows;
}
