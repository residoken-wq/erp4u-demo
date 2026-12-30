import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { AccountingPeriodService } from '../accounting-periods.service';
import { CashAccountsService } from '../cash-accounts.service';
import { Transaction } from '../transaction.entity';
import { CashAccount } from '../entities/cash-account.entity';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { Customer } from '../../customers/customer.entity';
import { CustomerCredit, CreditTransactionType } from '../../customers/customer-credit.entity';
import { CustomersService } from '../../customers/customers.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../../sales/sales-order.entity';
import { SalesReturn } from '../../sales/sales-return.entity';
import { SalesReturnSettlement } from '../../sales/sales-return-settlement.entity';
import { SalesReturnService } from '../../sales/sales-return.service';
import { ActivityLog } from '../../system/entities/activity-log.entity';
import { UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';

function buildLockEnv() {
    const locks: string[] = [];
    let nextTxId = 100;
    let nextCreditId = 500;
    let nextSettlementId = 700;

    const periods: AccountingPeriod[] = [
        { id: 1, period_key: '2026-11', year: 2026, month: 11, status: 'LOCKED' } as any,
        { id: 2, period_key: '2026-12', year: 2026, month: 12, status: 'OPEN' } as any,
        { id: 3, period_key: '2027-01', year: 2027, month: 1, status: 'OPEN' } as any,
    ];
    const accounts: CashAccount[] = [
        { id: 1, code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Chưa phân loại', type: 'UNCLASSIFIED', is_system: true, is_active: true, is_default: false, initial_balance: 0 } as any,
        { id: 2, code: 'CASH_MAIN', name: 'Quỹ tiền mặt', type: 'CASH', is_system: false, is_active: true, is_default: true, initial_balance: 0 } as any,
    ];
    const customers: Customer[] = [
        { id: 10, code: 'KH-010', name: 'Khách hàng Demo 01', credit_balance: 500000 } as any,
    ];
    const orders: SalesOrder[] = [
        {
            id: 101,
            order_code: 'SO-2612-001',
            customer_id: 10,
            customer_name: 'Khách hàng Demo 01',
            status: SalesOrderStatus.DELIVERED,
            total_amount: 500000,
            paid_amount: 0,
            payment_status: PaymentStatus.UNPAID,
        } as any,
    ];
    const returns: SalesReturn[] = [
        {
            id: 201,
            return_code: 'TH-2612-001',
            sales_order_id: 101,
            order_code: 'SO-2612-001',
            customer_id: 10,
            customer_name: 'Khách hàng Demo 01',
            status: 'RECEIVED',
        } as any,
    ];
    const transactions: Transaction[] = [];
    const credits: CustomerCredit[] = [];
    const settlements: SalesReturnSettlement[] = [];

    const matchWhere = (row: any, where: any): boolean => {
        if (!where) return true;
        if (Array.isArray(where)) return where.some(w => matchWhere(row, w));
        for (const [k, v] of Object.entries(where)) {
            if (v && typeof v === 'object' && '_type' in v) {
                const values: any[] = (v as any)._value ?? [];
                if (!values.includes(row[k])) return false;
                continue;
            }
            if (row[k] !== v) return false;
        }
        return true;
    };

    const periodRepo: any = {
        find: jest.fn(async ({ where }: any = {}) => (where ? periods.filter(p => matchWhere(p, where)) : [...periods])),
        findOne: jest.fn(async ({ where, lock }: any) => {
            const row = periods.find(p => matchWhere(p, where)) ?? null;
            if (lock) locks.push(`Period:${row?.period_key ?? where?.period_key}`);
            return row;
        }),
        create: jest.fn(d => ({ ...d })),
        save: jest.fn(async d => d),
    };
    const orderRepo: any = {
        find: jest.fn(async ({ where }: any = {}) => (where ? orders.filter(o => matchWhere(o, where)) : [...orders])),
        findOne: jest.fn(async ({ where, lock }: any) => {
            const row = orders.find(o => matchWhere(o, where)) ?? null;
            if (lock && row) locks.push(`SalesOrder:${row.id}`);
            return row;
        }),
        save: jest.fn(async o => o),
    };
    const customerRepo: any = {
        findOne: jest.fn(async ({ where, lock }: any) => {
            const row = customers.find(c => matchWhere(c, where)) ?? null;
            if (lock && row) locks.push(`Customer:${row.id}`);
            return row;
        }),
        save: jest.fn(async c => c),
    };
    const transRepo: any = {
        create: jest.fn(d => ({ ...d })),
        find: jest.fn(async ({ where }: any = {}) => (where ? transactions.filter(t => matchWhere(t, where)) : [...transactions])),
        findOne: jest.fn(async ({ where, lock }: any) => {
            const row = transactions.find(t => matchWhere(t, where)) ?? null;
            if (lock && row) locks.push(`Transaction:${row.id}`);
            return row;
        }),
        save: jest.fn(async d => {
            if (!d.id) {
                const row = { ...d, id: nextTxId++ };
                transactions.push(row);
                return row;
            }
            const idx = transactions.findIndex(t => t.id === d.id);
            if (idx >= 0) transactions[idx] = d;
            return d;
        }),
    };
    const creditRepo: any = {
        create: jest.fn(d => ({ ...d })),
        find: jest.fn(async ({ where }: any = {}) => (where ? credits.filter(c => matchWhere(c, where)) : [...credits])),
        findOne: jest.fn(async ({ where }: any) => credits.find(c => matchWhere(c, where)) ?? null),
        save: jest.fn(async d => {
            const row = d.id ? d : { ...d, id: nextCreditId++, created_at: new Date() };
            if (!d.id) credits.push(row);
            return row;
        }),
    };
    const returnRepo: any = {
        findOne: jest.fn(async ({ where, lock }: any) => {
            const row = returns.find(r => matchWhere(r, where)) ?? null;
            if (lock && row) locks.push(`SalesReturn:${row.id}`);
            return row;
        }),
        save: jest.fn(async r => r),
    };
    const settlementRepo: any = {
        create: jest.fn(d => ({ ...d })),
        find: jest.fn(async ({ where }: any = {}) => (where ? settlements.filter(s => matchWhere(s, where)) : [...settlements])),
        findOne: jest.fn(async ({ where }: any) => settlements.find(s => matchWhere(s, where)) ?? null),
        save: jest.fn(async d => {
            const list = Array.isArray(d) ? d : [d];
            for (const item of list) {
                if (!item.id) item.id = nextSettlementId++;
                settlements.push(item);
            }
            return d;
        }),
    };
    const accountRepo: any = {
        find: jest.fn(async () => accounts),
        findOne: jest.fn(async ({ where }: any) => accounts.find(a => matchWhere(a, where)) ?? null),
    };
    const reconRepo: any = { find: jest.fn(async () => []), findOne: jest.fn(async () => null) };
    const auditRepo: any = { create: jest.fn(d => ({ ...d })), save: jest.fn(async d => d) };

    const manager: any = {
        query: jest.fn(async () => undefined),
        getRepository: jest.fn((entity: any) => ({
            AccountingPeriod: periodRepo,
            AccountingPeriodReconciliation: reconRepo,
            CashAccount: accountRepo,
            Customer: customerRepo,
            CustomerCredit: creditRepo,
            SalesOrder: orderRepo,
            SalesReturn: returnRepo,
            SalesReturnSettlement: settlementRepo,
            Transaction: transRepo,
            ActivityLog: auditRepo,
        }[entity.name])),
    };
    transRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    customerRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    returnRepo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };

    const cashAccountsService = new CashAccountsService(
        accountRepo,
        transRepo,
        auditRepo,
        { getValue: jest.fn().mockResolvedValue('2'), setValue: jest.fn() } as any,
    );
    const periodService = new AccountingPeriodService(periodRepo, reconRepo, transRepo, cashAccountsService, auditRepo);
    const customersService = new CustomersService(customerRepo, {} as any, {} as any, creditRepo, transRepo, {} as any, {} as any);
    const financeService = new FinanceService(
        transRepo,
        {} as any,
        orderRepo,
        {} as any,
        { getPOByCode: jest.fn().mockResolvedValue(null), getPOById: jest.fn().mockResolvedValue(null) } as any,
        {} as any,
        {} as any,
        cashAccountsService,
        periodService,
        customerRepo,
        creditRepo,
        auditRepo,
    );
    Object.assign(financeService, { customersService });

    return {
        locks,
        orders,
        customers,
        transactions,
        credits,
        periodService,
        customersService,
        financeService,
        orderRepo,
        returnRepo,
        settlementRepo,
        manager,
    };
}

describe('LOCK-FIN lock ordering', () => {
    const params = { orderId: 101, trackingCode: 'COD-DEMO', pickMoney: 100, date: '2026-12-01' };

    it('defers a closed-period error until a new COD receipt is needed', async () => {
        const env = buildLockEnv();
        const closed = new BadRequestException('Kỳ đóng');
        jest.spyOn(env.periodService, 'resolveOpenAccountingDate').mockRejectedValue(closed);
        const create = (orderId = 101) => env.financeService.createCodReconciliationDraftReceipt({ ...params, orderId }, env.manager);
        await expect(create(999)).resolves.toBeNull();
        await expect(create()).rejects.toBe(closed);
        jest.spyOn(env.financeService, 'getOrderRemainingReceivable').mockResolvedValueOnce(0);
        await expect(create()).resolves.toBeNull();
        const existing = { id: 9, cod_tracking_code: params.trackingCode, status: 'DRAFT' } as any;
        env.transactions.push(existing);
        await expect(create()).resolves.toBe(existing);
        existing.status = 'CANCELLED';
        await expect(create()).resolves.toBeNull();
        env.transactions.pop();
        const legacy = { reference_code: env.orders[0].order_code, type: 'INCOME', description: 'Đối soát COD GHTK COD-DEMO' } as any;
        env.transactions.push(legacy);
        await expect(create()).resolves.toBe(legacy);
        env.transactions.pop();
        env.orders[0].status = SalesOrderStatus.CANCELLED;
        await expect(create()).resolves.toBeNull();
    });

    it('defers invalid COD dates but propagates database failures even when the order is missing', async () => {
        const env = buildLockEnv();
        const missing = { ...params, orderId: 999 };
        await expect(env.financeService.createCodReconciliationDraftReceipt({ ...missing, date: 'bad' }, env.manager)).resolves.toBeNull();
        const failure = new Error('query failed');
        jest.spyOn(env.periodService, 'resolveOpenAccountingDate').mockRejectedValue(failure);
        await expect(env.financeService.createCodReconciliationDraftReceipt(missing, env.manager)).rejects.toBe(failure);
    });

    it('Pair 2: COD reconciliation resolves accounting period before locking SalesOrder, matching manual receipt', async () => {
        const env = buildLockEnv();
        const resolveSpy = jest.spyOn(env.periodService, 'resolveOpenAccountingDate');

        const cod = await env.financeService.createCodReconciliationDraftReceipt({
            orderId: 101,
            trackingCode: 'COD-DEMO-01',
            pickMoney: 200000,
            date: '2026-11-28',
        });

        expect(cod).toMatchObject({ date: '2026-12-01', status: 'DRAFT' });
        expect(cod?.description).toContain('Điều chỉnh từ kỳ đã khóa 2026-11 (2026-11-28) sang kỳ mở 2026-12-01');
        expect(resolveSpy).toHaveBeenCalledTimes(1);
        expect(env.locks.indexOf('Period:2026-12')).toBeLessThan(env.locks.indexOf('SalesOrder:101'));

        env.locks.length = 0;
        await env.financeService.createPayment({
            type: 'INCOME',
            status: 'COMPLETED',
            amount: 100000,
            refCode: 'SO-2612-001',
            date: '2026-12-05',
            cash_account_id: 2,
        });
        expect(env.locks.indexOf('Period:2026-12')).toBeLessThan(env.locks.indexOf('SalesOrder:101'));
    });

    it('Pair 4: settleReturn(CREDIT) and reverseCreditOffset share SalesOrder -> Customer lock order', async () => {
        const env = buildLockEnv();
        const salesReturnService: SalesReturnService = Object.assign(Object.create(SalesReturnService.prototype), {
            orderRepo: env.orderRepo,
            returnRepo: env.returnRepo,
            settlementRepo: env.settlementRepo,
            customersService: env.customersService,
            financeService: env.financeService,
            computeAccountingSummaryWithManager: jest.fn().mockResolvedValue({
                return_id: 201,
                return_code: 'TH-2612-001',
                sales_order_id: 101,
                order_code: 'SO-2612-001',
                status: 'RECEIVED',
                customer_name: 'Khách hàng Demo 01',
                max_refundable_amount: 100000,
                receivable_offset_amount: 0,
                settled_amount: 100000,
                original_receipts: [{ transaction_id: 1, detected_method: 'CASH', remaining_refundable_amount: 100000 }],
            }),
            logActivity: jest.fn(),
        });

        await salesReturnService.settleReturn(201, {
            settlement_type: 'CREDIT',
            amount: 100000,
            customer_agreed: true,
        });
        expect(env.locks.indexOf('SalesOrder:101')).toBeLessThan(env.locks.indexOf('Customer:10'));

        const offset = await env.financeService.applyCreditOffset({
            orderId: 101,
            amount: 50000,
            date: '2026-12-10',
        });
        env.locks.length = 0;

        await env.financeService.reverseCreditOffset(offset.credit.id, {
            date: '2027-01-05',
            reason: 'Đảo cấn trừ demo',
        });
        expect(env.locks).toEqual(['Period:2027-01', 'SalesOrder:101', 'Customer:10']);

        // Đơn đổi khách sau khi cấn trừ vẫn đảo được như trước.
        const offset2 = await env.financeService.applyCreditOffset({
            orderId: 101,
            amount: 30000,
            date: '2026-12-11',
        });
        env.orders[0].customer_id = 999;
        await expect(
            env.financeService.reverseCreditOffset(offset2.credit.id, {
                date: '2027-01-06',
                reason: 'Đảo sau khi đổi khách',
            }),
        ).resolves.toBeDefined();
    });

    it('Pair 6: overpayment approval and cross-period credit offset share Period -> SalesOrder -> Customer lock order', async () => {
        const env = buildLockEnv();
        env.transactions.push({
            id: 55,
            date: '2026-12-08',
            type: 'INCOME',
            status: 'DRAFT',
            amount: 600000,
            cash_account_id: 2,
            reference_type: 'SALES',
            reference_code: 'SO-2612-001',
            is_accounting: false,
        } as any);

        await env.financeService.approveTransaction(55, { overpayment_to_credit: true });
        expect(env.locks).toEqual(['Period:2026-12', 'SalesOrder:101', 'Transaction:55', 'Customer:10']);

        env.locks.length = 0;
        env.orders.push({
            id: 102,
            order_code: 'SO-2701-002',
            customer_id: 10,
            customer_name: 'Khách hàng Demo 01',
            status: SalesOrderStatus.DELIVERED,
            total_amount: 300000,
            paid_amount: 0,
            payment_status: PaymentStatus.UNPAID,
        } as any);

        await env.financeService.applyCreditOffset({
            orderId: 102,
            amount: 100000,
            date: '2027-01-10',
        });
        expect(env.locks).toEqual(['Period:2027-01', 'SalesOrder:102', 'Customer:10']);
    });
});
