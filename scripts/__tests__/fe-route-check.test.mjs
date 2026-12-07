import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkFrontendCalls,
  extractApiCallsFromSource,
  loadAddonPrefixes,
  loadAllowlist,
  matchRoutePattern,
  normalizeRoutePath,
  runRouteCheck,
} from '../fe-route-check.mjs';

test('extracts literal, template string, query string, and dynamic calls from TS/TSX', () => {
  const source = `
    import api from './api';
    async function demo(id: number, query: string, url: string) {
      await api.get('/products');
      await api.get<any>(\`/products/\${id}/variants?active=true&q=\${query}\`);
      await api.get(\`/inventory/purchase-returns\${query ? \`?\${query}\` : ''}\`);
      await api.post(\`/sales/\${id}/vat-invoice-status/sync\${query}\`);
      await api.get(url);
      await api.get('/customers/' + id);
    }
  `;

  const calls = extractApiCallsFromSource(source, 'Demo.tsx');
  assert.equal(calls.length, 6);

  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].path, '/products');
  assert.equal(calls[0].kind, 'literal');

  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].path, '/products/:param/variants');
  assert.equal(calls[1].kind, 'template');

  assert.equal(calls[2].method, 'GET');
  assert.equal(calls[2].path, '/inventory/purchase-returns');

  assert.equal(calls[3].method, 'POST');
  assert.equal(calls[3].path, '/sales/:param/vat-invoice-status/sync');

  assert.equal(calls[4].kind, 'dynamic');
  assert.equal(calls[4].path, null);

  assert.equal(calls[5].kind, 'dynamic');
  assert.equal(calls[5].path, null);
});

test('matches :param across dynamic segments and rejects wrong HTTP methods', () => {
  assert.equal(normalizeRoutePath('products/123/?page=1#top'), '/products/123');
  assert.equal(matchRoutePattern('GET', '/products/:param/variants', 'GET', '/products/:id/variants'), true);
  assert.equal(matchRoutePattern('GET', '/products/42', 'GET', '/products/:id'), true);
  // Đoạn động ở frontend không khớp đoạn cố định của backend (vd /planning/:id/production-status ≠ /planning/pfo/:id).
  assert.equal(matchRoutePattern('GET', '/planning/:param/production-status', 'GET', '/planning/pfo/:id'), false);
  assert.equal(matchRoutePattern('POST', '/products/42', 'GET', '/products/:id'), false);
  assert.equal(matchRoutePattern('DELETE', '/products/42', 'ALL', '/products/:id'), true);
  assert.equal(matchRoutePattern('GET', '/products/42/extra', 'GET', '/products/:id'), false);
});

test('classifies matched, add-on, allowlist, dynamic warning, and unmatched calls', () => {
  const routes = [
    { method: 'GET', path: '/products' },
    { method: 'PUT', path: '/sales/:id' },
  ];
  const addonPrefixes = ['/ai', '/zns', '/auth/activate'];
  const allowlist = [
    { method: 'POST', path: '/sales/delivery/:id/email', reason: 'chờ Owner' },
  ];

  const calls = [
    { file: 'A.tsx', line: 1, method: 'GET', kind: 'literal', raw: '/products?limit=10', path: '/products' },
    { file: 'A.tsx', line: 2, method: 'PUT', kind: 'template', raw: '`/sales/${id}`', path: '/sales/:param' },
    { file: 'A.tsx', line: 3, method: 'POST', kind: 'literal', raw: '/ai/pricing', path: '/ai/pricing' },
    { file: 'A.tsx', line: 4, method: 'POST', kind: 'literal', raw: '/auth/activate', path: '/auth/activate' },
    { file: 'A.tsx', line: 5, method: 'POST', kind: 'template', raw: '`/sales/delivery/${id}/email`', path: '/sales/delivery/:param/email' },
    { file: 'A.tsx', line: 6, method: 'GET', kind: 'dynamic', raw: 'dynamicUrl', path: null },
    { file: 'A.tsx', line: 7, method: 'POST', kind: 'literal', raw: '/products', path: '/products' },
    { file: 'A.tsx', line: 8, method: 'GET', kind: 'literal', raw: '/missing/route', path: '/missing/route' },
  ];

  const result = checkFrontendCalls(calls, { routes, addonPrefixes, allowlist });
  assert.equal(result.totalCalls, 8);
  assert.equal(result.matched.length, 2);
  assert.equal(result.addon.length, 2);
  assert.equal(result.allowlisted.length, 1);
  assert.equal(result.unanalyzable.length, 1);
  assert.deepEqual(
    result.unmatched.map((u) => `${u.method} ${u.path}`),
    ['POST /products', 'GET /missing/route'],
  );
});

test('runRouteCheck skips __tests__ directories and validates allowlist structure', (t) => {
  const tmp = mkdtempSync(join(process.cwd(), '.fe-route-check-test-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));

  mkdirSync(join(tmp, 'frontend', 'src', 'pages', '__tests__'), { recursive: true });
  mkdirSync(join(tmp, 'scripts'), { recursive: true });

  writeFileSync(
    join(tmp, 'frontend', 'src', 'pages', 'Orders.tsx'),
    "api.get('/orders'); api.post('/orders/dead');",
  );
  writeFileSync(
    join(tmp, 'frontend', 'src', 'pages', '__tests__', 'Orders.test.tsx'),
    "api.get('/only-in-test-should-be-ignored');",
  );
  writeFileSync(
    join(tmp, 'scripts', 'fe-route-check.allow.json'),
    JSON.stringify({ entries: [{ method: 'POST', path: '/orders/dead', reason: 'chờ xử lý' }] }),
  );

  const result = runRouteCheck({
    rootDir: tmp,
    routes: [{ method: 'GET', path: '/orders' }],
    addonPrefixes: ['/ai'],
  });

  assert.equal(result.filesScanned, 1);
  assert.equal(result.totalCalls, 2);
  assert.equal(result.matched.length, 1);
  assert.equal(result.allowlisted.length, 1);
  assert.equal(result.unmatched.length, 0);

  const badAllow = join(tmp, 'scripts', 'bad.allow.json');
  writeFileSync(badAllow, JSON.stringify({ entries: [{ method: 'GET', path: '/x' }] }));
  assert.throws(() => loadAllowlist(badAllow), /must specify method, path, and reason/);
});

test('loadAddonPrefixes reads cloud add-on prefixes from repo config files', () => {
  const prefixes = loadAddonPrefixes(process.cwd());
  for (const expected of ['/ai', '/alerts', '/auth/activate', '/chatbot', '/designs', '/social', '/tiktok', '/zns']) {
    assert.ok(prefixes.includes(expected), `Expected ${expected} in addon prefixes`);
  }
  assert.ok(!prefixes.includes('/marketing'), 'Core-backed /marketing must not be treated as add-on prefix');
});
