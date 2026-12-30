import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPendingReceipt, isReturnedReceipt, isSalesDraft } from '../orderPayment.ts';
import { summarizeOrderPayments } from '../salesPayStockHelpers.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

it('chỉ đếm khoản đang chờ, phân tách khoản bị trả lại và loại trừ phiếu COD', () => {
    const draft = { type: 'INCOME', reference_type: 'SALES', status: 'DRAFT', amount: 300 };
    const returned = { ...draft, payment_return_reason: 'Sai số tiền' };
    const cod = { ...draft, cod_tracking_code: 'COD-001' };
    const codFlag = { ...draft, is_cod_receipt: true };
    const completed = { ...draft, status: 'COMPLETED', amount: 200 };
    const history = [draft, returned, cod, codFlag, completed];
    assert.deepEqual(history.filter(isPendingReceipt), [draft]);
    assert.deepEqual(history.filter(isReturnedReceipt), [returned]);
    assert.deepEqual(history.filter(isSalesDraft), [draft, returned]);
    for (const extra of [{ type: 'EXPENSE' }, { customer_opening_balance_id: 1 }, { is_external_order: true }, { cod_tracking_code: 'COD-X' }, { is_cod_receipt: true }]) {
        assert.equal(isPendingReceipt({ ...draft, ...extra }), false);
        assert.equal(isReturnedReceipt({ ...returned, ...extra }), false);
        assert.equal(isSalesDraft({ ...draft, ...extra }), false);
    }
    const result = summarizeOrderPayments({ totalAmount: 1000, history: [draft, returned, completed], financeCanView: true, historyLoaded: true });
    assert.equal(result.draftPendingAmount, 300);
    assert.equal(result.draftCount, 1);
    assert.equal(result.paidCompletedAmount, 200);
    assert.equal(result.remainingAmount, 800);
});

it('FE chuyển thừa, ReceiptActions, nhãn trả lại trên SalesPage/SalesOrderDetail và FIN-006', () => {
    const salesPayments = readFileSync(resolve(root, 'src/components/sales/SalesPayments.tsx'), 'utf8');
    assert.ok(salesPayments.includes('Kế toán sẽ xử lý phần dư khi xác nhận'));
    assert.ok(salesPayments.includes('canUpdate &&'));

    const receiptActions = readFileSync(resolve(root, 'src/components/finance/ReceiptActions.tsx'), 'utf8');
    assert.ok(receiptActions.includes('RECEIPT_OVERPAID'));
    assert.ok(receiptActions.includes('overpayment_to_credit: true'));
    assert.ok(receiptActions.includes('Ghi phần dư thành Credit của khách'));
    assert.ok(receiptActions.includes('Trả lại để sửa số tiền'));

    const financePage = readFileSync(resolve(root, 'src/pages/FinancePage.tsx'), 'utf8');
    assert.ok(financePage.includes('cod_tracking_code'));
    assert.ok(financePage.includes('!isCodReceipt'));

    const salesPage = readFileSync(resolve(root, 'src/pages/SalesPage.tsx'), 'utf8');
    assert.ok(salesPage.includes('has_returned_payment'));
    assert.ok(salesPage.includes('Kế toán trả lại khoản thu'));

    const orderDetail = readFileSync(resolve(root, 'src/components/SalesOrderDetail.tsx'), 'utf8');
    assert.ok(orderDetail.includes('isReturnedReceipt'));
    assert.ok(orderDetail.includes('Kế toán trả lại khoản thu'));

    const helpSrc = readFileSync(resolve(root, 'src/data/help/articles/finance.ts'), 'utf8');
    const start = helpSrc.indexOf("id: 'FIN-006'");
    const end = helpSrc.indexOf("id: 'FIN-009'");
    assert.ok(start > 0 && end > start);
    const fin006 = helpSrc.slice(start, end);
    assert.ok(fin006.includes('Gửi kế toán xác nhận'));
    assert.ok(fin006.includes('Chưa nhận được tiền'));
    assert.ok(fin006.includes('chuyển thừa'));
    assert.ok(fin006.includes('Kế toán trả lại khoản thu'));
    assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(fin006), false);
});
