export type GroupPermissionActionKey =
    | 'can_view'
    | 'can_create'
    | 'can_update'
    | 'can_delete'
    | 'view_cost_price';

export interface GroupPermissionEntry {
    module_code: string;
    module_name?: string;
    can_view?: boolean | number | null;
    can_create?: boolean | number | null;
    can_update?: boolean | number | null;
    can_delete?: boolean | number | null;
    view_cost_price?: boolean | number | null;
    [key: string]: unknown;
}

export interface PermissionActionDiff {
    action: GroupPermissionActionKey;
    label: string;
}

export interface PermissionDiffChange {
    module_code: string;
    module_name: string;
    action: GroupPermissionActionKey;
    action_label: string;
    kind: 'added' | 'removed';
}

export interface ModulePermissionDiff {
    module_code: string;
    module_name: string;
    added: PermissionActionDiff[];
    removed: PermissionActionDiff[];
}

export interface GroupPermissionDiffResult {
    added: PermissionDiffChange[];
    removed: PermissionDiffChange[];
    byModule: ModulePermissionDiff[];
    totalChanges: number;
    hasChanges: boolean;
}

export const GROUP_PERMISSION_ACTIONS: ReadonlyArray<{
    key: GroupPermissionActionKey;
    label: string;
}> = [
    { key: 'can_view', label: 'Xem (View)' },
    { key: 'can_create', label: 'Tạo (Create)' },
    { key: 'can_update', label: 'Sửa (Update)' },
    { key: 'can_delete', label: 'Xóa (Delete)' },
    { key: 'view_cost_price', label: 'Xem Giá Vốn' },
];

function isActionEnabled(value: unknown): boolean {
    return value === true || value === 1;
}

function indexByModule(
    entries: ReadonlyArray<GroupPermissionEntry> | null | undefined,
): Map<string, GroupPermissionEntry> {
    const map = new Map<string, GroupPermissionEntry>();
    if (!Array.isArray(entries)) return map;
    for (const entry of entries) {
        if (!entry || typeof entry.module_code !== 'string' || !entry.module_code) continue;
        map.set(entry.module_code, entry);
    }
    return map;
}

/**
 * Computes added and removed permissions grouped by module x action between
 * the existing group permissions and the pending form matrix.
 */
export function diffGroupPermissions(
    previousPermissions: ReadonlyArray<GroupPermissionEntry> | null | undefined,
    nextPermissions: ReadonlyArray<GroupPermissionEntry> | null | undefined,
    moduleLabels?: Readonly<Record<string, string>>,
): GroupPermissionDiffResult {
    const prevMap = indexByModule(previousPermissions);
    const nextMap = indexByModule(nextPermissions);

    const orderedModuleCodes: string[] = [];
    const seen = new Set<string>();
    for (const code of [...nextMap.keys(), ...prevMap.keys()]) {
        if (!seen.has(code)) {
            seen.add(code);
            orderedModuleCodes.push(code);
        }
    }

    const added: PermissionDiffChange[] = [];
    const removed: PermissionDiffChange[] = [];
    const byModule: ModulePermissionDiff[] = [];

    for (const moduleCode of orderedModuleCodes) {
        const prevEntry = prevMap.get(moduleCode);
        const nextEntry = nextMap.get(moduleCode);
        const moduleName =
            moduleLabels?.[moduleCode] ||
            nextEntry?.module_name ||
            prevEntry?.module_name ||
            moduleCode;

        const modAdded: PermissionActionDiff[] = [];
        const modRemoved: PermissionActionDiff[] = [];

        for (const { key, label } of GROUP_PERMISSION_ACTIONS) {
            const wasEnabled = isActionEnabled(prevEntry?.[key]);
            const isEnabled = isActionEnabled(nextEntry?.[key]);

            if (!wasEnabled && isEnabled) {
                const diffItem: PermissionActionDiff = { action: key, label };
                modAdded.push(diffItem);
                added.push({
                    module_code: moduleCode,
                    module_name: moduleName,
                    action: key,
                    action_label: label,
                    kind: 'added',
                });
            } else if (wasEnabled && !isEnabled) {
                const diffItem: PermissionActionDiff = { action: key, label };
                modRemoved.push(diffItem);
                removed.push({
                    module_code: moduleCode,
                    module_name: moduleName,
                    action: key,
                    action_label: label,
                    kind: 'removed',
                });
            }
        }

        if (modAdded.length > 0 || modRemoved.length > 0) {
            byModule.push({
                module_code: moduleCode,
                module_name: moduleName,
                added: modAdded,
                removed: modRemoved,
            });
        }
    }

    const totalChanges = added.length + removed.length;
    return {
        added,
        removed,
        byModule,
        totalChanges,
        hasChanges: totalChanges > 0,
    };
}
