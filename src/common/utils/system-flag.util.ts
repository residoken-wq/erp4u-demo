export interface SystemConfigValueReader {
    getValue?: (key: string) => Promise<string | null | undefined>;
}

/**
 * Đọc cờ cấu hình boolean từ SystemService.
 * Nếu chưa cấu hình (null/undefined/rỗng) hoặc không đọc được, trả về `defaultValue`.
 */
export async function isSystemFlagEnabled(
    systemService: SystemConfigValueReader | null | undefined,
    key: string,
    defaultValue = true,
): Promise<boolean> {
    if (!systemService || typeof systemService.getValue !== 'function') {
        return defaultValue;
    }
    try {
        const raw = await systemService.getValue(key);
        if (raw === null || raw === undefined) return defaultValue;
        const normalized = String(raw).trim().toLowerCase();
        if (!normalized) return defaultValue;
        if (normalized === 'false' || normalized === '0') return false;
        if (normalized === 'true' || normalized === '1') return true;
        return defaultValue;
    } catch {
        return defaultValue;
    }
}
