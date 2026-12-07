import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkHelpLinks,
  extractFrontendRoutes,
  extractHelpLinksFromSource,
  loadAllowlist,
  runKhLinkCheck,
} from '../kh-link-check.mjs';

test('extractFrontendRoutes handles static, nested, :param, optional :param?, and *_ENABLED flags', () => {
  const appSource = `
    export const PRINT_REPORT_ENABLED = false;
    export const NEW_FEATURE_ENABLED = true;

    export function App() {
      return (
        <Router>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="*" element={
              <Layout>
                <Routes>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/help/:articleId?" element={<HelpPage />} />
                  <Route path="/sales" element={<SalesLayout />}>
                    <Route index element={<SalesIndex />} />
                    <Route path="pos" element={<PosPage />} />
                    <Route path=":id" element={<SaleDetail />} />
                  </Route>
                  {PRINT_REPORT_ENABLED && (
                    <Route path="/print-production" element={<PrintReportDashboard />} />
                  )}
                  {!NEW_FEATURE_ENABLED ? null : (
                    <Route path="/new-feature" element={<NewFeaturePage />} />
                  )}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Layout>
            } />
          </Routes>
        </Router>
      );
    }
  `;

  const info = extractFrontendRoutes(appSource, 'App.tsx');
  const activePaths = info.activeRoutes.map((r) => r.path).sort();

  assert.deepEqual(activePaths, [
    '/',
    '/help',
    '/help/:articleId',
    '/login',
    '/new-feature',
    '/sales',
    '/sales/:id',
    '/sales/pos',
  ]);
  assert.ok(!activePaths.includes('*'), 'Wildcard * must not be treated as a valid route');
  assert.deepEqual(
    info.hiddenRoutes.map((r) => ({ path: r.path, flag: r.flag })),
    [{ path: '/print-production', flag: 'PRINT_REPORT_ENABLED' }],
  );
});

test('extractHelpLinksFromSource extracts path, route:, markdown ](/xxx), href, and ignores API verbs/evidence', () => {
  const helpSource = `
    export const TOPICS = [
      {
        id: 'T-001',
        evidence: ['frontend/src/App.tsx:10', 'src/orders/orders.controller.ts:5'],
        deepLink: { label: 'Mở đơn', path: '/orders?tab=list', fallbackPath: '/orders' },
        route: '/sales/pos',
        steps: [
          {
            title: 'Bước 1',
            description: 'Mở [Chi tiết](/projects/42) hoặc <a href="/customers">Khách hàng</a> hoặc (/planning).',
            tip: 'Dùng GET /ai/settings hoặc PUT /hr/employees/:id qua API.',
          },
        ],
      },
    ];
  `;

  const links = extractHelpLinksFromSource(helpSource, 'help.ts');
  assert.deepEqual(
    links.map((l) => ({ kind: l.kind, path: l.path })),
    [
      { kind: 'path', path: '/orders' },
      { kind: 'fallbackPath', path: '/orders' },
      { kind: 'route', path: '/sales/pos' },
      { kind: 'markdown', path: '/projects/42' },
      { kind: 'href', path: '/customers' },
      { kind: 'text', path: '/planning' },
    ],
  );
});

