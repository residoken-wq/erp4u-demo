import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { scanSource, readSources } from '../manifest.mjs';
import { applyScreenshots, resolveImageFile, screenshotDir } from '../apply.mjs';
import { DEMO_ROLES, resolveDemoRole } from '../roles.mjs';
import { loadScenarios, parseScenario } from '../scenarios.mjs';
import { computeItsscale, computeVideoSpeedup, MAX_VIDEO_SECONDS, parseFfmpegDuration } from '../video.mjs';

const directory = fileURLToPath(new URL('../', import.meta.url));
const help = 'frontend/src/data/help';
const topics = `${help}/helpTopicsData.ts`;
const article = `${help}/articles/example.ts`;
const filename = 'COR-001-step-02-vi.png';
const source = `    {
        id: 'COR-001',
        steps: [
            {
                title: 'Bước 1',
            },
            // TODO(KH-014 screenshot): ${filename} — /orders, Nhân viên, chỉ xem
            {
                title: 'Bước 2',
            },
        ],
    },
`;

async function fixture(t) {
    const repo = await mkdtemp(join(directory, '.test-'));
    t.after(() => rm(repo, { recursive: true, force: true }));
    await mkdir(join(repo, help, 'articles'), { recursive: true });
    return repo;
}

test('chọn đúng tên trước, chỉ đổi giữa PNG và WebP khi thiếu ảnh', () => {
    const both = new Set(['x.png', 'x.webp']);
    assert.equal(resolveImageFile('x.png', both), 'x.png');
    assert.equal(resolveImageFile('x.webp', both), 'x.webp');
    assert.equal(resolveImageFile('x.webp', new Set(['x.png'])), 'x.png');
    assert.equal(resolveImageFile('x.png', new Set(['x.webp'])), 'x.webp');
    assert.equal(resolveImageFile('y.png', both), undefined);
    assert.equal(resolveImageFile('x.jpg', both), undefined);
});

test('apply dùng WebP thay PNG thiếu và không chèn trùng khi đọc lại báo cáo', async t => {
    const repo = await fixture(t);
    const webp = filename.replace('.png', '.webp');
    await writeFile(join(repo, topics), source);
    await mkdir(join(repo, screenshotDir), { recursive: true });
    await writeFile(join(repo, screenshotDir, webp), 'fixture');
    assert.equal(await applyScreenshots(repo), 1);
    const result = await readFile(join(repo, topics), 'utf8');
    assert.ok(result.includes(`image: '/help/screenshots/${webp}',`));
    assert.doesNotMatch(result, /TODO/);
    assert.equal(result.match(/image:/g).length, 1);
    const extraSteps = [{ articleId: 'COR-001', stepIndex: 1, file: filename }];
    assert.equal(await applyScreenshots(repo, { extraSteps }), 0);
    assert.equal(await readFile(join(repo, topics), 'utf8'), result);
});

test('manifest xác định bài, bước, ghi chú và vị trí TODO', () => {
    const [{ entry }] = scanSource(topics, source);
    assert.deepEqual(entry, {
        file: filename, articleId: 'COR-001', stepIndex: 1, route: '/orders',
        note: 'Nhân viên, chỉ xem', source: `${topics}:7`,
    });
});

test('manifest bỏ qua route thiếu tham số cụ thể', () => {
    for (const route of ['/orders/:id', '/orders/{id}', '/orders/<id>', '/orders?id=', '/orders/...']) {
        const [{ entry }] = scanSource(topics, source.replace('/orders', route));
        assert.equal(entry.skip, 'route-param', route);
    }
    const [{ entry }] = scanSource(topics, source.replace('/orders', '/workspace?tab=discussions'));
    assert.equal(entry.skip, undefined);
});

test('manifest báo tên trùng giữa các tệp', async t => {
    const repo = await fixture(t);
    await writeFile(join(repo, topics), source);
    await writeFile(join(repo, article), source.replace(filename, filename.toLowerCase()));
    await assert.rejects(readSources(repo), /Tên ảnh trùng/);
});

