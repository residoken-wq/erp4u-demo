import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLatestGate } from '../customerPaging.ts';
import { activityLogPageParams, loadActivityLogsPage } from '../activityLogsPaging.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const activityLogPageSource = readFileSync(resolve(root, 'pages/ActivityLogPage.tsx'), 'utf8');

test('activityLogPageParams formats page and limit query params', () => {
    assert.deepEqual(activityLogPageParams(2, 20), { page: '2', limit: '20' });
});

test('loadActivityLogsPage drops stale response when user changes pages quickly', async () => {
    const gate = createLatestGate();
    let releasePage2!: () => void;
    const slowPage2 = new Promise<void>((r) => {
        releasePage2 = r;
    });
    const signals: AbortSignal[] = [];

    const get = async (params: Record<string, string>, signal: AbortSignal) => {
        signals.push(signal);
        if (params.page === '2') {
            await slowPage2;
            return { items: [{ id: 20 }], total: 60 };
        }
        return { items: [{ id: 30 }], total: 60 };
    };

    const reqPage2 = loadActivityLogsPage(get, 2, 20, gate);
    const reqPage3 = await loadActivityLogsPage(get, 3, 20, gate);
    releasePage2();

    assert.equal(signals[0].aborted, true);
    assert.equal(await reqPage2, null);
    assert.deepEqual(reqPage3, { items: [{ id: 30 }], total: 60, page: 3 });
});

test('loadActivityLogsPage retreats when current page is empty past the end', async () => {
    const gate = createLatestGate();
    const res = await loadActivityLogsPage(
        async () => ({ items: [], total: 20 }),
        3,
        20,
        gate,
    );
    assert.deepEqual(res, { items: [], total: 20, page: 1 });
});

test('ActivityLogPage renders total count, createLatestGate, and Alert retry on failure', () => {
    assert.match(activityLogPageSource, /createLatestGate/);
    assert.match(activityLogPageSource, /loadActivityLogsPage/);
    assert.match(activityLogPageSource, /Tổng \$\{t\} dòng/);
    assert.match(activityLogPageSource, /<Alert[\s\S]*Thử lại/);
});
