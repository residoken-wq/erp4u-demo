import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { numberToWords } from '../numberToWords.ts';

describe('numberToWords', () => {
    it('handles zero and sub-unit decimals', () => {
        assert.equal(numberToWords(0), 'không đồng');
        assert.equal(numberToWords(-0), 'không đồng');
        assert.equal(numberToWords(0.4), 'Không đồng');
    });

    it('formats single-digit, teen, and tens edge cases in Vietnamese', () => {
        assert.equal(numberToWords(5), 'Năm đồng');
        assert.equal(numberToWords(10), 'Mười đồng');
        assert.equal(numberToWords(15), 'Mười lăm đồng');
        assert.equal(numberToWords(21), 'Hai mươi mốt đồng');
        assert.equal(numberToWords(25), 'Hai mươi lăm đồng');
        assert.equal(numberToWords(105), 'Một trăm lẻ năm đồng');
        assert.equal(numberToWords(115), 'Một trăm mười lăm đồng');
    });

    it('formats thousands, millions, and billions', () => {
        assert.equal(numberToWords(1000), 'Một nghìn đồng');
        assert.equal(numberToWords(250000), 'Hai trăm năm mươi nghìn đồng');
        assert.equal(numberToWords(1000000), 'Một triệu đồng');
        assert.equal(numberToWords(1234567), 'Một triệu hai trăm ba mươi bốn nghìn năm trăm sáu mươi bảy đồng');
        assert.equal(numberToWords(1000000000), 'Một tỷ đồng');
    });

    it('truncates decimals toward zero for positive amounts', () => {
        assert.equal(numberToWords(12500.99), 'Mười hai nghìn năm trăm đồng');
    });

    it('prefixes negative amounts with "Âm"', () => {
        assert.equal(numberToWords(-100000), 'Âm một trăm nghìn đồng');
        assert.equal(numberToWords(-1005), 'Âm một nghìn không trăm lẻ năm đồng');
        assert.equal(numberToWords(-0.4), 'Không đồng');
    });

    it('reads zero-padded hundreds/tens in trailing block (e.g. 1005, 1000001)', () => {
        assert.equal(numberToWords(1005), 'Một nghìn không trăm lẻ năm đồng');
        assert.equal(numberToWords(1000001), 'Một triệu không trăm lẻ một đồng');
        assert.equal(numberToWords(1500000), 'Một triệu năm trăm nghìn đồng');
        assert.equal(numberToWords(1000050), 'Một triệu không trăm năm mươi đồng');
    });

    it('formats trillions and quadrillions without duplicated "tỷ" and returns string for >= 10^18', () => {
        assert.equal(numberToWords(1_000_000_000_000), 'Một nghìn tỷ đồng');
        assert.equal(numberToWords(1_001_000_000_000), 'Một nghìn không trăm lẻ một tỷ đồng');
        assert.equal(numberToWords(1_000_000_000_000_000), 'Một triệu tỷ đồng');
        assert.equal(numberToWords(1_000_000_000_000_000_000), '1000000000000000000');
        assert.ok(!numberToWords(1_000_000_000_000_000_000).includes('undefined'));
    });
});
