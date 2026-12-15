import { Logger } from '@nestjs/common';
import { FinanceService } from '../../../finance/finance.service';
import { Transaction } from '../../../finance/transaction.entity';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../../../sales/sales-order.entity';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { GhtkService } from '../ghtk.service';

describe('GHTK COD Reconciliation Webhook (DEC-SALES1)', () => {
    function createHarness(initial?: {
        order?: Partial<SalesOrder>;
        delivery?: Partial<SalesDelivery>;
        transactions?: Array<Partial<Transaction>>;
    }) {
        const order: SalesOrder = {
            id: 10,
            order_code: 'SO-COD-001',
            customer_id: 1,
            customer_name: 'Khách hàng Demo 01',
            status: SalesOrderStatus.DELIVERED,
            payment_status: PaymentStatus.UNPAID,
            total_amount: 500000,
            paid_amount: 0,
            ...(initial?.order || {}),
        } as SalesOrder;

        const delivery: SalesDelivery = {
            id: 20,
            code: 'DO-COD-001',
            order_id: order.id,
            status: 'DELIVERING',
            tracking_code: 'S-GHTK-001',
            pick_money: 300000,
            shipping_metadata: {},
            ...(initial?.delivery || {}),
        } as SalesDelivery;

        const transactions: any[] = (initial?.transactions || []).map((t, idx) => ({
            id: t.id ?? idx + 1,
            ...t,
        }));
        let nextTxId = transactions.reduce((max, t) => Math.max(max, Number(t.id || 0)), 0) + 1;
        const lockCalls: Array<{ entity: string; id: number }> = [];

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
            findOne: jest.fn(async ({ where }: any) => transactions.find(t => matchesClause(t, where)) ?? null),
            find: jest.fn(async ({ where }: any = {}) => {
                if (!where) return [...transactions];
                if (Array.isArray(where)) {
                    return transactions.filter(t => where.some(clause => matchesClause(t, clause)));
                }
                return transactions.filter(t => matchesClause(t, where));
            }),
            create: jest.fn((data: any) => ({ ...data })),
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
        };

        const orderRepo: any = {
            findOne: jest.fn(async ({ where, lock }: any) => {
                const matched =
                    (where?.id !== undefined && order.id === where.id) ||
                    (where?.order_code !== undefined && order.order_code === where.order_code);
                if (!matched) return null;
                if (lock?.mode === 'pessimistic_write') {
                    lockCalls.push({ entity: 'SalesOrder', id: order.id });
                }
                return order;
            }),
            save: jest.fn(async (updated: any) => {
                Object.assign(order, updated);
                return order;
            }),
        };

        const deliveryRepo: any = {
            findOne: jest.fn(async ({ where }: any) => {
                if (where?.tracking_code && delivery.tracking_code === where.tracking_code) return delivery;
                if (where?.id && delivery.id === where.id) return delivery;
                return null;
            }),
            save: jest.fn(async (updated: any) => {
                Object.assign(delivery, updated);
                return delivery;
            }),
            update: jest.fn(async (criteria: any, patch: any) => {
                if (criteria?.id === delivery.id) {
                    Object.assign(delivery, patch);
                    return { affected: 1 };
                }
                return { affected: 0 };
            }),
        };

        const manager: any = {
            getRepository: jest.fn((entity: any) => {
                if (entity === Transaction) return transRepo;
                if (entity === SalesOrder) return orderRepo;
                if (entity === SalesDelivery) return deliveryRepo;
                throw new Error(`Unexpected repository ${entity?.name}`);
            }),
        };

        let txQueue = Promise.resolve();
        const runSerializedTx = <T>(cb: (m: any) => Promise<T>): Promise<T> => {
            const run = txQueue.then(() => cb(manager));
            txQueue = run.then(
                () => undefined,
                () => undefined,
            );
            return run;
        };

        transRepo.manager = { transaction: jest.fn(runSerializedTx) };
        deliveryRepo.manager = { transaction: jest.fn(runSerializedTx) };

        const financeService = new FinanceService(
            transRepo,
            { find: jest.fn().mockResolvedValue([]) } as any,
            orderRepo,
            deliveryRepo,
            { lockPaymentOrders: jest.fn().mockResolvedValue(undefined), getPOByCode: jest.fn().mockResolvedValue(null), getPOById: jest.fn().mockResolvedValue(null) } as any,
            {} as any,
            {} as any,
        );

        const ghtkService = new GhtkService(
            { find: jest.fn().mockResolvedValue([]) } as any,
            deliveryRepo,
            orderRepo,
            { guard: jest.fn().mockReturnValue(false) } as any,
            undefined,
            financeService,
        );

        return { ghtkService, financeService, order, delivery, transactions, lockCalls, transRepo, manager };
    }

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('creates exactly 1 DRAFT INCOME receipt on status_id=6 without updating paid_amount until approved', async () => {
        const { ghtkService, financeService, order, transactions, lockCalls } = createHarness({
            order: { total_amount: 500000, paid_amount: 0, payment_status: PaymentStatus.UNPAID },
            delivery: { tracking_code: 'S-GHTK-001', pick_money: 300000 },
        });

        const res = await ghtkService.handleWebhook({ label_id: 'S-GHTK-001', status_id: 6 });
        expect(res).toEqual({ success: true });

        expect(transactions).toHaveLength(1);
        expect(transactions[0]).toMatchObject({
            type: 'INCOME',
            status: 'DRAFT',
            amount: 300000,
            reference_code: 'SO-COD-001',
            reference_type: 'SALES',
            description: 'Đối soát COD GHTK S-GHTK-001',
            partner_name: 'Khách hàng Demo 01',
        });
        expect(lockCalls).toContainEqual({ entity: 'SalesOrder', id: order.id });

        // Phiếu nháp KHÔNG cập nhật paid_amount / payment_status
        expect(order.paid_amount).toBe(0);
        expect(order.payment_status).toBe(PaymentStatus.UNPAID);

        // Khi kế toán duyệt phiếu nháp, mới đồng bộ paid_amount & payment_status
        const approved = await financeService.approveTransaction(transactions[0].id, {});
        expect(approved.success).toBe(true);
        expect(transactions[0].status).toBe('COMPLETED');
        expect(order.paid_amount).toBe(300000);
        expect(order.payment_status).toBe(PaymentStatus.PARTIAL_PAID);
    });

    it('is idempotent on repeated and concurrent status_id=6 webhooks (even after approval)', async () => {
        const { ghtkService, financeService, transactions } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-DUP', pick_money: 250000 },
        });

        await Promise.all([
            ghtkService.handleWebhook({ label_id: 'S-GHTK-DUP', status_id: 6 }),
            ghtkService.handleWebhook({ label_id: 'S-GHTK-DUP', status_id: 6 }),
        ]);
        expect(transactions).toHaveLength(1);

        // Duyệt phiếu nháp rồi webhook gửi lại lần nữa -> vẫn không tạo thêm phiếu
        await financeService.approveTransaction(transactions[0].id, {});
        await ghtkService.handleWebhook({ label_id: 'S-GHTK-DUP', status_id: 6 });
        expect(transactions).toHaveLength(1);
    });

    it('caps COD draft receipt at remaining receivable using getOrderAllocatedAmount from bulk receipts', async () => {
        const { ghtkService, order, transactions } = createHarness({
            order: { total_amount: 500000, paid_amount: 350000, payment_status: PaymentStatus.PARTIAL_PAID },
            delivery: { tracking_code: 'S-GHTK-CAP', pick_money: 400000 },
            transactions: [
                {
                    id: 1,
                    type: 'INCOME',
                    status: 'COMPLETED',
                    amount: 1000000,
                    reference_code: 'SO-OTHER',
                    reference_type: 'SALES',
                    allocations: [
                        { refCode: 'SO-OTHER', amount: 650000 },
                        { refCode: 'SO-COD-001', amount: 350000 },
                    ],
                },
            ],
        });

        await ghtkService.handleWebhook({ label_id: 'S-GHTK-CAP', status_id: 6 });

        expect(transactions).toHaveLength(2);
        expect(transactions[1]).toMatchObject({
            type: 'INCOME',
            status: 'DRAFT',
            amount: 150000, // 500,000 - 350,000 = 150,000 (< pick_money 400,000)
            reference_code: 'SO-COD-001',
            description: 'Đối soát COD GHTK S-GHTK-CAP',
        });
        expect(order.paid_amount).toBe(350000);
    });

    it('does not create any receipt when order is already fully paid', async () => {
        const { ghtkService, transactions } = createHarness({
            order: { total_amount: 500000, paid_amount: 500000, payment_status: PaymentStatus.PAID },
            delivery: { tracking_code: 'S-GHTK-PAID', pick_money: 500000 },
            transactions: [
                {
                    id: 1,
                    type: 'INCOME',
                    status: 'COMPLETED',
                    amount: 500000,
                    reference_code: 'SO-COD-001',
                    reference_type: 'SALES',
                },
            ],
        });

        const res = await ghtkService.handleWebhook({ label_id: 'S-GHTK-PAID', status_id: 6 });
        expect(res).toEqual({ success: true });
        expect(transactions).toHaveLength(1);
    });

    it('stores tracking code in cod_tracking_code and dedupes by that column', async () => {
        const { ghtkService, financeService, transactions } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-COL', pick_money: 200000 },
        });

        await ghtkService.handleWebhook({ label_id: 'S-GHTK-COL', status_id: 6 });
        expect(transactions).toHaveLength(1);
        expect(transactions[0].cod_tracking_code).toBe('S-GHTK-COL');

        // Mô tả bị sửa tay vẫn không tạo phiếu trùng vì chống trùng theo cột
        transactions[0].description = 'Thu COD đã sửa mô tả';
        const again = await financeService.createCodReconciliationDraftReceipt({
            orderId: 10,
            trackingCode: 'S-GHTK-COL',
            pickMoney: 200000,
        });
        expect(transactions).toHaveLength(1);
        expect(again?.id).toBe(transactions[0].id);
    });

    it('falls back to description match for legacy receipts without cod_tracking_code', async () => {
        const { ghtkService, transactions } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-OLD', pick_money: 200000 },
            transactions: [
                {
                    id: 1,
                    type: 'INCOME',
                    status: 'DRAFT',
                    amount: 200000,
                    reference_code: 'SO-COD-001',
                    reference_type: 'SALES',
                    description: 'Đối soát COD GHTK S-GHTK-OLD',
                    cod_tracking_code: null,
                },
            ],
        });

        await ghtkService.handleWebhook({ label_id: 'S-GHTK-OLD', status_id: 6 });
        expect(transactions).toHaveLength(1);
    });

    it('does not recreate a cancelled legacy receipt without cod_tracking_code', async () => {
        const { ghtkService, transactions } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-OLDX', pick_money: 200000 },
            transactions: [
                {
                    id: 1,
                    type: 'INCOME',
                    status: 'CANCELLED',
                    amount: 200000,
                    reference_code: 'SO-COD-001',
                    reference_type: 'SALES',
                    description: 'Đối soát COD GHTK S-GHTK-OLDX',
                    cod_tracking_code: null,
                },
            ],
        });

        await ghtkService.handleWebhook({ label_id: 'S-GHTK-OLDX', status_id: 6 });
        expect(transactions).toHaveLength(1);
        expect(transactions[0].status).toBe('CANCELLED');
    });

    it('returns the existing receipt when a concurrent insert hits the unique index', async () => {
        const { financeService, transactions, transRepo, manager } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-RACE', pick_money: 200000 },
        });
        manager.query = jest.fn().mockResolvedValue(undefined);

        // Mô phỏng webhook khác đã commit phiếu cùng mã vận đơn ngay trước khi lưu
        const originalSave = transRepo.save;
        transRepo.save = jest.fn(async (data: any) => {
            transactions.push({ ...data, id: 99 });
            const err: any = new Error('duplicate key value violates unique constraint "IDX_transactions_cod_tracking_code"');
            err.driverError = { code: '23505', constraint: 'IDX_transactions_cod_tracking_code' };
            throw err;
        });

        const result = await financeService.createCodReconciliationDraftReceipt(
            { orderId: 10, trackingCode: 'S-GHTK-RACE', pickMoney: 200000 },
            manager,
        );
        transRepo.save = originalSave;

        expect(result?.id).toBe(99);
        expect(transactions).toHaveLength(1);
        const sql = manager.query.mock.calls.map((c: any[]) => c[0]);
        expect(sql).toEqual([
            'SAVEPOINT cod_reconciliation_receipt',
            'ROLLBACK TO SAVEPOINT cod_reconciliation_receipt',
        ]);
    });

    it('rethrows non-duplicate errors', async () => {
        const { financeService, transRepo, manager } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-ERR', pick_money: 200000 },
        });
        manager.query = jest.fn().mockResolvedValue(undefined);
        transRepo.save = jest.fn().mockRejectedValue(Object.assign(new Error('boom'), { code: '23503' }));

        await expect(
            financeService.createCodReconciliationDraftReceipt(
                { orderId: 10, trackingCode: 'S-GHTK-ERR', pickMoney: 200000 },
                manager,
            ),
        ).rejects.toThrow('boom');
    });

    it('does nothing when pick_money is 0 or missing on status_id=6', async () => {
        const { ghtkService, transactions } = createHarness({
            order: { total_amount: 500000, paid_amount: 0, payment_status: PaymentStatus.UNPAID },
            delivery: { tracking_code: 'S-GHTK-ZERO', pick_money: 0 },
        });

        const res = await ghtkService.handleWebhook({ label_id: 'S-GHTK-ZERO', status_id: 6 });
        expect(res).toEqual({ success: true });
        expect(transactions).toHaveLength(0);
    });

    it('does nothing for finance on status_id=11', async () => {
        const { ghtkService, transactions } = createHarness({
            order: { total_amount: 500000 },
            delivery: { tracking_code: 'S-GHTK-11', pick_money: 300000 },
        });

        const res = await ghtkService.handleWebhook({ label_id: 'S-GHTK-11', status_id: 11 });
        expect(res).toEqual({ success: true });
        expect(transactions).toHaveLength(0);
    });
});
