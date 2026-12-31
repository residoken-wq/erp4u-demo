export interface DetailLookupState {
    items: any[];
    loading: boolean;
    error: boolean;
}

export function createDetailLookup(
    fetchItems: () => Promise<{ data: unknown }>,
    publish: (state: DetailLookupState) => void,
) {
    let items: any[] = [];
    let loaded = false;
    let pending: Promise<void> | undefined;
    let generation = 0;

    function ensureLoaded() {
        if (loaded) return Promise.resolve();
        if (pending) return pending;
        const turn = generation;
        publish({ items, loading: true, error: false });
        pending = Promise.resolve().then(fetchItems).then(({ data }) => {
            if (turn !== generation) return;
            if (!Array.isArray(data)) throw new Error('Invalid lookup response');
            items = data;
            loaded = true;
            publish({ items, loading: false, error: false });
        }).catch(() => {
            if (turn === generation) publish({ items, loading: false, error: true });
        }).finally(() => {
            if (turn === generation) pending = undefined;
        });
        return pending;
    }

    function invalidate() {
        // A response started before manual reload must not overwrite the new list.
        generation++;
        loaded = false;
        pending = undefined;
    }

    return { ensureLoaded, invalidate };
}

export function withOrderCustomer(customers: any[], order: any) {
    const id = order?.customer?.id ?? order?.customer_id;
    const name = order?.customer?.name || order?.customer_name;
    if (!id || id === -1 || !name || customers.some(c => c.id === id)) return customers;
    return [...customers, { ...order.customer, id, name }];
}
