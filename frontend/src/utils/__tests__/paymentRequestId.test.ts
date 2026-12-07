import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIENT_REQUEST_ID_RE,
  createPaymentRequestId,
  resolveStableRequestId,
} from '../paymentRequestId.ts';

test('createPaymentRequestId generates valid keys matching backend regex', () => {
  const id1 = createPaymentRequestId('inv-adj');
  const id2 = createPaymentRequestId('inv-adj');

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
  const initial = createPaymentRequestId('inv-xfer');
  const onRetry = resolveStableRequestId(initial, 'inv-xfer');
  assert.equal(onRetry, initial);

  const afterSuccessReset = resolveStableRequestId('', 'inv-xfer');
  assert.match(afterSuccessReset, CLIENT_REQUEST_ID_RE);
  assert.notEqual(afterSuccessReset, initial);
});
