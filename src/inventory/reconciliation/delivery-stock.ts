export interface DeliveryDemand {
  delivery_id: number;
  delivery_code: string;
  order_code: string;
  status: string;
  source_hint: string;
  delivery_date: string;
  item_id: number | null;
  sku: string | null;
  quantity: string | number | null;
  cost_price: string | number | null;
}

export interface ExportHistory {
  reference_code: string;
  type: string;
  item_type: string;
  item_id: number;
  quantity: string | number;
}

export const SHIPPED_STATUSES = ['SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED'];

const historyKey = (code: string, itemId: number) => JSON.stringify([code, itemId]);
const hundredths = (value: string | number) => Math.round(Number(value) * 100);

export function reconcileDeliveryStock(demand: DeliveryDemand[], history: ExportHistory[]) {
  const exported = new Map<string, number>();
  for (const entry of history) {
    if (entry.type !== 'EXPORT' || entry.item_type !== 'PRODUCT') continue;
    const key = historyKey(entry.reference_code, entry.item_id);
    exported.set(key, (exported.get(key) ?? 0) + hundredths(entry.quantity));
  }

  const expected = new Map<string, { line: DeliveryDemand; quantity: number | null }>();
  for (const line of demand) {
    if (!SHIPPED_STATUSES.includes(line.status)) continue;
    const key = JSON.stringify([line.delivery_id, line.item_id ?? line.sku, line.quantity === null]);
    const previous = expected.get(key);
    expected.set(key, {
      line,
      quantity: line.quantity === null ? null : (previous?.quantity ?? 0) + hundredths(line.quantity),
    });
  }

  const rows = [];
  const deliveries = new Set<number>();
  const bySku = new Map<string, number>();
  let estimatedCost = 0;
  let unknownCostRows = 0;
  for (const { line, quantity } of expected.values()) {
    const exportedQuantity = line.item_id === null ? 0 :
      exported.get(historyKey(line.delivery_code, line.item_id)) ?? 0;
    const shortage = quantity === null ? null : quantity - exportedQuantity;
    if (shortage !== null && shortage <= 0) continue;

    const cost = shortage === null || line.cost_price === null ? null :
      Math.round(shortage * hundredths(line.cost_price) / 100);
    if (cost === null) unknownCostRows++;
    else estimatedCost += cost;
    deliveries.add(line.delivery_id);
    if (line.sku && shortage !== null) {
      bySku.set(line.sku, (bySku.get(line.sku) ?? 0) + shortage);
    }
    rows.push({
      delivery_id: line.delivery_id,
      delivery_code: line.delivery_code,
      order_code: line.order_code,
      status: line.status,
      source_hint: line.source_hint,
      delivery_date: line.delivery_date,
      sku: line.sku,
      expected_quantity: quantity === null ? null : quantity / 100,
      exported_quantity: exportedQuantity / 100,
      missing_quantity: shortage === null ? null : shortage / 100,
      estimated_missing_cost: cost === null ? null : cost / 100,
      issue: quantity === null ? 'UNRESOLVED_LINE' : line.item_id === null ? 'UNKNOWN_PRODUCT' : 'SHORT_EXPORT',
    });
  }

  return {
    rows,
    summary: {
      delivery_count: deliveries.size,
      sku_count: bySku.size,
      estimated_missing_cost: estimatedCost / 100,
      unknown_cost_rows: unknownCostRows,
      by_sku: [...bySku].sort(([a], [b]) => a.localeCompare(b))
        .map(([sku, quantity]) => ({ sku, missing_quantity: quantity / 100 })),
    },
  };
}
