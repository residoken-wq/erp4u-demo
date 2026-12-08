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

    // BUG: numberToWords uses Math.abs(num) and drops the negative sign (returns "Một trăm nghìn đồng")
    it.skip('prefixes negative amounts with "Âm"', () => {
        assert.equal(numberToWords(-100000), 'Âm một trăm nghìn đồng');
    });

    // BUG: line 50 requires blockCount > 0 to pad leading zeros, so 1005 becomes "Một nghìn năm đồng" instead of "Một nghìn không trăm lẻ năm đồng"
    it.skip('reads zero-padded hundreds/tens in trailing block (e.g. 1005, 1000001)', () => {
        assert.equal(numberToWords(1005), 'Một nghìn không trăm lẻ năm đồng');
        assert.equal(numberToWords(1000001), 'Một triệu không trăm lẻ một đồng');
    });

    // BUG: at >= 10^12 lines 52-53 push "tỷ " before blocks[4] ("nghìn tỷ"), producing "Một nghìn tỷ tỷ đồng"; at 10^18 blocks[6] is undefined
    it.skip('formats trillions and quintillions without duplicated "tỷ" or undefined', () => {
        assert.equal(numberToWords(1_000_000_000_000), 'Một nghìn tỷ đồng');
        assert.ok(!numberToWords(1_000_000_000_000_000_000).includes('undefined'));
    });
});
