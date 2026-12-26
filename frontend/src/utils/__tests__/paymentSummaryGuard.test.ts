import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  fetchOrderPaymentSummaryGuarded,
  isActiveOrderRequest,
  normalizePaymentSummary,
} from '../paymentSummaryGuard.ts';
import type { OrderPaymentSummaryApi } from '../salesPayStockHelpers.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('paymentSummaryGuard', () => {
  it('ignores stale response and late failure when orderCode switches mid-flight', async () => {
    const requestRef = { current: 0 };
    const activeCodeRef: { current: string | undefined } = { current: 'SO-001' };
    let summary: OrderPaymentSummaryApi | null = { total_amount: 999 };

    const slowOrder1 = deferred<{ data: OrderPaymentSummaryApi }>();
    const fastOrder2 = deferred<{ data: OrderPaymentSummaryApi }>();
    const failedOrder1 = deferred<{ data: OrderPaymentSummaryApi }>();

    const p1 = fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-001',
      requestRef,
      activeCodeRef,
      fetcher: () => slowOrder1.promise,
      onUpdate: (next) => { summary = next; },
    });

    const p1Fail = fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-001',
      requestRef,
      activeCodeRef,
      fetcher: () => failedOrder1.promise,
      onUpdate: (next) => { summary = next; },
    });

    // Simulate switching orderCode: reset summary immediately and invalidate old active code
    summary = null;
    activeCodeRef.current = undefined;
    requestRef.current += 1;

    activeCodeRef.current = 'SO-002';
    const p2 = fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-002',
      requestRef,
      activeCodeRef,
      fetcher: () => fastOrder2.promise,
      onUpdate: (next) => { summary = next; },
    });

    fastOrder2.resolve({ data: { total_amount: 200_000, paid_amount: 50_000, remaining_amount: 150_000 } });
    await p2;
    assert.deepEqual(summary, { total_amount: 200_000, paid_amount: 50_000, remaining_amount: 150_000 });

    // Late resolution and late rejection from SO-001 must not overwrite SO-002 summary
    slowOrder1.resolve({ data: { total_amount: 100_000, paid_amount: 100_000, remaining_amount: 0 } });
    failedOrder1.reject(new Error('network timeout'));
    await Promise.all([p1, p1Fail]);

    assert.deepEqual(summary, { total_amount: 200_000, paid_amount: 50_000, remaining_amount: 150_000 });
  });

  it('ignores superseded same-order request and post-unmount settlement', async () => {
    const requestRef = { current: 0 };
    const activeCodeRef: { current: string | undefined } = { current: 'SO-010' };
    const state: { summary: OrderPaymentSummaryApi | null } = { summary: null };

    const first = deferred<{ data: OrderPaymentSummaryApi }>();
    const second = deferred<{ data: OrderPaymentSummaryApi }>();

    const p1 = fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-010',
      requestRef,
      activeCodeRef,
      fetcher: () => first.promise,
      onUpdate: (next) => { state.summary = next; },
    });

    const p2 = fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-010',
      requestRef,
      activeCodeRef,
      fetcher: () => second.promise,
      onUpdate: (next) => { state.summary = next; },
    });

    second.resolve({ data: { total_amount: 500_000, paid_amount: 250_000, remaining_amount: 250_000 } });
    await p2;
    assert.equal(state.summary?.paid_amount, 250_000);

    first.resolve({ data: { total_amount: 500_000, paid_amount: 0, remaining_amount: 500_000 } });
    await p1;
    assert.equal(state.summary?.paid_amount, 250_000);

    // Unmount while third request is in-flight
    const third = deferred<{ data: OrderPaymentSummaryApi }>();
    const p3 = fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-010',
      requestRef,
      activeCodeRef,
      fetcher: () => third.promise,
      onUpdate: (next) => { state.summary = next; },
    });

    activeCodeRef.current = undefined;
    requestRef.current += 1;
    third.reject(new Error('aborted'));
    await p3;

    assert.equal(state.summary?.paid_amount, 250_000);
    assert.equal(isActiveOrderRequest(requestRef, activeCodeRef, requestRef.current, 'SO-010'), false);
  });

  it('skips fetching when orderCode is missing or inactive and normalizes non-object payloads', async () => {
    const requestRef = { current: 0 };
    const activeCodeRef: { current: string | undefined } = { current: undefined };
    let called = 0;
    let summary: OrderPaymentSummaryApi | null = { total_amount: 100 };

    await fetchOrderPaymentSummaryGuarded({
      orderCode: '',
      requestRef,
      activeCodeRef,
      fetcher: async () => {
        called += 1;
        return { data: {} };
      },
      onUpdate: (next) => { summary = next; },
    });
    assert.equal(called, 0);

    activeCodeRef.current = 'SO-020';
    await fetchOrderPaymentSummaryGuarded({
      orderCode: 'SO-020',
      requestRef,
      activeCodeRef,
      fetcher: async () => ({ data: ['unexpected-array'] }),
      onUpdate: (next) => { summary = next; },
    });
    assert.equal(summary, null);
    assert.equal(normalizePaymentSummary(null), null);
    assert.equal(normalizePaymentSummary('bad'), null);
    assert.deepEqual(normalizePaymentSummary({ paid_amount: 10 }), { paid_amount: 10 });
  });
});
