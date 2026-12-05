type SalesOrder = { id: number; code: string; customerName: string | null; status: string };
type UserGroup = { id: number; name: string };
type Process = { id: number; code: string; name: string };

type LookupRows = {
    'sales-orders': SalesOrder & { label: string };
    'user-groups': UserGroup;
    processes: Process;
};

type LookupGet = (
    path: string,
    config: { params: { q?: string; limit: number } },
) => Promise<{ data: unknown }>;

export function fetchLookup<K extends keyof LookupRows>(
    get: LookupGet,
    kind: K,
    search?: string,
    limit?: number,
): Promise<LookupRows[K][]>;
export async function fetchLookup(
    get: LookupGet,
    kind: keyof LookupRows,
    search = '',
    limit = 50,
): Promise<LookupRows[keyof LookupRows][]> {
    const q = search.trim() || undefined;
    const { data } = await get('/lookups/' + kind, {
        params: { q, limit: Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.trunc(limit))) : 50 },
    });
    if (!Array.isArray(data)) return [];

    if (kind === 'sales-orders') {
        return data.map((order: SalesOrder) => ({
            ...order,
            label: order.customerName ? order.code + ' — ' + order.customerName : order.code,
        }));
    }
    return data;
}
