import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateAmount } from '../allocateAmount.ts';

const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

describe('allocateAmount', () => {
    it('splits evenly into whole dong and keeps the total', () => {
        const parts = allocateAmount(1_000_000, [1, 1, 1]);
        assert.deepEqual(parts, [333_334, 333_333, 333_333]);
        assert.equal(sum(parts), 1_000_000);
    });

    it('splits proportionally to order totals', () => {
        const parts = allocateAmount(500_000, [300_000, 200_000, 100_000]);
        assert.equal(sum(parts), 500_000);
        assert.ok(parts.every(Number.isInteger));
        assert.deepEqual(parts, [250_000, 166_667, 83_333]);
    });

    it('falls back to an even split when all weights are zero or invalid', () => {
        assert.deepEqual(allocateAmount(10, [0, Number.NaN]), [5, 5]);
    });

    it('handles empty input and zero amount', () => {
        assert.deepEqual(allocateAmount(100, []), []);
        assert.deepEqual(allocateAmount(0, [1, 2]), [0, 0]);
    });
});