test('apply gắn ảnh đúng bước, xóa TODO, giữ CRLF và chạy lại không đổi', async t => {
    const repo = await fixture(t);
    const otherSource = source.replace(filename, 'COR-002-step-02-vi.webp');
    await writeFile(join(repo, topics), source.replaceAll('\n', '\r\n'));
    await writeFile(join(repo, article), otherSource);
    assert.equal(await applyScreenshots(repo), 0);
    await mkdir(join(repo, screenshotDir), { recursive: true });
    await writeFile(join(repo, screenshotDir, filename), 'fixture');
    assert.equal(await applyScreenshots(repo), 1);
    const expected = source.replace(
        / {12}\/\/ TODO[^\n]+\n {12}\{\n/,
        `            {\n                image: '/help/screenshots/${filename}',\n`,
    ).replaceAll('\n', '\r\n');
    assert.equal(await readFile(join(repo, topics), 'utf8'), expected);
    assert.equal(await applyScreenshots(repo), 0);
    assert.equal(await readFile(join(repo, topics), 'utf8'), expected);
    assert.equal(await readFile(join(repo, article), 'utf8'), otherSource);
});

test('capture báo biến thiếu mà không in giá trị biến còn lại', () => {
    for (const variable of ['KH_SHOT_USER', 'KH_SHOT_PASSWORD']) {
        const result = spawnSync(process.execPath, ['capture.mjs'], {
            cwd: directory, env: { [variable]: 'test-not-a-secret' }, encoding: 'utf8', timeout: 5_000,
        });
        assert.ifError(result.error);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Thiếu biến môi trường bắt buộc/);
        assert.doesNotMatch(result.stdout + result.stderr, /test-not-a-secret/);
    }
});

