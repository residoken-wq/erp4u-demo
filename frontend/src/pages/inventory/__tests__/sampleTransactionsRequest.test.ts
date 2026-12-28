import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSampleTransactionsPayload,
  runLatestSampleTransactionsRequest,
} from '../sampleTransactionsRequest.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('normalizeSampleTransactionsPayload', () => {
  it('handles array and object payloads', () => {
    assert.deepEqual(normalizeSampleTransactionsPayload([{ id: 1 }]), {
      rows: [{ id: 1 }],
      truncated: false,
    });
    assert.deepEqual(
      normalizeSampleTransactionsPayload({ items: [{ id: 2 }], truncated: true }),
      { rows: [{ id: 2 }], truncated: true },
    );
    assert.deepEqual(
      normalizeSampleTransactionsPayload({ transactions: [{ id: 3 }] }),
      { rows: [{ id: 3 }], truncated: false },
    );
  });
});

describe('runLatestSampleTransactionsRequest', () => {
  it('ignores stale response arriving after newer request', async () => {
    const seqRef = { current: 0 };
    const req1 = deferred<any>();
    const req2 = deferred<any>();

    let loading = false;
    let transactions: any[] = [{ id: 99 }];
    let truncated = true;
    const errors: unknown[] = [];

    const handlers = {
      setLoading: (v: boolean) => {
        loading = v;
      },
      setTransactions: (rows: any[]) => {
        transactions = rows;
      },
      setTransactionsTruncated: (v: boolean) => {
        truncated = v;
      },
      onError: (err: unknown) => {
        errors.push(err);
      },
    };

    const p1 = runLatestSampleTransactionsRequest(seqRef, () => req1.promise, handlers);
    assert.equal(loading, true);

    const p2 = runLatestSampleTransactionsRequest(seqRef, () => req2.promise, handlers);
    assert.equal(loading, true);

    // Newer request finishes first
    req2.resolve({ items: [{ id: 2 }], truncated: false });
    await p2;
    assert.deepEqual(transactions, [{ id: 2 }]);
    assert.equal(truncated, false);
    assert.equal(loading, false);

    // Older request finishes later — must be ignored
    req1.resolve({ items: [{ id: 1 }], truncated: true });
    await p1;
    assert.deepEqual(transactions, [{ id: 2 }]);
    assert.equal(truncated, false);
    assert.equal(loading, false);
    assert.equal(errors.length, 0);
  });

  it('does not turn off loading early when stale request finishes while newer is pending', async () => {
    const seqRef = { current: 0 };
    const req1 = deferred<any>();
    const req2 = deferred<any>();

    let loading = false;
    let transactions: any[] = [];
    let truncated = false;

    const handlers = {
      setLoading: (v: boolean) => {
        loading = v;
      },
      setTransactions: (rows: any[]) => {
        transactions = rows;
      },
      setTransactionsTruncated: (v: boolean) => {
        truncated = v;
      },
      onError: () => {},
    };

    const p1 = runLatestSampleTransactionsRequest(seqRef, () => req1.promise, handlers);
    const p2 = runLatestSampleTransactionsRequest(seqRef, () => req2.promise, handlers);

    req1.resolve({ items: [{ id: 1 }], truncated: true });
    await p1;
    assert.equal(loading, true);
    assert.deepEqual(transactions, []);
    assert.equal(truncated, false);

    req2.resolve({ items: [{ id: 2 }], truncated: false });
    await p2;
    assert.equal(loading, false);
    assert.deepEqual(transactions, [{ id: 2 }]);
    assert.equal(truncated, false);
  });

  it('clears transactions and truncated flag when latest request fails', async () => {
    const seqRef = { current: 0 };
    const req = deferred<any>();

    let loading = false;
    let transactions: any[] = [{ id: 10, code: 'OLD' }];
    let truncated = true;
    const errors: unknown[] = [];

    const p = runLatestSampleTransactionsRequest(
      seqRef,
      () => req.promise,
      {
        setLoading: (v) => {
          loading = v;
        },
        setTransactions: (rows) => {
          transactions = rows;
        },
        setTransactionsTruncated: (v) => {
          truncated = v;
        },
        onError: (err) => {
          errors.push(err);
        },
      },
    );

    assert.equal(loading, true);
    req.reject(new Error('network error'));
    await p;

    assert.deepEqual(transactions, []);
    assert.equal(truncated, false);
    assert.equal(loading, false);
    assert.equal(errors.length, 1);
  });

  it('ignores error from stale request without clearing newer data or turning off loading', async () => {
    const seqRef = { current: 0 };
    const req1 = deferred<any>();
    const req2 = deferred<any>();

    let loading = false;
    let transactions: any[] = [];
    let truncated = false;
    const errors: unknown[] = [];

    const handlers = {
      setLoading: (v: boolean) => {
        loading = v;
      },
      setTransactions: (rows: any[]) => {
        transactions = rows;
      },
      setTransactionsTruncated: (v: boolean) => {
        truncated = v;
      },
      onError: (err: unknown) => {
        errors.push(err);
      },
    };

    const p1 = runLatestSampleTransactionsRequest(seqRef, () => req1.promise, handlers);
    const p2 = runLatestSampleTransactionsRequest(seqRef, () => req2.promise, handlers);

    // Stale request 1 fails while request 2 is in flight
    req1.reject(new Error('timeout'));
    await p1;
    assert.equal(loading, true);
    assert.equal(errors.length, 0);

    // Request 2 succeeds
    req2.resolve({ items: [{ id: 20 }], truncated: true });
    await p2;
    assert.equal(loading, false);
    assert.deepEqual(transactions, [{ id: 20 }]);
    assert.equal(truncated, true);
    assert.equal(errors.length, 0);
  });
});
