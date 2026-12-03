type QuantityLine = { sku: string; quantity: number };

export function getOpenDeliveryQuantities<T extends QuantityLine>(
  orderLines: readonly T[],
  exportedDeliveries: readonly { items: readonly QuantityLine[] }[],
): Map<T, number> {
  const exportedBySku = new Map<string, number>();
  for (const delivery of exportedDeliveries) {
    for (const item of delivery.items) {
      exportedBySku.set(item.sku, (exportedBySku.get(item.sku) ?? 0) + Number(item.quantity));
    }
  }

  // Delivery items identify the SKU. Use the same line order as the delivery snapshots.
  const openByLine = new Map<T, number>();
  for (const line of orderLines) {
    const exported = exportedBySku.get(line.sku) ?? 0;
    const quantity = Number(line.quantity);
    openByLine.set(line, Math.max(0, quantity - exported));
    exportedBySku.set(line.sku, Math.max(0, exported - quantity));
  }
  return openByLine;
}
