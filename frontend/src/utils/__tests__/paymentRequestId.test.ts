import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIENT_REQUEST_ID_RE,
  createPaymentRequestId,
  requestIdAfterSubmitError,
  resolveStableRequestId,
  resolveVoucherAttempt,
} from '../paymentRequestId.ts';

test('createPaymentRequestId generates valid keys matching backend regex', () => {
  const id1 = createPaymentRequestId('so-pay-123');
  const id2 = createPaymentRequestId('so-pay-123');

  assert.match(id1, CLIENT_REQUEST_ID_RE);
  assert.match(id2, CLIENT_REQUEST_ID_RE);
  assert.notEqual(id1, id2);
  assert.ok(id1.length <= 64);
});

test('createPaymentRequestId sanitizes unsafe characters and caps length at 64', () => {
  const id = createPaymentRequestId('very long prefix with spaces @#$! ' + 'x'.repeat(80));
  assert.match(id, CLIENT_REQUEST_ID_RE);
  assert.ok(id.length <= 64);
});

test('resolveStableRequestId keeps existing valid ID across retries and rotates when cleared', () => {
  const initial = createPaymentRequestId('po-pay-10');
  const onRetry = resolveStableRequestId(initial, 'po-pay-10');
  assert.equal(onRetry, initial);

  const afterSuccessReset = resolveStableRequestId('', 'po-pay-10');
  assert.match(afterSuccessReset, CLIENT_REQUEST_ID_RE);
  assert.notEqual(afterSuccessReset, initial);
});

test('voucher retries reuse the ID only for the same content and form', () => {
  const payload = { amount: 50, allocations: [{ amount: 50, poCode: 'PO-1' }] };
  const first = resolveVoucherAttempt(null, payload);
  const retry = resolveVoucherAttempt(first, { allocations: [{ poCode: 'PO-1', amount: 50 }], amount: 50 });
  assert.equal(retry.id, first.id);
  assert.notEqual(resolveVoucherAttempt(first, { ...payload, amount: 60 }).id, first.id);
  assert.notEqual(resolveVoucherAttempt(null, payload).id, first.id);
});

test('inventory prefixes (inv-adj, inv-xfer) reuse the shared request-id util', () => {
  const adj = createPaymentRequestId('inv-adj');
  assert.match(adj, CLIENT_REQUEST_ID_RE);
  const xfer = createPaymentRequestId('inv-xfer');
  assert.equal(resolveStableRequestId(xfer, 'inv-xfer'), xfer);
});

test('requestIdAfterSubmitError issues a new id only on 409 conflict', () => {
  const current = createPaymentRequestId('pxk-7');
  assert.equal(requestIdAfterSubmitError(current, { response: { status: 500 } }, 'pxk-7'), current);
  assert.equal(requestIdAfterSubmitError(current, new Error('network'), 'pxk-7'), current);
  const next = requestIdAfterSubmitError(current, { response: { status: 409 } }, 'pxk-7');
  assert.ok(next && next !== current);
  assert.match(next as string, CLIENT_REQUEST_ID_RE);
  assert.ok((next as string).startsWith('pxk-7-'));
});
