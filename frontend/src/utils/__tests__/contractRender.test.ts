import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { escapeHtml, fillContractTemplate, textToHtml, buildContractPrintDocument, placeItemsTable, resolveContractCode } from '../contractRender.ts';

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

describe('placeItemsTable', () => {
    it('chèn bảng đúng vị trí {{items_table}} và không nối phụ lục', () => {
        const out = placeItemsTable('<p>A</p>{{items_table}}<p>B</p>', '<table>T</table>', '<div>PL</div>');
        assert.equal(out, '<p>A</p><table>T</table><p>B</p>');
    });

    it('chấp nhận khoảng trắng, nhiều placeholder và ký tự $ trong bảng', () => {
        const out = placeItemsTable('{{ items_table }}|{{items_table}}', '<b>$&</b>', 'X');
        assert.equal(out, '<b>$&</b>|<b>$&</b>');
    });

    it('placeholder có nhưng tắt danh sách sản phẩm thì xoá placeholder, không nối phụ lục', () => {
        assert.equal(placeItemsTable('<p>A</p>{{items_table}}', '', ''), '<p>A</p>');
    });

    it('không có placeholder thì nối phụ lục sản phẩm vào cuối như cũ', () => {
        assert.equal(placeItemsTable('<p>A</p>', '<table>T</table>', '<div>PL</div>'), '<p>A</p><div>PL</div>');
    });
});

describe('resolveContractCode', () => {
    it('giữ nguyên số đã lưu, không đổi theo năm hiện tại', () => {
        assert.equal(resolveContractCode({ id: 7, contract_variables: { contract_code: 'TLG/2025-7' } }, '2027'), 'TLG/2025-7');
    });

    it('chưa lưu thì dùng TLG/<năm>-<id>', () => {
        assert.equal(resolveContractCode({ id: 7 }, '2026'), 'TLG/2026-7');
        assert.equal(resolveContractCode({ id: 7, contract_variables: { contract_code: '  ' } }, '2026'), 'TLG/2026-7');
    });
});
