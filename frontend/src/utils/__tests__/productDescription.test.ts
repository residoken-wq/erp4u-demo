import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanComboDescription } from '../productDescription.ts';

describe('productDescription (cleanComboDescription)', () => {
    it('returns empty string for undefined or empty input', () => {
        assert.equal(cleanComboDescription(undefined), '');
        assert.equal(cleanComboDescription(''), '');
        assert.equal(cleanComboDescription('   \n  \n '), '');
    });

    it('preserves plain Vietnamese text and collapses extra blank lines', () => {
        const input = '  Bộ sản phẩm quà tặng\n\n\n  Chất liệu: Vải dù chống thấm  \n\n';
        assert.equal(
            cleanComboDescription(input),
            'Bộ sản phẩm quà tặng\n\nChất liệu: Vải dù chống thấm',
        );
    });

    it('removes technical child SKU lines and keeps trailing customer descriptions in plain text', () => {
        const input = [
            'Bộ quà tặng doanh nghiệp cao cấp:',
            '• NMN CARA DÙ CT_120x63 Xanh lá (x1.00)',
            '- BINH_GIU_NHIET_500ML (x2) - Bình giữ nhiệt inox 304',
            '* HOP_QUA_DEMO (X 1,5) : Hộp cứng lót nhung',
            'SKU_NO_BULLET (x1.00) — Kèm túi giấy',
            'Bảo hành chính hãng 12 tháng.',
        ].join('\n');

        const cleaned = cleanComboDescription(input);
        assert.equal(
            cleaned,
            [
                'Bộ quà tặng doanh nghiệp cao cấp:',
                '',
                'Bình giữ nhiệt inox 304',
                '',
                'Hộp cứng lót nhung',
                '',
                'Kèm túi giấy',
                'Bảo hành chính hãng 12 tháng.',
            ].join('\n'),
        );
    });

    it('does not insert leading or duplicate blank lines when all lines are combo SKUs without trailing text', () => {
        const input = '• SKU_A (x1.00)\n• SKU_B (x2.00)\n• SKU_C (x3.00)';
        assert.equal(cleanComboDescription(input), '');
    });

    it('cleans combo SKU elements inside HTML descriptions', () => {
        const html =
            '<p>Giới thiệu combo:</p>' +
            '<p>• SKU_1 (x1.00)</p>' +
            '<p>- SKU_2 (x2.50) - Ghi chú tiếng Việt có dấu</p>' +
            '<div>• SKU_3 (X 1)</div>';

        const cleaned = cleanComboDescription(html);
        assert.equal(
            cleaned,
            '<p>Giới thiệu combo:</p><p>Ghi chú tiếng Việt có dấu</p>',
        );
    });

    it('cleans <br/>-separated combo SKU lines inside HTML strings', () => {
        const html = 'Mô tả chung<br/>• SKU_A (x1.00)<br/>- SKU_B (x2) : Màu xanh dương';
        const cleaned = cleanComboDescription(html);
        assert.equal(cleaned, 'Mô tả chung<br/>Màu xanh dương');
    });
});
