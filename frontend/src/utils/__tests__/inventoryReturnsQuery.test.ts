import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInventoryReturnsUrl, filterInventoryReturns } from '../inventoryReturnsQuery.ts';

test('url has statuses and optional encoded search', () => {
  assert.equal(buildInventoryReturnsUrl(), '/inventory/sales-returns?limit_mode=1&statuses=APPROVED,RECEIVED,COMPLETED');
  assert.ok(buildInventoryReturnsUrl(' a b&c ').endsWith('&search=a%20b%26c'));
});

test('client filter by status and text; skips text when server searched', () => {
  const rows = [
    { status: 'APPROVED', return_code: 'TH1', customer_name: 'Khách hàng Demo 01' },
    { status: 'RECEIVED', return_code: 'TH2' },
    { status: 'DRAFT', return_code: 'TH3' },
  ];
  assert.equal(filterInventoryReturns(rows, 'ALL', '', false).length, 2);
  assert.equal(filterInventoryReturns(rows, 'ALL', 'demo', false).length, 1);
  assert.equal(filterInventoryReturns(rows, 'ALL', 'zzz', true).length, 2);
  assert.equal(filterInventoryReturns(rows, 'RECEIVED', '', false).length, 1);
});
