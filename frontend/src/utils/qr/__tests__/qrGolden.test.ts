import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildVietQRPayload } from '../vietqr.ts';
import { encodeQr } from '../qrEncoder.ts';

// Giá trị chuẩn (golden): đã đối chiếu với thư viện npm `qrcode` 1.5.4 ngày 18/12/2026.
// Băm SHA-256 của chuỗi bit ma trận (hàng nối hàng, '1' = module tối).
const VIETQR_TEXT = buildVietQRPayload({
  bankBin: '970436',
  accountNumber: '0001234567890',
  amount: 1500000,
  purpose: 'SO-TEST-0001',
});

const CASES: Array<{ name: string; text: string; mask: number; version: number; size: number; sha: string }> = [
  { name: 'digits', text: '01234567', mask: 0, version: 1, size: 21, sha: '9a87c4632f088aedb9f2834e8e4b391a42ef7264a24936872fe3e2fe455e6c6c' },
  { name: 'digits', text: '01234567', mask: 5, version: 1, size: 21, sha: 'c60810a72035419a3a75ddc0a8c118bc0438bf351a72e469390afaf70ffb330e' },
  { name: 'hello', text: 'Hello, VietQR', mask: 0, version: 1, size: 21, sha: 'f43f04d52df80c9eb8e0edb5b4aa703c431bfb745b2504b8b7f8a4147b91b634' },
  { name: 'hello', text: 'Hello, VietQR', mask: 5, version: 1, size: 21, sha: '8143405ad75919db9eaee8bfd0826705f069d82083262baa74030c2be5b35698' },
  { name: 'vietqr', text: VIETQR_TEXT, mask: 0, version: 8, size: 49, sha: '16ffa451104d972658e4b5078422abe8e0ca239816956648d78a0daf260aa04d' },
  { name: 'vietqr', text: VIETQR_TEXT, mask: 5, version: 8, size: 49, sha: '0fd761a5728b628837783301e8690ce76c71e1f9f5d8cb1c270ba823928b77c9' },
  { name: 'x300', text: 'x'.repeat(300), mask: 0, version: 13, size: 69, sha: '1b0ce35009886d141b2800ee67e997155ea1eb28e586cb0e5ca6fe1176fa9bd4' },
  { name: 'x300', text: 'x'.repeat(300), mask: 5, version: 13, size: 69, sha: '083a752f3c787dc2c30cfa4c491f064b5cdfa4299f98f4f5f5e7fbaabbbd7fcd' },
];

function bits(modules: boolean[][]): string {
  return modules.map((r) => r.map((b) => (b ? '1' : '0')).join('')).join('');
}

for (const c of CASES) {
  test(`QR golden: ${c.name} mask ${c.mask}`, () => {
    const qr = encodeQr(c.text, c.mask);
    assert.equal(qr.version, c.version);
    assert.equal(qr.size, c.size);
    assert.equal(createHash('sha256').update(bits(qr.modules)).digest('hex'), c.sha);
  });
}

test('QR: không ép mask → mask trong 0–7 và ma trận ổn định giữa 2 lần gọi', () => {
  const a = encodeQr(VIETQR_TEXT);
  const b = encodeQr(VIETQR_TEXT);
  assert.ok(Number.isInteger(a.mask) && a.mask >= 0 && a.mask <= 7);
  assert.equal(a.mask, b.mask);
  assert.equal(bits(a.modules), bits(b.modules));
});
