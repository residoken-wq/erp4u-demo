import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    applyGetTimeout,
    DEFAULT_GET_TIMEOUT_MS,
    isTimeoutError,
    withLoading,
} from '../requestTimeout.ts';

test('GET và HEAD nhận timeout mặc định', () => {
    assert.equal(applyGetTimeout({ method: 'get' }).timeout, DEFAULT_GET_TIMEOUT_MS);
    assert.equal(applyGetTimeout({ method: 'GET' }).timeout, DEFAULT_GET_TIMEOUT_MS);
    assert.equal(applyGetTimeout({ method: 'head' }).timeout, DEFAULT_GET_TIMEOUT_MS);
    assert.equal(applyGetTimeout({}).timeout, DEFAULT_GET_TIMEOUT_MS); // axios mặc định là get
    assert.equal(applyGetTimeout({ method: 'get', timeout: 0 }).timeout, DEFAULT_GET_TIMEOUT_MS);
});

test('POST/PUT/PATCH/DELETE không bị đặt timeout', () => {
    for (const method of ['post', 'put', 'patch', 'delete', 'POST']) {
        assert.equal(applyGetTimeout({ method }).timeout, undefined, method);
    }
});

test('không ghi đè timeout đã đặt sẵn', () => {
    assert.equal(applyGetTimeout({ method: 'get', timeout: 120000 }).timeout, 120000);
});

test('không đặt timeout cho tải file/stream/tiến độ tải', () => {
    for (const responseType of ['blob', 'arraybuffer', 'stream']) {
        assert.equal(applyGetTimeout({ method: 'get', responseType }).timeout, undefined, responseType);
    }
    assert.equal(applyGetTimeout({ method: 'get', onDownloadProgress: () => {} }).timeout, undefined);
    assert.equal(applyGetTimeout({ method: 'get', responseType: 'json' }).timeout, DEFAULT_GET_TIMEOUT_MS);
});

test('nhận diện lỗi quá hạn, không nhầm với lỗi HTTP', () => {
    assert.equal(isTimeoutError({ code: 'ECONNABORTED' }), true);
    assert.equal(isTimeoutError({ code: 'ETIMEDOUT' }), true);
    assert.equal(isTimeoutError({ code: 'ECONNABORTED', response: { status: 500 } }), false);
    assert.equal(isTimeoutError({ code: 'ERR_CANCELED' }), false);
    assert.equal(isTimeoutError(null), false);
});

test('withLoading tắt loading khi thành công', async () => {
    const calls: boolean[] = [];
    const result = await withLoading((v) => calls.push(v), async () => 42);
    assert.equal(result, 42);
    assert.deepEqual(calls, [true, false]);
});

test('withLoading vẫn tắt loading khi tác vụ lỗi', async () => {
    const calls: boolean[] = [];
    await assert.rejects(
        withLoading((v) => calls.push(v), async () => { throw new Error('timeout'); }),
        /timeout/,
    );
    assert.deepEqual(calls, [true, false]);
});
