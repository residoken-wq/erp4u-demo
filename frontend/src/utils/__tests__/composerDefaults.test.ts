import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickDefaultUpdates } from '../composerDefaults.ts';

const defaults = { terms_content: 'Điều khoản mẫu', note: 'Ghi chú mẫu' };

test('Trường trống chưa chạm nhận mặc định', () => {
    assert.deepEqual(pickDefaultUpdates({ note: '', terms_content: null }, {}, defaults), defaults);
});

test('Giữ nội dung có sẵn và chỉ điền trường còn trống', () => {
    assert.deepEqual(pickDefaultUpdates({ note: 'Đã nhập' }, {}, defaults), {
        terms_content: defaults.terms_content,
    });
});

test('Không điền lại điều khoản người dùng đã xóa', () => {
    assert.deepEqual(pickDefaultUpdates({ terms_content: '' }, { terms_content: true }, defaults), {
        note: defaults.note,
    });
});

test('Giữ cả ghi chú đã chạm và điều khoản có sẵn', () => {
    assert.deepEqual(pickDefaultUpdates({ terms_content: 'Đã nhập' }, { note: true }, defaults), {});
});

test('Bỏ qua mặc định rỗng hoặc chỉ có khoảng trắng', () => {
    assert.deepEqual(pickDefaultUpdates({}, {}, { terms_content: '', note: '  ' }), {});
});
