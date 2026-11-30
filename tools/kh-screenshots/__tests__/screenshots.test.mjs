import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { scanSource, readSources } from '../manifest.mjs';
import { applyScreenshots, screenshotDir } from '../apply.mjs';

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
