import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { transform } from 'esbuild';
import { renderToStaticMarkup } from 'react-dom/server';

test('list notice reports actual visible rows even when open records exceed the cap', async () => {
    const source = await readFile(new URL('../../components/hr/useTabList.tsx', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', jsx: 'automatic', format: 'cjs' });
    const mod = { exports: {} as any };
    new Function('module', 'require', code)(mod, createRequire(import.meta.url));
    const { listNotice } = mod.exports;
    const page = { items: Array(501), total: 507, limit: 500, truncated: true };
    assert.equal(renderToStaticMarkup(listNotice(page)), '<p role="status">Đang hiện 501/507</p>');
    assert.equal(renderToStaticMarkup(listNotice({ ...page, total: 501, truncated: false })), '');
    assert.equal(renderToStaticMarkup(listNotice(undefined)), '');
});