test('capture chế độ demo-button không đòi mật khẩu và từ chối chế độ lạ', () => {
    const invalid = spawnSync(process.execPath, ['capture.mjs'], {
        cwd: directory, env: { KH_SHOT_LOGIN: 'unknown' }, encoding: 'utf8', timeout: 5_000,
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /KH_SHOT_LOGIN không hợp lệ/);

    const demoDry = spawnSync(process.execPath, ['capture.mjs'], {
        cwd: directory,
        env: { KH_SHOT_LOGIN: 'demo-button', KH_SHOT_ARTICLES: 'NON-EXISTENT-ID' },
        encoding: 'utf8',
        timeout: 10_000,
    });
    assert.equal(demoDry.status, 0);
    assert.doesNotMatch(demoDry.stderr, /Thiếu biến môi trường bắt buộc/);
});

test('roles map vai trò theo audience, permissions và mặc định Kinh Doanh cho sales', () => {
    assert.equal(resolveDemoRole({
        id: 'SAL-001',
        category: 'SALES',
        audience: ['Nhân viên bán hàng'],
        permissions: [{ module: 'SALES', action: 'view' }, { module: 'SALES', action: 'create' }],
    }), DEMO_ROLES.SALES);

    assert.equal(resolveDemoRole({
        id: 'SAL-020',
        category: 'SALES',
        audience: ['Kế toán'],
        permissions: [{ module: 'SALES', action: 'view' }, { module: 'FINANCE', action: 'create' }],
    }), DEMO_ROLES.ACCOUNTANT);

    assert.equal(resolveDemoRole({
        id: 'SAL-013',
        category: 'SALES',
        audience: ['Nhân viên bán hàng'],
        permissions: [{ module: 'SALES', action: 'create' }, { module: 'USERS', action: 'view' }],
    }), DEMO_ROLES.ADMIN);

    assert.equal(resolveDemoRole({
        id: 'INV-001',
        permissions: [{ module: 'INVENTORY', action: 'view' }],
    }), DEMO_ROLES.WAREHOUSE);

    assert.equal(resolveDemoRole({
        id: 'HR-001',
        audience: ['Nhân sự'],
    }), DEMO_ROLES.HR);

    assert.equal(resolveDemoRole({ category: 'SALES' }), DEMO_ROLES.SALES);
    assert.equal(resolveDemoRole({ role: 'kế toán', category: 'SALES' }), DEMO_ROLES.ACCOUNTANT);
});

test('scenarios parseScenario kiểm tra thao tác hợp lệ, từ chối CSS selector và giới hạn 30s', async () => {
    const valid = parseScenario('SAL-999', {
        route: '/sales',
        steps: [
            { stepIndex: 0, file: 'SAL-999-step-01-vi.png', actions: [{ type: 'goto', path: '/sales' }] },
            { stepIndex: 1, actions: [{ type: 'click', role: 'button', name: /Tạo/i }] },
        ],
    });
    assert.equal(valid.maxVideoSeconds, 30);
    assert.equal(valid.steps.length, 2);

    assert.throws(() => parseScenario('SAL-BAD-1', {
        steps: [{ stepIndex: 0, actions: [{ type: 'click', selector: '.ant-btn' }] }],
    }), /selector CSS/i);

    assert.throws(() => parseScenario('SAL-BAD-2', {
        steps: [{ stepIndex: 0, actions: [{ type: 'eval', code: 'x' }] }],
    }), /không hỗ trợ/i);

    assert.throws(() => parseScenario('SAL-BAD-3', {
        maxVideoSeconds: 45,
        steps: [{ stepIndex: 0, actions: [] }],
    }), /<= 30s/);

    const salesScenarios = await loadScenarios(join(directory, 'scenarios', 'sales.mjs'));
    assert.ok(salesScenarios.size >= 20);
    for (const scenario of salesScenarios.values()) {
        assert.ok(scenario.maxVideoSeconds <= MAX_VIDEO_SECONDS);
    }

    const processScenarios = await loadScenarios(join(directory, 'scenarios', 'processes.mjs'));
    assert.equal(processScenarios.size, 16);
    for (const scenario of processScenarios.values()) {
        assert.ok(scenario.maxVideoSeconds <= MAX_VIDEO_SECONDS);
    }

    const industryScenarios = await loadScenarios(join(directory, 'scenarios', 'industries.mjs'));
    assert.equal(industryScenarios.size, 7);
    for (const scenario of industryScenarios.values()) {
        assert.ok(scenario.maxVideoSeconds <= MAX_VIDEO_SECONDS);
    }
});

test('video giữ nguyên video <= 30s và tính tăng tốc hợp lý khi vượt 30s', () => {
    const ok = computeVideoSpeedup(27.6);
    assert.equal(ok.needsSpeedup, false);
    assert.equal(ok.speed, 1);
    assert.equal(ok.withinLimit, true);

    const exact = computeVideoSpeedup(30);
    assert.equal(exact.needsSpeedup, false);

    const over = computeVideoSpeedup(45);
    assert.equal(over.needsSpeedup, true);
    assert.ok(over.speed > 1);
    assert.ok(over.estimatedDuration <= MAX_VIDEO_SECONDS);
    assert.equal(over.withinLimit, true);

    assert.equal(parseFfmpegDuration('  Duration: 00:01:05.42, start: 0.000000'), 65.42);
    assert.equal(parseFfmpegDuration('no duration'), null);
    assert.equal(computeItsscale(2), 0.5);
    assert.throws(() => computeItsscale(0), /không hợp lệ/);
});

test('apply hỗ trợ gắn thêm ảnh nhiều bước từ extraSteps và giữ idempotent', async t => {
    const repo = await fixture(t);
    await writeFile(join(repo, topics), source);
    await mkdir(join(repo, screenshotDir), { recursive: true });
    await writeFile(join(repo, screenshotDir, 'COR-001-step-01-vi.png'), 'step0');
    await writeFile(join(repo, screenshotDir, filename), 'step1');

    const count = await applyScreenshots(repo, {
        extraSteps: [{ articleId: 'COR-001', stepIndex: 0, file: 'COR-001-step-01-vi.png' }],
    });
    assert.equal(count, 2);
    const updated = await readFile(join(repo, topics), 'utf8');
    assert.match(updated, /image: '\/help\/screenshots\/COR-001-step-01-vi\.png'/);
    assert.match(updated, /image: '\/help\/screenshots\/COR-001-step-02-vi\.png'/);
    assert.equal(await applyScreenshots(repo, {
        extraSteps: [{ articleId: 'COR-001', stepIndex: 0, file: 'COR-001-step-01-vi.png' }],
    }), 0);
});

test('apply gắn ảnh cho bước viết trên một dòng và chạy lại không đổi', async t => {
    const repo = await fixture(t);
    const oneLine = `    {
        id: 'COR-001',
        steps: [
            // TODO(KH-014 screenshot): ${filename} — /orders, Nhân viên, chỉ xem
            { title: "Bước 1", description: "Mô tả, có dấu phẩy" },
            { title: "Bước 2" },
        ],
    },
`;
    await writeFile(join(repo, topics), oneLine);
    await mkdir(join(repo, screenshotDir), { recursive: true });
    await writeFile(join(repo, screenshotDir, filename), 'fixture');
    assert.equal(await applyScreenshots(repo), 1);
    const updated = await readFile(join(repo, topics), 'utf8');
    assert.match(updated, new RegExp(`\\{ image: '/help/screenshots/${filename}', title: "Bước 1"`));
    assert.doesNotMatch(updated, /TODO/);
    assert.equal(await applyScreenshots(repo), 0);
    assert.equal(await readFile(join(repo, topics), 'utf8'), updated);
});

test('kịch bản inventory hợp lệ và video dưới giới hạn', async () => {
    const invScenarios = await loadScenarios(join(directory, 'scenarios', 'inventory.mjs'));
    assert.equal(invScenarios.size, 24);
    for (const scenario of invScenarios.values()) {
        assert.ok(scenario.maxVideoSeconds <= MAX_VIDEO_SECONDS);
    }
    const inv015 = invScenarios.get('INV-015');
    assert.equal(inv015?.route, '/purchasing');
    assert.equal(inv015?.role, 'Admin');
    assert.ok(inv015?.steps[0]?.actions.some(a => a.type === 'fill' && a.value === 'Khách hàng Test 06'));
});

test('kịch bản projects và marketing hợp lệ và không dùng selector CSS', async () => {
    const directory = fileURLToPath(new URL('..', import.meta.url));
    const projects = await loadScenarios(join(directory, 'scenarios', 'projects.mjs'));
    const marketing = await loadScenarios(join(directory, 'scenarios', 'marketing.mjs'));
    assert.equal(projects.size, 9);
    assert.equal(marketing.size, 4);
    for (const scenario of [...projects.values(), ...marketing.values()]) {
        assert.ok(scenario.maxVideoSeconds <= MAX_VIDEO_SECONDS);
        assert.ok(scenario.steps.some(step => step.capture));
    }
});

test('kịch bản getting-started và roles hợp lệ, video ≤ 30s', async () => {
    const gs = await loadScenarios(fileURLToPath(new URL('../scenarios/getting-started.mjs', import.meta.url)));
    const roles = await loadScenarios(fileURLToPath(new URL('../scenarios/roles.mjs', import.meta.url)));
    assert.ok(gs.size >= 6);
    assert.equal(roles.size, 10);
    for (const s of [...gs.values(), ...roles.values()]) assert.ok(s.maxVideoSeconds <= 30);
    assert.equal(gs.get('GS-003')?.route, '/system/settings?tab=company', 'GS-003 chỉ quay tab đã duyệt (chủ duyệt 22/12)');
});

test('kịch bản production hợp lệ và có đủ 26 bài', async () => {
    const scenarios = await loadScenarios(fileURLToPath(new URL('../scenarios/production.mjs', import.meta.url)));
    assert.equal(scenarios.size, 26);
    for (const [id, sc] of scenarios) assert.match(id, /^PRD-\d{3}$/, id);
});

test('SIDEBAR_BLUR_CSS làm mờ thanh menu', async () => {
    const { SIDEBAR_BLUR_CSS } = await import('../scenarios.mjs');
    assert.match(SIDEBAR_BLUR_CSS, /blur\(/);
});

test('apply ưu tiên TODO sau bước không đánh số dù báo cáo trỏ vào bước đầu', async t => {
    const repo = await fixture(t);
    const file = 'COR-001-step-01-vi.webp';
    const options = { extraSteps: [{ articleId: 'COR-001', stepIndex: 0, file }] };
    const input = source.replace('Bước 1', 'Quyền thao tác').replace('Bước 2', '1. Mở đơn')
        .replace(filename, 'COR-001-step-01-vi.png');
    await writeFile(join(repo, topics), '');
    await writeFile(join(repo, article), input);
    await mkdir(join(repo, screenshotDir), { recursive: true });
    await writeFile(join(repo, screenshotDir, file), 'fixture');

    assert.equal(await applyScreenshots(repo, options), 1);
    const expected = input.replace(/            \/\/ TODO[^\n]+\n            \{\n/,
        "            {\n                image: '/help/screenshots/" + file + "',\n");
    assert.equal(await readFile(join(repo, article), 'utf8'), expected);
    assert.equal(await applyScreenshots(repo, options), 0);
    assert.equal(await readFile(join(repo, article), 'utf8'), expected);
});

test('extraSteps chỉ gắn theo số bước và giữ nguyên ảnh có sẵn', async t => {
    const repo = await fixture(t);
    const input = `    {
        id: 'COR-001',
        steps: [
            { title: 'Quyền thao tác' },
            { title: '1. Mở đơn', image: '/other.webp' },
            { stepNumber: 2, title: 'Xem đơn' },
        ],
    },
`;
    await writeFile(join(repo, topics), input);
    await mkdir(join(repo, screenshotDir), { recursive: true });
    const extraSteps = ['COR-001-step-01-vi.png', filename].map((file, stepIndex) =>
        ({ articleId: 'COR-001', file, stepIndex }));
    for (const { file } of extraSteps) await writeFile(join(repo, screenshotDir, file), 'fixture');
    assert.equal(await applyScreenshots(repo, { extraSteps }), 1);
    assert.equal(await readFile(join(repo, topics), 'utf8'),
        input.replace('{ stepNumber', "{ image: '/help/screenshots/" + filename + "', stepNumber"));
    assert.equal(await applyScreenshots(repo, { extraSteps }), 0);
});

test('Con trỏ không chặn click và được khôi phục khi chụp lỗi', async () => {
    const { CURSOR_SCRIPT, boxCenter, takeStill } = await import('../cursor-overlay.mjs');
    assert.match(CURSOR_SCRIPT, /pointer-events:none/);
    assert.match(CURSOR_SCRIPT, /mousedown/);
    assert.match(CURSOR_SCRIPT, /mousemove/);
    assert.deepEqual(boxCenter({ x: 1, y: 2, width: 8, height: 10 }), { x: 5, y: 7 });
    const calls = [];
    await assert.rejects(takeStill({
        video: () => ({}),
        evaluate: fn => calls.push(fn.toString()),
        screenshot: async () => { calls.push('shot'); throw new Error('capture failed'); },
    }), /capture failed/);
    assert.match(calls[0], /classList.add/);
    assert.equal(calls[1], 'shot');
    assert.match(calls[2], /classList.remove/);
});

test('expect chờ kết quả hiển thị, kịch bản cũ chỉ nhận cảnh báo', async () => {
    const { executeAction } = await import('../scenarios.mjs');
    const old = parseScenario('OLD', { steps: [{}] });
    assert.deepEqual(old.warnings, ['video-no-result']);
    assert.equal(old.resultHoldMs, 2500);
    assert.equal(old.allowSameOriginWrite, false);
    const action = { type: 'expect', role: 'alert', name: 'Đã lưu' };
    const scenario = parseScenario('NEW', { result: 'Đã lưu', resultHoldMs: 800, steps: [{ actions: [action] }] });
    assert.deepEqual(scenario.warnings, []);
    assert.equal(scenario.resultHoldMs, 800);
    assert.equal(scenario.result, 'Đã lưu');
    assert.throws(() => parseScenario('BAD', { steps: [{ actions: [{ type: 'expect' }] }] }));
    const loc = { first: () => loc, waitFor: opts => assert.deepEqual(opts, { state: 'visible', timeout: 123 }) };
    await executeAction({ getByRole: () => loc }, action, { timeout: 123 });
});

test('fill chỉ di chuột và gõ chậm khi quay', async () => {
    const { executeAction } = await import('../scenarios.mjs');
    const calls = [];
    const loc = {
        first: () => loc, waitFor() {}, scrollIntoViewIfNeeded: async () => {},
        boundingBox: () => ({ x: 1, y: 2, width: 8, height: 10 }),
        click: () => calls.push('click'), fill: value => calls.push(value),
        pressSequentially: (value, opts) => calls.push([value, opts.delay]),
    };
    const page = {
        getByLabel: () => loc, mouse: { move: (...args) => calls.push(args) },
        waitForTimeout: ms => calls.push(ms),
    };
    const action = { type: 'fill', label: 'Ghi chú', value: 'Demo' };
    await executeAction(page, action, {});
    assert.deepEqual(calls, ['Demo']);
    calls.length = 0;
    await executeAction(page, action, { recordVideo: true });
    assert.deepEqual(calls, [[5, 7, { steps: 15 }], 300, 'click', '', ['Demo', 40]]);
});

test('Chặn ghi nhạy cảm ngay cả trên demo', async () => {
    const { isBlockedMutationPath } = await import('../capture.mjs');
    for (const path of [
        'send-zns', 'zalo/send', 'send-email', 'smtp/send', 'sms', 'marketing/send',
        'marketing/campaigns/1/broadcast', 'shipping/booking', 'lalamove/book', 'ghn',
        'ghtk', 'ahamove', 'payments', 'payment', 'vnpay', 'momo', 'webhooks', 'webhook',
        'users', 'roles', 'permissions', 'settings/system', 'system/settings', 'api-keys',
        'sales/bulk-delete', 'sales/%64elete', 'ZNS', 'send-sms',
    ]) assert.equal(isBlockedMutationPath('/api/' + path), true, path);
    assert.equal(isBlockedMutationPath('/api/sales'), false);
});

test('SAL-001 lưu thật rồi kiểm tra thành công', async () => {
    const sales = await loadScenarios(join(directory, 'scenarios', 'sales.mjs'));
    const scenario = sales.get('SAL-001');
    assert.equal(scenario.allowSameOriginWrite, true);
    assert.ok(scenario.result);
    const actions = scenario.steps.flatMap(step => step.actions);
    assert.equal(actions.at(-2).type, 'click');
    assert.match('Lưu Thông Tin', actions.at(-2).name);
    assert.equal(actions.at(-1).type, 'expect');
    assert.equal(actions.at(-1).text, 'Tạo báo giá thành công');
});

test('Tab Cài đặt ít nhạy cảm: chỉ 5 bài đúng tab được qua, còn lại vẫn skip sensitive-settings', async () => {
    const { buildWorkItems, isAllowedSettingsRoute, isBlockedMutationPath } = await import('../capture.mjs');
    const { readAllArticleMetadata } = await import('../manifest.mjs');
    const admin = await loadScenarios(join(directory, 'scenarios', 'admin.mjs'));
    const started = await loadScenarios(join(directory, 'scenarios', 'getting-started.mjs'));
    const scenarios = new Map([...admin, ...started]);
    const metaMap = await readAllArticleMetadata();
    const allowed = {
        'ADM-002': 'print_branding', 'ADM-003': 'contracts', 'ADM-026': 'delivery_notice',
        'ADM-027': 'cost_formula', 'GS-003': 'company',
    };
    const run = async (map, ids) => {
        const saved = process.env.KH_SHOT_ARTICLES;
        process.env.KH_SHOT_ARTICLES = ids.join(',');
        try {
            return await buildWorkItems(map, metaMap);
        } finally {
            if (saved === undefined) delete process.env.KH_SHOT_ARTICLES;
            else process.env.KH_SHOT_ARTICLES = saved;
        }
    };

    for (const [id, tab] of Object.entries(allowed)) {
        const scenario = scenarios.get(id);
        assert.equal(scenario.route, `/system/settings?tab=${tab}`, id);
        assert.equal(scenario.allowSameOriginWrite, false, id);
        assert.equal(scenario.warnings.length, 0, id);
        assert.ok(scenario.result, id);
        const [task] = await run(new Map([[id, scenario]]), [id]);
        assert.equal(task.status, undefined, `${id} không được skip`);
    }

    const variants = (id, tab) => {
        const base = scenarios.get(id);
        const withRoute = route => new Map([[id, { ...base, route }]]);
        const gotoElsewhere = {
            ...base,
            steps: [{ ...base.steps[0], actions: [{ type: 'goto', path: '/system/settings?tab=email' }] }, ...base.steps.slice(1)],
        };
        return [
            withRoute('/system/settings'),
            withRoute('/system/settings?tab=email'),
            withRoute(`/system/settings?tab=${tab}&x=1`),
            withRoute(`/system/settings?tab=${tab}#smtp`),
            new Map([[id, gotoElsewhere]]),
        ];
    };
    for (const [id, tab] of Object.entries(allowed)) {
        for (const map of variants(id, tab)) {
            const [task] = await run(map, [id]);
            assert.equal(task.status, 'skip', id);
            assert.equal(task.reason, 'sensitive-settings', id);
        }
    }

    // Bài khác (kể cả ADM-004/005/021/022) không được dùng tab của bài được phép.
    for (const other of ['ADM-004', 'ADM-005', 'ADM-018', 'ADM-020', 'ADM-021', 'ADM-022', 'ADM-024', 'ADM-028', 'COR-009', 'GS-012']) {
        for (const tab of Object.values(allowed)) {
            assert.equal(isAllowedSettingsRoute(other, `/system/settings?tab=${tab}`), false, other);
        }
        const fake = new Map([[other, { ...scenarios.get('ADM-002'), route: '/system/settings?tab=print_branding' }]]);
        const [task] = await run(fake, [other]);
        assert.equal(task.status, 'skip', other);
        assert.equal(task.reason, 'sensitive-settings', other);
    }

    assert.equal(isBlockedMutationPath('/api/system/settings'), true);
    assert.equal(isBlockedMutationPath('/api/settings/system'), true);
});

test('Làm mờ ô nhạy cảm theo name/id/nhãn', async () => {
    const { isSensitiveFieldText, SENSITIVE_FIELD_CSS } = await import('../sensitive-blur.mjs');
    for (const text of ['api_key', 'SMTP_HOST', 'client-secret', 'accessToken', 'Mật khẩu', 'password', 'COMPANY_BANK_ACCOUNT']) {
        assert.equal(isSensitiveFieldText(text), true, text);
    }
    for (const text of ['COMPANY_NAME', 'Tên Doanh Nghiệp', 'Địa Chỉ']) assert.equal(isSensitiveFieldText(text), false, text);
    assert.match(SENSITIVE_FIELD_CSS, /input\[type="password"\]/);
});

test('kịch bản AI-008/009/012 hợp lệ, cần S13 và fixture ảnh giả tồn tại', async () => {
    const { existsSync } = await import('node:fs');
    const ai = await loadScenarios(join(directory, 'scenarios', 'ai.mjs'));
    for (const id of ['AI-008', 'AI-009', 'AI-012']) {
        const scenario = ai.get(id);
        assert.ok(scenario, id);
        assert.ok(scenario.maxVideoSeconds <= 120);
        assert.ok(scenario.steps.some(step => step.actions.some(a => a.type === 'expect')), `${id} cần kết quả hiển thị`);
    }
    assert.equal(ai.get('AI-008').allowSameOriginWrite, false);
    assert.equal(ai.get('AI-009').allowSameOriginWrite, true);
    assert.ok(existsSync(join(directory, 'fixtures', 'demo-supplier-quote.png')));
});

test('ADM-032 dùng tab operations hợp lệ và chỉ cho phép ghi ONLINE_ORDER_REQUIRE_STOCK', async () => {
    const { SETTINGS_TAB_ALLOWLIST, isAllowedSettingsRoute, buildWorkItems } = await import('../capture.mjs');
    const { readAllArticleMetadata } = await import('../manifest.mjs');
    assert.equal(SETTINGS_TAB_ALLOWLIST.get('ADM-032'), 'operations');
    assert.equal(isAllowedSettingsRoute('ADM-032', '/system/settings?tab=operations'), true);
    const admin = await loadScenarios(join(directory, 'scenarios', 'admin.mjs'));
    const scenario = admin.get('ADM-032');
    assert.ok(scenario);
    assert.equal(scenario.route, '/system/settings?tab=operations');
    assert.equal(scenario.allowSameOriginWrite, true);
    assert.deepEqual(scenario.allowedConfigKeys, ['ONLINE_ORDER_REQUIRE_STOCK']);
    const metaMap = await readAllArticleMetadata();
    const saved = process.env.KH_SHOT_ARTICLES;
    process.env.KH_SHOT_ARTICLES = 'ADM-032';
    try {
        const [task] = await buildWorkItems(admin, metaMap);
        assert.equal(task.status, undefined);
    } finally {
        if (saved === undefined) delete process.env.KH_SHOT_ARTICLES;
        else process.env.KH_SHOT_ARTICLES = saved;
    }
});
