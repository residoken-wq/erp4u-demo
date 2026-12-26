import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseContractSignDate, serializeContractSignDate } from '../contractSignDate.ts';
import dayjs from 'dayjs';

test('parseContractSignDate đọc DD/MM/YYYY đã lưu', () => {
    assert.equal(parseContractSignDate('26/12/2026')?.format('YYYY-MM-DD'), '2026-12-26');
    assert.equal(parseContractSignDate('5/1/2027')?.format('YYYY-MM-DD'), '2027-01-05');
});

test('parseContractSignDate đọc bản cũ YYYY-MM-DD', () => {
    assert.equal(parseContractSignDate('2026-12-26')?.format('YYYY-MM-DD'), '2026-12-26');
});

test('Ngày chưa khởi tạo mặc định hôm nay, chuỗi hỏng để trống', () => {
    assert.ok(parseContractSignDate()?.isSame(dayjs(), 'day'));
    assert.ok(parseContractSignDate(null)?.isSame(dayjs(), 'day'));
    assert.equal(parseContractSignDate('...'), undefined);
});

test('Xoá ngày ký, lưu, mở lại và lưu tiếp vẫn giữ ngày trống', () => {
    const saved = serializeContractSignDate(null);
    assert.equal(saved, '');
    const reopened = parseContractSignDate(saved);
    assert.equal(reopened, undefined);
    assert.equal(serializeContractSignDate(reopened), '');
    assert.equal(serializeContractSignDate(parseContractSignDate('2026-12-26')), '26/12/2026');
});
