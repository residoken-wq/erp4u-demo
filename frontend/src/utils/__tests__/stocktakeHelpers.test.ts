import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStocktakeCategoryOptions,
  buildStocktakeCsvSheet,
  buildStocktakeReversePayload,
  computeStocktakeClientSummary,
  computeStocktakeLineVariance,
  formatStocktakeScopeCategory,
  getStocktakeViewerBlockReason,
  matchStocktakeCsvRows,
  parseStocktakeCsv,
} from '../stocktakeHelpers.ts';

describe('getStocktakeViewerBlockReason', () => {
  it('shows the server reason or a fallback when the viewer is blocked', () => {
    const reason = 'Người đếm không được tự chốt';
    assert.equal(getStocktakeViewerBlockReason({
      can_post_by_viewer: false, post_block_reason: reason,
    }), reason);
    assert.ok(getStocktakeViewerBlockReason({ can_post_by_viewer: false, post_block_reason: null }));
  });

  it('allows the usual checks when the viewer is eligible or the flag is absent', () => {
    assert.equal(getStocktakeViewerBlockReason({ can_post_by_viewer: true }), '');
    assert.equal(getStocktakeViewerBlockReason({}), '');
  });
});

describe('buildStocktakeReversePayload', () => {
  it('rejects empty and whitespace-only reasons', () => {
    assert.equal(buildStocktakeReversePayload({ reason: '' }), null);
    assert.equal(buildStocktakeReversePayload({ reason: ' \t\n ' }), null);
  });

  it('trims the reason and preserves optional fields when supplied', () => {
    const reason = 'Nhập sai số đếm';
    assert.deepEqual(buildStocktakeReversePayload({ reason: `  ${reason}\n` }), { reason });
    const fields = { effective_date: '2026-12-01', note: 'Kiểm đếm lại' };
    assert.deepEqual(buildStocktakeReversePayload({ reason, ...fields }), { reason, ...fields });
  });
});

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

  it('round-trips neutralized text and warehouse codes with numeric quantities', () => {
    const sample = {
      item_type: 'PRODUCT',
      item_code: '+SP-001',
      item_name: '@Áo',
      unit: '-cái',
      book_quantity: -3,
      counted_quantity: 0,
      note: '="Ghi chú",\nDòng tiếp',
      warehouse_code: 'KHO_A',
    };
    const csv = buildStocktakeCsvSheet([sample, { ...sample, item_code: "'+SP-001" }]);
    assert.ok(csv.includes("'+SP-001,'@Áo,'-cái,-3,0,"));
    const rows = parseStocktakeCsv(csv);
    assert.equal(rows[0].code, sample.item_code);
    assert.equal(rows[0].warehouse_code, sample.warehouse_code);
    assert.equal(rows[0].counted_quantity, 0);
    assert.equal(rows[0].note, sample.note);
    assert.equal(rows[1].code, "'+SP-001");
    assert.equal(rows[1].lineNumber, 4);
    assert.equal(matchStocktakeCsvRows(rows, [sample]).matches.get(0), rows[0]);

    const tabCode = { ...sample, item_code: '\tSP-001' };
    const plainCode = { ...sample, item_code: 'SP-001' };
    const lines = [tabCode, plainCode];
    const { matches, errors } = matchStocktakeCsvRows(
      parseStocktakeCsv(buildStocktakeCsvSheet(lines)),
      lines,
    );
    assert.deepEqual(Array.from(matches.values(), (row) => row.code), ['\tSP-001', 'SP-001']);
    assert.deepEqual(errors, []);
  });

  it('matches each warehouse independently and reports duplicate and unknown source lines', () => {
    const rows = parseStocktakeCsv([
      'item_type,code,counted_quantity,note,warehouse_code',
      'PRODUCT,SP-001,2,,KHO_A',
      '',
      'PRODUCT,SP-001,3,,KHO_B',
      'PRODUCT,sp-001,9,,KHO_A',
      'PRODUCT,SP-001,4,,KHO_C',
      'PRODUCT,SP-001,5,,',
    ].join('\n'));
    const lines = ['KHO_A', 'KHO_B'].map((warehouse_code) => ({
      item_type: 'PRODUCT', item_code: 'SP-001', warehouse_code,
    }));
    const { matches, errors } = matchStocktakeCsvRows(rows, lines);
    assert.deepEqual(Array.from(matches.values(), (row) => row.counted_quantity), [2, 3]);
    assert.deepEqual(errors, [
      'Dòng 5: Trùng với dòng 2',
      'Dòng 6: Mã SP-001 không thuộc phiếu kiểm kê tại kho đã chọn',
      'Dòng 7: Không xác định được dòng cho mã SP-001; kiểm tra mã kho',
    ]);
    const legacyRows = parseStocktakeCsv('PRODUCT,SP-001,6,');
    assert.equal(matchStocktakeCsvRows(legacyRows, [lines[0]]).matches.get(0)?.counted_quantity, 6);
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
        'item_type,code,item_name,unit,book_quantity,counted_quantity,note,warehouse_code',
        `'=type,'+code,"'-name, ""demo""",'@unit,-12.5,-2,'\tnote,`,
        `PRODUCT,,,,0,,"'\rnote",`,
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

  it('parses semicolon CSV and Vi/En/space numbers, preserves explicit blank count, and rejects truncated rows without erasing counts', () => {
    const csv = [
      'item_type;code;counted_quantity;note',
      'PRODUCT;SP-001;1,5;Dem thap phan',
      'PRODUCT;SP-002;15.000;Nhom nghin cham',
      'PRODUCT;SP-003;15 000 000;Nhom nghin khoang trang',
      'PRODUCT;SP-004;;Chua dem tuong minh',
      'PRODUCT;SP-005;abc;Chu sai',
      'PRODUCT;SP-006',
    ].join('\n');

    const rows = parseStocktakeCsv(csv);
    assert.equal(rows.length, 6);
    assert.equal(rows[0].counted_quantity, 1.5);
    assert.equal(rows[0].error, undefined);
    assert.equal(rows[1].counted_quantity, 15000);
    assert.equal(rows[1].error, undefined);
    assert.equal(rows[2].counted_quantity, 15000000);
    assert.equal(rows[2].error, undefined);
    assert.equal(rows[3].counted_quantity, null);
    assert.equal(rows[3].error, undefined);
    assert.ok(rows[4].error, 'invalid text count must fail');
    assert.ok(rows[5].error, 'truncated row missing count column must fail');

    const lines = [
      { item_type: 'PRODUCT', item_code: 'SP-006', warehouse_code: 'KHO_A', counted_quantity: 9 },
    ];
    const { matches, errors } = matchStocktakeCsvRows([rows[5]], lines);
    assert.equal(matches.size, 0);
    assert.equal(errors.length, 1);
  });

  it('does not skip headerless first row whose code is SKU', () => {
    const rows = parseStocktakeCsv('SP,SKU,2,0\nSP,B,3,0');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].code, 'SKU');
    assert.equal(rows[0].counted_quantity, 2);
    assert.equal(rows[1].code, 'B');
  });
});

