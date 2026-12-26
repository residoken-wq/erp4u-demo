import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createEmptyScopedCreditSummary,
  EMPTY_CREDIT_SUMMARY,
  fetchCreditSummaryGuarded,
  isActiveAttachmentRequest,
  isActiveCreditRequest,
  isActiveHistoryOrder,
  normalizeCreditSummary,
  revertTransactionAttachments,
  selectActiveCreditSummary,
  type CreditScope,
  type ScopedCreditSummary,
} from '../paymentCreditGuard.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('paymentCreditGuard - credit summary', () => {
  it('ignores stale success and late failure when customerId or orderCode switches mid-flight', async () => {
    const requestRef = { current: 0 };
    const activeScopeRef: { current: CreditScope | undefined } = {
      current: { customerId: 10, orderCode: 'SO-001' },
    };
    let state: ScopedCreditSummary = {
      customerId: 10,
      orderCode: 'SO-001',
      credit_balance: 500_000,
      order_offsets: [{ transaction_id: 1, is_reversed: false }],
    };

    const slowA = deferred<{ data: unknown }>();
    const failA = deferred<{ data: unknown }>();
    const fastB = deferred<{ data: unknown }>();

    const pA = fetchCreditSummaryGuarded({
      customerId: 10,
      orderCode: 'SO-001',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: () => slowA.promise,
      onUpdate: (next) => { state = next; },
    });

    const pAFail = fetchCreditSummaryGuarded({
      customerId: 10,
      orderCode: 'SO-001',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: () => failA.promise,
      onUpdate: (next) => { state = next; },
    });

    // Switch to order B / customer 20: immediate reset and invalidate old scope
    state = createEmptyScopedCreditSummary(20, 'SO-002');
    activeScopeRef.current = { customerId: 20, orderCode: 'SO-002' };
    requestRef.current += 1;

    const pB = fetchCreditSummaryGuarded({
      customerId: 20,
      orderCode: 'SO-002',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: () => fastB.promise,
      onUpdate: (next) => { state = next; },
    });

    fastB.resolve({
      data: {
        credit_balance: 120_000,
        order_offsets: [{ transaction_id: 22, is_reversed: true }],
      },
    });
    await pB;

    // Late resolution and late error from SO-001 must not overwrite SO-002
    slowA.resolve({
      data: {
        credit_balance: 999_000,
        order_offsets: [{ transaction_id: 1, is_reversed: false }],
      },
    });
    failA.reject(new Error('network error'));
    await Promise.all([pA, pAFail]);

    assert.deepEqual(selectActiveCreditSummary(state, 20, 'SO-002'), {
      credit_balance: 120_000,
      order_offsets: [{ transaction_id: 22, is_reversed: true }],
    });
    // Render-time selector immediately hides old state if customerId or orderCode differs
    assert.deepEqual(selectActiveCreditSummary(state, 20, 'SO-003'), EMPTY_CREDIT_SUMMARY);
    assert.deepEqual(selectActiveCreditSummary(state, 99, 'SO-002'), EMPTY_CREDIT_SUMMARY);
  });

  it('ignores superseded same-scope requests and post-unmount settlement', async () => {
    const requestRef = { current: 0 };
    const activeScopeRef: { current: CreditScope | undefined } = {
      current: { customerId: 5, orderCode: 'SO-050' },
    };
    let state: ScopedCreditSummary = createEmptyScopedCreditSummary(5, 'SO-050');

    const first = deferred<{ data: unknown }>();
    const second = deferred<{ data: unknown }>();

    const p1 = fetchCreditSummaryGuarded({
      customerId: 5,
      orderCode: 'SO-050',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: () => first.promise,
      onUpdate: (next) => { state = next; },
    });

    const p2 = fetchCreditSummaryGuarded({
      customerId: 5,
      orderCode: 'SO-050',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: () => second.promise,
      onUpdate: (next) => { state = next; },
    });

    second.resolve({ data: { credit_balance: 300_000, order_offsets: [] } });
    await p2;
    assert.equal(state.credit_balance, 300_000);

    first.resolve({ data: { credit_balance: 10_000, order_offsets: [{ transaction_id: 9 }] } });
    await p1;
    assert.equal(state.credit_balance, 300_000);

    // Unmount while third request is in-flight and rejects
    const third = deferred<{ data: unknown }>();
    const p3 = fetchCreditSummaryGuarded({
      customerId: 5,
      orderCode: 'SO-050',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: () => third.promise,
      onUpdate: (next) => { state = next; },
    });

    activeScopeRef.current = undefined;
    requestRef.current += 1;
    third.reject(new Error('unmounted'));
    await p3;

    assert.equal(state.credit_balance, 300_000);
    assert.equal(isActiveCreditRequest(requestRef, activeScopeRef, requestRef.current, 5, 'SO-050'), false);
  });

  it('resets without fetching when permission or scope is missing and normalizes invalid payloads', async () => {
    const requestRef = { current: 0 };
    const activeScopeRef: { current: CreditScope | undefined } = { current: undefined };
    let called = 0;
    let state: ScopedCreditSummary = {
      customerId: 1,
      orderCode: 'SO-1',
      credit_balance: 50_000,
      order_offsets: [{ transaction_id: 1 }],
    };

    await fetchCreditSummaryGuarded({
      customerId: undefined,
      orderCode: 'SO-1',
      canView: true,
      requestRef,
      activeScopeRef,
      fetcher: async () => {
        called += 1;
        return { data: {} };
      },
      onUpdate: (next) => { state = next; },
    });
    assert.equal(called, 0);
    assert.deepEqual(selectActiveCreditSummary(state, 1, 'SO-1'), EMPTY_CREDIT_SUMMARY);

    assert.deepEqual(normalizeCreditSummary({ credit_balance: 'bad', order_offsets: 'nope' }, 2, 'SO-2'), {
      customerId: 2,
      orderCode: 'SO-2',
      credit_balance: 0,
      order_offsets: [],
    });
  });
});

