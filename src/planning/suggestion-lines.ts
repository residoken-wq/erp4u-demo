import { getOpenDeliveryQuantities } from '../sales/delivery-quantities';
import { isExportedDeliveryStatus } from '../sales/delivery-status';

interface OrderLike {
    pfos?: unknown[];
    items?: any[];
    deliveries?: any[];
}

export function suggestionOrders<T extends OrderLike>(orders: T[], excludeDelivered: boolean): T[] {
    return orders.flatMap(order => {
        if (order.pfos?.length) return [];
        const items = order.items || [];
        const seen = new Set<string>();
        const repeated = new Set<string>();
        for (const item of items) {
            if (!item.sku) continue;
            if (seen.has(item.sku)) repeated.add(item.sku);
            seen.add(item.sku);
        }
        if (!items.length || (!excludeDelivered && !repeated.size)) return [order];

        const lines = repeated.size ? [...items].sort((a, b) => a.id - b.id) : items;
        const exported = (order.deliveries || []).filter(d => isExportedDeliveryStatus(d.status) && d.items);
        const open = getOpenDeliveryQuantities(lines, exported);
        if (!lines.some(line => open.get(line) > 0)) return [];
        if (!repeated.size) return [order];

        // Keep the original quantity for SKUs that occur only once.
        return [{
            ...order,
            items: lines.flatMap(line => {
                if (!repeated.has(line.sku)) return [line];
                const quantity = open.get(line);
                return quantity > 0 ? [{ ...line, quantity }] : [];
            }),
        }];
    });
}

export function allocateSuggestionStock(used: Map<string, number>, sku: string, quantity: number, available: number) {
    if (!sku) return available;
    const previous = used.get(sku) || 0;
    const remaining = Math.max(0, available - previous);
    used.set(sku, previous + Math.min(remaining, Number(quantity)));
    return remaining;
}
