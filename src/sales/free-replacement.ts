import { BadRequestException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';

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
  /** Phần của phiếu này vượt số đặt. */
  quantity: number;
  /** Tổng vượt số đặt của cả đơn, gồm các phiếu bảo hành trước. */
  total: number;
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
    if (excess > 0) out.push({ sku, quantity: Math.min(excess, qty), total: excess });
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

/**
 * Số hàng kho đã nhận lại của khách theo SKU; null khi đơn chưa có phiếu trả nào đã nhận.
 */
export async function loadReturnedQuantities(
  manager: EntityManager,
  orderId: number,
): Promise<Map<string, number> | null> {
  const repo = manager.getRepository<any>('SalesReturn');
  if (!repo?.find) return null;
  const returns = await repo.find({
    where: { sales_order_id: orderId, status: In([...RETURN_RECEIVED_STATUSES]) },
    relations: ['items'],
  });
  if (!returns?.length) return null;
  const bySku = new Map<string, number>();
  for (const item of returns.flatMap(r => r.items || [])) {
    bySku.set(item.sku, (bySku.get(item.sku) ?? 0) + Number(item.received_quantity || 0));
  }
  return bySku;
}

/** Bảo hành miễn phí chỉ được xuất tối đa bằng số khách đã trả trừ số đã đổi trước đó. */
export function assertWithinReturned(
  excess: readonly ReplacementExcess[],
  returned: ReadonlyMap<string, number>,
): void {
  const over = excess
    .map(e => ({ ...e, allowed: Math.max(0, (returned.get(e.sku) ?? 0) - (e.total - e.quantity)) }))
    .filter(e => e.quantity > e.allowed);
  if (over.length === 0) return;
  throw new BadRequestException(
    'Số xuất bảo hành miễn phí vượt số hàng khách đã trả chưa đổi: '
    + over.map(e => `${e.sku} xuất ${e.quantity}, còn được đổi ${e.allowed}`).join('; ')
    + '. Phần còn lại lập đơn bán mới.',
  );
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
