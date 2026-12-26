import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuoteComposerPath, resolveQuoteComposerBack } from '../quoteComposerNav.ts';

test('resolveQuoteComposerBack: có lịch sử điều hướng trong app (idx > 0) ⇒ lùi 1 bước', () => {
  assert.deepEqual(resolveQuoteComposerBack(1), { kind: 'back' });
  assert.deepEqual(resolveQuoteComposerBack(5), { kind: 'back' });
});

test('resolveQuoteComposerBack: mở trực tiếp hoặc thiếu idx ⇒ quay về /sales', () => {
  assert.deepEqual(resolveQuoteComposerBack(0), { kind: 'path', path: '/sales' });
  assert.deepEqual(resolveQuoteComposerBack(-1), { kind: 'path', path: '/sales' });
  assert.deepEqual(resolveQuoteComposerBack(Number.NaN), { kind: 'path', path: '/sales' });
  assert.deepEqual(resolveQuoteComposerBack(undefined), { kind: 'path', path: '/sales' });
  assert.deepEqual(resolveQuoteComposerBack(null), { kind: 'path', path: '/sales' });
});

test('buildQuoteComposerPath: chấp nhận new và các id hợp lệ', () => {
  assert.equal(buildQuoteComposerPath('new'), '/quotes/new');
  assert.equal(buildQuoteComposerPath(12), '/quotes/12');
  assert.equal(buildQuoteComposerPath(0), '/quotes/0');
  assert.equal(buildQuoteComposerPath('42'), '/quotes/42');
  assert.equal(buildQuoteComposerPath('SO-TEST-0001'), '/quotes/SO-TEST-0001');
  assert.equal(buildQuoteComposerPath('quote_draft_1'), '/quotes/quote_draft_1');
});

test('buildQuoteComposerPath: từ chối giá trị rỗng và id chứa ký tự không hợp lệ', () => {
  assert.equal(buildQuoteComposerPath(null), null);
  assert.equal(buildQuoteComposerPath(undefined), null);
  assert.equal(buildQuoteComposerPath(''), null);
  assert.equal(buildQuoteComposerPath('   '), null);
  assert.equal(buildQuoteComposerPath('a/b'), null);
  assert.equal(buildQuoteComposerPath('../sales'), null);
  assert.equal(buildQuoteComposerPath('12?tab=1'), null);
  assert.equal(buildQuoteComposerPath('12#hash'), null);
  assert.equal(buildQuoteComposerPath('SO TEST 01'), null);
});