describe('paymentCreditGuard - attachment rollback & history scope', () => {
  it('blocks attachment rollback after order switch, A->B->A reopen, or newer edit on same transaction', () => {
    const activeOrderRef: { current: string | undefined } = { current: 'SO-A' };
    const sessionRef = { current: 1 };
    const txSeqMapRef = { current: new Map<number, number>([[101, 1]]) };

    assert.equal(isActiveHistoryOrder(activeOrderRef, 'SO-A'), true);
    assert.equal(isActiveAttachmentRequest({
      orderCode: 'SO-A',
      sessionId: 1,
      txSeq: 1,
      transactionId: 101,
      activeOrderRef,
      sessionRef,
      txSeqMapRef,
    }), true);

    // Newer edit on tx 101 supersedes seq 1
    txSeqMapRef.current.set(101, 2);
    assert.equal(isActiveAttachmentRequest({
      orderCode: 'SO-A',
      sessionId: 1,
      txSeq: 1,
      transactionId: 101,
      activeOrderRef,
      sessionRef,
      txSeqMapRef,
    }), false);

    // Order switch to SO-B blocks both history setter and attachment rollback for SO-A
    activeOrderRef.current = 'SO-B';
    sessionRef.current = 2;
    txSeqMapRef.current.clear();
    assert.equal(isActiveHistoryOrder(activeOrderRef, 'SO-A'), false);
    assert.equal(isActiveAttachmentRequest({
      orderCode: 'SO-A',
      sessionId: 1,
      txSeq: 2,
      transactionId: 101,
      activeOrderRef,
      sessionRef,
      txSeqMapRef,
    }), false);

    // Reopening SO-A has new sessionId=3, so sessionId=1 remains blocked
    activeOrderRef.current = 'SO-A';
    sessionRef.current = 3;
    txSeqMapRef.current.set(101, 1);
    assert.equal(isActiveAttachmentRequest({
      orderCode: 'SO-A',
      sessionId: 1,
      txSeq: 1,
      transactionId: 101,
      activeOrderRef,
      sessionRef,
      txSeqMapRef,
    }), false);
  });

  it('reverts only the failed transaction attachments without touching sibling transactions', () => {
    const history = [
      { id: 101, attachments: ['new-a.png'] },
      { id: 102, attachments: ['keep-b.png'] },
    ];
    const reverted = revertTransactionAttachments(history, 101, ['old-a.png']);
    assert.deepEqual(reverted, [
      { id: 101, attachments: ['old-a.png'] },
      { id: 102, attachments: ['keep-b.png'] },
    ]);
  });
});