it('stocktake CSV accepts a dropped trailing note but not a dropped count', () => {
  const rows = parseStocktakeCsv('item_type,code,item_name,unit,book_quantity,counted_quantity,note\nPRODUCT,A,Hang,cai,5,4\nPRODUCT,B,Hang,cai,5');
  assert.deepEqual(rows.map((r) => [r.counted_quantity, Boolean(r.error)]), [[4, false], [null, true]]);
});

it('preserves leading-zero codes for Excel on export and re-imports both new and legacy CSVs', () => {
  const lines = [
    {
      item_type: 'PRODUCT',
      item_code: '00123',
      item_name: 'Hàng mã số',
      unit: 'cái',
      book_quantity: 10,
      counted_quantity: 8,
      note: 'Kiểm đủ',
      warehouse_code: '001',
    },
    {
      item_type: 'MATERIAL',
      item_code: '00045',
      item_name: 'NPL mã số',
      unit: 'kg',
      book_quantity: 5,
      counted_quantity: null,
      note: '',
      warehouse_code: 'KHO_A',
    },
  ];

  const csv = buildStocktakeCsvSheet(lines);
  assert.ok(csv.includes('"=""00123"""'));
  assert.ok(csv.includes('"=""001"""'));
  assert.ok(csv.includes('"=""00045"""'));

  const reparsed = parseStocktakeCsv(csv);
  assert.equal(reparsed[0].code, '00123');
  assert.equal(reparsed[0].warehouse_code, '001');
  assert.equal(reparsed[0].counted_quantity, 8);
  assert.equal(reparsed[1].code, '00045');

  const roundTrip = matchStocktakeCsvRows(reparsed, lines);
  assert.deepEqual(roundTrip.errors, []);
  assert.equal(roundTrip.matches.get(0)?.counted_quantity, 8);

  // Legacy 4-col and 8-col CSVs without ="..." and Excel-saved plain text still work
  const legacyCsv = [
    'item_type,code,counted_quantity,note',
    'PRODUCT,00123,7,File cũ',
    'MATERIAL,"=""00045""",3,Dòng giữ công thức',
  ].join('\n');
  const legacyParsed = parseStocktakeCsv(legacyCsv);
  assert.deepEqual(legacyParsed.map((r) => [r.code, r.counted_quantity, r.error]), [
    ['00123', 7, undefined],
    ['00045', 3, undefined],
  ]);
  const legacyMatched = matchStocktakeCsvRows(legacyParsed, lines);
  assert.deepEqual(legacyMatched.errors, []);
  assert.equal(legacyMatched.matches.get(0)?.counted_quantity, 7);
  assert.equal(legacyMatched.matches.get(1)?.counted_quantity, 3);
});
