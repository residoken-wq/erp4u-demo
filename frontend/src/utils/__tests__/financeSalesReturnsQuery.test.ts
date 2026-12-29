import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFinanceSalesReturnsUrl, parseFinanceSalesReturns } from '../financeSalesReturnsQuery.ts';

test('url always has limit_mode=1, optional status and encoded search', () => {
  assert.equal(buildFinanceSalesReturnsUrl('ALL', ''), '/finance/sales-returns?limit_mode=1');
  assert.equal(buildFinanceSalesReturnsUrl('RECEIVED', ' a b&c '), '/finance/sales-returns?limit_mode=1&status=RECEIVED&search=a%20b%26c');
});

test('parse accepts capped object, legacy array and reports truncation', () => {
  const capped = parseFinanceSalesReturns({ items: [{ id: 1 }], total: 900, limit: 500, truncated: true });
  assert.equal(capped.rows.length, 1);
  assert.deepEqual(capped.capInfo, { shown: 1, total: 900 });
  assert.equal(parseFinanceSalesReturns({ items: [], total: 0, truncated: false }).capInfo, null);
  const legacy = parseFinanceSalesReturns([{ id: 1 }, { id: 2 }]);
  assert.equal(legacy.rows.length, 2);
  assert.equal(legacy.capInfo, null);
  assert.deepEqual(parseFinanceSalesReturns(null).rows, []);
});
