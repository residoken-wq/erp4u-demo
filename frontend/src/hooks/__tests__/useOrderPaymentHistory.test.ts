import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as orderPayment from '../../utils/orderPayment.ts';
import * as paymentCreditGuard from '../../utils/paymentCreditGuard.ts';

type HookSnapshot = {
  loaded: boolean;
  history: any[];
  refundHistory: any[];
  setHistory: React.Dispatch<React.SetStateAction<any[]>>;
  fetchHistory: () => Promise<void>;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function loadHook(apiMock: { get: (url: string) => Promise<{ data: unknown }> }) {
  const source = await readFile(new URL('../useOrderPaymentHistory.ts', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
  const modules: Record<string, unknown> = {
    react: React,
    '../utils/api': { default: apiMock, __esModule: true },
    '../utils/orderPayment': orderPayment,
    '../utils/paymentCreditGuard': paymentCreditGuard,
  };
  const compiled: { exports: Record<string, unknown> } = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });
  return compiled.exports.useOrderPaymentHistory as (orderCode?: string) => HookSnapshot;
}

async function withHookHarness(
  apiMock: { get: (url: string) => Promise<{ data: unknown }> },
  run: (ctx: {
    render: (orderCode?: string) => Promise<void>;
    unmount: () => Promise<void>;
    latest: () => HookSnapshot;
  }) => Promise<void>,
) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = {
    window: g.window,
    document: g.document,
    act: g.IS_REACT_ACT_ENVIRONMENT,
  };
  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const useOrderPaymentHistory = await loadHook(apiMock);
  let snapshot!: HookSnapshot;
  const Probe: React.FC<{ orderCode?: string }> = ({ orderCode }) => {
    snapshot = useOrderPaymentHistory(orderCode);
    return null;
  };

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await run({
      render: async (orderCode?: string) => {
        await act(async () => {
          root.render(React.createElement(Probe, { orderCode }));
        });
      },
      unmount: async () => {
        await act(async () => {
          root.unmount();
        });
      },
      latest: () => snapshot,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    dom.window.close();
  }
}

test('useOrderPaymentHistory: đổi đơn A→B khi GET A còn chạy thì A không ghi đè B', async () => {
  const pendingA = deferred<{ data: unknown }>();
  const pendingB = deferred<{ data: unknown }>();
  const calls: string[] = [];

  await withHookHarness(
    {
      get: (url: string) => {
        calls.push(url);
        if (url === '/sales/SO-TEST-0001/payment-history') return pendingA.promise;
        if (url === '/sales/SO-TEST-0002/payment-history') return pendingB.promise;
        throw new Error(`Unexpected URL: ${url}`);
      },
    },
    async ({ render, latest }) => {
      await render('SO-TEST-0001');
      assert.equal(latest().loaded, false);

      // Chuyển sang đơn B trong khi GET A vẫn đang chờ
      await render('SO-TEST-0002');
      assert.equal(latest().loaded, false);

      await act(async () => {
        pendingB.resolve({
          data: [
            { id: 201, type: 'INCOME', amount: 350_000, customer_name: 'Khách Test 01' },
            { id: 202, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 50_000 },
          ],
        });
        await pendingB.promise;
      });

      assert.equal(latest().loaded, true);
      assert.deepEqual(latest().history.map((x) => x.id), [201]);
      assert.deepEqual(latest().refundHistory.map((x) => x.id), [202]);

      // Phản hồi muộn của đơn A không được phép ghi đè dữ liệu đơn B
      await act(async () => {
        pendingA.resolve({
          data: [
            { id: 101, type: 'INCOME', amount: 999_000, customer_name: 'Khách Test 01' },
            { id: 102, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 99_000 },
          ],
        });
        await pendingA.promise;
      });

      assert.equal(latest().loaded, true);
      assert.deepEqual(latest().history.map((x) => x.id), [201]);
      assert.deepEqual(latest().refundHistory.map((x) => x.id), [202]);
      assert.deepEqual(calls, [
        '/sales/SO-TEST-0001/payment-history',
        '/sales/SO-TEST-0002/payment-history',
      ]);
    },
  );
});

test('useOrderPaymentHistory: reset dữ liệu ngay khi đổi đơn hoặc xoá orderCode', async () => {
  const pendingB = deferred<{ data: unknown }>();
  const calls: string[] = [];

  await withHookHarness(
    {
      get: async (url: string) => {
        calls.push(url);
        if (url === '/sales/SO-TEST-0001/payment-history') {
          return {
            data: [
              { id: 11, type: 'INCOME', amount: 150_000 },
              { id: 12, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 25_000 },
            ],
          };
        }
        if (url === '/sales/SO-TEST-0002/payment-history') return pendingB.promise;
        throw new Error(`Unexpected URL: ${url}`);
      },
    },
    async ({ render, latest }) => {
      await render('SO-TEST-0001');
      assert.equal(latest().loaded, true);
      assert.deepEqual(latest().history.map((x) => x.id), [11]);
      assert.deepEqual(latest().refundHistory.map((x) => x.id), [12]);

      // Đổi sang đơn B đang tải: phải reset ngay, không lộ dữ liệu của đơn A
      await render('SO-TEST-0002');
      assert.equal(latest().loaded, false);
      assert.deepEqual(latest().history, []);
      assert.deepEqual(latest().refundHistory, []);

      await act(async () => {
        pendingB.resolve({ data: [{ id: 21, type: 'INCOME', amount: 200_000 }] });
        await pendingB.promise;
      });
      assert.equal(latest().loaded, true);
      assert.deepEqual(latest().history.map((x) => x.id), [21]);

      // Đổi sang undefined: reset trắng và không gọi API
      const callCountBeforeClear = calls.length;
      await render(undefined);
      assert.equal(latest().loaded, false);
      assert.deepEqual(latest().history, []);
      assert.deepEqual(latest().refundHistory, []);
      assert.equal(calls.length, callCountBeforeClear);
    },
  );
});

test('useOrderPaymentHistory: lỗi từ request cũ không xoá dữ liệu của đơn đang hiện', async () => {
  const pendingA = deferred<{ data: unknown }>();
  const pendingB = deferred<{ data: unknown }>();
  const origError = console.error;
  console.error = () => {};

  try {
    await withHookHarness(
      {
        get: (url: string) => {
          if (url === '/sales/SO-TEST-0001/payment-history') return pendingA.promise;
          if (url === '/sales/SO-TEST-0002/payment-history') return pendingB.promise;
          throw new Error(`Unexpected URL: ${url}`);
        },
      },
      async ({ render, latest }) => {
        await render('SO-TEST-0001');
        await render('SO-TEST-0002');

        await act(async () => {
          pendingB.resolve({
            data: [
              { id: 301, type: 'INCOME', amount: 400_000 },
              { id: 302, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 40_000 },
            ],
          });
          await pendingB.promise;
        });
        assert.equal(latest().loaded, true);

        // Request cũ của đơn A báo lỗi trễ: dữ liệu đơn B phải giữ nguyên
        await act(async () => {
          pendingA.reject(new Error('Network error on stale A'));
          await pendingA.promise.catch(() => {});
        });

        assert.equal(latest().loaded, true);
        assert.deepEqual(latest().history.map((x) => x.id), [301]);
        assert.deepEqual(latest().refundHistory.map((x) => x.id), [302]);
      },
    );
  } finally {
    console.error = origError;
  }
});

test('useOrderPaymentHistory: lọc đúng dòng thu/hoàn, chặn setHistory cũ, và an toàn khi unmount/lỗi hiện tại', async () => {
  const firstB = deferred<{ data: unknown }>();
  const secondB = deferred<{ data: unknown }>();
  let bCalls = 0;
  const origError = console.error;
  console.error = () => {};

  try {
    await withHookHarness(
      {
        get: async (url: string) => {
          if (url === '/sales/SO-TEST-0001/payment-history') {
            return {
              data: [
                { id: 1, type: 'INCOME', reference_type: null, amount: 100_000 },
                { id: 2, type: 'INCOME', reference_type: 'SALES_RETURN_COGS_REVERSAL', amount: 50_000 },
                { id: 3, type: 'EXPENSE', reference_type: 'SALES_REFUND', amount: 20_000 },
                { id: 4, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 30_000 },
              ],
            };
          }
          if (url === '/sales/SO-TEST-0002/payment-history') {
            bCalls += 1;
            if (bCalls === 1) return firstB.promise;
            if (bCalls === 2) return secondB.promise;
            return Promise.reject(new Error('Current request failed'));
          }
          return { data: null };
        },
      },
      async ({ render, unmount, latest }) => {
        await render('SO-TEST-0001');
        assert.equal(latest().loaded, true);
        assert.deepEqual(latest().history.map((x) => x.id), [1, 3]);
        assert.deepEqual(latest().refundHistory.map((x) => x.id), [4]);
        const staleSetHistoryA = latest().setHistory;

        // Đổi sang đơn B và gọi fetchHistory lần 2 (lần 1 thành request cũ cùng đơn)
        await render('SO-TEST-0002');
        let refreshPromise!: Promise<void>;
        await act(async () => {
          refreshPromise = latest().fetchHistory();
        });

        await act(async () => {
          secondB.resolve({ data: [{ id: 501, type: 'INCOME', amount: 500_000 }] });
          await refreshPromise;
        });
        assert.equal(latest().loaded, true);
        assert.deepEqual(latest().history.map((x) => x.id), [501]);

        // Request cũ (cùng đơn B) reject sau khi request mới đã xong: không xoá dữ liệu hiện tại
        await act(async () => {
          firstB.reject(new Error('Superseded B failed'));
          await firstB.promise.catch(() => {});
        });
        assert.equal(latest().loaded, true);
        assert.deepEqual(latest().history.map((x) => x.id), [501]);

        // Closure setHistory của đơn A không ghi đè đơn B; setHistory của đơn B hoạt động bình thường
        await act(async () => {
          staleSetHistoryA([{ id: 999, type: 'INCOME' }]);
        });
        assert.deepEqual(latest().history.map((x) => x.id), [501]);

        await act(async () => {
          latest().setHistory((prev) => [...prev, { id: 502, type: 'INCOME', amount: 100_000 }]);
        });
        assert.deepEqual(latest().history.map((x) => x.id), [501, 502]);

        // Lỗi của chính request hiện tại đặt loaded = false
        await act(async () => {
          await latest().fetchHistory();
        });
        assert.equal(latest().loaded, false);
        assert.deepEqual(latest().history, []);

        // Kiểm tra orderCode rỗng ''
        await render('SO-TEST-0003');
        assert.equal(latest().loaded, true);
        assert.deepEqual(latest().history, []);

        await render('');
        assert.equal(latest().loaded, false);
        assert.deepEqual(latest().history, []);

        await unmount();
      },
    );
  } finally {
    console.error = origError;
  }
});

test('useOrderPaymentHistory: unmount khi GET còn chạy không gây lỗi khi resolve hoặc reject muộn', async () => {
  const pending = deferred<{ data: unknown }>();
  const pendingErr = deferred<{ data: unknown }>();
  const origError = console.error;
  console.error = () => {};

  try {
    let step = 0;
    await withHookHarness(
      {
        get: () => {
          step += 1;
          return step === 1 ? pending.promise : pendingErr.promise;
        },
      },
      async ({ render, unmount }) => {
        await render('SO-TEST-0001');
        await unmount();

        await act(async () => {
          pending.resolve({ data: [{ id: 701, type: 'INCOME', amount: 100_000 }] });
          await pending.promise;
        });
      },
    );

    await withHookHarness(
      {
        get: () => pendingErr.promise,
      },
      async ({ render, unmount }) => {
        await render('SO-TEST-0002');
        await unmount();

        await act(async () => {
          pendingErr.reject(new Error('Rejected after unmount'));
          await pendingErr.promise.catch(() => {});
        });
      },
    );
  } finally {
    console.error = origError;
  }
});
