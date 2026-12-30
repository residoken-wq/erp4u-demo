type SkuLine = { sku: string; quantity: number | string };

/** Allocate in order, keeping any excess on the last matching line. */
export function allocateSkuQuantities(
    lines: readonly SkuLine[],
    items: readonly SkuLine[],
    occupied: readonly number[] = [],
): number[] {
    const totals = new Map<string, number>();
    const last = new Map<string, number>();
    lines.forEach(({ sku }, index) => last.set(sku, index));
    for (const { sku, quantity } of items) {
        totals.set(sku, (totals.get(sku) ?? 0) + (Number(quantity) || 0));
    }
    return lines.map(({ sku, quantity }, index) => {
        const available = Math.max(0, Number(quantity) - (occupied[index] ?? 0));
        const total = totals.get(sku) ?? 0;
        const allocated = index === last.get(sku) ? total : Math.min(total, available);
        totals.set(sku, total - allocated);
        return allocated;
    });
}
