import { reconcileDeliveryStock, DeliveryDemand, ExportHistory } from './delivery-stock';

const line: DeliveryDemand = {
  delivery_id: 1, delivery_code: 'DO-DEMO-01', order_code: 'SO-DEMO-01',
  status: 'SHIPPED', source_hint: 'UNKNOWN', delivery_date: '2026-01-01',
  item_id: 42, sku: 'COMPONENT-01', quantity: '1.25', cost_price: '10.50',
};

const entry: ExportHistory = {
  reference_code: line.delivery_code, type: 'EXPORT', item_type: 'PRODUCT',
  item_id: 42, quantity: '0.40',
};

test('sums overlapping component and direct demand and matches only the right export entries', () => {
  const { rows, summary } = reconcileDeliveryStock(
    [line, { ...line, quantity: '0.80' }, { ...line, status: 'PENDING_EXPORT' }],
    [
      entry, { ...entry, quantity: '0.60' },
      { ...entry, item_id: 99 }, { ...entry, reference_code: 'DO-DEMO-02' },
      { ...entry, type: 'IMPORT' }, { ...entry, item_type: 'MATERIAL' },
    ],
  );
  expect(rows.length).toBe(1);
  expect(rows[0].expected_quantity).toBe(2.05);
  expect(rows[0].exported_quantity).toBe(1);
  expect(rows[0].missing_quantity).toBe(1.05);
  expect(summary).toEqual({
    delivery_count: 1, sku_count: 1, estimated_missing_cost: 11.03, unknown_cost_rows: 0,
    by_sku: [{ sku: 'COMPONENT-01', missing_quantity: 1.05 }],
  });
});

test('reports zero and partial exports without offsetting shortages with over-exports', () => {
  const { rows, summary } = reconcileDeliveryStock([
    line,
    { ...line, delivery_id: 2, delivery_code: 'DO-DEMO-02', status: 'DELIVERING' },
    { ...line, delivery_id: 3, delivery_code: 'DO-DEMO-03', status: 'DELIVERED' },
    { ...line, delivery_id: 4, delivery_code: 'DO-DEMO-04', status: 'COMPLETED' },
  ], [
    { ...entry, quantity: 5 },
    { ...entry, reference_code: 'DO-DEMO-02', quantity: line.quantity },
    { ...entry, reference_code: 'DO-DEMO-03', quantity: 1 },
  ]);
  expect(rows.map((row) => [row.delivery_id, row.exported_quantity, row.missing_quantity])).toEqual([[3, 1, 0.25], [4, 0, 1.25]]);
  expect(summary.delivery_count).toBe(2);
  expect(summary.by_sku).toEqual([{ sku: line.sku, missing_quantity: 1.5 }]);
});

test('preserves unresolved lines and unknown products without inventing cost', () => {
  const { rows, summary } = reconcileDeliveryStock([
    { ...line, item_id: null, sku: null, quantity: null, cost_price: null },
    { ...line, item_id: null, sku: 'MISSING-SKU', quantity: 3, cost_price: null },
  ], []);
  expect(rows.map((row) => [row.issue, row.missing_quantity, row.estimated_missing_cost])).toEqual([
    ['UNRESOLVED_LINE', null, null], ['UNKNOWN_PRODUCT', 3, null],
  ]);
  expect(summary.delivery_count).toBe(1);
  expect(summary.unknown_cost_rows).toBe(2);
});

