import { CashAccount } from '../entities/cash-account.entity';
import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../../sales/sales-order.entity';
import { SalesReturn } from '../../sales/sales-return.entity';
import { SalesReturnSettlement } from '../../sales/sales-return-settlement.entity';
import { SalesReturnService } from '../../sales/sales-return.service';
import { loadOrderReceivables } from '../order-receivable';

describe('SALES_REFUND validation and computeNetOrderPayment combinations (34-08)', () => {
    function createHarness(initial?: {
        orders?: Array<Partial<SalesOrder>>;
        transactions?: Array<Partial<Transaction>>;
        returns?: Array<Partial<SalesReturn>>;
        settlements?: Array<Partial<SalesReturnSettlement>>;
    }) {
        const orders: SalesOrder[] = (initial?.orders || []).map((o, idx) => ({
            id: o.id ?? idx + 1,
            order_code: o.order_code ?? `SO-${idx + 1}`,
            customer_id: o.customer_id ?? 1,
            customer_name: o.customer_name ?? 'Khách hàng Demo 01',
            status: o.status ?? SalesOrderStatus.DELIVERED,
            payment_status: o.payment_status ?? PaymentStatus.UNPAID,
            total_amount: o.total_amount ?? 1000,
            paid_amount: o.paid_amount ?? 0,
            ...o,
        } as SalesOrder));

        const transactions: any[] = (initial?.transactions || []).map((t, idx) => ({
            id: t.id ?? idx + 1,
            status: t.status ?? 'COMPLETED',
            ...t,
        }));
        let nextTxId = transactions.reduce((m, t) => Math.max(m, Number(t.id || 0)), 0) + 1;

        const returns: any[] = (initial?.returns || []).map((r, idx) => ({
            id: r.id ?? idx + 1,
            ...r,
        }));
        const settlements: any[] = (initial?.settlements || []).map((s, idx) => ({
            id: s.id ?? idx + 1,
            ...s,
        }));

        const matchesClause = (row: any, clause: any): boolean => {
            if (!clause) return true;
            for (const [key, expected] of Object.entries(clause)) {
                if (key === 'allocations') {
                    const allocs = Array.isArray(row.allocations) ? row.allocations : [];
                    const codes: string[] = (expected as any)?.objectLiteralParameters?.orderCodes ?? [];
                    if (!allocs.some((a: any) => codes.includes(a?.refCode))) {
                        return false;
                    }
                    continue;
                }
                if (expected && typeof expected === 'object' && '_type' in expected && (expected as any)._type === 'in') {
                    const values: any[] = (expected as any)._value ?? [];
                    if (!values.includes(row[key])) return false;
                    continue;
                }
                if (row[key] !== expected) return false;
            }
            return true;
        };

        const transRepo: any = {
            findOne: jest.fn(async ({ where }: any) => {
                const found = transactions.find(t => matchesClause(t, where));
                return found ? { ...found } : null;
            }),
            find: jest.fn(async ({ where }: any = {}) => {
                if (!where) return transactions.map(t => ({ ...t }));
                if (Array.isArray(where)) {
                    return transactions.filter(t => where.some(clause => matchesClause(t, clause))).map(t => ({ ...t }));
                }
                return transactions.filter(t => matchesClause(t, where)).map(t => ({ ...t }));
            }),
            create: jest.fn((data: any) => ({ status: 'COMPLETED', ...data })),
            save: jest.fn(async (data: any) => {
                if (data.id) {
                    const idx = transactions.findIndex(t => t.id === data.id);
                    if (idx >= 0) {
                        transactions[idx] = { ...transactions[idx], ...data };
                        return transactions[idx];
                    }
                }
                const saved = { ...data, id: nextTxId++ };
                transactions.push(saved);
                return saved;
            }),
            update: jest.fn(async (id: number, patch: any) => {
                const idx = transactions.findIndex(t => t.id === id);
                if (idx >= 0) transactions[idx] = { ...transactions[idx], ...patch };
            }),
        };

        const orderRepo: any = {
            findOne: jest.fn(async ({ where }: any) => {
                if (where?.id !== undefined) return orders.find(o => o.id === where.id) ?? null;
                if (where?.order_code !== undefined) return orders.find(o => o.order_code === where.order_code) ?? null;
                return null;
            }),
            save: jest.fn(async (updated: any) => {
                const idx = orders.findIndex(o => o.id === updated.id);
                if (idx >= 0) {
                    orders[idx] = { ...orders[idx], ...updated };
                    return orders[idx];
                }
                return updated;
            }),
        };

        const returnRepo: any = {
            find: jest.fn(async ({ where }: any = {}) =>
                returns.filter(r => matchesClause(r, where)),
            ),
        };
        const settlementRepo: any = {
            find: jest.fn(async ({ where }: any = {}) =>
                settlements.filter(s => matchesClause(s, where)),
            ),
        };

        const manager: any = {
            getRepository: jest.fn((entity: any) => {
                if (entity === Transaction) return transRepo;
                if (entity === CashAccount) return {
                    findOne: async ({ where }: any) => where.id === 2 ? { id: 2, type: 'BANK' } : null,
                };
                if (entity === SalesOrder) return orderRepo;
                if (entity === SalesReturn) return returnRepo;
                if (entity === SalesReturnSettlement) return settlementRepo;
                throw new Error(`Unexpected repository ${entity?.name}`);
            }),
        };
        transRepo.manager = {
            transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
        };

        const salesReturnService = new SalesReturnService(
            returnRepo,
            {} as any,
            orderRepo,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            settlementRepo,
        );

        const financeService = new FinanceService(
            transRepo,
            { find: jest.fn().mockResolvedValue([]) } as any,
            orderRepo,
            null as any,
            {
                lockPaymentOrders: jest.fn().mockResolvedValue(undefined),
                getPOByCode: jest.fn().mockResolvedValue(null),
                getPOById: jest.fn().mockResolvedValue(null),
            } as any,
            {} as any,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            salesReturnService,
        );

        return { financeService, salesReturnService, orders, transactions, transRepo, orderRepo };
    }

    it('combines settled return refunds, unlinked SALES_RETURN_REFUND (incl. allocations), return credits, and manual SALES_REFUND without Math.max or double counting', async () => {
        const { financeService, orders, transactions } = createHarness({
            orders: [
                { id: 1, order_code: 'SO-MIX-1', total_amount: 1000, paid_amount: 0, payment_status: PaymentStatus.UNPAID },
                { id: 2, order_code: 'SO-MIX-2', total_amount: 500, paid_amount: 0, payment_status: PaymentStatus.UNPAID },
            ],
            transactions: [
                // Thu gốc: SO-MIX-1 = 1000, SO-MIX-2 = 500
                { id: 10, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-MIX-1', amount: 1000 },
                { id: 11, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-MIX-2', amount: 500 },
                // Hoàn qua trả hàng có liên kết settlement (id=12 -> KHÔNG được trừ 2 lần)
                { id: 12, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-MIX-1', amount: 200 },
                // Phiếu chi hoàn trả hàng không liên kết settlement, phân bổ nhiều đơn via allocations (SO-MIX-1 = 150, SO-MIX-2 = 100)
                {
                    id: 13,
                    type: 'EXPENSE',
                    status: 'COMPLETED',
                    reference_type: 'SALES_RETURN_REFUND',
                    reference_code: 'BULK-RET',
                    amount: 250,
                    allocations: [
                        { refCode: 'SO-MIX-1', amount: 150 },
                        { refCode: 'SO-MIX-2', amount: 100 },
                    ],
                },
                // Hoàn thủ công SALES_REFUND dùng allocations (SO-MIX-1 = 100, SO-MIX-2 = 50)
                {
                    id: 14,
                    type: 'EXPENSE',
                    status: 'COMPLETED',
                    reference_type: 'SALES_REFUND',
                    reference_code: 'BULK-REFUND',
                    amount: 150,
                    allocations: [
                        { refCode: 'SO-MIX-1', amount: 100 },
                        { refCode: 'SO-MIX-2', amount: 50 },
                    ],
                },
            ],
            returns: [
                { id: 101, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 400, total_reversed_cost: 0 },
            ],
            settlements: [
                // 200 linked to tx #12 + 50 settled without tx link + 50 CREDIT
                { id: 201, sales_order_id: 1, settlement_type: 'REFUND', status: 'SETTLED', amount: 200, refund_transaction_id: 12 },
                { id: 202, sales_order_id: 1, settlement_type: 'REFUND', status: 'SETTLED', amount: 50, refund_transaction_id: null },
                { id: 203, sales_order_id: 1, settlement_type: 'CREDIT', status: 'SETTLED', amount: 50, refund_transaction_id: null },
            ],
        });

        // SO-MIX-1:
        //   gross INCOME = 1000
        //   manual SALES_REFUND = 100 -> basePaid = 900
        //   settled REFUND = 200 (linked tx #12) + 50 (unlinked settlement) = 250
        //   unlinked SALES_RETURN_REFUND tx (#13 allocated) = 150
        //   CREDIT = 50
        //   netPaid = 900 - (250 + 150 + 50) = 450 (netOrderTotal = 1000 - 400 = 600 -> PARTIAL_PAID)
        await financeService.syncSOPaymentStatus('SO-MIX-1');
        expect(orders[0].paid_amount).toBe(450);
        expect(orders[0].payment_status).toBe(PaymentStatus.PARTIAL_PAID);

        // SO-MIX-2: 500 - 50 (SALES_REFUND) - 100 (SALES_RETURN_REFUND allocation) = 350
        await financeService.syncSOPaymentStatus('SO-MIX-2');
        expect(orders[1].paid_amount).toBe(350);
        expect(orders[1].payment_status).toBe(PaymentStatus.PARTIAL_PAID);

        // Không được hoàn thủ công vượt số đã thu ròng (450)
        await expect(
            financeService.createTransaction({
                type: 'EXPENSE',
                reference_type: 'SALES_REFUND',
                reference_code: 'SO-MIX-1',
                amount: 451,
                date: '2026-12-10',
            }),
        ).rejects.toThrow(BadRequestException);

        // Hoàn thủ công đúng phần còn lại (450) -> hợp lệ, paid_amount về 0
        const okRefund = await financeService.createTransaction({
            type: 'EXPENSE',
            reference_type: 'SALES_REFUND',
            reference_code: 'SO-MIX-1',
            amount: 450,
            date: '2026-12-10',
        });
        expect(okRefund.amount).toBe(450);
        expect(orders[0].paid_amount).toBe(0);
        expect(orders[0].payment_status).toBe(PaymentStatus.UNPAID);
        expect(transactions.some(t => t.id === okRefund.id)).toBe(true);
    });

    it('rejects SALES_REFUND via allocations when any allocated order exceeds its net paid amount', async () => {
        const { financeService, transactions } = createHarness({
            orders: [
                { id: 1, order_code: 'SO-A', total_amount: 500 },
                { id: 2, order_code: 'SO-B', total_amount: 500 },
            ],
            transactions: [
                { id: 1, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-A', amount: 300 },
                { id: 2, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-B', amount: 100 },
                // Đã hoàn trả hàng 50 trên SO-B -> ròng còn 50
                { id: 3, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-B', amount: 50 },
            ],
        });

        // SO-B chỉ còn 50 ròng, phân bổ 60 phải bị chặn
        await expect(
            financeService.createTransaction({
                type: 'EXPENSE',
                reference_type: 'SALES_REFUND',
                reference_code: 'BULK-REFUND',
                amount: 160,
                date: '2026-12-10',
                allocations: [
                    { refCode: 'SO-A', amount: 100 },
                    { refCode: 'SO-B', amount: 60 },
                ],
            }),
        ).rejects.toThrow(BadRequestException);
        expect(transactions).toHaveLength(3);
    });

    it('rejects approving a DRAFT SALES_REFUND when subsequent return refund reduced net paid below draft amount', async () => {
        const { financeService, orders, salesReturnService } = createHarness({
            orders: [
                { id: 1, order_code: 'SO-DRAFT-1', status: SalesOrderStatus.COMPLETED, total_amount: 500 },
            ],
            transactions: [
                { id: 1, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-DRAFT-1', amount: 500 },
            ],
            returns: [
                { id: 10, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 200 },
            ],
            settlements: [],
        });

        // Lập nháp hoàn 300 khi chưa quyết toán trả hàng -> hợp lệ
        const draft = await financeService.createTransaction({
            type: 'EXPENSE',
            status: 'DRAFT',
            reference_type: 'SALES_REFUND',
            reference_code: 'SO-DRAFT-1',
            amount: 300,
            date: '2026-12-10',
        });

        // Sau đó phát sinh hoàn trả hàng 250 -> ròng chỉ còn 250
        jest.spyOn(salesReturnService, 'getOrderReturnFinancialSummaryWithLinks').mockResolvedValue({
            returned_amount: 200,
            refunded_amount: 250,
            credited_amount: 0,
            reversed_cogs: 0,
            refund_transaction_ids: [],
        });

        await expect(financeService.approveTransaction(draft.id, {})).rejects.toThrow(BadRequestException);

        // Nếu tạo nháp mới đúng bằng phần còn lại (250) rồi duyệt trên đơn COMPLETED -> thành công và đồng bộ paid_amount = 0
        const validDraft = await financeService.createTransaction({
            type: 'EXPENSE',
            status: 'DRAFT',
            reference_type: 'SALES_REFUND',
            reference_code: 'SO-DRAFT-1',
            amount: 250,
            date: '2026-12-10',
        });
        const approved = await financeService.approveTransaction(validDraft.id, {});
        expect(approved.success).toBe(true);
        expect(orders[0].paid_amount).toBe(0);
    });

    it('approves a POS transfer on a completed order and synchronizes the mixed payment', async () => {
        const { financeService, transactions, orders } = createHarness({
            orders: [{ order_code: 'SO-POS-1', status: SalesOrderStatus.COMPLETED, total_amount: 100000,
                paid_amount: 60000, payment_status: PaymentStatus.PARTIAL_PAID }],
            transactions: [
                { id: 1, type: 'INCOME', reference_type: 'SALES', reference_code: 'SO-POS-1',
                    status: 'COMPLETED', payment_method: 'CASH', amount: 60000, pos_shift_id: 7, cash_account_id: 1 },
                { id: 2, type: 'INCOME', reference_type: 'SALES', reference_code: 'SO-POS-1',
                    status: 'DRAFT', payment_method: 'TRANSFER', amount: 40000, pos_shift_id: 7,
                    cash_account_id: 2, date: '2026-12-10' },
            ],
        });
        await financeService.approveTransaction(2, {});
        expect(transactions[1]).toMatchObject({
            status: 'COMPLETED', payment_method: 'TRANSFER', pos_shift_id: 7, cash_account_id: 2,
        });
        expect(orders[0]).toMatchObject({ payment_status: PaymentStatus.PAID, paid_amount: 100000 });
    });

    it('matches loadOrderReceivables with computeNetOrderPayment for allocated SALES_RETURN_REFUND and settlements', async () => {
        const { orders, transRepo, salesReturnService } = createHarness({
            orders: [{ id: 1, order_code: 'SO-REC-1', total_amount: 1000, paid_amount: 0 }],
            transactions: [
                { id: 1, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-REC-1', amount: 800 },
                { id: 2, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-REC-1', amount: 200 },
                {
                    id: 3,
                    type: 'EXPENSE',
                    status: 'COMPLETED',
                    reference_type: 'SALES_RETURN_REFUND',
                    reference_code: 'BULK',
                    amount: 300,
                    allocations: [{ refCode: 'SO-REC-1', amount: 120 }, { refCode: 'SO-OTHER', amount: 180 }],
                },
            ],
            returns: [{ id: 10, sales_order_id: 1, status: 'COMPLETED', total_received_amount: 320, total_reversed_cost: 0 }],
            settlements: [
                { id: 20, sales_order_id: 1, settlement_type: 'REFUND', status: 'SETTLED', amount: 200, refund_transaction_id: 2 },
                { id: 21, sales_order_id: 1, settlement_type: 'CREDIT', status: 'SETTLED', amount: 80, refund_transaction_id: null },
            ],
        });

        const receivables = await loadOrderReceivables(orders, transRepo, async (ids) => {
            const map = new Map<number, any>();
            for (const id of ids) {
                map.set(id, await salesReturnService.getOrderReturnFinancialSummaryWithLinks(id));
            }
            return map;
        });

        const bal = receivables.get(orders[0])!;
        // netAmount = 1000 - 320 = 680; paid = 800 - (200 + 120 + 80) = 400; remaining = 280
        expect(bal).toEqual({ netAmount: 680, paidAmount: 400, remaining: 280 });
    });
});
