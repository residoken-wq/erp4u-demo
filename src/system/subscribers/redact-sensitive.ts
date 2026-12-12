export const REDACTED_VALUE = '[đã ẩn]';

const SENSITIVE_KEY_PATTERNS: RegExp[] = [
    /password/,
    /token/,
    /secret/,
    /(?:^|_)phone(?:_number|s)?$/,
    /(?:^|_)mobile(?:_number|s)?$/,
    /(?:^|_)email(?:_address|s)?$/,
    /(?:^|_)address(?:es)?$/,
    /(?:^|_)(?:cccd|cmnd)$/,
    /(?:^|_)id_number$/,
    /(?:^|_)identity/,
    /^(?:personal_)?tax_code$/,
    /(?:^|_)account_number$/,
    /(?:^|_)bank_account/,
    /salary/,
    /income/,
    /^net_/,
    /^(?:bhxh|bhyt|bhtn)/,
    /^allowance_/,
    /(?:^|_)bonus$/,
    /(?:^|_)deductions?$/,
];

function toSnakeLower(key: string): string {
    return key
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase();
}

export function isSensitiveKey(key: string): boolean {
    if (!key) return false;
    const normalized = toSnakeLower(key);
    return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

function redactJsonString(value: string, ancestors: WeakSet<object>): string {
    const trimmed = value.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
        return value;
    }

    try {
        const parsed = JSON.parse(trimmed);
        if (parsed !== null && typeof parsed === 'object') {
            return JSON.stringify(redactValue(parsed, ancestors));
        }
    } catch {
        // Not valid JSON; keep original string
    }

    return value;
}

function redactValue(value: any, ancestors: WeakSet<object>): any {
    if (value === null || value === undefined) {
        return value;
    }

    if (typeof value === 'string') {
        return redactJsonString(value, ancestors);
    }

    if (typeof value !== 'object') {
        return value;
    }

    if (value instanceof Date) {
        return new Date(value.getTime());
    }

    if (Buffer.isBuffer(value) || value instanceof RegExp) {
        return value;
    }

    if (ancestors.has(value)) {
        return '[Circular]';
    }

    ancestors.add(value);
    try {
        if (Array.isArray(value)) {
            return value.map((item) => redactValue(item, ancestors));
        }

        const result: Record<string, any> = {};
        for (const [key, entryValue] of Object.entries(value)) {
            if (isSensitiveKey(key)) {
                result[key] =
                    entryValue === null || entryValue === undefined
                        ? entryValue
                        : REDACTED_VALUE;
            } else {
                result[key] = redactValue(entryValue, ancestors);
            }
        }
        return result;
    } finally {
        ancestors.delete(value);
    }
}

/**
 * Deeply redacts sensitive PII, credentials, and payroll/financial fields
 * without mutating the input object. Also handles JSON strings (e.g. extra_info).
 */
export function redactSensitive<T>(obj: T): T {
    return redactValue(obj, new WeakSet<object>());
}