test('checkHelpLinks classifies normal routes, :param routes, hidden routes, allowlisted, and missing links', () => {
  const activeRoutes = [
    { path: '/orders', line: 10 },
    { path: '/projects/:id', line: 20 },
    { path: '/sales/pos', line: 30 },
  ];
  const hiddenRoutes = [
    { path: '/print-production', flag: 'PRINT_REPORT_ENABLED', line: 40 },
  ];
  const allowlist = [
    { path: '/legacy-report', reason: 'chờ sửa nội dung' },
  ];

  const links = [
    { file: 'a.ts', line: 1, kind: 'path', raw: '/orders', path: '/orders' },
    { file: 'a.ts', line: 2, kind: 'path', raw: '/projects/123', path: '/projects/123' },
    { file: 'a.ts', line: 3, kind: 'path', raw: '/projects/:id', path: '/projects/:id' },
    { file: 'a.ts', line: 4, kind: 'path', raw: '/print-production', path: '/print-production' },
    { file: 'a.ts', line: 5, kind: 'markdown', raw: '/legacy-report', path: '/legacy-report' },
    { file: 'a.ts', line: 6, kind: 'href', raw: '/does-not-exist', path: '/does-not-exist' },
    // Dynamic :id link must not match static route /sales/pos
    { file: 'a.ts', line: 7, kind: 'route', raw: '/sales/:id', path: '/sales/:id' },
  ];

  const res = checkHelpLinks(links, { activeRoutes, hiddenRoutes, allowlist });
  assert.equal(res.totalLinks, 7);
  assert.deepEqual(
    res.matched.map((m) => m.path),
    ['/orders', '/projects/123', '/projects/:id'],
  );
  assert.deepEqual(
    res.hidden.map((h) => ({ path: h.path, flag: h.hiddenRoute.flag })),
    [{ path: '/print-production', flag: 'PRINT_REPORT_ENABLED' }],
  );
  assert.deepEqual(
    res.allowlisted.map((a) => a.path),
    ['/legacy-report'],
  );
  assert.deepEqual(
    res.unmatched.map((u) => u.path),
    ['/does-not-exist', '/sales/:id'],
  );
});

test('runKhLinkCheck scans help files end-to-end, skips __tests__, and validates allowlist', (t) => {
  const tmp = mkdtempSync(join(process.cwd(), '.kh-link-check-test-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));

  mkdirSync(join(tmp, 'frontend', 'src', 'data', 'help', 'articles'), { recursive: true });
  mkdirSync(join(tmp, 'frontend', 'src', 'data', 'help', '__tests__'), { recursive: true });
  mkdirSync(join(tmp, 'scripts'), { recursive: true });

  writeFileSync(
    join(tmp, 'frontend', 'src', 'App.tsx'),
    `
      const PRINT_REPORT_ENABLED = false;
      export function App() {
        return (
          <Routes>
            <Route path="/orders" element={<Orders />} />
            <Route path="/projects/:id" element={<ProjectDetail />} />
            {PRINT_REPORT_ENABLED && <Route path="/print-production" element={<Print />} />}
          </Routes>
        );
      }
    `,
  );

  writeFileSync(
    join(tmp, 'frontend', 'src', 'data', 'help', 'helpTopicsData.ts'),
    `
      export const TOPICS = [
        { deepLink: { label: 'Orders', path: '/orders' } },
        { deepLink: { label: 'Project', path: '/projects/99' } },
        { deepLink: { label: 'Old', path: '/old-page' } },
      ];
    `,
  );

  writeFileSync(
    join(tmp, 'frontend', 'src', 'data', 'help', 'changelogData.ts'),
    `
      export const CHANGELOG = [
        { highlights: ['Xem [In](/print-production) và <a href="/broken-link">Broken</a>'] },
      ];
    `,
  );

  writeFileSync(
    join(tmp, 'frontend', 'src', 'data', 'help', '__tests__', 'help.test.ts'),
    `const ignored = '/only-in-test-should-be-ignored';`,
  );

  writeFileSync(
    join(tmp, 'scripts', 'kh-link-check.allow.json'),
    JSON.stringify({
      entries: [{ path: '/old-page', reason: 'chờ sửa nội dung' }],
    }),
  );

  const result = runKhLinkCheck({ rootDir: tmp });
  assert.equal(result.filesScanned, 2);
  assert.equal(result.totalLinks, 5);
  assert.equal(result.matched.length, 2);
  assert.equal(result.allowlisted.length, 1);
  assert.deepEqual(result.hidden.map((h) => h.path), ['/print-production']);
  assert.deepEqual(result.unmatched.map((u) => u.path), ['/broken-link']);

  const badAllow = join(tmp, 'scripts', 'bad.allow.json');
  writeFileSync(badAllow, JSON.stringify({ entries: [{ path: '/x' }] }));
  assert.throws(() => loadAllowlist(badAllow), /must specify path and reason/);
});
