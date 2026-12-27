import { toVnDateString, formatVnDate } from './dateUtils.ts';

export type RoutingPriceValidity = 'NO_LIMIT' | 'ACTIVE' | 'EXPIRED' | 'NOT_STARTED';

/** Trạng thái hiệu lực của giá công đoạn theo ngày VN (so sánh chuỗi YYYY-MM-DD). */
export function getRoutingPriceValidity(
  validFrom: unknown,
  validTo: unknown,
  today: string = toVnDateString(new Date()) as string,
): RoutingPriceValidity {
  const from = toVnDateString(validFrom);
  const to = toVnDateString(validTo);
  if (from && today < from) return 'NOT_STARTED';
  if (to && today > to) return 'EXPIRED';
  return from || to ? 'ACTIVE' : 'NO_LIMIT';
}

/** "Hiệu lực: dd/mm/yyyy → dd/mm/yyyy" hoặc "Không thời hạn". */
export function formatRoutingValidityText(validFrom: unknown, validTo: unknown): string {
  const from = toVnDateString(validFrom);
  const to = toVnDateString(validTo);
  if (!from && !to) return 'Không thời hạn';
  return `Hiệu lực: ${from ? formatVnDate(from) : '...'} → ${to ? formatVnDate(to) : '...'}`;
}

export function routingValidityTag(status: RoutingPriceValidity): { label: string; color: string } | null {
  if (status === 'EXPIRED') return { label: 'Hết hạn', color: 'red' };
  if (status === 'NOT_STARTED') return { label: 'Chưa hiệu lực', color: 'orange' };
  return null;
}
