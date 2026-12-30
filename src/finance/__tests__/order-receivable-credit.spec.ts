import { computeOrderReceivableFromPayments } from '../order-receivable';
import { Transaction } from '../transaction.entity';
import { CashFlowService } from '../cash-flow.service';
import { SalesService } from '../../sales/sales.service';
import { SalesReturnService } from '../../sales/sales-return.service';
import { PublicController } from '../../public/public.controller';

describe('CREDIT-AUDIT: Còn phải thu khi trả hàng có hoàn tiền mặt / Credit', () => {
    const baseOrder = { id: 1, order_code: 'SO-AUD-1', total_amount: 1000, status: 'COMPLETED' };

    const makeIncome = (id: number, amount: number): Partial<Transaction> => ({
        id,
        type: 'INCOME',
        status: 'COMPLETED',
        reference_type: 'SALES',
        reference_code: baseOrder.order_code,
        amount,
        date: '2026-12-01',
    });

    const makeReturnRefund = (id: number, amount: number): Partial<Transaction> => ({
        id,
        type: 'EXPENSE',
        status: 'COMPLETED',
        reference_type: 'SALES_RETURN_REFUND',
        reference_code: baseOrder.order_code,
        amount,
        date: '2026-12-02',
    });

    function makeReturnService(
        returns: Array<{ id: number; sales_order_id: number; status: string; total_received_amount: number }>,
        settlements: Array<{
            id: number;
            sales_return_id: number;
            sales_order_id: number;
            status: string;
            settlement_type: 'REFUND' | 'CREDIT' | 'RECEIVABLE_OFFSET';
            amount: number;
            refund_transaction_id?: number | null;
            customer_credit_id?: number | null;
        }>,
    ) {
        return Object.assign(Object.create(SalesReturnService.prototype), {
            returnRepo: { find: jest.fn(async () => returns) },
            settlementRepo: { find: jest.fn(async () => settlements) },
        }) as SalesReturnService;
    }

    function makeSalesService(txs: Partial<Transaction>[], salesReturnService: SalesReturnService) {
        const orderEntity = {
            ...baseOrder,
            uuid: '11111111-1111-4111-8111-111111111111',
            paid_amount: 0,
            customer_id: 10,
            customer_name: 'Khách hàng Demo 01',
            customer: { id: 10, name: 'Khách hàng Demo 01', contacts: [] },
            items: [],
            comments: [],
            deliveries: [],
            order_date: new Date('2026-12-01T00:00:00Z'),
        };
        const orderRepo = {
            find: jest.fn(async () => [orderEntity]),
            findOne: jest.fn(async () => orderEntity),
            update: jest.fn(async () => undefined),
            createQueryBuilder: jest.fn(() => ({
                leftJoinAndSelect: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                andWhere: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                addOrderBy: jest.fn().mockReturnThis(),
                setFindOptions: jest.fn().mockReturnThis(),
                getMany: jest.fn(async () => [orderEntity]),
                getOne: jest.fn(async () => orderEntity),
            })),
        };
        const transRepo = { find: jest.fn(async () => txs) };
        const service = Object.assign(Object.create(SalesService.prototype), {
            orderRepo,
            transRepo,
            customerRepo: { find: jest.fn(async () => []) },
            salesReturnService,
            attachOrderItemsAvailableStock: jest.fn(async () => undefined),
        }) as SalesService;
        return { service, orderEntity };
    }

    // 8 kịch bản chuẩn: total_amount = 1000, returned_amount = 400 -> netAmount = 600
    it.each([
        {
            kb: 'KB1: Thu đủ (1000) × Hoàn tiền mặt (400)',
            txs: [makeIncome(1, 1000), makeReturnRefund(2, 400)],
            settlements: [{ id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'REFUND' as const, amount: 400, refund_transaction_id: 2 }],
            expectedPaid: 600,
            expectedRemaining: 0,
        },
        {
            kb: 'KB2: Thu đủ (1000) × Ghi Credit (400)',
            txs: [makeIncome(1, 1000)],
            settlements: [{ id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT' as const, amount: 400, customer_credit_id: 50 }],
            expectedPaid: 600,
            expectedRemaining: 0,
        },
        {
            kb: 'KB3: Thu đủ (1000) × Cả hai (Hoàn mặt 150 + Ghi Credit 250)',
            txs: [makeIncome(1, 1000), makeReturnRefund(2, 150)],
            settlements: [
                { id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'REFUND' as const, amount: 150, refund_transaction_id: 2 },
                { id: 2, sales_return_id: 11, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT' as const, amount: 250, customer_credit_id: 51 },
            ],
            expectedPaid: 600,
            expectedRemaining: 0,
        },
        {
            kb: 'KB4: Thu đủ (1000) × Chưa quyết toán (trả 400)',
            txs: [makeIncome(1, 1000)],
            settlements: [],
            expectedPaid: 1000,
            expectedRemaining: 0,
        },
        {
            kb: 'KB5: Thu thiếu (500 < net 600) × Chưa quyết toán / Cấn trừ công nợ',
            txs: [makeIncome(1, 500)],
            settlements: [{ id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'RECEIVABLE_OFFSET' as const, amount: 0 }],
            expectedPaid: 500,
            expectedRemaining: 100,
        },
        {
            kb: 'KB6: Thu thiếu (800 > net 600) × Ghi Credit (200)',
            txs: [makeIncome(1, 800)],
            settlements: [{ id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT' as const, amount: 200, customer_credit_id: 52 }],
            expectedPaid: 600,
            expectedRemaining: 0,
        },
        {
            kb: 'KB7: Thu thiếu (800 > net 600) × Cả hai (Hoàn mặt 80 + Ghi Credit 120)',
            txs: [makeIncome(1, 800), makeReturnRefund(2, 80)],
            settlements: [
                { id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'REFUND' as const, amount: 80, refund_transaction_id: 2 },
                { id: 2, sales_return_id: 11, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT' as const, amount: 120, customer_credit_id: 53 },
            ],
            expectedPaid: 600,
            expectedRemaining: 0,
        },
    ])('$kb: order-receivable, chi tiết đơn, tuổi nợ và DS đơn BE khớp số tính tay', async ({
        txs,
        settlements,
        expectedPaid,
        expectedRemaining,
    }) => {
        const retSvc = makeReturnService(
            [{ id: 10, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 400 }],
            settlements,
        );
        const summaryMap = await retSvc.getOrderReturnFinancialSummaryWithLinksMap([1]);
        const summary = summaryMap.get(1);

        const rec = computeOrderReceivableFromPayments(baseOrder, txs, summary, { fallbackToRecordedPaid: false });
        expect(rec.netAmount).toBe(600);
        expect(rec.paidAmount).toBe(expectedPaid);
        expect(rec.remaining).toBe(expectedRemaining);

        const { service, orderEntity } = makeSalesService(txs, retSvc);
        const detailSummary = await service.getPaymentSummary(orderEntity.order_code);
        expect(detailSummary.paid_amount).toBe(expectedPaid);
        expect(detailSummary.remaining_amount).toBe(expectedRemaining);

        const [listOrder]: any[] = await service.findAll(null);
        expect(listOrder.paid_amount).toBe(expectedPaid);
        expect(listOrder.net_order_amount).toBe(600);

        const cashFlow = new CashFlowService(
            { find: async () => txs } as any,
            { manager: { getRepository: () => ({ find: async () => [] }) }, find: async () => [orderEntity] } as any,
            null as any,
            null as any,
            undefined,
            retSvc as any,
        );
        const receivables = await cashFlow.getReceivables();
        const totalAgeRemaining = receivables.reduce((s, c) => s + c.remaining, 0);
        expect(totalAgeRemaining).toBe(expectedRemaining);
    });

    it('KB8 (core helper): khi truyền đủ credited_amount = overpayment(200) + returnCredit(250), computeOrderReceivableFromPayments tính đúng paid=600, remaining=0', () => {
        const txs = [makeIncome(1, 1200), makeReturnRefund(2, 150)];
        const rec = computeOrderReceivableFromPayments(
            baseOrder,
            txs,
            { returned_amount: 400, refunded_amount: 150, credited_amount: 450, refund_transaction_ids: [2] },
            { fallbackToRecordedPaid: false },
        );
        expect(rec.netAmount).toBe(600);
        expect(rec.paidAmount).toBe(600);
        expect(rec.remaining).toBe(0);
    });

    it.failing('KB8 [SAI ở src/sales/sales-return.service.ts:3930-4035]: loadOrderReturnFinancialMap bỏ qua CustomerCredit overpayment (200) nên paidAmount thành 800 thay vì 600', async () => {
        // Khách thu dư 1200 cho đơn 1000 (200 đã ghi CustomerCredit ADD via overpayment_to_credit),
        // rồi trả hàng 400: hoàn tiền mặt 150 + ghi Credit 250.
        const txs = [makeIncome(1, 1200), makeReturnRefund(2, 150)];
        const retSvc = makeReturnService(
            [{ id: 10, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 400 }],
            [
                { id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'REFUND', amount: 150, refund_transaction_id: 2 },
                { id: 2, sales_return_id: 11, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT', amount: 250, customer_credit_id: 51 },
            ],
        );
        const summary = (await retSvc.getOrderReturnFinancialSummaryWithLinksMap([1])).get(1);
        const rec = computeOrderReceivableFromPayments(baseOrder, txs, summary, { fallbackToRecordedPaid: false });
        // Kỳ vọng paidAmount = 600 (1200 - 200 overpaymentCredit - 150 refund - 250 returnCredit), thực tế trả 800
        expect(rec.paidAmount).toBe(600);
    });

    it('KB2/KB3/KB5 [cổng khách]: trả remaining_amount = 0 khi đơn đã trả hàng và quyết toán hoàn/Credit', async () => {
        const txs = [makeIncome(1, 1000), makeReturnRefund(2, 150)];
        const retSvc = makeReturnService(
            [{ id: 10, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 400 }],
            [
                { id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'REFUND', amount: 150, refund_transaction_id: 2 },
                { id: 2, sales_return_id: 11, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT', amount: 250, customer_credit_id: 51 },
            ],
        );
        const { service } = makeSalesService(txs, retSvc);
        const publicCtrl = Object.assign(Object.create(PublicController.prototype), {
            salesService: service,
            configRepo: { findOne: jest.fn(async () => null) },
            systemService: { getCompanyConfig: jest.fn(async () => ({})) },
        }) as PublicController;

        const portalRes: any = await publicCtrl.getPortalQuote('11111111-1111-4111-8111-111111111111', { headers: {} });
        expect(portalRes.remaining_amount).toBe(0);
    });

    it('KB2/KB3 [danh sách đơn BE/FE]: trả net_order_amount = 600 và Còn Lại tính theo net_order_amount - paid_amount = 0', async () => {
        const txs = [makeIncome(1, 1000)];
        const retSvc = makeReturnService(
            [{ id: 10, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 400 }],
            [{ id: 1, sales_return_id: 10, sales_order_id: 1, status: 'SETTLED', settlement_type: 'CREDIT', amount: 400, customer_credit_id: 50 }],
        );
        const { service } = makeSalesService(txs, retSvc);
        const [row]: any = await service.findAll(null);
        expect(row.net_order_amount).toBe(600);
        expect(row.paid_amount).toBe(600);
        // Khớp logic calculateOrderDebt ở frontend/src/utils/orderMoneyDisplay.ts:
        const salesPageRemain = Math.max(
            0,
            Math.round(Number(row.remaining_amount ?? (Number(row.net_order_amount ?? row.total_amount) - (Number(row.paid_amount) || 0)))),
        );
        expect(salesPageRemain).toBe(0);
    });
});
