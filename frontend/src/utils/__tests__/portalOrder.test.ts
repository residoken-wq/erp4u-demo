import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portalNoteError, portalQuantityError, validatePortalCart } from '../portalOrder.ts';

test('notes count Unicode characters and preserve whitespace', () => {
    const note = '📦'.repeat(2000);
    assert.equal(portalNoteError(note), '');
    assert.ok(portalNoteError(note + ' '));
});

test('only custom orders require integer quantities', () => {
    assert.equal(portalQuantityError(1.5), '');
    assert.ok(portalQuantityError(1.5, true));
    for (const custom of [true, false]) {
        assert.equal(portalQuantityError(1_000_000, custom), '');
        for (const qty of [0, -1, NaN, Infinity, 1_000_001]) {
            assert.ok(portalQuantityError(qty, custom));
        }
    }
});

test('cart counts active lines and identifies the invalid SKU', () => {
    const cart = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [String(i), 0.5]));
    assert.equal(validatePortalCart({ ...cart, extra: 0 }).invalid, false);
    assert.ok(validatePortalCart({ ...cart, extra: 1 }).lineError);
    const result = validatePortalCart({ ...cart, '1': 1_000_001 });
    assert.equal(result.invalid, true);
    assert.deepEqual([...result.errors.keys()], ['1']);
});
