import { useEffect, useState } from 'react';

export interface LimitedList<T = any> {
    items: T[];
    total: number;
    limit?: number;
    truncated: boolean;
    locked_leave_ids?: number[];
}

export function listNotice(page?: LimitedList) {
    return page?.truncated && <p role="status">Đang hiện {page.items.length}/{page.total}</p>;
}

// Ignore late responses after switching periods, tabs or refreshing after a mutation.
export function useTabList<T>(enabled: boolean, load: () => Promise<T>, filters: unknown[], onError: (error: unknown) => void = console.error) {
    const [data, setData] = useState<T>();
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(enabled);
    useEffect(() => {
        setLoading(enabled);
        if (!enabled) return;
        let active = true;
        setData(undefined);
        load().then(result => { if (active) setData(result); })
            .catch(error => { if (active) onError(error); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [enabled, revision, ...filters]);
    return [data, () => setRevision(value => value + 1), loading] as const;
}
