import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  parseRunnerArgs,
  readNodeTestFiles,
  runNodeTests,
  validateNodeTestFiles,
} from '../run-node-tests.mjs';

function createTempFrontend(files, nodeTestFiles) {
  const root = mkdtempSync(join(tmpdir(), 'fe-test-runner-'));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'tmp-fe', nodeTestFiles }, null, 2),
    'utf8',
  );
  for (const relPath of files) {
    const fullPath = join(root, relPath);
    mkdirSync(join(fullPath, '..'), { recursive: true });
    writeFileSync(fullPath, 'import test from "node:test";\n', 'utf8');
  }
  return root;
}

test('validateNodeTestFiles passes when registered and disk files match', () => {
  const root = createTempFrontend(
    ['src/a.test.ts', 'src/nested/b.test.ts', 'src/helper.ts'],
    ['src/a.test.ts', 'src/nested/b.test.ts'],
  );
  try {
    const result = validateNodeTestFiles(root);
    assert.deepEqual(result, {
      ok: true,
      duplicateFiles: [],
      missingFiles: [],
      unregisteredFiles: [],
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('validateNodeTestFiles detects missing and unregistered *.test.ts files', () => {
  const root = createTempFrontend(
    ['src/a.test.ts', 'src/unregistered.test.ts'],
    ['src/a.test.ts', 'src/missing.test.ts'],
  );
  try {
    const result = validateNodeTestFiles(root);
    assert.equal(result.ok, false);
    assert.deepEqual(result.missingFiles, ['src/missing.test.ts']);
    assert.deepEqual(result.unregisteredFiles, ['src/unregistered.test.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('parseRunnerArgs supports filtering specific file and preserves flags', () => {
  const registered = ['src/utils/__tests__/a.test.ts', 'src/utils/__tests__/b.test.ts'];
  const parsed = parseRunnerArgs(
    ['--test-name-pattern', 'my test', 'src\\utils\\__tests__\\a.test.ts'],
    registered,
  );
  assert.equal(parsed.hasFilters, true);
  assert.deepEqual(parsed.flagArgs, ['--test-name-pattern', 'my test']);
  assert.deepEqual(parsed.selectedFiles, ['src/utils/__tests__/a.test.ts']);
});

test('runNodeTests spawns node directly without shell and forwards exit code', async () => {
  const root = createTempFrontend(['src/a.test.ts', 'src/b.test.ts'], ['src/a.test.ts', 'src/b.test.ts']);
  const calls = [];
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('exit', 2, null));
    return child;
  };

  try {
    const code = await runNodeTests({
      rootDir: root,
      rawArgs: [],
      spawnFn: fakeSpawn,
      execPath: '/fake/node',
    });
    assert.equal(code, 2);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, '/fake/node');
    assert.deepEqual(calls[0].args, [
      '--experimental-transform-types',
      '--test',
      'src/a.test.ts',
      'src/b.test.ts',
    ]);
    assert.equal(calls[0].opts.stdio, 'inherit');
    assert.equal(calls[0].opts.cwd, root);
    assert.equal('shell' in calls[0].opts, false);
    assert.deepEqual(readNodeTestFiles(root), ['src/a.test.ts', 'src/b.test.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
