export interface PosReturnLine {
  order_item_id: number;
  sku: string;
  returnable_quantity: number;
}

export interface PosReturnSelection {
  order_item_id: number;
  quantity: number;
}

export interface PosReturnPreview {
  order_id: number;
  order_code: string;
  items: PosReturnLine[];
  refund_amount: number;
  eligible: boolean;
  blocking_reasons: string[];
  guidance: string | null;
}

export interface PosReturnResult {
  replayed?: boolean;
  order_code: string;
  return_code: string;
  refund_amount: number;
}

export interface PosReturnRequest {
  order_id: number;
  pos_shift_id: number;
  expected_refund_amount: number;
  reason: string;
  items: PosReturnSelection[];
}

export function reconcilePosReturnSelection(
  lines: PosReturnLine[],
  selection: Record<number, number>,
): PosReturnSelection[] {
  return lines.flatMap(({ order_item_id, returnable_quantity }) => {
    const quantity = Math.min(selection[order_item_id] ?? 0, returnable_quantity);
    return Number.isFinite(quantity) && quantity >= 0.01
      ? [{ order_item_id, quantity: Number(quantity.toFixed(2)) }]
      : [];
  });
}

export function getPosReturnAttempt(
  request: PosReturnRequest,
  previous: { signature: string; request_key: string } | null,
  makeKey: () => string,
) {
  const signature = JSON.stringify([
    request.order_id, request.pos_shift_id, request.reason.trim(),
    [...request.items].sort((a, b) => a.order_item_id - b.order_item_id),
  ]);
  return previous?.signature === signature ? previous : { signature, request_key: makeKey() };
}
