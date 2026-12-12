import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClientVoucherTotals,
  parseOpeningStockCsv,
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
});
