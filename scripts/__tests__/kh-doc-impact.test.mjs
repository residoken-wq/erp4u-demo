import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const script = 'scripts/kh-doc-impact.mjs';
const salesPage = 'frontend/src/pages/SalesPage.tsx';
const help = 'frontend/src/data/help/';

function run(input, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  return result;
}

test('báo đúng bài sử dụng evidence của SalesPage và trả mã 1', () => {
  const result = run(salesPage);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^[1-9]\d* bài hướng dẫn có thể bị ảnh hưởng:/);
  assert.match(result.stdout, /^- SAL-006 — Tạo đơn hàng bán đầu tiên \(review\): frontend\/src\/pages\/SalesPage\.tsx$/m);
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
