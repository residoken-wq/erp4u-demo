import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readHiddenColumns, serializeHiddenColumns } from '../columnVisibility.ts';

const columns = [{ key: 'code', locked: true }, { key: 'date' }, { key: 'act', locked: true }];

it('persists only known optional keys and leaves new columns visible', () => {
    const raw = serializeHiddenColumns(columns, ['code', 'date', 'date', 'unknown', 'act']);
    assert.equal(raw, '["date"]');
    assert.deepEqual(readHiddenColumns(raw, [...columns, { key: 'new' }]), ['date']);
    assert.deepEqual(readHiddenColumns('["act","code","old"]', columns), []);
});

it('falls back to allowed defaults for missing or corrupt storage and respects explicit reset', () => {
    for (const raw of [null, '{', '{}', 'null', '[1]']) {
        assert.deepEqual(readHiddenColumns(raw, columns, ['code', 'date']), ['date']);
    }
    assert.deepEqual(readHiddenColumns('[]', columns, ['date']), []);
});
