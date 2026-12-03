import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStocktakeCsvSheet,
  computeStocktakeClientSummary,
  parseStocktakeCsv,
} from '../stocktakeHelpers.ts';

describe('stocktakeHelpers (INV-021)', () => {
  it('parses 4-col and 7-col CSV and distinguishes blank (null) vs 0', () => {
    const csv = [
      'item_type,code,counted_quantity,note',
      'PRODUCT,SP-001,0,Hết hàng thực tế',
      'NPL,NPL-002,,Chưa kiểm xong',
      'PRODUCT,SP-003,14.5,"Kiểm đủ"',
    ].join('\n');

    const rows = parseStocktakeCsv(csv);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].counted_quantity, 0);
    assert.equal(rows[0].error, undefined);
    assert.equal(rows[1].counted_quantity, null);
    assert.equal(rows[1].error, undefined);
    assert.equal(rows[2].counted_quantity, 14.5);

    const exported = buildStocktakeCsvSheet([
      {
        item_type: 'PRODUCT',
        item_code: 'SP-001',
        item_name: 'Áo thun',
        unit: 'cái',
        book_quantity: 10,
        counted_quantity: 0,
        note: 'Mất',
      },
      {
        item_type: 'MATERIAL',
        item_code: 'NPL-002',
        item_name: 'Vải',
        unit: 'mét',
        book_quantity: 20,
        counted_quantity: null,
        note: '',
      },
    ]);
    const reparsed = parseStocktakeCsv(exported);
    assert.equal(reparsed.length, 2);
    assert.equal(reparsed[0].counted_quantity, 0);
    assert.equal(reparsed[1].counted_quantity, null);
  });

  it('rejects negative counted_quantity in CSV', () => {
    const rows = parseStocktakeCsv('PRODUCT,SP-001,-2,Sai');
    assert.equal(rows.length, 1);
    assert.ok(rows[0].error);
  });

  it('computes summary distinguishing uncounted vs zero count variance', () => {
    const summary = computeStocktakeClientSummary([
      { book_quantity: 10, counted_quantity: 0 },
      { book_quantity: 8, counted_quantity: 11 },
      { book_quantity: 5, counted_quantity: 5 },
      { book_quantity: 4, counted_quantity: null },
    ]);

    assert.deepEqual(summary, {
      totalLines: 4,
      countedLines: 3,
      uncountedLines: 1,
      surplusLines: 1,
      shortageLines: 1,
      matchedLines: 1,
      totalBookQty: 27,
      totalCountedQty: 16,
      totalVarianceQty: -7,
    });
  });
});
