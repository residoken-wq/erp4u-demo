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

interface DeliveryValueOrder {
  items?: DeliveryValueItem[] | null;
  discount_rate?: number | string | null;
  discount_amount?: number | string | null;
  vat_rate?: number | string | null;
  total_amount?: number | string | null;
  shipping_fee?: number | string | null;
}

function grossItemsValue(items: DeliveryValueItem[]): number {
  return items.reduce((sum, item) => sum
    + (Number(item.quantity) || 0) * (Number(item.unit_price ?? item.price) || 0), 0);
}

/** Declare the delivered goods after allocated discount and VAT, in whole VND. */
export function calculateGhtkDeclaredValue(
  items: DeliveryValueItem[] = [],
  order?: DeliveryValueOrder | null,
): number {
  const orderItems = order?.items ?? [];
  const deliveredItems = items.length ? items : orderItems;
  if (!deliveredItems.length) {
    return Math.max(0, Math.round((Number(order?.total_amount) || 0) - (Number(order?.shipping_fee) || 0)));
  }

  const gross = grossItemsValue(deliveredItems);
  const orderGross = grossItemsValue(orderItems);
  // The stored discount amount already includes any discount calculated from the rate.
  const discountAmount = Number(order?.discount_amount) || 0;
  const discountFraction = discountAmount > 0 && orderGross > 0
    ? discountAmount / orderGross
    : (Number(order?.discount_rate) || 0) / 100;
  const taxable = Math.max(0, gross - gross * discountFraction);
  return Math.round(taxable * (100 + (Number(order?.vat_rate) || 0)) / 100);
}
