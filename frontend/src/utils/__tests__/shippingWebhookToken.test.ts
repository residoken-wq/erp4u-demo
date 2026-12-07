import assert from 'node:assert/strict';
import test from 'node:test';
import {
    generateShippingWebhookToken,
    shippingWebhookTokenError,
    shippingWebhookTokenPayload,
    shippingWebhookTokenStatus,
} from '../shippingWebhookToken.ts';

test('saving a blank callback token omits webhookToken', () => {
    for (const value of [undefined, '', '   ']) {
        assert.deepEqual(shippingWebhookTokenPayload(value), {});
        assert.equal(shippingWebhookTokenError(value), undefined);
    }
});

test('saving a callback token submits its trimmed value', () => {
    const webhookToken = 'test-callback-token-123456';
    assert.deepEqual(shippingWebhookTokenPayload(` ${webhookToken} `), { webhookToken });
});

test('callback token validation matches backend trimmed length limits', () => {
    for (const length of [23, 129]) {
        assert.match(shippingWebhookTokenError(` ${'x'.repeat(length)} `) ?? '', /24.*128/);
    }
    for (const length of [24, 128]) {
        assert.equal(shippingWebhookTokenError(` ${'x'.repeat(length)} `), undefined);
    }
});

test('callback token status reports the configured flag', () => {
    assert.equal(shippingWebhookTokenStatus(true), 'Đã cấu hình');
    assert.equal(shippingWebhookTokenStatus(false), 'Chưa cấu hình — callback của hãng sẽ bị từ chối');
});

test('generated callback tokens contain at least 32 hexadecimal characters', () => {
    assert.match(generateShippingWebhookToken(), /^[0-9a-f]{32,}$/);
});

test('rejects tokens that would break the callback URL', () => {
    assert.match(shippingWebhookTokenError('a'.repeat(30) + '&x=1') ?? '', /URL callback/);
    assert.equal(shippingWebhookTokenError('A1._~-'.repeat(5)), undefined);
});
