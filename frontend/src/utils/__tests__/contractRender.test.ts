import { describe, it, expect } from 'vitest';
import { escapeHtml, fillContractTemplate, textToHtml, buildContractPrintDocument } from '../contractRender';

describe('contractRender', () => {
    it('thoát HTML trong giá trị khách hàng', () => {
        const out = fillContractTemplate('Bên mua: {{customer_name}}', { customer_name: '<img src=x onerror=alert(1)>Khách hàng Test 01' });
        expect(out).not.toContain('<img');
        expect(out).toContain('&lt;img');
    });

    it('không diễn giải mẫu thay thế $& hay $1 trong giá trị', () => {
        const out = fillContractTemplate('{{a}}', { a: 'Giá $& và $1 $$' });
        expect(out).toBe('Giá $&amp; và $1 $$');
        expect(out).not.toContain('{{a}}');
    });

    it('thay mọi lần xuất hiện, chấp nhận khoảng trắng, thoát regex ở khoá', () => {
        const out = fillContractTemplate('{{ x.y }} / {{x.y}} / {{xzy}}', { 'x.y': 'A' });
        expect(out).toBe('A / A / {{xzy}}');
    });

    it('text_content: giữ xuống dòng thành <br/> nhưng vẫn thoát thẻ', () => {
        const raw = textToHtml('Dòng 1\n<script>x</script>');
        expect(raw).toBe('Dòng 1<br/>&lt;script&gt;x&lt;/script&gt;');
        expect(fillContractTemplate('{{text_content_1}}', { text_content_1: raw }, ['text_content_1'])).toBe(raw);
    });

    it('escapeHtml xử lý null/undefined và số', () => {
        expect(escapeHtml(null)).toBe('');
        expect(escapeHtml(5)).toBe('5');
    });

    it('tài liệu in loại bỏ script và handler sự kiện', () => {
        const doc = buildContractPrintDocument('HĐ <b>', '<p onclick="alert(1)">Nội dung</p><script>alert(2)</script>', 'body{}');
        expect(doc).not.toContain('<script>alert');
        expect(doc).not.toContain('onclick');
        expect(doc).toContain('Nội dung');
        expect(doc).toContain('<title>HĐ &lt;b&gt;</title>');
    });
});
