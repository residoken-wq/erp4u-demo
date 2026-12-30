import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    RBAC_REPORT_TRUNCATED_EXPORT_WARNING,
    RBAC_REPORT_TRUNCATED_VIEW_WARNING,
    normalizeRbacReportPayload,
} from '../rbacReportHelpers.ts';

const srcRoot = fileURLToPath(new URL('../../', import.meta.url));

test('normalizeRbacReportPayload reads truncated flag and supports legacy arrays', () => {
    assert.deepEqual(
        normalizeRbacReportPayload({ items: [{ method: 'GET' }], truncated: true }),
        { items: [{ method: 'GET' }], truncated: true },
    );
    assert.deepEqual(
        normalizeRbacReportPayload({ items: [{ method: 'POST' }], truncated: false }),
        { items: [{ method: 'POST' }], truncated: false },
    );
    assert.deepEqual(
        normalizeRbacReportPayload([{ method: 'PUT' }]),
        { items: [{ method: 'PUT' }], truncated: false },
    );
    assert.deepEqual(normalizeRbacReportPayload(null), { items: [], truncated: false });
});

test('RbacLogPage warns user on both view and export when report is truncated to 1000 groups', () => {
    const source = readFileSync(resolve(srcRoot, 'pages/RbacLogPage.tsx'), 'utf8');
    assert.match(source, /normalizeRbacReportPayload/);
    assert.match(source, /RBAC_REPORT_TRUNCATED_VIEW_WARNING/);
    assert.match(source, /RBAC_REPORT_TRUNCATED_EXPORT_WARNING/);
    assert.match(RBAC_REPORT_TRUNCATED_VIEW_WARNING, /1\.000 nhóm đầu/);
    assert.match(RBAC_REPORT_TRUNCATED_VIEW_WARNING, /thu hẹp bộ lọc/);
    assert.match(RBAC_REPORT_TRUNCATED_EXPORT_WARNING, /1\.000 nhóm đầu/);
    assert.match(RBAC_REPORT_TRUNCATED_EXPORT_WARNING, /thu hẹp bộ lọc/);
});
