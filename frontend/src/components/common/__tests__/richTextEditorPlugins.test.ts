import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../RichTextEditor.tsx', import.meta.url), 'utf8');

test('extraPlugins của CKEditor không dùng arrow function (CKEditor gọi new Plugin(editor))', () => {
  const blocks = src.match(/extraPlugins\s*:\s*\[[^\]]*/g) ?? [];
  assert.ok(blocks.length > 0, 'RichTextEditor phải khai báo extraPlugins');
  for (const block of blocks) {
    assert.doesNotMatch(block, /=>\s*\{/, `extraPlugins chứa arrow function: ${block.slice(0, 80)}`);
  }
});
