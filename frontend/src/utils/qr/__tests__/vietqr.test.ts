import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVietQRPayload,
  crc16ccitt,
  parseTlv,
  sanitizeVietQRPurpose,
  verifyVietQRCrc,
} from '../vietqr.ts';
import { encodeQr, formatBits, qrSvgDataUrl, reedSolomonRemainder } from '../qrEncoder.ts';

// Số tài khoản trong test là số giả, không phải tài khoản thật.
const FAKE_ACCOUNT = '0123456789';

test('CRC16-CCITT-FALSE khớp vector chuẩn "123456789" = 29B1', () => {
  assert.equal(crc16ccitt('123456789'), '29B1');
});

test('chuỗi VietQR động (có số tiền) đúng cấu trúc EMVCo/NAPAS và CRC', () => {
  const payload = buildVietQRPayload({
    bankBin: '970436',
    accountNumber: FAKE_ACCOUNT,
    amount: 1500000,
    purpose: 'SO-TEST-0001',
  });
  assert.equal(
    payload,
    '00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA'
      + '5303704540715000005802VN62160812SO-TEST-00016304252A',
  );
  assert.ok(verifyVietQRCrc(payload));
  const top = parseTlv(payload);
  assert.deepEqual(top.map((t) => t.id), ['00', '01', '38', '53', '54', '58', '62', '63']);
  const merchant = parseTlv(top.find((t) => t.id === '38')!.value);
  assert.equal(merchant[0].value, 'A000000727');
  assert.deepEqual(parseTlv(merchant[1].value).map((t) => t.value), ['970436', FAKE_ACCOUNT]);
  assert.equal(merchant[2].value, 'QRIBFTTA');
});

test('chuỗi VietQR tĩnh (không số tiền, không nội dung) dùng 01=11 và bỏ trường 54/62', () => {
  const payload = buildVietQRPayload({ bankBin: '970416', accountNumber: '99990000111' });
  assert.equal(payload, '00020101021138550010A000000727012500069704160111999900001110208QRIBFTTA53037045802VN63049E1E');
  assert.ok(verifyVietQRCrc(payload));
  assert.ok(!verifyVietQRCrc(payload.slice(0, -1) + '0'));
});

test('nội dung chuyển khoản bỏ dấu, lọc ký tự lạ, tối đa 25 ký tự; số tiền làm tròn đến đồng', () => {
  assert.equal(sanitizeVietQRPurpose('Thanh toán đơn #SO-01 / Khách Test 01'), 'Thanh toan don SO-01 Khac');
  const payload = buildVietQRPayload({ bankBin: '970436', accountNumber: FAKE_ACCOUNT, amount: 100000.6 });
  assert.ok(payload.includes('5406100001'));
});

test('từ chối BIN hoặc số tài khoản không hợp lệ', () => {
  assert.throws(() => buildVietQRPayload({ bankBin: '12', accountNumber: FAKE_ACCOUNT }));
  assert.throws(() => buildVietQRPayload({ bankBin: '970436', accountNumber: 'abc-def' }));
});

test('Reed–Solomon khớp vector mẫu ISO 18004 (1-M "01234567")', () => {
  const data = [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(reedSolomonRemainder(data, 10), [165, 36, 212, 193, 237, 54, 199, 135, 44, 85]);
});

test('thông tin định dạng mức M khớp bảng chuẩn cho 8 mặt nạ', () => {
  const expected = [
    '101010000010010', '101000100100101', '101111001111100', '101101101001011',
    '100010111111001', '100000011001110', '100111110010111', '100101010100000',
  ];
  expected.forEach((bits, mask) => assert.equal(formatBits(mask).toString(2).padStart(15, '0'), bits));
});

test('ma trận QR của chuỗi VietQR có kích thước, finder pattern và module tối cố định đúng', () => {
  const payload = buildVietQRPayload({ bankBin: '970436', accountNumber: FAKE_ACCOUNT, amount: 1500000, purpose: 'SO-TEST-0001' });
  const qr = encodeQr(payload);
  assert.equal(qr.size, qr.version * 4 + 17);
  const finderRow = [true, true, true, true, true, true, true];
  assert.deepEqual(qr.modules[0].slice(0, 7), finderRow);
  assert.deepEqual(qr.modules[0].slice(qr.size - 7), finderRow);
  assert.deepEqual(qr.modules[qr.size - 1].slice(0, 7), finderRow);
  assert.equal(qr.modules[qr.size - 8][8], true);
  const url = qrSvgDataUrl(payload);
  assert.ok(url.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.ok(!url.includes('vietqr.io'));
});
