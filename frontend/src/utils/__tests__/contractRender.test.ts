import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { escapeHtml, fillContractTemplate, textToHtml, buildContractPrintDocument } from '../contractRender.ts';

const saved = { window: (globalThis as any).window, document: (globalThis as any).document, Node: (globalThis as any).Node };

describe('contractRender', () => {
    before(() => {
        const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
        (globalThis as any).window = dom.window;
        (globalThis as any).document = dom.window.document;
        (globalThis as any).Node = dom.window.Node;
    });
    after(() => {
        for (const k of ['window', 'document', 'Node'] as const) {
            if (saved[k] === undefined) delete (globalThis as any)[k];
            else (globalThis as any)[k] = saved[k];
        }
    });

    it('thoát HTML trong giá trị khách hàng', () => {
        const out = fillContractTemplate('Bên mua: {{customer_name}}', { customer_name: '<img src=x onerror=alert(1)>Khách hàng Test 01' });
        assert.ok(!out.includes('<img'));
        assert.ok(out.includes('&lt;img'));
        assert.ok(out.includes('Khách hàng Test 01'));
    });

    it('không diễn giải mẫu thay thế $& hay $1 trong giá trị', () => {
        const out = fillContractTemplate('{{a}}', { a: 'Giá $& và $1 $$' });
        assert.equal(out, 'Giá $&amp; và $1 $$');
    });

    it('thay mọi lần xuất hiện, chấp nhận khoảng trắng, thoát regex ở khoá', () => {
        assert.equal(fillContractTemplate('{{ x.y }} / {{x.y}} / {{xzy}}', { 'x.y': 'A' }), 'A / A / {{xzy}}');
    });

    it('text_content: giữ xuống dòng thành <br/> nhưng vẫn thoát thẻ', () => {
        const raw = textToHtml('Dòng 1\n<script>x</script>');
        assert.equal(raw, 'Dòng 1<br/>&lt;script&gt;x&lt;/script&gt;');
        assert.equal(fillContractTemplate('{{text_content_1}}', { text_content_1: raw }, ['text_content_1']), raw);
    });

    it('escapeHtml xử lý null/undefined và số', () => {
        assert.equal(escapeHtml(null), '');
        assert.equal(escapeHtml(undefined), '');
        assert.equal(escapeHtml(5), '5');
    });

    it('tài liệu in loại bỏ script và handler sự kiện', () => {
        const doc = buildContractPrintDocument('HĐ <b>', '<p onclick="alert(1)">Nội dung</p><script>alert(2)</script>', 'body{}');
        assert.ok(!doc.includes('<script>alert'));
        assert.ok(!doc.includes('onclick'));
        assert.ok(doc.includes('Nội dung'));
        assert.ok(doc.includes('<title>HĐ &lt;b&gt;</title>'));
    });
});
