import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPosBankLinesHtml, buildQuoteBankInfoHtml } from '../printBankInfoHtml.ts';
import { escapeHtml } from '../sanitizeHtml.ts';

const XSS = '<img src=x onerror=alert(1)>';

test('escapeHtml escapes HTML special characters', () => {
  assert.equal(escapeHtml(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});

test('quotation bank block escapes bank name, account, holder and transfer content', () => {
  const html = buildQuoteBankInfoHtml(
    { bankName: XSS, bankAccount: `123"><script>x</script>`, bankHolder: XSS, transferContent: XSS },
    '#0050b3',
  );
  assert.ok(!html.includes('<img'), html);
  assert.ok(!html.includes('<script'), html);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('color:#0050b3;'));
});

test('POS bank lines escape bank name, account and holder', () => {
  const html = buildPosBankLinesHtml({ bankName: XSS, bankAccount: '0123456789', bankHolder: XSS });
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('STK: 0123456789'));
});

test('POS bank lines omit empty name/holder', () => {
  const html = buildPosBankLinesHtml({ bankName: '', bankAccount: '0123456789', bankHolder: null });
  assert.ok(!html.includes('Chủ TK'));
  assert.ok(!html.includes('#555'));
});
