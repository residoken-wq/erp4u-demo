import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { checkEvidence } from '../kh-evidence-check.mjs';
import { parseArticles } from '../kh-manifest.mjs';

test('extracts only article-level evidence, including comments and both quote styles', () => {
  const articles = parseArticles(`export const topics = [
    { id: 'A', steps: [{ evidence: ['ignored:1'] }],
      evidence: ['one.ts:1', /* source */ "two.ts:2",] },
    { id: 'B', summary: 'evidence: ["ignored:1"]' },
  ];`, { includeEvidence: true });
  assert.deepEqual(articles.map(({ id, evidence }) => [id, evidence]), [
    ['A', ['one.ts:1', 'two.ts:2']],
    ['B', undefined],
  ]);
  assert.throws(() => parseArticles("[{id: 'A', evidence: refs}]", { includeEvidence: true }),
    /Expected literal evidence array/);
});

test('reports missing, malformed, escaping and out-of-range evidence by article', t => {
  const root = mkdtempSync(join(process.cwd(), '.kh-evidence-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'two.ts'), 'first\r\nsecond\r\n');
  writeFileSync(join(root, 'empty.ts'), '');
  writeFileSync(join(root, 'single.ts'), 'no final newline');
  mkdirSync(join(root, 'folder'));
  const [good, bad, none] = checkEvidence(root, [
    { id: 'A', evidence: ['two.ts:1', 'two.ts:2', 'single.ts:1'] },
    { id: 'B', evidence: ['two.ts:3', 'empty.ts:1', 'missing.ts:1', 'two.ts:0', '../outside.ts:1', 'folder:1'] },
    { id: 'C' },
  ]);
  assert.deepEqual(good, { id: 'A', total: 3, errors: [] });
  assert.deepEqual(none, { id: 'C', total: 0, errors: [] });
  assert.equal(bad.total, 6);
  assert.deepEqual(bad.errors, [
    'two.ts:3: file has 2 lines',
    'empty.ts:1: file has 0 lines',
    'missing.ts:1: ENOENT',
    'two.ts:0: expected path:positive-line',
    '../outside.ts:1: expected a worktree-relative path',
    'folder:1: target is not a file',
  ]);
});
