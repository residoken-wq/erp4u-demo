import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import React, { act } from 'react';
import * as esbuild from 'esbuild';
import { JSDOM } from 'jsdom';
import type { SalesProductCatalogSnapshot } from '../useSalesProductCatalog.ts';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendSrcDir = path.resolve(__dirname, '../..');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function loadHookWithStubs(
  apiGetImpl: (url: string) => Promise<{ data: unknown }>,
  errorMessages: string[],
) {
  const stubPlugin: esbuild.Plugin = {
    name: 'hook-test-stubs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path === 'react' || args.path === 'react/jsx-runtime') {
          return { path: pathToFileURL(require.resolve(args.path)).href, external: true };
        }
        if (args.path === 'antd') {
          return { path: 'antd-stub', namespace: 'stub' };
        }
        if (args.path === '../utils/api') {
          return { path: 'api-stub', namespace: 'stub' };
        }
        return null;
      });
      build.onLoad({ filter: /^antd-stub$/, namespace: 'stub' }, () => ({
        contents: `export const message = { error: (txt) => globalThis.__testOnHookError(txt) };`,
        loader: 'js',
        resolveDir: frontendSrcDir,
      }));
      build.onLoad({ filter: /^api-stub$/, namespace: 'stub' }, () => ({
        contents: `export default { get: (url) => globalThis.__testApiGet(url) };`,
        loader: 'js',
        resolveDir: frontendSrcDir,
      }));
    },
  };

  (globalThis as any).__testApiGet = apiGetImpl;
  (globalThis as any).__testOnHookError = (txt: string) => errorMessages.push(txt);

  const result = await esbuild.build({
    entryPoints: [path.join(frontendSrcDir, 'hooks', 'useSalesProductCatalog.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    plugins: [stubPlugin],
  });

  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('a successful empty catalog is fetched again after creating a product', async () => {
  const { createSalesProductCatalogController } = await loadHookWithStubs(async () => ({ data: [] }), []);
  let calls = 0;
  const controller = createSalesProductCatalogController({
    fetchProducts: async () => ({ data: ++calls === 1 ? [] : [{ id: 1, sku: 'SP-01', name: 'Demo' }] }),
    onError: assert.fail,
    onChange: () => {},
  });
  assert.deepEqual(await controller.ensureLoaded(), []);
  assert.equal(controller.getSnapshot().error, false);
  assert.equal((await controller.ensureLoaded())?.length, 1);
  await controller.ensureLoaded();
  assert.equal(calls, 2);
});

test('createSalesProductCatalogController shares in-flight promise and caches per session', async () => {
  const { createSalesProductCatalogController } = await loadHookWithStubs(async () => ({ data: [] }), []);
  const snapshots: SalesProductCatalogSnapshot[] = [];
  const errors: string[] = [];
  const pending = deferred<{ data: unknown }>();
  let fetchCount = 0;

  const controller = createSalesProductCatalogController({
    fetchProducts: () => {
      fetchCount++;
      return pending.promise;
    },
    onError: (msg: string) => errors.push(msg),
    onChange: (snap: SalesProductCatalogSnapshot) => snapshots.push(snap),
  });

  const p1 = controller.ensureLoaded();
  const p2 = controller.ensureLoaded();
  assert.strictEqual(p1, p2, 'concurrent ensureLoaded calls must share the same promise');
  assert.equal(fetchCount, 1);
  assert.equal(controller.getSnapshot().loading, true);

  pending.resolve({
    data: [
      { id: 1, sku: 'SP-01', name: 'San pham 1', base_price: 120000, unit: 'Cai', product_type: 'SIMPLE' },
    ],
  });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1?.length, 1);
  assert.equal(r1?.[0].value, 'SP-01');
  assert.equal(r1?.[0].price, 120000);
  assert.deepEqual(r2, r1);
  assert.equal(controller.getSnapshot().loading, false);
  assert.equal(controller.getSnapshot().error, false);
  assert.equal(errors.length, 0);
  assert.equal(snapshots[snapshots.length - 1]?.products.length, 1);

  // Subsequent call uses session cache without hitting API again
  const r3 = await controller.ensureLoaded();
  assert.equal(fetchCount, 1);
  assert.deepEqual(r3, r1);
});

test('createSalesProductCatalogController invalidate: refetches on next open, keeps in-flight request', async () => {
  const { createSalesProductCatalogController } = await loadHookWithStubs(async () => ({ data: [] }), []);
  const prices = [100000, 150000];
  let fetchCount = 0;
  const first = deferred<{ data: unknown }>();
  const controller = createSalesProductCatalogController({
    fetchProducts: () => {
      fetchCount++;
      if (fetchCount === 1) return first.promise;
      return Promise.resolve({ data: [{ id: 1, sku: 'SP-01', name: 'San pham 1', base_price: prices[fetchCount - 1], unit: 'Cai', product_type: 'SIMPLE' }] });
    },
    onError: () => {},
    onChange: () => {},
  });

  const p1 = controller.ensureLoaded();
  // Làm mới trong lúc đang tải: không huỷ request đang chạy.
  controller.invalidate();
  assert.equal(controller.getSnapshot().loading, true);
  first.resolve({ data: [{ id: 1, sku: 'SP-01', name: 'San pham 1', base_price: prices[0], unit: 'Cai', product_type: 'SIMPLE' }] });
  const r1 = await p1;
  assert.equal(r1?.[0].price, 100000);
  assert.equal(fetchCount, 1);

  // Làm mới sau khi đã tải: lần mở kế tiếp tải lại giá mới.
  controller.invalidate();
  const r2 = await controller.ensureLoaded();
  assert.equal(fetchCount, 2);
  assert.equal(r2?.[0].price, 150000);
  assert.equal(controller.getSnapshot().products[0].price, 150000);
});

test('createSalesProductCatalogController notifies once on error, does not cache empty array, and retries on next call', async () => {
  const { createSalesProductCatalogController } = await loadHookWithStubs(async () => ({ data: [] }), []);
  const errors: string[] = [];
  let fetchCount = 0;
  const firstPending = deferred<{ data: unknown }>();

  const controller = createSalesProductCatalogController({
    fetchProducts: () => {
      fetchCount++;
      if (fetchCount === 1) return firstPending.promise;
      return Promise.resolve({
        data: [{ id: 2, sku: 'SP-02', name: 'San pham 2', base_price: 50000 }],
      });
    },
    onError: (msg: string) => errors.push(msg),
    onChange: () => {},
  });

  const p1 = controller.ensureLoaded();
  const p2 = controller.ensureLoaded();
  assert.strictEqual(p1, p2);

  firstPending.reject(new Error('Network error'));
  const [res1, res2] = await Promise.all([p1, p2]);
  assert.equal(res1, null);
  assert.equal(res2, null);
  assert.equal(fetchCount, 1);
  assert.equal(errors.length, 1, 'error toast must fire once for shared failed request');
  assert.equal(controller.getSnapshot().loading, false);
  assert.equal(controller.getSnapshot().error, true);
  assert.deepEqual(controller.getSnapshot().products, []);

  // Retry succeeds on next open
  const retryRes = await controller.ensureLoaded();
  assert.equal(fetchCount, 2);
  assert.equal(retryRes?.length, 1);
  assert.equal(retryRes?.[0].value, 'SP-02');
  assert.equal(controller.getSnapshot().error, false);
  assert.equal(controller.getSnapshot().loading, false);
});

test('createSalesProductCatalogController treats non-array payload as error and allows retry', async () => {
  const { createSalesProductCatalogController } = await loadHookWithStubs(async () => ({ data: [] }), []);
  const errors: string[] = [];
  let fetchCount = 0;

  const controller = createSalesProductCatalogController({
    fetchProducts: async () => {
      fetchCount++;
      if (fetchCount === 1) return { data: { unexpected: true } };
      return { data: [] };
    },
    onError: (msg: string) => errors.push(msg),
    onChange: () => {},
  });

  const first = await controller.ensureLoaded();
  assert.equal(first, null);
  assert.equal(errors.length, 1);
  assert.equal(controller.getSnapshot().error, true);

  const second = await controller.ensureLoaded();
  assert.deepEqual(second, []);
  assert.equal(fetchCount, 2);
  assert.equal(controller.getSnapshot().error, false);
});

test('createSalesProductCatalogController ignores success and error responses after dispose (unmount)', async () => {
  const { createSalesProductCatalogController } = await loadHookWithStubs(async () => ({ data: [] }), []);
  const snapshots: SalesProductCatalogSnapshot[] = [];
  const errors: string[] = [];
  const pendingSuccess = deferred<{ data: unknown }>();

  const c1 = createSalesProductCatalogController({
    fetchProducts: () => pendingSuccess.promise,
    onError: (msg: string) => errors.push(msg),
    onChange: (snap: SalesProductCatalogSnapshot) => snapshots.push(snap),
  });

  const p1 = c1.ensureLoaded();
  assert.equal(snapshots.length, 1); // loading: true
  c1.dispose();

  pendingSuccess.resolve({
    data: [{ id: 1, sku: 'SP-01', name: 'SP 1', base_price: 1000 }],
  });
  const res1 = await p1;
  assert.equal(res1, null);
  assert.equal(snapshots.length, 1, 'must not commit state after unmount');
  assert.equal(errors.length, 0);

  // Also test error after dispose
  const pendingError = deferred<{ data: unknown }>();
  const c2 = createSalesProductCatalogController({
    fetchProducts: () => pendingError.promise,
    onError: (msg: string) => errors.push(msg),
    onChange: (snap: SalesProductCatalogSnapshot) => snapshots.push(snap),
  });
  const p2 = c2.ensureLoaded();
  const countBeforeDispose = snapshots.length;
  c2.dispose();
  pendingError.reject(new Error('late error'));
  const res2 = await p2;
  assert.equal(res2, null);
  assert.equal(snapshots.length, countBeforeDispose, 'must not commit error state after unmount');
  assert.equal(errors.length, 0, 'must not show message.error after unmount');
});

test('useSalesProductCatalog React hook loads on demand, caches per mount, and ignores unmount settlement', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const globals = globalThis as any;
  const prevWindow = globals.window;
  const prevDocument = globals.document;
  const prevAct = globals.IS_REACT_ACT_ENVIRONMENT;

  globals.window = dom.window;
  globals.document = dom.window.document;
  globals.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const errors: string[] = [];
  let apiCalls = 0;
  let pending = deferred<{ data: unknown }>();

  try {
    const mod = await loadHookWithStubs((url) => {
      assert.equal(url, '/products');
      apiCalls++;
      return pending.promise;
    }, errors);

    let latestHook!: ReturnType<typeof mod.useSalesProductCatalog>;
    const Harness: React.FC = () => {
      latestHook = mod.useSalesProductCatalog();
      return React.createElement('div', null, `${latestHook.products.length}:${latestHook.loading}`);
    };

    await act(async () => {
      root.render(React.createElement(Harness));
    });
    assert.equal(apiCalls, 0, 'must not call /products on initial mount');
    assert.equal(latestHook.loading, false);
    assert.deepEqual(latestHook.products, []);

    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    await act(async () => {
      p1 = latestHook.ensureLoaded();
      p2 = latestHook.ensureLoaded();
    });
    assert.equal(apiCalls, 1);
    assert.equal(latestHook.loading, true);

    await act(async () => {
      pending.resolve({
        data: [{ id: 10, sku: 'SKU-10', name: 'Test SP', base_price: 99000, product_type: 'COMBO' }],
      });
      await Promise.all([p1, p2]);
    });
    assert.equal(latestHook.loading, false);
    assert.equal(latestHook.error, false);
    assert.equal(latestHook.products.length, 1);
    assert.equal(latestHook.products[0].type, 'COMBO');

    // Cached on second ensureLoaded
    await act(async () => {
      await latestHook.ensureLoaded();
    });
    assert.equal(apiCalls, 1);

    // Unmount mid-flight on a fresh instance with failing request
    pending = deferred<{ data: unknown }>();
    await act(async () => {
      root.render(React.createElement(Harness, { key: 'second' }));
    });
    let latePromise!: Promise<unknown>;
    await act(async () => {
      latePromise = latestHook.ensureLoaded();
    });
    assert.equal(apiCalls, 2);

    await act(async () => {
      root.unmount();
    });
    pending.reject(new Error('unmounted failure'));
    await latePromise;
    assert.equal(errors.length, 0, 'must not toast error after component unmounts');
  } finally {
    delete globals.__testApiGet;
    delete globals.__testOnHookError;
    if (prevWindow !== undefined) globals.window = prevWindow;
    else delete globals.window;
    if (prevDocument !== undefined) globals.document = prevDocument;
    else delete globals.document;
    globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});
