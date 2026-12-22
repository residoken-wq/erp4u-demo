import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    DEFAULT_APP_TSX,
    buildMarkdownReport,
    classifyApiResponse,
    classifyPageIssue,
    extractSmokeRoutesFromSource,
    isIgnoredConsoleError,
    normalizeSmokeRoles,
    shouldAllowApiRequest,
    sortFindingsBySeverity,
    stripQueryString,
} from '../smoke-routes.mjs';

test('tách route từ App.tsx bỏ route có tham số và /portal, /login, /public, hỗ trợ SMOKE_ROUTES', async () => {
    const sample = `
        <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/portal/login" element={<PortalLoginPage />} />
            <Route path="/portal/:slug" element={<PortalDashboardPage />} />
            <Route path="/public/catalog" element={<PublicCatalog />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/help/:articleId?" element={<HelpPage />} />
            <Route path="/" element={<DashboardPage />} />
            <Route path="/orders" element={<SalesPage />} />
            <Route path="/orders" element={<SalesPage />} />
            <Route path="*" element={<NotFound />} />
        </Routes>
    `;
    const extracted = extractSmokeRoutesFromSource(sample, '/custom-a, /login, /portal/test, /custom-b, /orders');
    assert.deepEqual(extracted, ['/', '/orders', '/custom-a', '/custom-b']);

    const realSource = await readFile(DEFAULT_APP_TSX, 'utf8');
    const realRoutes = extractSmokeRoutesFromSource(realSource);
    assert.ok(realRoutes.includes('/'));
    assert.ok(realRoutes.includes('/orders'));
    assert.ok(realRoutes.includes('/finance'));
    assert.ok(!realRoutes.some(r => r.includes(':') || r.includes('*')));
    assert.ok(!realRoutes.some(r => /^\/(?:portal|login|public)(?:\/|$)/i.test(r)));
});

test('phân loại mức độ API >= 500, 4xx, 401/403 theo vai trò và các lỗi trang', () => {
    const api500 = classifyApiResponse({
        status: 500,
        role: 'Admin',
        url: 'https://erp4u-demo.conix.cloud/api/print-orders?page=1&limit=20',
    });
    assert.equal(api500.severity, 'high');
    assert.equal(api500.isError, true);
    assert.equal(api500.apiUrl, 'https://erp4u-demo.conix.cloud/api/print-orders');

    const api404 = classifyApiResponse({
        status: 404,
        role: 'Admin',
        url: 'https://erp4u-demo.conix.cloud/api/missing?tab=1',
    });
    assert.equal(api404.severity, 'medium');
    assert.equal(api404.isError, true);

    const api401 = classifyApiResponse({
        status: 401,
        role: 'Kế Toán',
        url: 'https://erp4u-demo.conix.cloud/api/auth/me',
    });
    assert.equal(api401.isError, false);
    assert.equal(api401.severity, 'ignore');

    const api403NonAdmin = classifyApiResponse({
        status: 403,
        role: 'Kinh Doanh',
        url: 'https://erp4u-demo.conix.cloud/api/users?all=true',
    });
    assert.equal(api403NonAdmin.isError, false);
    assert.equal(api403NonAdmin.isReference403, true);
    assert.equal(api403NonAdmin.severity, 'info');

    const api403Admin = classifyApiResponse({
        status: 403,
        role: 'Admin',
        url: 'https://erp4u-demo.conix.cloud/api/system/secret',
    });
    assert.equal(api403Admin.isError, false);
    assert.equal(api403Admin.isReference403, false);

    assert.equal(classifyPageIssue({ kind: 'blank-page' }).severity, 'critical');
    assert.equal(classifyPageIssue({ kind: 'error-screen' }).severity, 'critical');
    assert.equal(classifyPageIssue({ kind: 'pageerror', message: 'Boom' }).severity, 'critical');
    assert.equal(classifyPageIssue({ kind: 'console-error', message: 'Failed' }).severity, 'medium');

    assert.equal(isIgnoredConsoleError('Failed to load resource: the server responded with a status of 403 ()'), true);
    assert.equal(isIgnoredConsoleError('Failed to load resource: the server responded with a status of 401 (Unauthorized)'), true);
    assert.equal(isIgnoredConsoleError('TypeError: Cannot read properties of undefined'), false);
});

test('sắp xếp lỗi nặng nhất, chặn ghi API chỉ đọc, chuẩn hóa vai trò và xuất markdown', () => {
    assert.equal(shouldAllowApiRequest('GET', 'https://erp4u-demo.conix.cloud/api/orders?page=1'), true);
    assert.equal(shouldAllowApiRequest('POST', 'https://erp4u-demo.conix.cloud/api/auth/login'), true);
    assert.equal(shouldAllowApiRequest('POST', 'https://erp4u-demo.conix.cloud/api/auth/refresh'), true);
    assert.equal(shouldAllowApiRequest('POST', 'https://erp4u-demo.conix.cloud/api/orders'), false);
    assert.equal(shouldAllowApiRequest('DELETE', 'https://erp4u-demo.conix.cloud/api/orders/1'), false);

    assert.deepEqual(
        normalizeSmokeRoles('Admin,Kinh doanh,Kho,Kế toán'),
        ['Admin', 'Kinh Doanh', 'Quản Lý Kho', 'Kế Toán'],
    );
    assert.equal(stripQueryString('https://erp4u-demo.conix.cloud/api/x?a=1&b=2#top'), 'https://erp4u-demo.conix.cloud/api/x');

    const sorted = sortFindingsBySeverity([
        { role: 'Admin', route: '/a', kind: 'console-error', severity: 'medium', summary: 'c', apiUrl: '', status: null },
        { role: 'Admin', route: '/b', kind: 'api-5xx', severity: 'high', summary: '500', apiUrl: 'https://x/api/b', status: 500 },
        { role: 'Admin', route: '/c', kind: 'blank-page', severity: 'critical', summary: 'blank', apiUrl: '', status: null },
        { role: 'Admin', route: '/d', kind: 'api-4xx', severity: 'medium', summary: '404', apiUrl: 'https://x/api/d', status: 404 },
    ]);
    assert.deepEqual(sorted.map(x => x.kind), ['blank-page', 'api-5xx', 'api-4xx', 'console-error']);

    const md = buildMarkdownReport({
        generatedAt: '2026-12-22T00:00:00.000Z',
        baseUrl: 'https://erp4u-demo.conix.cloud',
        roles: ['Admin'],
        totalRoutes: 2,
        totalChecks: 2,
        summary: {
            totalErrors: 1,
            bySeverity: { critical: 0, high: 1, medium: 0, low: 0 },
            reference403Count: 1,
        },
        findings: [sorted[1]],
        reference403: [{ role: 'Kinh Doanh', route: '/users', status: 403, apiUrl: 'https://x/api/users' }],
    });
    assert.ok(md.includes('| Admin | /b | high | 500 | https://x/api/b |'));
    assert.ok(md.includes('| Kinh Doanh | /users | 403 | https://x/api/users |'));
});
