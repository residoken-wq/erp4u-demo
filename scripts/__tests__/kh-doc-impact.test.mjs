import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const script = resolve('scripts/kh-doc-impact.mjs');
const salesPage = 'frontend/src/pages/SalesPage.tsx';
const help = 'frontend/src/data/help/';

function run(input, args = [], cwd) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, input, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  return result;
}

test('báo đúng bài sử dụng evidence của SalesPage và trả mã 1', () => {
  const result = run(salesPage);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^[1-9]\d* bài hướng dẫn có thể bị ảnh hưởng:/);
  assert.match(result.stdout, /^- SAL-006 — Tạo đơn hàng bán đầu tiên \(review\): frontend\/src\/pages\/SalesPage\.tsx:\d+(?:,|$)/m);
  assert.doesNotMatch(result.stdout, /^- COR-001 /m);
});

test('đọc danh sách và mô tả PR từ file, chỉ chấp nhận lý do đủ dài', () => {
  const folder = mkdtempSync('scripts/__tests__/kh-doc-impact-');
  const files = join(folder, 'files.txt');
  const body = join(folder, 'body.txt');
  try {
    writeFileSync(files, salesPage + '\r\n');
    writeFileSync(body, 'Mô tả PR\r\ndocs-impact: none — Chỉ đổi tên biến nội bộ.\r\n');
    const args = ['--files', files, '--body', body];
    const waived = run('', args);
    assert.equal(waived.status, 0);
    assert.match(waived.stdout, /OK: Mô tả PR có lý do miễn/);
    writeFileSync(body, 'docs-impact: none — quá ngắn    \n');
    assert.equal(run('', args).status, 1);
  } finally {
    unlinkSync(files);
    unlinkSync(body);
    rmdirSync(folder);
  }
});

test('miễn kiểm tra khi PR sửa các file chứa bài bị ảnh hưởng', () => {
  // Mọi file bài hiện có (bài ở file articles/* khác cũng có thể trích SalesPage)
  const articleFiles = readdirSync(help + 'articles').filter(f => f.endsWith('.ts')).map(f => help + 'articles/' + f);
  const updated = [salesPage, help + 'helpTopicsData.ts', ...articleFiles];
  assert.equal(run(updated.slice(0, 2).join('\n')).status, 1);
  const result = run(updated.join('\n'));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /OK: PR đã sửa các file/);
});

test('bỏ qua evidence của repo erp4u-cloud', () => {
  const result = run('erp4u-cloud/src/premium/designs/designs.controller.ts');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Không có bài hướng dẫn bị ảnh hưởng/);
});

const app = 'frontend/src/App.tsx';

function runDiff(t, evidence, patch, args = []) {
  const cwd = mkdtempSync('scripts/__tests__/kh-doc-impact-');
  t.after(() => rmSync(cwd, { recursive: true }));
  mkdirSync(join(cwd, help, 'articles'), { recursive: true });
  writeFileSync(join(cwd, help, 'helpTopicsData.ts'), `[
  {
    id: 'DEMO-001',
    evidence: [${JSON.stringify(evidence)}],
  },
]`);
  writeFileSync(join(cwd, 'test.diff'), patch);
  return run('', ['--diff', 'test.diff', ...args], cwd);
}

function appDiff(hunk, target = 'b/' + app) {
  return `diff --git a/${app} b/${app}\n--- a/${app}\n+++ ${target}\n${hunk}\n`;
}

test('bỏ qua hunk ngoài cửa sổ và tính cả biên của cửa sổ', t => {
  const patch = appDiff('@@ -116 +116 @@\n-old\n+new');
  const far = runDiff(t, app + ':100', patch);
  assert.equal(far.status, 0);
  assert.doesNotMatch(far.stdout, /DEMO-001/);
  const near = runDiff(t, app + ':100', patch, ['--window', '16']);
  assert.equal(near.status, 1);
  assert.ok(near.stdout.includes(app + ':100'));
});

test('so khớp dòng bị xoá ở phía cũ và bỏ qua khoảng có độ dài 0', t => {
  const patch = appDiff('@@ -100,2 +99,0 @@\n-old\n-old');
  assert.equal(runDiff(t, app + ':101', patch, ['--window', '0']).status, 1);
  assert.equal(runDiff(t, app + ':99', patch, ['--window', '0']).status, 0);
});

test('so khớp dòng thêm ở phía mới với cuối khoảng evidence', t => {
  const patch = appDiff('@@ -0,0 +120,2 @@\n+new\n+new');
  const result = runDiff(t, app + ':100-120', patch, ['--window', '0']);
  assert.equal(result.status, 1);
  assert.ok(result.stdout.includes(app + ':100-120'));
});

test('so khớp cả file khi evidence thiếu dòng, file bị xoá hoặc đổi tên', t => {
  assert.equal(runDiff(t, app, appDiff('@@ -1 +1 @@\n-old\n+new')).status, 1);
  assert.equal(runDiff(t, app + ':100', appDiff('@@ -1 +0,0 @@\n-old', '/dev/null')).status, 1);

  const renamed = 'frontend/src/Renamed.tsx';
  const patch = `diff --git a/${app} b/${renamed}\nsimilarity index 100%\nrename from ${app}\nrename to ${renamed}\n`;
  assert.equal(runDiff(t, app + ':100', patch).status, 1);
  assert.equal(runDiff(t, renamed + ':100', patch).status, 1);
});
