import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveModalWidth } from './useResponsiveModalWidth.ts';

test('uses full width below md', () => {
    assert.equal(resolveModalWidth(800, true), '100%');
    assert.equal(resolveModalWidth('75vw', true), '100%');
});

test('preserves the original width at md and above', () => {
    assert.equal(resolveModalWidth(800, false), 800);
    assert.equal(resolveModalWidth('75vw', false), '75vw');
});
