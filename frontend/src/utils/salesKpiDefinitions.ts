type Order = { customer?: { id: number } | null; customer_id?: number | null };

type Customer = { id: number; type: string; lead_status?: string | null };

// Customers and valid orders are already filtered by period. Conversion preserves lead_status.
export function leadConversion(customers: Customer[], orders: Order[]): string {
    const ids = new Set(customers.filter(c => c.type === 'LEAD' || c.lead_status != null).map(c => c.id));
    if (!ids.size) return 'N/A';
    const buyers = new Set(orders.map(order => order.customer?.id ?? order.customer_id));
    const converted = [...ids].filter(id => buyers.has(id)).length;
    return (converted / ids.size * 100).toFixed(1) + '%';
}

export function periodChange(current: number, previous?: number | null): number | 'Mới' | '—' {
    if (previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) return '—';
    if (previous === 0) return current > 0 ? 'Mới' : '—';
    return Math.round((current - previous) / previous * 100);
}

export function targetProgress(actual: number, target: number): number | null {
    return target > 0 ? Math.min(100, Math.round(actual / target * 100)) : null;
}
