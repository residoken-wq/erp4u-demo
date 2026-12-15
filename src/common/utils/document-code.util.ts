import { randomInt } from 'node:crypto';

// Bảng chữ không có ký tự dễ nhầm (0/O, 1/I/L) để mã đọc qua điện thoại vẫn đúng.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/**
 * Hậu tố ngẫu nhiên cho mã chứng từ. 6 ký tự từ 31 ký hiệu cho khoảng 887 triệu
 * tổ hợp, nên xác suất trùng trong cùng một ngày không đáng kể. Bản cũ dùng
 * 3 chữ số (1000 tổ hợp) nên trùng mã và lỗi 500 khi lập vài chục phiếu một ngày.
 */
export function randomCodeSuffix(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}
