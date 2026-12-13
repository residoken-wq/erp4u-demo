import assert from 'node:assert/strict';
import test from 'node:test';
import { getPosReturnAttempt, reconcilePosReturnSelection } from '../posReturn.ts';

test('after a conflict, keeps available quantities and discards exhausted or missing lines', () => {
  const lines = [
    { order_item_id: 1, sku: 'DEMO-1', returnable_quantity: 4 },
    { order_item_id: 2, sku: 'DEMO-2', returnable_quantity: 1.25 },
    { order_item_id: 3, sku: 'DEMO-3', returnable_quantity: 0 },
  ];
  assert.deepEqual(reconcilePosReturnSelection(lines, { 1: 2, 2: 3, 3: 1, 4: 1 }), [
    { order_item_id: 1, quantity: 2 },
    { order_item_id: 2, quantity: 1.25 },
  ]);
});

test('retry keeps the request key and a changed shift or selection starts a new attempt', () => {
  const request = {
    order_id: 1, pos_shift_id: 3, reason: 'Demo', expected_refund_amount: 10000,
    items: [{ order_item_id: 5, quantity: 1 }, { order_item_id: 2, quantity: 1 }],
  };
  let issued = 0;
  const makeKey = () => `demo-${++issued}`;
  const initial = getPosReturnAttempt(request, null, makeKey);
  assert.equal(getPosReturnAttempt({ ...request, items: [...request.items].reverse() }, initial, makeKey), initial);
  assert.equal(getPosReturnAttempt({ ...request, pos_shift_id: 4 }, initial, makeKey).request_key, 'demo-2');
  assert.equal(getPosReturnAttempt({ ...request, items: request.items.slice(1) }, initial, makeKey).request_key, 'demo-3');
});
