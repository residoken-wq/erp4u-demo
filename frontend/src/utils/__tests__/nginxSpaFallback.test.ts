import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const conf = readFileSync(new URL('../../../nginx.conf', import.meta.url), 'utf8');

test('SPA fallback không thử thư mục ($uri/) để /help không bị 403', () => {
  const lines = conf.split('\n').filter(line => /^\s*try_files\s/.test(line));
  assert.ok(lines.length > 0, 'nginx.conf phải có try_files cho route SPA');
  for (const line of lines) {
    assert.doesNotMatch(line, /\$uri\//, `try_files không được chứa $uri/: ${line.trim()}`);
    assert.match(line, /\/index\.html;\s*$/, `try_files phải rơi về /index.html: ${line.trim()}`);
  }
});
