import test from 'node:test';
import assert from 'node:assert/strict';
import { diffQuoteRevisions } from '../quoteRevisionDiff.ts';

const rev = (items: any[], extra: any = {}, meta: any = {}) => ({
  version_number: 1, created_at: '2026-01-05T08:30:00', created_by: 'Nhân viên Demo 01',
  data_snapshot: { items, terms_content: 'Giao 15 ngày', total_amount: 1000, ...extra }, ...meta,
});

test('không đổi ⇒ hasChanges=false', () => {
  const a = rev([{ sku: 'A', quantity: 1, unit_price: 100 }]);
  const d = diffQuoteRevisions(a, rev([{ sku: 'A', quantity: 1, unit_price: 100 }]));
  assert.equal(d.hasChanges, false);
  assert.equal(d.items.length, 0);
});

test('thêm/bớt sản phẩm', () => {
  const d = diffQuoteRevisions(rev([{ sku: 'A', quantity: 1, unit_price: 100 }]), rev([{ sku: 'B', quantity: 2, unit_price: 50 }]));
  assert.deepEqual(d.items.map(i => [i.kind, i.sku]), [['removed', 'A'], ['added', 'B']]);
});

test('đổi SL và đổi giá', () => {
  const a = rev([{ sku: 'A', quantity: 1, unit_price: 100 }, { sku: 'B', quantity: 1, unit_price: 100 }, { sku: 'C', quantity: 1, unit_price: 100 }]);
  const b = rev([{ sku: 'A', quantity: 3, unit_price: 100 }, { sku: 'B', quantity: 1, unit_price: 90 }, { sku: 'C', quantity: 2, unit_price: 80 }]);
  assert.deepEqual(diffQuoteRevisions(a, b).items.map(i => i.kind), ['qty', 'price', 'qty_price']);
});

test('điều khoản, tổng tiền, người, ngày', () => {
  const a = rev([]);
  const b = rev([], { terms_content: 'Giao 30 ngày', total_amount: 2000 }, { created_by: 'Nhân viên Demo 02', created_at: '2026-01-06T09:05:00' });
  const d = diffQuoteRevisions(a, b);
  assert.equal(d.termsChanged, true);
  assert.equal(d.total.changed, true);
  assert.equal(d.creator.changed, true);
  assert.equal(d.date.after, '06/01/2026 09:05');
});

test('trùng SKU: đổi giá ở dòng sau vẫn được phát hiện', () => {
  const a = rev([{ sku: 'A', quantity: 1, unit_price: 100 }, { sku: 'A', quantity: 1, unit_price: 200 }]);
  const b = rev([{ sku: 'A', quantity: 1, unit_price: 100 }, { sku: 'A', quantity: 1, unit_price: 250 }]);
  const d = diffQuoteRevisions(a, b);
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].kind, 'price');
  assert.equal(d.items[0].sku, 'A');
  assert.equal(d.items[0].priceBefore, 200);
  assert.equal(d.items[0].priceAfter, 250);
});
