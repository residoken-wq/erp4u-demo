import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parseHunks, remapLine, runRemap } from '../kh-evidence-remap.mjs';

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

test('parseHunks and remapLine handle insertions, edits, deletions, and renames', () => {
  const hunks = parseHunks([
    '@@ -0,0 +1,2 @@',
    '+header1',
    '+header2',
    '@@ -3,0 +5,1 @@',
    '+inserted',
    '@@ -5,2 +8,3 @@',
    '-old5',
    '-old6',
    '+new8',
    '+new9',
    '+new10',
    '@@ -8,2 +12,0 @@',
    '-del8',
    '-del9',
  ].join('\n'));

  assert.deepEqual(remapLine('a.ts', 1, hunks), { status: 'moved', path: 'a.ts', line: 3 });
  assert.deepEqual(remapLine('a.ts', 3, hunks), { status: 'moved', path: 'a.ts', line: 5 });
  assert.deepEqual(remapLine('a.ts', 4, hunks), { status: 'moved', path: 'a.ts', line: 7 });
  assert.deepEqual(remapLine('a.ts', 5, hunks), { status: 'changed', path: 'a.ts', line: 5 });
  assert.deepEqual(remapLine('a.ts', 6, hunks), { status: 'changed', path: 'a.ts', line: 6 });
  assert.deepEqual(remapLine('a.ts', 7, hunks), { status: 'moved', path: 'a.ts', line: 11 });
  assert.deepEqual(remapLine('a.ts', 8, hunks), { status: 'changed', path: 'a.ts', line: 8 });
  assert.deepEqual(remapLine('a.ts', 10, hunks), { status: 'moved', path: 'a.ts', line: 12 });
  assert.deepEqual(remapLine('a.ts', 10, [], 'b.ts'), { status: 'moved', path: 'b.ts', line: 10 });
  assert.deepEqual(remapLine('a.ts', 10, []), { status: 'unchanged', path: 'a.ts', line: 10 });
});

test('runRemap remaps moved, changed, renamed, and gone evidence in a temp git repo', t => {
  const root = mkdtempSync(join(process.cwd(), '.kh-remap-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  git(root, ['init']);
  git(root, ['config', 'user.email', 'demo@example.com']);
  git(root, ['config', 'user.name', 'Demo']);

  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'frontend/src/data/help/articles'), { recursive: true });
  mkdirSync(join(root, 'docs/knowledge-hub'), { recursive: true });

  writeFileSync(join(root, 'src/a.ts'), 'l1\nl2\nl3\nl4\nl5\n');
  writeFileSync(join(root, 'src/rename.ts'), Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
  writeFileSync(join(root, 'src/gone.ts'), 'bye\n');
  git(root, ['add', '.']);
  git(root, ['commit', '-m', 'base']);
  const baseSha = git(root, ['rev-parse', '--short=7', 'HEAD']);

  // Modify files in second commit
  writeFileSync(join(root, 'src/a.ts'), 'top\nl1\nl2\nl3-edited\nl4\nl5\n');
  git(root, ['mv', 'src/rename.ts', 'src/renamed.ts']);
  writeFileSync(join(root, 'src/renamed.ts'), 'head\n' + Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
  git(root, ['rm', 'src/gone.ts']);

  const helpTopics = `export const HELP_TOPICS = [\n  {\n    id: 'A-1',\n    verifiedAt: { sha: '${baseSha}', date: '2026-11-30' },\n    evidence: [\n      'src/a.ts:1',\n      'src/a.ts:5',\n      'src/rename.ts:10',\n    ],\n  },\n];\n`;
  const articleFile = `export const TEST_ARTICLES = [\n  {\n    id: "A-2",\n    verifiedAt: {"sha":"${baseSha}","date":"2026-11-30"},\n    evidence: [\n      "src/a.ts:3",\n      "src/gone.ts:1",\n    ],\n  },\n];\n`;
  writeFileSync(join(root, 'frontend/src/data/help/helpTopicsData.ts'), helpTopics);
  writeFileSync(join(root, 'frontend/src/data/help/articles/test.ts'), articleFile);
  writeFileSync(
    join(root, 'docs/knowledge-hub/article-inventory.csv'),
    '"id","source_evidence"\n"A-1","frontend/src/data/help/helpTopicsData.ts:99"\n"A-2","src/a.ts:5"\n',
  );
  git(root, ['add', '.']);
  git(root, ['commit', '-m', 'changes']);
  const headSha = git(root, ['rev-parse', '--short=7', 'HEAD']);

  // Dry run
  const dry = runRemap({ root, write: false, date: '2026-12-03' });
  assert.deepEqual(dry.stats, { unchanged: 0, moved: 3, changed: 1, gone: 1 });
  assert.deepEqual(dry.verifiedArticles, ['A-1']);
  assert.equal(dry.unresolved.length, 2);

  // Write run
  const written = runRemap({ root, write: true, date: '2026-12-03' });
  assert.equal(written.csvUpdated, 2);

  const updatedTopics = readFileSync(join(root, 'frontend/src/data/help/helpTopicsData.ts'), 'utf8');
  assert.match(updatedTopics, new RegExp(`sha: '${headSha}', date: '2026-12-03'`));
  assert.match(updatedTopics, /'src\/a\.ts:2'/);
  assert.match(updatedTopics, /'src\/a\.ts:6'/);
  assert.match(updatedTopics, /'src\/renamed\.ts:11'/);

  const updatedArticle = readFileSync(join(root, 'frontend/src/data/help/articles/test.ts'), 'utf8');
  assert.match(updatedArticle, new RegExp(`"sha":"${baseSha}","date":"2026-11-30"`));
  assert.match(updatedArticle, /"src\/a\.ts:3"/);
  assert.match(updatedArticle, /"src\/gone\.ts:1"/);

  const updatedCsv = readFileSync(join(root, 'docs/knowledge-hub/article-inventory.csv'), 'utf8');
  assert.match(updatedCsv, /"A-1","frontend\/src\/data\/help\/helpTopicsData\.ts:2"/);
  assert.match(updatedCsv, /"A-2","src\/a\.ts:6"/);
});
