export interface LookupUser {
    id: number;
    full_name: string;
    username: string;
}

export interface RequestOwnerFields {
    owner_user_id: number | null;
    owner_name?: string | null;
    owner_full_name?: string | null;
    owner_username?: string | null;
    owner?: { full_name?: string | null; name?: string | null; username?: string | null } | null;
    owner_user?: { full_name?: string | null; name?: string | null; username?: string | null } | null;
}

export const INACTIVE_OWNER_SUFFIX = ' (ngừng hoạt động)';

export function extractEmbeddedOwnerName(record?: RequestOwnerFields | null): string | null {
    if (!record) return null;
    const candidates = [
        record.owner_full_name,
        record.owner_name,
        record.owner_user?.full_name,
        record.owner_user?.name,
        record.owner_user?.username,
        record.owner?.full_name,
        record.owner?.name,
        record.owner?.username,
        record.owner_username,
    ];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
            return candidate.trim();
        }
    }
    return null;
}

export function resolveOwnerDisplay(
    ownerId: number | null | undefined,
    users: LookupUser[],
    usersLoaded: boolean,
    record?: RequestOwnerFields | null,
): { label: string; isInactive: boolean } | null {
    if (!ownerId) return null;
    const active = users.find((u) => u.id === ownerId);
    if (active) {
        return {
            label: active.full_name || active.username || `User #${ownerId}`,
            isInactive: false,
        };
    }
    const baseName = extractEmbeddedOwnerName(record) || `User #${ownerId}`;
    if (!usersLoaded) {
        return { label: baseName, isInactive: false };
    }
    return {
        label: `${baseName}${INACTIVE_OWNER_SUFFIX}`,
        isInactive: true,
    };
}

export function buildOwnerEditOptions(
    users: LookupUser[],
    currentDetail: RequestOwnerFields | null | undefined,
    usersLoaded: boolean,
): Array<{ label: string; value: number; disabled?: boolean }> {
    const options: Array<{ label: string; value: number; disabled?: boolean }> = users.map((u) => ({
        label: `${u.full_name} (@${u.username})`,
        value: u.id,
    }));
    const currentId = currentDetail?.owner_user_id;
    if (currentId && !users.some((u) => u.id === currentId)) {
        const resolved = resolveOwnerDisplay(currentId, users, usersLoaded, currentDetail);
        options.unshift({
            label: resolved?.label || `User #${currentId}`,
            value: currentId,
            disabled: true,
        });
    }
    return options;
}

export function buildOwnerFilterOptions(
    users: LookupUser[],
    requests: RequestOwnerFields[],
    usersLoaded: boolean,
    currentFilter?: string,
): Array<{ label: string; value: string }> {
    const options: Array<{ label: string; value: string }> = [
        { label: 'Tất cả người phụ trách', value: '' },
        { label: 'Chưa phân công', value: 'unassigned' },
        ...users.map((u) => ({
            label: u.full_name || u.username,
            value: String(u.id),
        })),
    ];
    if (!usersLoaded) return options;

    const seenIds = new Set(users.map((u) => u.id));
    for (const row of requests) {
        const ownerId = row.owner_user_id;
        if (!ownerId || seenIds.has(ownerId)) continue;
        seenIds.add(ownerId);
        const resolved = resolveOwnerDisplay(ownerId, users, usersLoaded, row);
        if (resolved) {
            options.push({ label: resolved.label, value: String(ownerId) });
        }
    }
    if (currentFilter && /^\d+$/.test(currentFilter)) {
        const filterId = Number(currentFilter);
        if (!seenIds.has(filterId)) {
            const resolved = resolveOwnerDisplay(filterId, users, usersLoaded, null);
            if (resolved) {
                options.push({ label: resolved.label, value: String(filterId) });
            }
        }
    }
    return options;
}
