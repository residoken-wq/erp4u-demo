import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    isPostCreateRetryable,
    normalizeAttentionResponse,
    postCreateStatusLabel,
    shortenPostCreateError,
    shouldShowAttentionAlert,
} from '../postCreateAttention.ts';

test('only FAILED and NEEDS_ATTENTION can be retried manually', () => {
    assert.equal(isPostCreateRetryable('FAILED'), true);
    assert.equal(isPostCreateRetryable('NEEDS_ATTENTION'), true);
    assert.equal(isPostCreateRetryable('RUNNING'), false);
    assert.equal(isPostCreateRetryable('COMPLETED'), false);
    assert.equal(isPostCreateRetryable(null), false);
});

test('alert is hidden when count is 0 or the call failed (403)', () => {
    assert.equal(shouldShowAttentionAlert(3), true);
    assert.equal(shouldShowAttentionAlert(0), false);
    assert.equal(shouldShowAttentionAlert(3, 403), false);
});

test('normalizes odd responses to an empty list', () => {
    assert.deepEqual(normalizeAttentionResponse(null), { total: 0, items: [] });
    assert.deepEqual(normalizeAttentionResponse({ total: 'x', items: 'y' }), { total: 0, items: [] });
    const items = [{ id: 1 }] as any;
    assert.equal(normalizeAttentionResponse({ total: 250, items }).total, 250);
    assert.equal(normalizeAttentionResponse({ items }).total, 1);
});

test('labels and error shortening', () => {
    assert.equal(postCreateStatusLabel('NEEDS_ATTENTION').label, 'Cần xử lý');
    assert.equal(postCreateStatusLabel('FAILED').color, 'orange');
    assert.equal(shortenPostCreateError(null), '-');
    assert.equal(shortenPostCreateError('a'.repeat(100), 10).length, 10);
});
