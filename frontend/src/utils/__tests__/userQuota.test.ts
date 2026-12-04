import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUserLimitError, isUserQuotaFull } from '../userQuota.ts';

test('only finite quotas at or above the limit disable user creation', () => {
    assert.equal(isUserQuotaFull({ used: 2, max: null }), false);
    assert.equal(isUserQuotaFull({ used: 1, max: 2 }), false);
    assert.equal(isUserQuotaFull({ used: 2, max: 2 }), true);
    assert.equal(isUserQuotaFull({ used: 3, max: 2 }), true);
});

test('only the user limit response triggers a quota refresh', () => {
    assert.equal(isUserLimitError({ code: 'USER_LIMIT_REACHED' }), true);
    assert.equal(isUserLimitError({ code: 'FORBIDDEN' }), false);
    assert.equal(isUserLimitError(undefined), false);
});
