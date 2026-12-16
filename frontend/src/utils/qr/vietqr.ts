/**
 * Chuỗi VietQR theo chuẩn NAPAS (EMVCo Merchant-Presented QR), sinh tại chỗ thay cho ảnh img.vietqr.io.
 * Cấu trúc: 00 phiên bản | 01 điểm khởi tạo | 38 thông tin người thụ hưởng NAPAS | 53 tiền tệ 704 |
 * 54 số tiền (nếu có) | 58 quốc gia VN | 62/08 nội dung chuyển khoản | 63 CRC16-CCITT (0xFFFF, đa thức 0x1021).
 */

export { NAPAS_BANK_BIN } from './vietqrBanks.ts';

/** Giới hạn tag 54 (tối đa 13 ký tự). */
export const VIETQR_AMOUNT_MAX = 9_999_999_999_999;

const NAPAS_GUID = 'A000000727';
const SERVICE_TO_ACCOUNT = 'QRIBFTTA';
export const VIETQR_PURPOSE_MAX = 25;

/** CRC-16/CCITT-FALSE, trả về 4 ký tự hex in hoa. */
export function crc16ccitt(input: string): string {
  let crc = 0xffff;
  const bytes = new TextEncoder().encode(input);
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

/** Nội dung chuyển khoản: bỏ dấu, chỉ giữ chữ, số, khoảng trắng và - . _ ; tối đa 25 ký tự. */
export function sanitizeVietQRPurpose(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, VIETQR_PURPOSE_MAX)
    .trim();
}

export interface VietQRPayloadInput {
  bankBin: string;
  accountNumber: string;
  amount?: number;
  purpose?: string;
}

export function buildVietQRPayload(input: VietQRPayloadInput): string {
  const bin = String(input.bankBin || '').trim();
  const account = String(input.accountNumber || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(bin)) throw new Error('BIN ngân hàng không hợp lệ');
  if (!/^[A-Za-z0-9]{1,19}$/.test(account)) throw new Error('Số tài khoản không hợp lệ');
  const amount = Number.isFinite(Number(input.amount)) && Number(input.amount) > 0 ? Math.round(Number(input.amount)) : 0;
  if (amount > VIETQR_AMOUNT_MAX || !Number.isSafeInteger(amount)) throw new Error('Số tiền vượt giới hạn VietQR');
  const purpose = sanitizeVietQRPurpose(input.purpose);

  const beneficiary = tlv('00', bin) + tlv('01', account);
  const merchantInfo = tlv('00', NAPAS_GUID) + tlv('01', beneficiary) + tlv('02', SERVICE_TO_ACCOUNT);

  let payload = tlv('00', '01') + tlv('01', amount > 0 ? '12' : '11') + tlv('38', merchantInfo) + tlv('53', '704');
  if (amount > 0) payload += tlv('54', String(amount));
  payload += tlv('58', 'VN');
  if (purpose) payload += tlv('62', tlv('08', purpose));
  payload += '6304';
  return payload + crc16ccitt(payload);
}

/** Tách chuỗi TLV một cấp (dùng cho kiểm tra). */
export function parseTlv(payload: string): Array<{ id: string; value: string }> {
  const out: Array<{ id: string; value: string }> = [];
  let i = 0;
  while (i < payload.length) {
    const id = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    if (!Number.isInteger(len)) throw new Error('TLV không hợp lệ');
    out.push({ id, value: payload.slice(i + 4, i + 4 + len) });
    i += 4 + len;
  }
  return out;
}

export function verifyVietQRCrc(payload: string): boolean {
  if (payload.length < 8) return false;
  return crc16ccitt(payload.slice(0, -4)) === payload.slice(-4).toUpperCase();
}
