import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStocktakeCategoryOptions,
  buildStocktakeCsvSheet,
  computeStocktakeClientSummary,
  computeStocktakeLineVariance,
  formatStocktakeScopeCategory,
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

  it('neutralizes formula prefixes before escaping text cells and preserves negative numbers', () => {
    const csv = buildStocktakeCsvSheet([
      {
        item_type: '=type',
        item_code: '+code',
        item_name: '-name, "demo"',
        unit: '@unit',
        book_quantity: -12.5,
        counted_quantity: -2,
        note: '\tnote',
      },
      { item_type: 'PRODUCT', note: '\rnote' },
    ]);

    assert.equal(
      csv,
      [
        'item_type,code,item_name,unit,book_quantity,counted_quantity,note',
        `'=type,'+code,"'-name, ""demo""",'@unit,-12.5,-2,'\tnote`,
        `PRODUCT,,,,0,,"'\rnote"`,
      ].join('\n'),
    );
  });

  it('limits a headerless CSV to 5,000 data rows', () => {
    const csv = 'PRODUCT,SP-001,0\n'.repeat(5_000);
    assert.equal(parseStocktakeCsv(csv).length, 5_000);
    assert.throws(() => parseStocktakeCsv(csv + 'PRODUCT,SP-002,1'), /5\.000 dòng dữ liệu/);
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

  it('builds category options using category ID as value while keeping name as label and legacy text support (L1)', () => {
    const options = buildStocktakeCategoryOptions({
      allowedTypes: ['PRODUCT', 'MATERIAL'],
      categories: [
        { id: 20, name: 'Nhóm A' },
        { id: 21, name: 'Nhóm B' },
      ],
      products: [
        { category: null }, // product only linked via category_id = 20
        { category: 'Nhóm A' }, // duplicates category id 20 by name -> deduplicated
        { category: 'Hàng Tồn Cũ' }, // legacy text category not in categories table
      ],
      materials: [
        { category: 'Vải Chính' },
        { category: 'Nhóm B' },
      ],
    });

    assert.deepEqual(options, [
      { label: 'Hàng Tồn Cũ', value: 'Hàng Tồn Cũ' },
      { label: 'Nhóm A', value: '20' },
      { label: 'Nhóm B', value: '21' },
      { label: 'Vải Chính', value: 'Vải Chính' },
    ]);

    assert.equal(
      formatStocktakeScopeCategory('20', [{ id: 20, name: 'Nhóm A' }]),
      'Nhóm A',
    );
    assert.equal(
      formatStocktakeScopeCategory('Hàng Tồn Cũ', [{ id: 20, name: 'Nhóm A' }]),
      'Hàng Tồn Cũ',
    );
  });

  it('rounds diff to 2 decimals before computing varianceValue (#17)', () => {
    assert.equal(computeStocktakeLineVariance(null, 10, 50000), null);
    // 10.004 - 10 = 0.004 -> diff rounds to 0, so varianceValue must also be 0 (not 200)
    assert.deepEqual(computeStocktakeLineVariance(10.004, 10, 50000), {
      diff: 0,
      varianceValue: 0,
    });
    // 10.3 - 10.1 = 0.1999999999999993 in IEEE-754 -> diff = 0.2, varianceValue = 2000
    assert.deepEqual(computeStocktakeLineVariance(10.3, 10.1, 10000), {
      diff: 0.2,
      varianceValue: 2000,
    });
  });
});
