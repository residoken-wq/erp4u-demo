import { useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import { fetchLookup } from '../utils/lookups';
import api from '../utils/api';
import { createLatestGate } from '../utils/customerPaging';
import { formOrders, lookupCodes, lookupReferences, orderParams, rememberOrders, scheduleOrderSearch } from '../utils/orderLookup';

const emptyOrders: any[] = [];

export function useReferencedOrders(codes: string[], enabled: boolean, refresh?: unknown) {
    return useOrderLookup(codes, enabled, 'reference', refresh);
}

function useOrderLookup(codes: string[], enabled: boolean, mode: 'reference' | 'form', refresh?: unknown) {
    const key = enabled && codes.length ? JSON.stringify(codes) : '';
    const [result, setResult] = useState<{ key: string; items: any[]; failed?: boolean }>({ key: '', items: [] });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (!key) {
            setResult({ key: '', items: [] });
            return;
        }
        const controller = new AbortController();
        const { signal } = controller;
        const request = mode === 'form'
            ? lookupCodes(JSON.parse(key), async params => (await api.get('/sales', { params, signal })).data, signal)
            : lookupReferences(JSON.parse(key), async params => (await api.get('/lookups/sales-orders', { params, signal })).data, signal);
        request
            .then(items => { if (!signal.aborted) setResult({ key, items }); })
            .catch(() => {
                if (signal.aborted) return;
                setResult({ key, items: [], failed: true });
                if (mode === 'form') message.error('Không thể tra đơn liên kết. Vui lòng thử lại.');
            });
        return () => controller.abort();
    }, [key, refresh, mode, attempt]);
    return { items: key && result.key === key ? result.items : emptyOrders, pending: !!key && result.key !== key,
        failed: !!key && result.key === key && result.failed,
        retry: () => { setResult({ key: '', items: [] }); setAttempt(n => n + 1); } };
}

export function useFormOrders(codes: string[], enabled: boolean, suggestions: any[]) {
    const [cache, setCache] = useState(() => new Map<string, any>());
    const seen = useMemo(() => enabled && suggestions.length ? rememberOrders(cache, suggestions) : cache,
        [enabled, cache, suggestions]);
    const { missing, items } = formOrders(enabled ? codes : emptyOrders, seen);
    const result = useOrderLookup(missing, enabled, 'form');
    const resolved = missing.length && !result.pending && !result.failed
        ? rememberOrders(seen, result.items, missing) : seen;
    useEffect(() => {
        if (!enabled && cache.size) setCache(new Map());
        else if (resolved !== cache) setCache(resolved);
    }, [enabled, resolved, cache]);
    return { ...result, items: resolved === seen ? items : formOrders(codes, resolved).items };
}

export function useOrderSearch(open: boolean, size: number, customer?: number | 'ALL', excludeId?: number, picker?: 'sales' | 'lookup') {
    const [error, setError] = useState<unknown>(null);
    const gate = useRef(createLatestGate()).current;
    const [q, setQ] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(size);
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<{ items: any[]; total: number }>({ items: [], total: 0 });

    useEffect(() => {
        setError(null);
        if (!open) {
            setResult({ items: [], total: 0 });
            setLoading(false);
            return;
        }
        setLoading(true);
        setResult(prev => ({ items: [], total: page === 1 ? 0 : prev.total }));
        const params = orderParams(page, pageSize, q, customer, excludeId);
        return scheduleOrderSearch(gate, async signal => {
            if (picker === 'lookup') {
                const items = await fetchLookup(api.get, 'sales-orders', q);
                return { items, total: items.length };
            }
            return (await api.get('/sales', { params, signal })).data;
        },
            data => { setResult(data); setLoading(false); },
            err => {
                setLoading(false);
                if (picker) setError(err || true);
                else message.error('Không thể tải danh sách đơn/báo giá');
            });
    }, [open, q, page, pageSize, customer, excludeId, revision, gate, picker]);

    return {
        ...result, loading, error, q, page, pageSize, setPage,
        search: (value: string) => { setQ(value); setPage(1); },
        reload: () => setRevision(n => n + 1),
        paginate: (next: number, limit: number) => {
            setPage(limit === pageSize ? next : 1);
            setPageSize(limit);
        },
    };
}
