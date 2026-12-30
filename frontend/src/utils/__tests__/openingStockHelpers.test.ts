import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpeningStockCsvTemplate,
  computeClientVoucherTotals,
  parseCsvNumber,
  parseOpeningStockCsv,
  resolveOpeningStockCsvItems,
} from '../openingStockHelpers.ts';

describe('openingStockHelpers', () => {
  it('parses CSV with header, quotes, and SP/NPL aliases', () => {
    const csv = [
      'item_type,code,quantity,unit_cost,note',
      'PRODUCT,SP-001,15,120000,"Tồn đầu kỳ, đợt 1"',
      'NPL,NPL-002,40.5,35000,Vải tồn kho',
    ].join('\n');

    const rows = parseOpeningStockCsv(csv);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      lineNumber: 2,
      item_type: 'PRODUCT',
      code: 'SP-001',
      quantity: 15,
      unit_cost: 120000,
      note: 'Tồn đầu kỳ, đợt 1',
      error: undefined,
    });
    assert.deepEqual(rows[1], {
      lineNumber: 3,
      item_type: 'MATERIAL',
      code: 'NPL-002',
      quantity: 40.5,
      unit_cost: 35000,
      note: 'Vải tồn kho',
      error: undefined,
    });
  });

  it('flags invalid item_type or negative quantities in CSV rows', () => {
    const csv = [
      'UNKNOWN,SP-001,10,1000',
      'PRODUCT,SP-002,-5,1000',
    ].join('\n');

    const rows = parseOpeningStockCsv(csv);
    assert.equal(rows.length, 2);
    assert.ok(rows[0].error);
    assert.ok(rows[1].error);
  });

  it('keeps the original CSV line number for errors after blank rows', () => {
    const csv = [
      'item_type,code,quantity,unit_cost',
      'PRODUCT,SP-001,10,1000',
      '',
      '   ',
      'PRODUCT,SP-002,-5,1000',
    ].join('\r\n');

    const rows = parseOpeningStockCsv(csv);
    assert.deepEqual(rows.map(({ lineNumber }) => lineNumber), [2, 5]);
    assert.equal(rows[1].error, 'Số lượng phải là số >= 0');
  });

  it('computes client reconciliation totals accurately', () => {
    const totals = computeClientVoucherTotals([
      { quantity: 10, unit_cost: 50000 },
      { quantity: 2.5, unit_cost: 10000 },
    ]);
    assert.deepEqual(totals, {
      totalLines: 2,
      totalQuantity: 12.5,
      totalValue: 525000,
    });
  });

  it('limits CSV data rows without counting the header or blank lines', () => {
    const csv = 'item_type,code,quantity,unit_cost\r\n\r\n'
      + 'PRODUCT,SP-001,10,1000\r\n'.repeat(5_000);
    assert.equal(parseOpeningStockCsv(csv).length, 5_000);
    assert.throws(() => parseOpeningStockCsv(csv + 'PRODUCT,SP-002,1,1000'), /5\.000 dòng dữ liệu/);
  });

  it('parses Vietnamese/English/space number formats and semicolon CSV, rejecting blank or invalid quantity/cost', () => {
    const semiCsv = [
      'item_type;code;quantity;unit_cost;note',
      'PRODUCT;SP-001;1,5;15.000;Thap phan phay',
      'PRODUCT;SP-002;15,000;15 000 000;Nhom nghin',
      'MATERIAL;NPL-001;"1.234,56";"1,234.56";Hon hop',
      'PRODUCT;SP-003;;100;Trong luong',
      'PRODUCT;SP-004;abc;100;Chu o luong',
      'PRODUCT;SP-005;10;abc;Chu o don gia',
    ].join('\n');

    const rows = parseOpeningStockCsv(semiCsv);
    assert.equal(rows.length, 6);
    assert.equal(rows[0].error, undefined);
    assert.equal(rows[0].quantity, 1.5);
    assert.equal(rows[0].unit_cost, 15000);
    assert.equal(rows[1].error, undefined);
    assert.equal(rows[1].quantity, 15000);
    assert.equal(rows[1].unit_cost, 15000000);
    assert.equal(rows[2].error, undefined);
    assert.equal(rows[2].quantity, 1234.56);
    assert.equal(rows[2].unit_cost, 1234.56);
    assert.ok(rows[3].error, 'blank quantity must be flagged as an error');
    assert.ok(rows[4].error, 'non-numeric quantity must be flagged as an error');
    assert.ok(rows[5].error, 'non-numeric unit_cost must be flagged as an error');
  });

  it('does not treat a valid headerless row with code SKU as header and flags column count mismatches', () => {
    const headerless = [
      'SP,SKU,2,0',
      'SP,B,3,0',
    ].join('\n');
    const headerlessRows = parseOpeningStockCsv(headerless);
    assert.equal(headerlessRows.length, 2);
    assert.equal(headerlessRows[0].code, 'SKU');
    assert.equal(headerlessRows[0].quantity, 2);
    assert.equal(headerlessRows[1].code, 'B');

    const mismatched = [
      'item_type,code,quantity,unit_cost,note',
      'PRODUCT,A,2,10,120000,extra_col',
      'PRODUCT,B',
    ].join('\n');
    const mismatchedRows = parseOpeningStockCsv(mismatched);
    assert.equal(mismatchedRows.length, 2);
    assert.ok(mismatchedRows[0].error, 'extra column row must fail');
    assert.ok(mismatchedRows[1].error, 'missing column row must fail');
  });

  it('escapes delimiters and quotes in generated CSV template and round-trips safely', () => {
    const csv = buildOpeningStockCsvTemplate('A,2', 'NPL"1;2');
    const rows = parseOpeningStockCsv(csv);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].error, undefined);
    assert.equal(rows[0].code, 'A,2');
    assert.equal(rows[0].quantity, 10);
    assert.equal(rows[0].unit_cost, 120000);
    assert.equal(rows[1].error, undefined);
    assert.equal(rows[1].code, 'NPL"1;2');
    assert.equal(rows[1].quantity, 50);
  });

  it('validates parseCsvNumber edge cases including leading-zero decimals and invalid groups', () => {
    assert.deepEqual(parseCsvNumber('0,125'), { ok: true, value: 0.125 });
    assert.deepEqual(parseCsvNumber('0.125'), { ok: true, value: 0.125 });
    assert.deepEqual(parseCsvNumber('-15.000'), { ok: true, value: -15000 });
    assert.deepEqual(parseCsvNumber('1.234,56'), { ok: true, value: 1234.56 });
    assert.deepEqual(parseCsvNumber('1,234.56'), { ok: true, value: 1234.56 });
    assert.deepEqual(parseCsvNumber('15 000 000'), { ok: true, value: 15000000 });
    assert.equal(parseCsvNumber('').ok, false);
    assert.equal(parseCsvNumber('1.234.56').ok, false);
    assert.equal(parseCsvNumber('15 00 00').ok, false);
    assert.equal(parseCsvNumber('.5').ok, false);
  });

  it('batches lookup queries for codes outside the initial 5000 list and matches exact codes', async () => {
    const csv = [
      'item_type,code,quantity,unit_cost,note',
      'PRODUCT,SP-0001,2,10000,Da co san',
      'PRODUCT,SP-5001,5,20000,Ngoai 5000 dong 1',
      'PRODUCT,SP-5001,3,20000,Trung ma',
      'MATERIAL,NPL-5002,8,5000,NPL ngoai danh sach',
      'PRODUCT,SP-MISSING,4,1000,Khong ton tai',
    ].join('\n');
    const rows = parseOpeningStockCsv(csv);
    const lookupCalls: Array<{ itemType: string; query: string }> = [];

    const result = await resolveOpeningStockCsvItems({
      rows,
      products: [{ id: 1, sku: 'SP-0001', name: 'SP 1', unit: 'cái' }],
      materials: [],
      lookupByQuery: async (itemType, query) => {
        lookupCalls.push({ itemType, query });
        if (itemType === 'PRODUCT' && query === 'SP-5001') {
          // Return prefix-colliding SKU first to ensure exact code matching
          return [
            { id: 5010, sku: 'SP-50010', name: 'SP 50010', unit: 'cái' },
            { id: 5001, sku: 'SP-5001', name: 'SP 5001', unit: 'cái' },
          ];
        }
        if (itemType === 'MATERIAL' && query === 'NPL-5002') {
          return [{ id: 6002, code: 'NPL-5002', name: 'NPL 5002', unit: 'kg' }];
        }
        return [];
      },
    });

    // Deduplicated: SP-5001 queried only once despite appearing twice; SP-0001 not queried
    assert.deepEqual(lookupCalls, [
      { itemType: 'PRODUCT', query: 'SP-5001' },
      { itemType: 'MATERIAL', query: 'NPL-5002' },
      { itemType: 'PRODUCT', query: 'SP-MISSING' },
    ]);
    assert.equal(result.imported.length, 4);
    assert.equal(result.imported[1].item_id, 5001);
    assert.equal(result.imported[3].item_id, 6002);
    assert.equal(result.discoveredProducts.some((p) => p.id === 5001), true);
    assert.equal(result.discoveredMaterials.some((m) => m.id === 6002), true);
    assert.deepEqual(result.errors, [
      'Dòng 6: Không tìm thấy SKU "SP-MISSING"',
    ]);
  });
});

test('opening CSV accepts trailing cells dropped by Excel but rejects extra values', () => {
  const rows = parseOpeningStockCsv('item_type,code,quantity,unit_cost,note\nSP,A,2,1000\nNPL,B,3\nSP,C,1,5,1000,x,y\nSP,D,4,1000,,,');
  assert.deepEqual(rows.map((r) => [r.quantity, r.unit_cost, Boolean(r.error)]), [
    [2, 1000, false], [3, 0, false], [0, 0, true], [4, 1000, false],
  ]);
});
