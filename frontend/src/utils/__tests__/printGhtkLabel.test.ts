import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { printGhtkLabel } from '../printGhtkLabel.ts';

function setup(t: TestContext, blocked = false) {
    const events: string[] = [];
    const errors: string[] = [];
    const tab = {
        opener: {},
        closed: false,
        close() { this.closed = true; },
        location: { replace(url: string) { events.push(url); } },
    };
    let cleanup: (() => void) | undefined;
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
        open() { events.push('open'); return blocked ? null : tab; },
        setTimeout(fn: () => void) { cleanup = fn; },
    } });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else Reflect.deleteProperty(globalThis, 'window');
    });
    t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
        events.push(blob.type);
        return 'blob:label';
    });
    t.mock.method(URL, 'revokeObjectURL', (url: string) => events.push('revoke ' + url));
    return { events, tab, errors, message: { error: (text: string) => errors.push(text) }, revoke: () => cleanup?.() };
}

test('open before fetching, share pending click and revoke PDF URL later', async t => {
    const { events, message, errors, revoke } = setup(t);
    const api = {
        async get(path: string, config: { responseType?: string }) {
            events.push(path, String(config.responseType));
            return { status: 200, data: new Blob(['%PDF'], { type: 'application/pdf' }) };
        },
    };
    await Promise.all([printGhtkLabel(1, api, message), printGhtkLabel('1', api, message)]);
    assert.deepEqual(events, ['open', '/shipping/delivery/1/print-label?pageSize=A6', 'blob', 'application/pdf', 'blob:label']);
    assert.deepEqual(errors, []);
    revoke();
    assert.equal(events[events.length - 1], 'revoke blob:label');
});

test('blocked popup skips request', async t => {
    const { message, errors, events } = setup(t, true);
    await printGhtkLabel(2, { async get() { events.push('get'); throw Error(); } }, message);
    assert.deepEqual(events, ['open']);
    assert.match(errors[0], /cho phép cửa sổ bật lên/);
});

test('HTML and JSON errors close the tab without creating a URL and allow retry', async t => {
    const { tab, message, errors, events } = setup(t);
    for (const [status, type, body] of [
        [200, 'text/html', '<script>alert(1)</script><div class="msg">Lỗi tải nhãn</div>'],
        [403, 'application/json', '{"message":"Thiếu quyền"}'],
        [400, 'text/plain', 'Đơn bán đã hủy'],
    ] as const) {
        tab.closed = false;
        await printGhtkLabel(3, { async get() { return { status, data: new Blob([body], { type }) }; } }, message);
        assert.equal(tab.closed, true);
    }
    assert.deepEqual(events, ['open', 'open', 'open']);
    assert.deepEqual(errors, ['Lỗi tải nhãn', 'Thiếu quyền', 'Đơn bán đã hủy']);
});

test('network failure closes the tab and reports an error', async t => {
    const { tab, message, errors } = setup(t);
    await printGhtkLabel(4, { async get() { throw new Error('offline'); } }, message);
    assert.equal(tab.closed, true);
    assert.match(errors[0], /Không thể tải nhãn/);
});
