export interface OrderCalculationInput {
  items?: Array<{ quantity?: number; unit_price?: number; price?: number; subtotal?: number }>;
  discount_rate?: number;
  discount_amount?: number;
  vat_rate?: number;
  shipping_fee?: number;
}

export interface OrderCalculationResult {
  itemsSubtotal: number;
  discountAmount: number;
  taxableAmount: number;
  vatAmount: number;
  shippingFee: number;
  totalAmount: number;
}

export function calculateOrderTotals(input: OrderCalculationInput): OrderCalculationResult {
  const items = input.items || [];
  const itemsSubtotal = Math.round(
    items.reduce((sum, item) => {
      const qty = Number(item.quantity) || 0;
      const price = Number(item.unit_price !== undefined ? item.unit_price : item.price) || 0;
      return sum + qty * price;
    }, 0),
  );

  const discountRate = Number(input.discount_rate) || 0;
  let discountAmount = Number(input.discount_amount) || 0;

  if (discountAmount <= 0 && discountRate > 0) {
    discountAmount = Math.round((itemsSubtotal * discountRate) / 100);
  } else {
    discountAmount = Math.round(discountAmount);
  }

  discountAmount = Math.min(itemsSubtotal, Math.max(0, discountAmount));

  const taxableAmount = Math.max(0, itemsSubtotal - discountAmount);
  const vatRate = Number(input.vat_rate) || 0;
  const vatAmount = Math.round((taxableAmount * vatRate) / 100);
  const shippingFee = Math.round(Number(input.shipping_fee) || 0);

  const totalAmount = taxableAmount + vatAmount + shippingFee;

  return {
    itemsSubtotal,
    discountAmount,
    taxableAmount,
    vatAmount,
    shippingFee,
    totalAmount,
  };
}
