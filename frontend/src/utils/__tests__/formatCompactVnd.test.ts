import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCompactVnd } from '../chartHelpers.ts';

test('formatCompactVnd formats signed cash flow labels by magnitude', () => {
    for (const [amount, label] of [
        [0, '0'], [999, '999'], [1000, '1K'], [150000, '150K'],
        [1_000_000, '1M'], [1_500_000, '1,5M'], [2_300_000_000, '2,3 tỷ'],
        [-999, '-999'], [-150000, '-150K'], [-1_500_000, '-1,5M'],
    ] as const) {
        assert.equal(formatCompactVnd(amount), label);
    }
});
