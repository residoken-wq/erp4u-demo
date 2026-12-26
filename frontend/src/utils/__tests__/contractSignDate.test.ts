import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseContractSignDate } from '../contractSignDate.ts';

test('parseContractSignDate đọc DD/MM/YYYY đã lưu', () => {
    assert.equal(parseContractSignDate('26/12/2026')?.format('YYYY-MM-DD'), '2026-12-26');
    assert.equal(parseContractSignDate('5/1/2027')?.format('YYYY-MM-DD'), '2027-01-05');
});

test('parseContractSignDate đọc bản cũ YYYY-MM-DD', () => {
    assert.equal(parseContractSignDate('2026-12-26')?.format('YYYY-MM-DD'), '2026-12-26');
});

test('parseContractSignDate: rỗng ⇒ hôm nay, chuỗi hỏng ⇒ undefined', () => {
    assert.ok(parseContractSignDate('')?.isValid());
    assert.equal(parseContractSignDate('...'), undefined);
});
