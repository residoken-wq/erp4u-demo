import { escapeHtml } from './sanitizeHtml.ts';

export interface PrintBankInfo {
  bankName?: string | null;
  bankAccount?: string | null;
  bankHolder?: string | null;
}

/** Dòng thông tin ngân hàng trên hóa đơn POS in từ cổng khách hàng (đã escape). */
export function buildPosBankLinesHtml(bank: PrintBankInfo): string {
  const name = escapeHtml(bank.bankName);
  const account = escapeHtml(bank.bankAccount);
  const holder = escapeHtml(bank.bankHolder);
  return [
    name ? `<div style="font-size: 11px; color: #555;">${name}</div>` : '',
    `<div style="font-size: 11px; color: #333;">STK: ${account}</div>`,
    holder ? `<div style="font-size: 11px; color: #333;">Chủ TK: ${holder}</div>` : '',
  ].join('\n            ');
}

/** Khối thông tin chuyển khoản trên báo giá/đơn hàng in từ cổng khách hàng (đã escape). */
export function buildQuoteBankInfoHtml(
  bank: PrintBankInfo & { transferContent?: string | null },
  accentColor: string,
): string {
  return `<div class="bank-info">
                        <div><b>NH:</b> ${escapeHtml(bank.bankName)}</div>
                        <div><b>STK:</b> ${escapeHtml(bank.bankAccount)}</div>
                        <div><b>Chủ TK:</b> ${escapeHtml(bank.bankHolder)}</div>
                        <div><b>ND CK:</b> <b style="color:${escapeHtml(accentColor)};">${escapeHtml(bank.transferContent)}</b></div>
                    </div>`;
}
