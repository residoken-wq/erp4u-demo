import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { numberToWords } from '../numberToWords.ts';
import { resolveOrderDisplayTotals } from '../orderMoneyDisplay.ts';

const order = (vat_rate: number, extra: Record<string, unknown> = {}) => ({
    items: [
        { quantity: 3, unit_price: 1_250_000 },
        { quantity: 2, unit_price: 333_333 },
    ],
    vat_rate,
    ...extra,
});

describe('tổng tiền hợp đồng theo các mức VAT', () => {
    for (const [rate, vat] of [[0, 0], [5, 220_833], [8, 353_333], [10, 441_667]] as const) {
        it(`VAT ${rate}%: tiền hàng 4.416.666, thuế làm tròn, tổng = hàng + thuế`, () => {
            const t = resolveOrderDisplayTotals(order(rate));
            assert.equal(t.itemsSubtotal, 4_416_666);
            assert.equal(t.vatAmount, vat);
            assert.equal(t.totalAmount, 4_416_666 + vat);
        });
    }

    it('chiết khấu phần trăm và phí ship tính trước/sau thuế đúng thứ tự', () => {
        const t = resolveOrderDisplayTotals(order(10, { discount_rate: 10, shipping_fee: 30_000 }));
        assert.equal(t.discountAmount, 441_667);
        assert.equal(t.taxableAmount, 3_974_999);
        assert.equal(t.vatAmount, 397_500);
        assert.equal(t.totalAmount, 3_974_999 + 397_500 + 30_000);
    });

    it('ưu tiên số liệu server (tổng, VAT) khi có', () => {
        const t = resolveOrderDisplayTotals(order(10, { total_amount: 5_000_000, vat_amount: 400_000 }));
        assert.equal(t.totalAmount, 5_000_000);
        assert.equal(t.vatAmount, 400_000);
    });
});

describe('đơn không có sản phẩm trong đường tính tổng hợp đồng', () => {
    it('items rỗng, thiếu hoặc null cho tổng 0 và không tạo NaN', () => {
        for (const o of [{ items: [] }, {}, null, undefined, { items: [], vat_rate: 10, shipping_fee: 0 }]) {
            const t = resolveOrderDisplayTotals(o as any);
            assert.deepEqual(
                [t.itemsSubtotal, t.discountAmount, t.vatAmount, t.totalAmount],
                [0, 0, 0, 0],
            );
            assert.equal(numberToWords(t.totalAmount), 'Không đồng');
        }
    });

    it('đơn rỗng chỉ có phí ship vẫn đọc đúng số tiền bằng chữ', () => {
        const t = resolveOrderDisplayTotals({ items: [], shipping_fee: 30_000 });
        assert.equal(t.totalAmount, 30_000);
        assert.equal(numberToWords(t.totalAmount), 'Ba mươi nghìn đồng');
    });
});

describe('số tiền bằng chữ tiếng Việt bổ sung', () => {
    const cases: Array<[number, string]> = [
        [11, 'Mười một đồng'],
        [20, 'Hai mươi đồng'],
        [101, 'Một trăm lẻ một đồng'],
        [110, 'Một trăm mười đồng'],
        [111, 'Một trăm mười một đồng'],
        [1011, 'Một nghìn không trăm mười một đồng'],
        [2015, 'Hai nghìn không trăm mười lăm đồng'],
        [15000, 'Mười lăm nghìn đồng'],
        [21000, 'Hai mươi mốt nghìn đồng'],
        [55000, 'Năm mươi lăm nghìn đồng'],
        [100000, 'Một trăm nghìn đồng'],
        [1_000_000, 'Một triệu đồng'],
        [2_000_000, 'Hai triệu đồng'],
        [15_000_000, 'Mười lăm triệu đồng'],
        [1_005_000, 'Một triệu không trăm lẻ năm nghìn đồng'],
        [2_000_000_000, 'Hai tỷ đồng'],
        [1_000_000_005, 'Một tỷ không trăm lẻ năm đồng'],
        [1_000_015_000, 'Một tỷ không trăm mười lăm nghìn đồng'],
        [12_345_678_901, 'Mười hai tỷ ba trăm bốn mươi lăm triệu sáu trăm bảy mươi tám nghìn chín trăm lẻ một đồng'],
        [4_416_666, 'Bốn triệu bốn trăm mười sáu nghìn sáu trăm sáu mươi sáu đồng'],
    ];
    for (const [n, text] of cases) {
        it(`${n.toLocaleString('en-US')} -> ${text}`, () => assert.equal(numberToWords(n), text));
    }

    it('không đầu ra chứa undefined/NaN/khoảng trắng thừa', () => {
        for (const n of [0, 1, 99, 100, 999, 1000, 10_000, 100_000, 999_999, 1_000_000, 99_999_999, 1_000_000_000, 999_999_999_999]) {
            const w = numberToWords(n);
            assert.ok(!/undefined|NaN/.test(w), w);
            assert.equal(w, w.trim().replace(/ {2,}/g, ' '));
        }
    });

    it('số 0 thống nhất viết hoa đầu câu như các số khác', () => {
        assert.equal(numberToWords(0), 'Không đồng');
    });
});
