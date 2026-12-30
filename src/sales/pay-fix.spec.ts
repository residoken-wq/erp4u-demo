import { BadRequestException } from '@nestjs/common';
import { SalesReturnService } from './sales-return.service';
import { SalesService } from './sales.service';
import { SalesOrderStatus } from './sales-order.entity';

describe('PAY-FIX sales & sales-return guards', () => {
    describe('1 & 5. SalesReturnService.getSalesReversalBalance', () => {
        function buildReturnService(opts: {
            order?: any;
            refTxs?: any[];
            settlements?: any[];
            overpaymentCredited?: number;
        }) {
            const order = opts.order ?? {
                id: 1,
                order_code: 'SO-001',
                customer_id: 10,
                total_amount: 100000,
                status: SalesOrderStatus.SO_CONFIRMED,
                vat_invoice_data: null,
            };
            const refTxs = opts.refTxs ?? [];
            const settlements = opts.settlements ?? [];
            const financeService: any = {
                getTransactionsByRefCodes: jest.fn().mockResolvedValue(refTxs),
                getOrderOverpaymentCreditedAmount: jest.fn().mockResolvedValue(opts.overpaymentCredited ?? 0),
                getOrderOverpaymentCreditedBreakdown: jest.fn().mockResolvedValue({
                    total: opts.overpaymentCredited ?? 0,
                    byTransactionId: new Map(),
                }),
            };
            const service = new SalesReturnService(
                { find: jest.fn().mockResolvedValue([]) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                { findOne: jest.fn().mockResolvedValue(order) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                {
                    getReturnableSummary: jest.fn().mockResolvedValue({
                        items: [],
                        total_issued_quantity: 0,
                        total_returned_quantity: 0,
                        total_reserved_quantity: 0,
                        needs_reconciliation: false,
                    }),
                } as any,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                { find: jest.fn().mockResolvedValue(settlements) } as any,
                { find: jest.fn().mockResolvedValue([]) } as any,
                financeService,
            );
            return { service, financeService };
        }

        it('subtracts overpayment Credit from net_collected_amount without double-counting sales_return Credit', async () => {
            const { service, financeService } = buildReturnService({
                refTxs: [
                    { id: 11, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-001', amount: 150000 },
                    { id: 12, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_REFUND', reference_code: 'SO-001', amount: 100000 },
                ],
                settlements: [
                    { id: 1, sales_order_id: 1, settlement_type: 'CREDIT', status: 'SETTLED', amount: 0, customer_credit_id: 77 },
                ],
                overpaymentCredited: 50000,
            });

            const balance = await service.getSalesReversalBalance(1);
            expect(financeService.getOrderOverpaymentCreditedAmount).toHaveBeenCalledWith(
                expect.objectContaining({ id: 1, order_code: 'SO-001' }),
                undefined,
                expect.objectContaining({ receiptTxIds: [11], excludeCreditIds: [77] }),
            );
            expect(balance.credited_amount).toBe(50000);
            expect(balance.total_reversed_payment_amount).toBe(150000);
            expect(balance.net_collected_amount).toBe(0);
            expect(balance.can_cancel_after_reversal).toBe(true);
        });

        it('blocks order cancellation when pending or returned DRAFT receipt exists', async () => {
            const pendingService = buildReturnService({
                refTxs: [
                    { id: 21, type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-001', amount: 50000, payment_return_reason: null },
                ],
            }).service;
            const pendingBal = await pendingService.getSalesReversalBalance(1);
            expect(pendingBal.can_cancel_after_reversal).toBe(false);
            expect(pendingBal.blocking_reasons).toContain(
                'Đơn còn khoản thu chờ kế toán xác nhận. Xử lý khoản thu đó trước khi huỷ đơn.',
            );

            const returnedService = buildReturnService({
                refTxs: [
                    { id: 22, type: 'INCOME', status: 'DRAFT', reference_type: null, reference_code: 'SO-001', amount: 50000, payment_return_reason: 'Sai ngày' },
                ],
            }).service;
            const returnedBal = await returnedService.getSalesReversalBalance(1);
            expect(returnedBal.can_cancel_after_reversal).toBe(false);
            expect(returnedBal.blocking_reasons).toContain(
                'Đơn còn khoản thu bị kế toán trả lại. Sửa hoặc xoá khoản đó trước khi huỷ đơn.',
            );

            const order = { id: 1, order_code: 'SO-001', status: SalesOrderStatus.SO_CONFIRMED, vat_invoice_data: null };
            const salesService = Object.assign(Object.create(SalesService.prototype), {
                orderRepo: { findOne: jest.fn().mockResolvedValue(order) },
                salesReturnService: returnedService,
            }) as SalesService;
            await expect(salesService.cancelOrder(1, 'Khách hủy')).rejects.toThrow(BadRequestException);
        });
    });

    describe('3. Legacy draft receipts with empty/null reference_type', () => {
        it('prepareSalesOrders & getPaymentHistory recognize legacy DRAFT receipts matching BE isOrderReceipt', async () => {
            const orders = [
                { id: 1, total_amount: 100, order_code: 'SO-LEGACY-1' },
                { id: 2, total_amount: 100, order_code: 'SO-LEGACY-2' },
                { id: 3, total_amount: 100, order_code: 'SO-NPL' },
            ];
            const draftRows = [
                { type: 'INCOME', status: 'DRAFT', reference_type: null, reference_code: 'SO-LEGACY-1', is_external_order: false, payment_return_reason: null },
                { type: 'INCOME', status: 'DRAFT', reference_type: '', reference_code: 'SO-LEGACY-2', is_external_order: false, payment_return_reason: 'Sai số tiền' },
                { type: 'INCOME', status: 'DRAFT', reference_type: 'GOODS_RETURN_NPL', reference_code: 'SO-NPL', is_external_order: false, payment_return_reason: null },
            ];
            const transRepo = {
                find: jest.fn()
                    .mockResolvedValueOnce([]) // findOrderPayments
                    .mockResolvedValueOnce(draftRows), // prepareSalesOrders drafts
            };
            const salesService = Object.assign(Object.create(SalesService.prototype), {
                orderRepo: { createQueryBuilder: () => ({
                    orderBy() { return this; },
                    addOrderBy() { return this; },
                    setFindOptions() { return this; },
                    getMany: async () => orders,
                }) },
                transRepo,
            }) as SalesService;

            const result = await salesService.findAll() as any[];
            expect(result[0]).toMatchObject({ order_code: 'SO-LEGACY-1', has_pending_payment: true });
            expect(result[0]).not.toHaveProperty('has_returned_payment');
            expect(result[1]).toMatchObject({ order_code: 'SO-LEGACY-2', has_returned_payment: true });
            expect(result[1]).not.toHaveProperty('has_pending_payment');
            expect(result[2]).not.toHaveProperty('has_pending_payment');
            expect(result[2]).not.toHaveProperty('has_returned_payment');

            // getPaymentHistory with receiptsOnly=true includes legacy draft with reference_type=null
            transRepo.find.mockResolvedValueOnce([
                { id: 55, date: '2026-12-30', type: 'INCOME', status: 'DRAFT', reference_type: null, reference_code: 'SO-LEGACY-1', amount: 50, is_external_order: false },
            ]);
            const history = await salesService.getPaymentHistory('SO-LEGACY-1', undefined, true);
            expect(history).toHaveLength(1);
            expect(history[0]).toMatchObject({ id: 55, reference_code: 'SO-LEGACY-1', reference_type: null });
        });
    });
});
