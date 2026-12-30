import { BadRequestException } from '@nestjs/common';

export const FREE_REPLACEMENT_CODE = 'FREE_REPLACEMENT_REQUIRED';
export const FREE_REPLACEMENT_NOTE_PREFIX = '[Bảo hành miễn phí]';
export const FREE_REPLACEMENT_MESSAGE =
  'Đơn này đã giao đủ số đặt và khách đã trả hàng. Hàng đổi có tính tiền: lập đơn bán mới. Hàng bảo hành miễn phí: xác nhận xuất miễn phí.';
/** Trạng thái phiếu trả mà kho đã nhận lại hàng của khách. */
export const RETURN_RECEIVED_STATUSES = ['RECEIVED', 'COMPLETED'] as const;

type Line = { sku?: string | null; quantity?: number | string | null };
type PriorDelivery = { status?: string | null; items?: readonly Line[] | null };

export interface ReplacementExcess {
  sku: string;
  quantity: number;
}

/**
 * Phần vượt so với số đặt, theo SKU, khi đơn đã có phiếu trả hàng đã nhận.
 * Phiếu nháp và phiếu huỷ không tính vào "đã giao".
 */
export function computeReplacementExcess(
  orderLines: readonly Line[],
  otherDeliveries: readonly PriorDelivery[],
  requested: readonly Line[],
): ReplacementExcess[] {
  const ordered = new Map<string, number>();
  for (const l of orderLines || []) {
    if (!l.sku) continue;
    ordered.set(l.sku, (ordered.get(l.sku) ?? 0) + Number(l.quantity || 0));
  }
  const delivered = new Map<string, number>();
  for (const d of otherDeliveries || []) {
    const st = String(d.status || '').toUpperCase();
    if (st === 'DRAFT' || st === 'CANCELLED' || st === 'CANCELED') continue;
    for (const i of d.items || []) {
      if (!i.sku) continue;
      delivered.set(i.sku, (delivered.get(i.sku) ?? 0) + Number(i.quantity || 0));
    }
  }
  const now = new Map<string, number>();
  for (const i of requested || []) {
    if (!i.sku) continue;
    const q = Math.round(Number(i.quantity || 0));
    if (q > 0) now.set(i.sku, (now.get(i.sku) ?? 0) + q);
  }
  const out: ReplacementExcess[] = [];
  for (const [sku, qty] of now) {
    const excess = (delivered.get(sku) ?? 0) + qty - (ordered.get(sku) ?? 0);
    if (excess > 0) out.push({ sku, quantity: Math.min(excess, qty) });
  }
  return out;
}

export function freeReplacementError(): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: FREE_REPLACEMENT_CODE,
    message: FREE_REPLACEMENT_MESSAGE,
  });
}

export function isFreeReplacementFlag(value: unknown): boolean {
  return value === true || value === 'true';
}

/** Thêm tiền tố vào note, không lặp. */
export function withFreeReplacementNote(note: string | null | undefined): string {
  const text = note ?? '';
  if (hasFreeReplacementNote(text)) return text;
  return text ? `${FREE_REPLACEMENT_NOTE_PREFIX} ${text}` : FREE_REPLACEMENT_NOTE_PREFIX;
}

/** Phiếu đã được đánh dấu bảo hành miễn phí (nháp lưu trước, duyệt hoặc sửa sau). */
export function hasFreeReplacementNote(note: string | null | undefined): boolean {
  return String(note ?? '').trimStart().startsWith(FREE_REPLACEMENT_NOTE_PREFIX);
}

export function describeExcess(excess: readonly ReplacementExcess[]): string {
  return excess.map(e => `${e.sku} x${e.quantity}`).join(', ');
}
