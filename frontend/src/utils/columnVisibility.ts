export interface VisibilityColumn {
    key: string;
    locked?: boolean;
}

export function hiddenColumns(columns: VisibilityColumn[], keys: string[]) {
    return columns.filter(c => !c.locked && keys.includes(c.key)).map(c => c.key);
}

export function readHiddenColumns(raw: string | null, columns: VisibilityColumn[], defaults: string[] = []) {
    try {
        const keys: unknown = raw === null ? null : JSON.parse(raw);
        if (Array.isArray(keys) && keys.every(key => typeof key === 'string')) {
            return hiddenColumns(columns, keys);
        }
    } catch {
        // Ignore malformed preferences.
    }
    return hiddenColumns(columns, defaults);
}

export function serializeHiddenColumns(columns: VisibilityColumn[], keys: string[]) {
    return JSON.stringify(hiddenColumns(columns, keys));
}
