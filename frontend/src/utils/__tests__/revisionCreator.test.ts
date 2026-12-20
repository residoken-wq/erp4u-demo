import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRevisionCreator } from '../revisionCreator.ts';

test('formatRevisionCreator', () => {
    assert.equal(formatRevisionCreator('admin'), 'admin');
    assert.equal(formatRevisionCreator(7), '7');
    for (const v of [undefined, null, '', '  ', 'undefined', 'null']) assert.equal(formatRevisionCreator(v as any), '—');
});
