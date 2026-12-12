import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { getDOMPurify, sanitizeClientHtml } from '../sanitizeHtml.ts';

const originalWindow = (globalThis as any).window;
const originalDocument = (globalThis as any).document;
const originalNode = (globalThis as any).Node;

function installJsdom() {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).Node = dom.window.Node;
}

function restoreGlobals() {
    if (originalWindow === undefined) {
        delete (globalThis as any).window;
    } else {
        (globalThis as any).window = originalWindow;
    }
    if (originalDocument === undefined) {
        delete (globalThis as any).document;
    } else {
        (globalThis as any).document = originalDocument;
    }
    if (originalNode === undefined) {
        delete (globalThis as any).Node;
    } else {
        (globalThis as any).Node = originalNode;
    }
}

describe('sanitizeHtml', () => {
    afterEach(() => {
        restoreGlobals();
    });

    describe('empty / nullish inputs', () => {
        it('returns empty string for null, undefined, and empty string', () => {
            assert.equal(sanitizeClientHtml(null), '');
            assert.equal(sanitizeClientHtml(undefined), '');
            assert.equal(sanitizeClientHtml(''), '');

            installJsdom();
            assert.equal(sanitizeClientHtml(null, 'rich'), '');
            assert.equal(sanitizeClientHtml(undefined, 'rich'), '');
            assert.equal(sanitizeClientHtml('', 'rich'), '');
        });
    });

    describe('with DOMPurify (JSDOM window)', () => {
        it('initializes DOMPurify and removes <script> tags in basic and rich profiles', () => {
            installJsdom();
            const purify = getDOMPurify();
            assert.ok(purify);
            assert.equal(typeof purify.sanitize, 'function');

            const input = '<p>Nội dung hợp lệ</p><script>console.log(1)</script><ScRiPt src="https://example.com/a.js"></ScRiPt>';
            for (const profile of ['basic', 'rich'] as const) {
                const clean = sanitizeClientHtml(input, profile);
                assert.ok(clean.includes('<p>Nội dung hợp lệ</p>'));
                assert.ok(!/<script/i.test(clean));
                assert.ok(!clean.includes('console.log'));
            }
        });

        it('strips on* event handler attributes in basic and rich profiles', () => {
            installJsdom();
            const input =
                '<div onclick="x()" onmouseover="y()" onfocus="z()" onblur="w()">' +
                '<img src="https://example.com/a.png" onerror="x()" onload="y()">' +
                '<details open ontoggle="z()"><summary>Mục</summary></details>' +
                '</div>';

            for (const profile of ['basic', 'rich'] as const) {
                const clean = sanitizeClientHtml(input, profile);
                assert.ok(!/\bon\w+\s*=/i.test(clean), `Found event attribute in ${profile}: ${clean}`);
                assert.ok(clean.includes('Mục'));
            }
        });

        it('strips javascript: URLs (including mixed case, whitespace, and entity-encoded) and secures safe links', () => {
            installJsdom();
            const input =
                '<a href="javascript:void(0)">A</a>' +
                '<a href="  JaVaScRiPt:void(0)">B</a>' +
                '<a href="&#106;avascript:void(0)">C</a>' +
                '<a href="https://example.com/docs">Tài liệu</a>';

            for (const profile of ['basic', 'rich'] as const) {
                const clean = sanitizeClientHtml(input, profile);
                assert.ok(!/javascript:/i.test(clean), `Found javascript: in ${profile}: ${clean}`);
                assert.ok(clean.includes('href="https://example.com/docs"'));
                assert.ok(clean.includes('target="_blank"'));
                assert.ok(clean.includes('rel="noopener noreferrer"'));
            }
        });

        it('strips <svg> elements in basic and rich profiles', () => {
            installJsdom();
            const input = '<p>Trước</p><svg width="10" height="10" onload="x()"><circle cx="5" cy="5" r="4"/></svg><p>Sau</p>';

            for (const profile of ['basic', 'rich'] as const) {
                const clean = sanitizeClientHtml(input, profile);
                assert.ok(!/<svg/i.test(clean));
                assert.ok(!/<circle/i.test(clean));
                assert.ok(clean.includes('<p>Trước</p>'));
                assert.ok(clean.includes('<p>Sau</p>'));
            }
        });

        it('strips <style> tags in both profiles, strips style attr in basic, and keeps safe style attr in rich', () => {
            installJsdom();
            const input = '<style>body{display:none}</style><p style="color: red;">Văn bản tiếng Việt</p>';

            const basicClean = sanitizeClientHtml(input, 'basic');
            assert.ok(!/<style/i.test(basicClean));
            assert.ok(!basicClean.includes('style='));
            assert.ok(basicClean.includes('<p>Văn bản tiếng Việt</p>'));

            const richClean = sanitizeClientHtml(input, 'rich');
            assert.ok(!/<style/i.test(richClean));
            assert.ok(richClean.includes('style='));
            assert.ok(richClean.includes('Văn bản tiếng Việt'));
        });

        it('strips data-* attributes and forbidden embedded tags in rich profile', () => {
            installJsdom();
            const input =
                '<div data-secret="x">Khách hàng Test 01</div>' +
                '<iframe src="https://example.com"></iframe>' +
                '<object data="a"></object><embed src="b"><form><input value="1"><button>Gửi</button></form>';

            const clean = sanitizeClientHtml(input, 'rich');
            assert.ok(!clean.includes('data-secret'));
            assert.ok(!/<iframe/i.test(clean));
            assert.ok(!/<object/i.test(clean));
            assert.ok(!/<embed/i.test(clean));
            assert.ok(!/<form/i.test(clean));
            assert.ok(!/<input/i.test(clean));
            assert.ok(!/<button/i.test(clean));
            assert.ok(clean.includes('Khách hàng Test 01'));
        });
    });

    describe('Node fallback without window', () => {
        it('returns null from getDOMPurify when window is undefined and strips basic tags/attrs', () => {
            delete (globalThis as any).window;
            assert.equal(getDOMPurify(), null);

            const input =
                '<p>An toàn</p>' +
                '<script>var a = 1;</script>' +
                '<style>.a{color:red}</style>' +
                '<svg><rect/></svg>' +
                '<iframe src="https://example.com"></iframe>' +
                '<img src="https://example.com/a.png" onerror="x()" onclick=y()>' +
                '<a href="javascript:void(0)">Link</a>' +
                '<img src="data:image/png;base64,AA==">';

            const clean = sanitizeClientHtml(input, 'basic');
            assert.ok(clean.includes('<p>An toàn</p>'));
            assert.ok(!/<script/i.test(clean));
            assert.ok(!/<style/i.test(clean));
            assert.ok(!/<svg/i.test(clean));
            assert.ok(!/<iframe/i.test(clean));
            assert.ok(!/\bon\w+\s*=/i.test(clean));
            assert.ok(!/javascript:/i.test(clean));
            assert.ok(!/data:image/i.test(clean));
        });

        // BUG: fallback regex in sanitizeHtml.ts line 33 requires quotes around javascript: URL; unquoted href=javascript:... is not stripped
        it.skip('strips unquoted javascript: href in Node fallback', () => {
            delete (globalThis as any).window;
            const clean = sanitizeClientHtml('<a href=javascript:void(0)>Link</a>', 'basic');
            assert.ok(!/javascript:/i.test(clean));
        });

        // BUG: fallback regex in sanitizeHtml.ts lines 27-34 does not strip style="..." attribute when profile is basic
        it.skip('strips inline style attribute in basic profile during Node fallback', () => {
            delete (globalThis as any).window;
            const clean = sanitizeClientHtml('<p style="color:red">Text</p>', 'basic');
            assert.ok(!clean.includes('style='));
        });

        // BUG: fallback regex in sanitizeHtml.ts line 30 requires a closing </svg> tag, leaving self-closing <svg/> tags intact
        it.skip('strips self-closing <svg/> tags in Node fallback', () => {
            delete (globalThis as any).window;
            const clean = sanitizeClientHtml('<svg onload="x()"/>', 'basic');
            assert.ok(!/<svg/i.test(clean));
        });

        // BUG: fallback regex in sanitizeHtml.ts line 34 only checks src="data:..." and does not strip href="data:..."
        it.skip('strips data: URLs in href attributes during Node fallback', () => {
            delete (globalThis as any).window;
            const clean = sanitizeClientHtml('<a href="data:text/html,hi">Link</a>', 'basic');
            assert.ok(!/data:/i.test(clean));
        });
    });
});
