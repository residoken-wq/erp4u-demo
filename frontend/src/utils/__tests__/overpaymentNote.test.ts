import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOverpaymentNote, parseOverpaymentNote } from '../overpaymentNote.ts';

const note = '[THANH TOÁN] Thu lần hai';

test('lưu nháp và mở lại giữ cả hai lựa chọn, lưu lại không lặp hậu tố', () => {
  for (const action of ['REFUND', 'CREDIT'] as const) {
    const saved = buildOverpaymentNote(note, 12500, action);
    const label = action === 'REFUND' ? 'Hoàn tiền' : 'Tạo Credit cho KH';
    assert.equal(saved, `${note} | Số dư: 12.500 ₫ - ${label}`);
    assert.deepEqual(parseOverpaymentNote(saved), { note, action });
    assert.equal(buildOverpaymentNote(saved, 12500, action), saved);
  }
});

test('đọc lựa chọn cuối và thay toàn bộ hậu tố cũ khi sửa tiền hoặc đổi lựa chọn', () => {
  const old = `${note} | Số dư: 2,000 đ - Tạo Credit cho KH | Số dư: 500 ₫ - Hoàn tiền  `;
  assert.deepEqual(parseOverpaymentNote(old), { note, action: 'REFUND' });
  assert.equal(buildOverpaymentNote(old, 100, 'CREDIT'), `${note} | Số dư: 100 ₫ - Tạo Credit cho KH`);
  assert.equal(buildOverpaymentNote(old, 0, 'REFUND'), note);
  assert.equal(buildOverpaymentNote(old, -1, 'CREDIT'), note);
});

test('không có hậu tố thì giữ ghi chú và mặc định Credit', () => {
  for (const text of ['', 'Số dư: 500', 'Thu | Số dư: 500 ₫ - Hoàn tiền đã hẹn']) {
    assert.deepEqual(parseOverpaymentNote(text), { note: text, action: 'CREDIT' });
  }
});
