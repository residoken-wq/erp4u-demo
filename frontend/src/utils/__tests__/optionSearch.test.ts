import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { matchOption, optionText } from '../optionSearch.ts';

test('đọc chữ từ chuỗi, mảng và phần tử lồng nhau', () => {
    assert.equal(optionText(['Khách hàng Test 01', ' - ', undefined]), 'Khách hàng Test 01 - ');
    const node = createElement('div', null, createElement('span', null, 'Áo Test 01'), false, createElement('span', null, 'Hết'));
    assert.equal(optionText(node), 'Áo Test 01Hết');
});

test('tìm không phân biệt hoa thường, không lỗi khi thiếu nội dung', () => {
    assert.equal(matchOption('áo', { children: createElement('div', null, 'Áo Test 01') }), true);
    assert.equal(matchOption('sku-01', { searchText: 'Áo Test 01 SKU-01', children: createElement('div') }), true);
    assert.equal(matchOption('x', { children: ['Khách', ' - ', null] }), false);
    assert.equal(matchOption('x', { children: null }), false);
    assert.equal(matchOption('x', undefined), false);
});
