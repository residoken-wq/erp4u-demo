import type { createLatestGate } from './customerPaging.ts';

export function scheduleOrderSearch<T>(
    gate: ReturnType<typeof createLatestGate>, get: (signal: AbortSignal) => Promise<T>,
    apply: (page: T) => void, fail: (error: unknown) => void,
) {
    const turn = gate.begin();
    const timer = setTimeout(async () => {
        try {
            const page = await get(turn.signal);
            if (turn.isCurrent()) apply(page);
        } catch (error) {
            if (turn.isCurrent()) fail(error);
        }
    }, 300);
    return () => { clearTimeout(timer); gate.cancel(); };
}

export type PickerMode = 'design' | 'sample' | 'lookup';

export function pickerOrders(items: any[], mode: PickerMode, customerId: number | null | undefined,
    id: number | undefined, selected: any) {
    const choices = mode === 'sample' ? items.filter(o => customerId && o.customer_id === customerId) : items;
    const current = choices.find(o => o.id === id);
    const saved = selected?.id === id ? selected : undefined;
    return { choices, current, saved };
}

export function pickerLabel(order: any, mode: PickerMode) {
    if (mode === 'lookup') return order.label;
    const code = order.order_code || `#${order.id}`;
    if (mode === 'sample') return code + (order.status === 'QUOTATION' ? ' (Báo giá)' : ' (SO)');
    return code + (order.customer?.name ? ' — ' + order.customer.name : '');
}

export function sampleReferenceType(order?: { status: string }) {
    return order ? (order.status === 'QUOTATION' ? 'QUOTE' : 'SO') : undefined;
}

export function orderParams(page: number, pageSize: number, q: string, customer?: number | 'ALL', excludeId?: number) {
    return {
        page, page_size: pageSize, with_kpi: 0, q: q.trim(),
        ...(customer && customer !== 'ALL' ? { customer_id: customer } : {}),
        ...(excludeId && excludeId > 0 ? { exclude_id: excludeId } : {}),
    };
}

export function referenceCodes(rows: any[]) {
    const codes = new Set<string>();
    for (const row of rows) {
        const refs = String(row?.reference_code ?? '').split(',');
        if (Array.isArray(row?.allocations)) {
            for (const a of row.allocations) if (typeof a?.refCode === 'string') refs.push(a.refCode);
        }
        for (const ref of refs) if (ref.trim()) codes.add(ref.trim());
    }
    return [...codes];
}

const codeKey = (code: string) => code.trim().toLowerCase();

export function rememberOrders(previous: Map<string, any>, items: any[], checked: string[] = []) {
    if (!checked.length && items.every(order => previous.get(codeKey(order.order_code)) === order)) return previous;
    const next = new Map(previous);
    for (const code of checked) next.set(codeKey(code), null);
    for (const order of items) next.set(codeKey(order.order_code), order);
    return next;
}

export function formOrders(codes: string[], cache: Map<string, any>) {
    const items: any[] = [];
    const missing: string[] = [];
    for (const code of codes) {
        const order = cache.get(codeKey(code));
        if (order === undefined) missing.push(code);
        else if (order) items.push(order.order_code === code ? order : { ...order, order_code: code });
    }
    return { items, missing };
}

export async function lookupCodes(codes: string[], get: (params: {
    page: number; page_size: number; codes: string; with_kpi: number;
}) => Promise<{ items: any[]; total: number }>, signal?: AbortSignal) {
    return lookupBatches(codes, 100, async batch => {
        const orders: any[] = [];
        for (let page = 1; ; page++) {
            signal?.throwIfAborted();
            const result = await get({ page, page_size: 100, codes: batch, with_kpi: 0 });
            signal?.throwIfAborted();
            orders.push(...result.items);
            if (page * 100 >= result.total || !result.items.length) return orders;
        }
    }, signal);
}

export function lookupReferences(codes: string[], get: (params: { codes: string }) =>
    Promise<{ id: number; code: string; customerName: string | null }[]>, signal?: AbortSignal) {
    return lookupBatches(codes, 200, async batch => {
        const rows = await get({ codes: batch });
        return rows.map(({ id, code, customerName }) => ({ id, order_code: code, customer_name: customerName }));
    }, signal);
}

async function lookupBatches<T>(codes: string[], size: number, load: (batch: string) => Promise<T[]>, signal?: AbortSignal) {
    const unique = new Map<string, string>();
    for (const code of codes) {
        const key = codeKey(code);
        if (key && !unique.has(key)) unique.set(key, code.trim());
    }
    const refs = [...unique.values()];
    const batches: T[][] = [];
    let next = 0;
    async function worker() {
        while (next < refs.length) {
            const start = next;
            next += size;
            signal?.throwIfAborted();
            batches[start / size] = await load(JSON.stringify(refs.slice(start, next)));
            signal?.throwIfAborted();
        }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    return batches.flat();
}

export function orderOptions(selected: any[], items: any[]) {
    const options = new Map<string, any>();
    for (const order of [...selected, ...items]) {
        const key = codeKey(order.order_code);
        if (!options.has(key)) options.set(key, order);
    }
    return [...options.values()];
}
