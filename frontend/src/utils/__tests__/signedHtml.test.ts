import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { resolveHtmlFiles } from '../signedHtml.ts';

const doc = new JSDOM('').window.document;

test('legacy uploads and unrelated HTML remain unchanged', async () => {
  const html = '<img src="/uploads/demo.png"><a href="https://example.com">Demo</a>';
  assert.equal(await resolveHtmlFiles(html, async () => assert.fail(), false, doc), html);
});

test('deduplicates private files across images and links, keeps signatures intact', async () => {
  const html = "<IMG SRC = '/api/files/demo'><a href=/api/files/demo>Demo</a><img src='/uploads/demo'>";
  const calls: string[] = [];
  const signed = '/api/files/s/demo?exp=1&sig=demo';
  const result = await resolveHtmlFiles(html, async url => {
    calls.push(url);
    return signed;
  }, false, doc);
  assert.deepEqual(calls, ['/api/files/demo']);
  const fragment = JSDOM.fragment(result);
  assert.equal(fragment.querySelector('img')?.getAttribute('src'), signed);
  assert.equal(fragment.querySelector('a')?.getAttribute('href'), signed);
  assert.equal(fragment.lastElementChild?.getAttribute('src'), '/uploads/demo');
});

test('isolates failed files for viewing but rejects incomplete edits and prints', async () => {
  const html = '<img src="/api/files/demo"><a href="/api/files/other">Demo</a>';
  const resolve = async (url: string) => {
    if (url.endsWith('/demo')) throw new Error('denied');
    return '/api/files/s/other';
  };
  const result = await resolveHtmlFiles(html, resolve, false, doc);
  assert.equal(result, '<img><a href="/api/files/s/other">Demo</a>');
  await assert.rejects(resolveHtmlFiles(html, resolve, true, doc), /denied/);
});
