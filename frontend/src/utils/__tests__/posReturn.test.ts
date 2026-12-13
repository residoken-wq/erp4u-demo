import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getPosReturnAttempt, posReceiptQr, posReturnDraftKey, readPosReturnDraft,
  reconcilePosReturnSelection, writePosReturnDraft,
} from '../posReturn.ts';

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

test('draft restores the selection and pending request only for the same user and shift', () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
  const key = posReturnDraftKey(1, 3)!;
  const draft = {
    receipt: posReceiptQr('SO-DEMO-01'), quantities: { 5: 1 }, request_key: 'demo-request',
  };
  assert.equal(draft.receipt, 'ERP4U:POS:V1:SO-DEMO-01');
  writePosReturnDraft(storage, key, draft, 1000);
  assert.deepEqual(readPosReturnDraft(storage, key, 1001), draft);
  assert.equal(readPosReturnDraft(storage, posReturnDraftKey(2, 3)!, 1001), undefined);
  assert.equal(readPosReturnDraft(storage, posReturnDraftKey(1, 4)!, 1001), undefined);
  assert.equal(writePosReturnDraft(storage, key, undefined, 1001, 'different-key'), false);
  assert.deepEqual(readPosReturnDraft(storage, key, 1001), draft);
  assert.equal(writePosReturnDraft(storage, key, undefined, 1001, draft.request_key), true);
  assert.equal(readPosReturnDraft(storage, key, 1001), undefined);
  writePosReturnDraft(storage, key, draft, 1000);
  assert.equal(readPosReturnDraft(storage, key, 1000 + 8 * 60 * 60 * 1000), undefined);
  assert.equal(entries.has(key), false);
});
