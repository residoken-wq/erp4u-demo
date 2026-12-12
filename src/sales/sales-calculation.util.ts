import { BadRequestException } from '@nestjs/common';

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
  let rawSubtotal = 0;

  for (const item of items) {
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new BadRequestException('Số lượng sản phẩm phải lớn hơn 0');
    }

    const rawPrice = item.unit_price !== undefined ? item.unit_price : item.price;
    const price = rawPrice === undefined || rawPrice === null ? 0 : Number(rawPrice);
    if (!Number.isFinite(price) || price < 0) {
      throw new BadRequestException('Đơn giá sản phẩm không được âm');
    }

    rawSubtotal += qty * price;
  }

  const itemsSubtotal = Math.round(rawSubtotal);

  const discountRate =
    input.discount_rate === undefined || input.discount_rate === null
      ? 0
      : Number(input.discount_rate);
  if (!Number.isFinite(discountRate) || discountRate < 0 || discountRate > 100) {
    throw new BadRequestException('Tỷ lệ chiết khấu phải từ 0 đến 100');
  }

  const rawDiscountAmount =
    input.discount_amount === undefined || input.discount_amount === null
      ? 0
      : Number(input.discount_amount);
  if (!Number.isFinite(rawDiscountAmount) || rawDiscountAmount < 0) {
    throw new BadRequestException('Chiết khấu không được âm');
  }

  let discountAmount = rawDiscountAmount;
  if (discountAmount <= 0 && discountRate > 0) {
    discountAmount = Math.round((itemsSubtotal * discountRate) / 100);
  } else {
    discountAmount = Math.round(discountAmount);
  }

  if (discountAmount > itemsSubtotal) {
    throw new BadRequestException('Chiết khấu không được lớn hơn tạm tính');
  }

  const taxableAmount = itemsSubtotal - discountAmount;

  const vatRate =
    input.vat_rate === undefined || input.vat_rate === null
      ? 0
      : Number(input.vat_rate);
  if (!Number.isFinite(vatRate) || vatRate < 0 || vatRate > 100) {
    throw new BadRequestException('Thuế suất VAT phải từ 0 đến 100');
  }

  const rawShippingFee =
    input.shipping_fee === undefined || input.shipping_fee === null
      ? 0
      : Number(input.shipping_fee);
  if (!Number.isFinite(rawShippingFee) || rawShippingFee < 0) {
    throw new BadRequestException('Phí vận chuyển không được âm');
  }

  const vatAmount = Math.round((taxableAmount * vatRate) / 100);
  const shippingFee = Math.round(rawShippingFee);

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
