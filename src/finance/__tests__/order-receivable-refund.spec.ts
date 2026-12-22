import { computeOrderReceivableFromPayments, resolveReturnRefundAmount } from '../order-receivable';
import { Transaction } from '../transaction.entity';

describe('order-receivable: số đã hoàn tính từ chứng từ cụ thể (34-08)', () => {
    const order = { id: 1, order_code: 'SO-REF-1', total_amount: 1000 };
    const income: Partial<Transaction> = { id: 1, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-REF-1', amount: 1000 };
    const refundTx: Partial<Transaction> = {
        id: 2,
        type: 'EXPENSE',
        status: 'COMPLETED',
        reference_type: 'SALES_RETURN_REFUND',
        reference_code: 'SO-REF-1',
        amount: 200,
    };

    it('ca thường: có refund_transaction_ids -> phiếu chi đã liên kết chỉ tính một lần qua settlement', () => {
        const rec = computeOrderReceivableFromPayments(
            order,
            [income, refundTx],
            { returned_amount: 200, refunded_amount: 200, credited_amount: 0, refund_transaction_ids: [2] },
            { fallbackToRecordedPaid: false },
        );
        expect(rec.refundedAmount).toBe(200);
        expect(rec.paidAmount).toBe(800);
    });

    it('ca có ids: settlement hoàn chưa gắn phiếu chi vẫn được cộng, cùng phiếu chi chưa liên kết', () => {
        const rec = computeOrderReceivableFromPayments(
            order,
            [income, refundTx],
            { returned_amount: 300, refunded_amount: 50, credited_amount: 0, refund_transaction_ids: [] },
            { fallbackToRecordedPaid: false },
        );
        // 200 (phiếu chi chưa liên kết) + 50 (settlement không có phiếu chi)
        expect(rec.refundedAmount).toBe(250);
        expect(rec.paidAmount).toBe(750);
    });

    it('ca thiếu refund_transaction_ids: không dùng Math.max/ước lượng, chỉ tính phiếu chi thực tế', () => {
        // refunded_amount (settlement) lớn hơn phiếu chi thực tế: Math.max cũ sẽ trả 500.
        expect(resolveReturnRefundAmount(200, { refunded_amount: 500 })).toBe(200);
        // refunded_amount nhỏ hơn: vẫn là 200, không bị trừ hai lần.
        expect(resolveReturnRefundAmount(200, { refunded_amount: 100 })).toBe(200);
        // không có summary
        expect(resolveReturnRefundAmount(200, undefined)).toBe(200);

        const rec = computeOrderReceivableFromPayments(
            order,
            [income, refundTx],
            { returned_amount: 200, refunded_amount: 200, credited_amount: 0 },
            { fallbackToRecordedPaid: false },
        );
        expect(rec.refundedAmount).toBe(200);
        expect(rec.paidAmount).toBe(800);
    });

    it('ca thiếu ids và không có phiếu chi: refunded_amount tổng hợp không được tự cộng vào', () => {
        const rec = computeOrderReceivableFromPayments(
            order,
            [income],
            { returned_amount: 200, refunded_amount: 200, credited_amount: 0 },
            { fallbackToRecordedPaid: false },
        );
        expect(rec.refundedAmount).toBe(0);
        expect(rec.paidAmount).toBe(1000);
    });
});
