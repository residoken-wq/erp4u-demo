import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FinanceService } from './finance.service';
import { Transaction } from './transaction.entity';
import { SalesOrder, SalesOrderStatus } from '../sales/sales-order.entity';
import { CustomerCredit, CreditTransactionType } from '../customers/customer-credit.entity';
import { findPortalOrderPayments, isOrderReceipt } from './order-payment';

describe('PAY-FIX finance guards', () => {
    function buildService(opts?: {
        transactions?: any[];
        orders?: Record<string, any>;
        credits?: any[];
        returnSummary?: any;
    }) {
        const transList = opts?.transactions ?? [];
        const orderMap = opts?.orders ?? {};
        const creditList = opts?.credits ?? [];

        const transRepo: any = {
            create: jest.fn(data => ({ ...data })),
            findOne: jest.fn(async ({ where }: any) =>
                transList.find(t => t.id === where?.id) ?? null,
            ),
            find: jest.fn(async ({ where }: any) => {
                const list = Array.isArray(where) ? where : [where];
                return transList.filter(t =>
                    list.some(w => {
                        if (w?.type && t.type !== w.type) return false;
                        if (w?.status && t.status !== w.status) return false;
                        if (w?.reference_code) {
                            const codes = w.reference_code._value ?? [w.reference_code];
                            if (Array.isArray(codes) && !codes.includes(t.reference_code)) return false;
                        }
                        return true;
                    }),
                );
            }),
            save: jest.fn(async data => ({ id: 999, ...data })),
            delete: jest.fn(async () => ({ affected: 1 })),
            update: jest.fn(async (id: number, patch: any) => {
                const row = transList.find(t => t.id === id);
                if (row) Object.assign(row, patch);
                return { affected: row ? 1 : 0 };
            }),
        };

        const orderRepo: any = {
            findOne: jest.fn(async ({ where }: any) => orderMap[where?.order_code] ?? null),
            find: jest.fn(async ({ where }: any) => {
                const raw = where?.order_code;
                const codes: string[] = Array.isArray(raw?._value)
                    ? raw._value
                    : raw
                        ? [raw]
                        : [];
                return codes.map(c => orderMap[c]).filter(Boolean);
            }),
            save: jest.fn(async data => data),
        };

        const creditRepo: any = {
            find: jest.fn(async ({ where }: any) => {
                const list = Array.isArray(where) ? where : [where];
                return creditList.filter(c =>
                    list.some(w => {
                        if (w?.customer_id != null && c.customer_id !== w.customer_id) return false;
                        if (w?.sales_order_id != null && c.sales_order_id !== w.sales_order_id) return false;
                        if (w?.reference_code != null && c.reference_code !== w.reference_code) return false;
                        return true;
                    }),
                );
            }),
        };

        const manager: any = {
            getRepository: (entity: any) => {
                if (entity === Transaction) return transRepo;
                if (entity === SalesOrder) return orderRepo;
                if (entity === CustomerCredit) return creditRepo;
                return transRepo;
            },
        };
        transRepo.manager = {
            transaction: async (cb: any) => cb(manager),
        };

        const purchasing: any = {
            getPOByCode: jest.fn().mockResolvedValue(null),
            getPOById: jest.fn().mockResolvedValue(null),
        };
        const salesReturnService: any = opts?.returnSummary
            ? {
                getOrderReturnFinancialSummaryWithLinks: jest.fn().mockResolvedValue(opts.returnSummary),
            }
            : undefined;

        const service = new FinanceService(
            transRepo,
            null as any,
            orderRepo,
            null as any,
            purchasing,
            null as any,
            null as any,
            undefined,
            undefined,
            undefined,
            creditRepo,
            undefined,
            salesReturnService,
        );
        return { service, transRepo, orderRepo, creditRepo };
    }

    describe('1. Refund cannot duplicate overpayment credited to customer', () => {
        it('blocks refunding overpayment already recorded as Credit (new flow with transaction_id)', async () => {
            const { service } = buildService({
                orders: {
                    'SO-100': {
                        id: 1,
                        order_code: 'SO-100',
                        customer_id: 10,
                        total_amount: 100000,
                        paid_amount: 150000,
                        status: SalesOrderStatus.SO_CONFIRMED,
                    },
                },
                transactions: [
                    {
                        id: 11,
                        type: 'INCOME',
                        status: 'COMPLETED',
                        reference_type: 'SALES',
                        reference_code: 'SO-100',
                        amount: 150000,
                    },
                    {
                        id: 12,
                        type: 'EXPENSE',
                        status: 'COMPLETED',
                        reference_type: 'SALES_REFUND',
                        reference_code: 'SO-100',
                        amount: 100000,
                    },
                ],
                credits: [
                    {
                        id: 50,
                        customer_id: 10,
                        type: CreditTransactionType.ADD,
                        amount: 50000,
                        sales_order_id: 1,
                        transaction_id: 11,
                        reference_code: 'SO-100',
                        reversed_credit_id: null,
                    },
                ],
            });

            await expect(
                service.createTransaction({
                    type: 'EXPENSE',
                    reference_type: 'SALES_REFUND',
                    reference_code: 'SO-100',
                    amount: 50000,
                    status: 'COMPLETED',
                    date: '2026-12-30',
                }),
            ).rejects.toMatchObject({
                status: 400,
                message: expect.stringMatching(/trong đó .*50.* đã ghi Credit cho khách/),
            });
        });

        it('blocks refunding legacy settleOverpayment Credit (transaction_id=null, reference_code=order_code) and preserves order paid_amount', async () => {
            const order = {
                id: 2,
                order_code: 'SO-101',
                customer_id: 20,
                total_amount: 100000,
                paid_amount: 150000,
                payment_status: 'PAID',
                status: SalesOrderStatus.SO_CONFIRMED,
            };
            const { service, orderRepo } = buildService({
                orders: { 'SO-101': order },
                transactions: [
                    {
                        id: 21,
                        type: 'INCOME',
                        status: 'COMPLETED',
                        reference_type: 'SALES',
                        reference_code: 'SO-101',
                        amount: 150000,
                    },
                ],
                credits: [
                    {
                        id: 60,
                        customer_id: 20,
                        type: CreditTransactionType.ADD,
                        amount: 50000,
                        sales_order_id: null,
                        transaction_id: null,
                        reference_code: 'SO-101',
                        idempotency_key: 'so-pay-2-credit',
                        reversed_credit_id: null,
                    },
                ],
            });

            // Trying to refund full 150k fails because 50k is already Credit
            await expect(
                service.createTransaction({
                    type: 'EXPENSE',
                    reference_type: 'SALES_REFUND',
                    reference_code: 'SO-101',
                    amount: 150000,
                    status: 'COMPLETED',
                    date: '2026-12-30',
                }),
            ).rejects.toThrow(BadRequestException);

            // Refunding the remaining 100k cash succeeds and does not lower paid_amount by Credit
            await expect(
                service.createTransaction({
                    type: 'EXPENSE',
                    reference_type: 'SALES_REFUND',
                    reference_code: 'SO-101',
                    amount: 100000,
                    status: 'COMPLETED',
                    date: '2026-12-30',
                }),
            ).resolves.toMatchObject({ amount: 100000 });
            expect(order.paid_amount).toBe(150000);
            expect(orderRepo.save).not.toHaveBeenCalled();
        });

        it('does not double-subtract sales_return Credit or reversed Credit', async () => {
            const { service } = buildService({
                orders: {
                    'SO-102': {
                        id: 3,
                        order_code: 'SO-102',
                        customer_id: 30,
                        total_amount: 100000,
                        paid_amount: 100000,
                        status: SalesOrderStatus.SO_CONFIRMED,
                    },
                },
                transactions: [
                    {
                        id: 31,
                        type: 'INCOME',
                        status: 'COMPLETED',
                        reference_type: 'SALES',
                        reference_code: 'SO-102',
                        amount: 100000,
                    },
                ],
                credits: [
                    // Credit from sales return (already in returnSummary.credited_amount & credited_ids)
                    {
                        id: 70,
                        customer_id: 30,
                        type: CreditTransactionType.ADD,
                        amount: 40000,
                        sales_order_id: null,
                        transaction_id: null,
                        reference_code: 'TH-001',
                        reversed_credit_id: null,
                    },
                    // Reversed overpayment credit
                    {
                        id: 71,
                        customer_id: 30,
                        type: CreditTransactionType.ADD,
                        amount: 20000,
                        sales_order_id: 3,
                        transaction_id: 31,
                        reference_code: 'SO-102',
                        reversed_credit_id: null,
                    },
                    {
                        id: 72,
                        customer_id: 30,
                        type: CreditTransactionType.USE,
                        amount: 20000,
                        sales_order_id: 3,
                        reversed_credit_id: 71,
                    },
                ],
                returnSummary: {
                    returned_amount: 40000,
                    refunded_amount: 0,
                    credited_amount: 40000,
                    refund_transaction_ids: [],
                    credited_ids: [70],
                },
            });

            // 100,000 paid - 40,000 return credit = 60,000 refundable (not 20,000 and not 40,000)
            await expect(
                service.createTransaction({
                    type: 'EXPENSE',
                    reference_type: 'SALES_REFUND',
                    reference_code: 'SO-102',
                    amount: 60000,
                    status: 'COMPLETED',
                    date: '2026-12-30',
                }),
            ).resolves.toMatchObject({ amount: 60000 });
        });
    });

    describe('2. Accountant metadata edits on COMPLETED receipt & external order permissions', () => {
        it('allows accountant without SALES permission to edit description/attachments on COMPLETED SALES receipt', async () => {
            const { service, transRepo } = buildService({
                orders: {
                    'SO-OPEN': { id: 1, order_code: 'SO-OPEN', status: SalesOrderStatus.SO_CONFIRMED },
                },
                transactions: [
                    {
                        id: 5,
                        type: 'INCOME',
                        status: 'COMPLETED',
                        reference_type: 'SALES',
                        reference_code: 'SO-OPEN',
                        amount: 100000,
                        description: 'Old note',
                        attachments: [],
                        date: '2026-12-30',
                        is_accounting: false,
                        is_external_order: false,
                    },
                ],
            });

            const accountantRights = {
                salesWrite: false,
                salesUpdate: false,
                financeCreate: true,
                financeUpdate: true,
                financeDelete: false,
            };

            await expect(
                service.updateTransaction(
                    5,
                    { description: 'Updated note', attachments: ['doc.pdf'] },
                    null,
                    accountantRights,
                ),
            ).resolves.toMatchObject({ description: 'Updated note', attachments: ['doc.pdf'] });
            expect(transRepo.update).toHaveBeenCalledWith(
                5,
                expect.objectContaining({ description: 'Updated note', attachments: ['doc.pdf'] }),
            );

            // Non-metadata edit on COMPLETED receipt still blocked
            await expect(
                service.updateTransaction(5, { amount: 200000 }, null, accountantRights),
            ).rejects.toThrow(BadRequestException);
        });

        it('excludes is_external_order from isOrderReceipt so accountant keeps external order permissions', async () => {
            expect(
                isOrderReceipt({
                    type: 'INCOME',
                    reference_type: 'SALES',
                    reference_code: 'SO-EXT-1',
                    is_external_order: true,
                }),
            ).toBe(false);

            const { service } = buildService({
                orders: {
                    'SO-EXT-1': { id: 9, order_code: 'SO-EXT-1', status: SalesOrderStatus.SO_CONFIRMED },
                },
            });
            const accountantRights = {
                salesWrite: false,
                salesUpdate: false,
                financeCreate: true,
                financeUpdate: true,
                financeDelete: false,
            };

            await expect(
                service.createTransaction(
                    {
                        type: 'INCOME',
                        status: 'COMPLETED',
                        reference_type: 'SALES',
                        reference_code: 'SO-EXT-1',
                        is_external_order: true,
                        amount: 50000,
                        date: '2026-12-30',
                    },
                    undefined,
                    null,
                    undefined,
                    accountantRights,
                ),
            ).resolves.toMatchObject({ is_external_order: true, amount: 50000 });
        });
    });

    describe('5. Deleting DRAFT receipts of already-cancelled orders', () => {
        it('allows salesUpdate or financeDelete to delete DRAFT receipt on a CANCELLED order, while keeping active draft restricted to salesUpdate', async () => {
            const { service, transRepo } = buildService({
                orders: {
                    'SO-CAN': { id: 10, order_code: 'SO-CAN', status: SalesOrderStatus.CANCELLED },
                    'SO-ACT': { id: 11, order_code: 'SO-ACT', status: SalesOrderStatus.SO_CONFIRMED },
                },
                transactions: [
                    {
                        id: 101,
                        type: 'INCOME',
                        status: 'DRAFT',
                        reference_type: 'SALES',
                        reference_code: 'SO-CAN',
                        amount: 50000,
                        date: '2026-12-30',
                    },
                    {
                        id: 102,
                        type: 'INCOME',
                        status: 'DRAFT',
                        reference_type: 'SALES',
                        reference_code: 'SO-ACT',
                        amount: 50000,
                        date: '2026-12-30',
                    },
                ],
            });

            const salesRights = { salesWrite: true, salesUpdate: true, financeCreate: false, financeUpdate: false, financeDelete: false };
            const financeDeleteRights = { salesWrite: false, salesUpdate: false, financeCreate: false, financeUpdate: false, financeDelete: true };
            const noDeleteRights = { salesWrite: false, salesUpdate: false, financeCreate: false, financeUpdate: true, financeDelete: false };

            // Cancelled order draft: neither -> 403
            await expect(service.deleteTransaction(101, null, noDeleteRights)).rejects.toThrow(ForbiddenException);
            // Cancelled order draft: salesUpdate -> ok
            await expect(service.deleteTransaction(101, null, salesRights)).resolves.toEqual({ deleted: true });
            // Cancelled order draft: financeDelete -> ok
            await expect(service.deleteTransaction(101, null, financeDeleteRights)).resolves.toEqual({ deleted: true });
            expect(transRepo.delete).toHaveBeenCalledTimes(2);

            // Active order draft: financeDelete without salesUpdate -> still 403
            await expect(service.deleteTransaction(102, null, financeDeleteRights)).rejects.toThrow(ForbiddenException);
            // Cancelled order draft: approve/update still blocked by 400
            await expect(service.approveTransaction(101, {})).rejects.toThrow(BadRequestException);
        });
    });

    describe('6. Portal order payments hide accountant-returned drafts', () => {
        it('filters out DRAFT payments with payment_return_reason in findPortalOrderPayments', async () => {
            const mockRepo: any = {
                find: jest.fn().mockResolvedValue([
                    { id: 1, status: 'COMPLETED', reference_type: 'SALES', amount: 100000, is_external_order: false },
                    { id: 2, status: 'DRAFT', reference_type: 'SALES', amount: 50000, payment_return_reason: null, is_external_order: false },
                    { id: 3, status: 'DRAFT', reference_type: 'SALES', amount: 75000, payment_return_reason: 'Sai số tiền', is_external_order: false },
                    { id: 4, status: 'DRAFT', reference_type: 'SALES', amount: 25000, payment_return_reason: null, is_external_order: true },
                ]),
            };

            const rows = await findPortalOrderPayments(mockRepo, 'SO-100');
            expect(rows.map(r => r.id)).toEqual([1, 2]);
        });
    });

    describe('7. POST /finance/payment amount validation', () => {
        it.each([0, -5000, NaN, Infinity, -Infinity, null, undefined, '', true])(
            'rejects invalid amount %p before writing',
            async badAmount => {
                const { service, transRepo } = buildService();
                await expect(
                    service.createPayment({
                        refCode: 'SO-OPEN',
                        amount: badAmount,
                        date: '2026-12-30',
                    }),
                ).rejects.toThrow(BadRequestException);
                expect(transRepo.save).not.toHaveBeenCalled();
            },
        );

        it.each(['CASH', 'income'])('rejects unknown type %p before writing', async type => {
            const { service, transRepo } = buildService();
            await expect(
                service.createPayment({ refCode: 'SO-OPEN', amount: 1000, type, date: '2026-12-30' }),
            ).rejects.toThrow('Loại giao dịch không hợp lệ');
            expect(transRepo.save).not.toHaveBeenCalled();
        });
    });
});
