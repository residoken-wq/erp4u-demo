import { formatCurrencyVND } from './alertsHelper.ts';

type OverpaymentAction = 'REFUND' | 'CREDIT';

export function parseOverpaymentNote(description: string): { note: string; action: OverpaymentAction } {
  // Older notes can contain multiple suffixes. The last choice wins.
  const suffix = description.match(/(?:\|\s*Số dư: [\d.,\s₫đ]+ - (Hoàn tiền|Tạo Credit cho KH)\s*)+$/);
  return {
    note: description.slice(0, suffix?.index).trim(),
    action: suffix?.[1] === 'Hoàn tiền' ? 'REFUND' : 'CREDIT',
  };
}

export function buildOverpaymentNote(description: string, excess: number, action: OverpaymentAction): string {
  const { note } = parseOverpaymentNote(description);
  if (excess <= 0) return note;
  const label = action === 'REFUND' ? 'Hoàn tiền' : 'Tạo Credit cho KH';
  return `${note} | Số dư: ${formatCurrencyVND(excess)} - ${label}`;
}
