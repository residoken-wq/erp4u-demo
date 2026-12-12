import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  INVENTORY_CSV_MAX_BYTES,
  INVENTORY_CSV_SIZE_ERROR,
  assertInventoryCsvRowLimit,
} from '../inventoryCsvLimits.ts';

describe('inventoryCsvLimits', () => {
  it('exports expected 5 MB byte limit and Vietnamese error constant', () => {
    assert.equal(INVENTORY_CSV_MAX_BYTES, 5 * 1024 * 1024);
    assert.equal(INVENTORY_CSV_SIZE_ERROR, 'Tệp CSV không được vượt quá 5 MB.');
  });

  it('allows zero, negative, and up to 5000 data rows', () => {
    assert.doesNotThrow(() => assertInventoryCsvRowLimit(0));
    assert.doesNotThrow(() => assertInventoryCsvRowLimit(-1));
    assert.doesNotThrow(() => assertInventoryCsvRowLimit(1));
    assert.doesNotThrow(() => assertInventoryCsvRowLimit(5000));
  });

  it('throws Vietnamese error when dataRows exceeds 5000', () => {
    assert.throws(
      () => assertInventoryCsvRowLimit(5001),
      { message: 'Tệp CSV không được vượt quá 5.000 dòng dữ liệu.' },
    );
    assert.throws(
      () => assertInventoryCsvRowLimit(1_000_000),
      { message: 'Tệp CSV không được vượt quá 5.000 dòng dữ liệu.' },
    );
    assert.throws(
      () => assertInventoryCsvRowLimit(Number.MAX_SAFE_INTEGER),
      { message: 'Tệp CSV không được vượt quá 5.000 dòng dữ liệu.' },
    );
  });
});
