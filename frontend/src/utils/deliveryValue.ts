export interface DeliveryValueItem {
  quantity?: number | string | null;
  unit_price?: number | string | null;
  price?: number | string | null;
}

/**
 * Round a single delivery line amount (quantity * unitPrice) to integer VND.
 */
export function calculateDeliveryLineValue(
  quantity: number | string | null | undefined,
  unitPrice: number | string | null | undefined,
): number {
  const qty = Number(quantity) || 0;
  const price = Number(unitPrice) || 0;
  return Math.round(qty * price);
}

/**
 * Sum rounded line values across delivery items so sub-dong decimals never accumulate.
 */
export function calculateDeliveryItemsValue(items: DeliveryValueItem[] = []): number {
  return items.reduce((sum, item) => {
    const unitPrice = item.unit_price !== undefined ? item.unit_price : item.price;
    return sum + calculateDeliveryLineValue(item.quantity, unitPrice);
  }, 0);
}

/**
 * Compute GHTK declared value in integer VND, falling back to rounded order total
 * when item sum is 0 or unavailable.
 */
export function calculateGhtkDeclaredValue(
  items: DeliveryValueItem[] = [],
  orderTotalAmount?: number | string | null,
): number {
  const itemsValue = calculateDeliveryItemsValue(items);
  if (itemsValue > 0) return itemsValue;
  return Math.max(0, Math.round(Number(orderTotalAmount) || 0));
}
