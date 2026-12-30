import assert from 'node:assert/strict';
import test from 'node:test';
import { freeReplacementMax, isFreeReplacementRequiredError } from '../freeReplacement.ts';

test('nhan biet ma loi hang doi', () => {
    assert.equal(isFreeReplacementRequiredError({ response: { status: 400, data: { code: 'FREE_REPLACEMENT_REQUIRED' } } }), true);
});

test('loi khac khong bi nhan nham', () => {
    assert.equal(isFreeReplacementRequiredError({ response: { status: 400, data: { code: 'OTHER' } } }), false);
    assert.equal(isFreeReplacementRequiredError({ response: { status: 500, data: { code: 'FREE_REPLACEMENT_REQUIRED' } } }), false);
    assert.equal(isFreeReplacementRequiredError(null), false);
    assert.equal(isFreeReplacementRequiredError(new Error('x')), false);
});

test('chỉ cho phép đổi phần đã nhận lại chưa xuất bảo hành', () => {
    assert.equal(freeReplacementMax(10, 10, 4), 4);
    assert.equal(freeReplacementMax(10, 11, 4), 3);
    assert.equal(freeReplacementMax(10, 6, 2), 6);
    assert.equal(freeReplacementMax(10, 6, 0), 4);
    assert.equal(freeReplacementMax(10, 13, 2), 0);
});
