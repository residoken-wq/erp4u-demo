import { Reflector } from '@nestjs/core';
import { CustomersService } from '../../customers/customers.service';
import { Customer } from '../../customers/customer.entity';
import { CustomerCredit, CreditTransactionType } from '../../customers/customer-credit.entity';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { SalesController } from '../../sales/sales.controller';
import { SalesService } from '../../sales/sales.service';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { FinanceController } from '../finance.controller';
import { FinanceService } from '../finance.service';
import { CashAccount } from '../entities/cash-account.entity';
import { Transaction } from '../transaction.entity';

type PermFlags = {
    salesCreate?: boolean;
    salesUpdate?: boolean;
    salesView?: boolean;
    financeCreate?: boolean;
    financeUpdate?: boolean;
    financeDelete?: boolean;
    financeView?: boolean;
};

function fixture(
    salesOrFlags: boolean | PermFlags,
    financeFlag = false,
    opts?: { ownerScoped?: boolean; orderOwnerId?: number; actorId?: number; customerId?: number | null },
) {
    const flags: PermFlags = typeof salesOrFlags === 'boolean'
        ? {
            salesCreate: salesOrFlags,
            salesUpdate: salesOrFlags,
            salesView: salesOrFlags,
            financeCreate: financeFlag,
            financeUpdate: financeFlag,
            financeDelete: financeFlag,
            financeView: financeFlag,
        }
        : salesOrFlags;
    const order = {
        id: 1,
        order_code: 'SO-DEMO',
        total_amount: 1000,
        paid_amount: 0,
        payment_status: 'UNPAID',
        assigned_to_id: opts?.orderOwnerId ?? 1,
        customer_id: opts?.customerId === undefined ? 10 : opts.customerId,
    };
    const order2 = {
        id: 2,
        order_code: 'SO-DEMO-2',
        total_amount: 500,
        paid_amount: 0,
        payment_status: 'UNPAID',
        assigned_to_id: opts?.orderOwnerId ?? 1,
        customer_id: opts?.customerId === undefined ? 10 : opts.customerId,
    };
    const orderList = [order, order2];
    const orders = {
        findOne: async ({ where }: any = {}) => {
            if (where?.order_code) return orderList.find(o => o.order_code === where.order_code) ?? null;
            if (where?.id != null) return orderList.find(o => o.id === where.id) ?? null;
            return order;
        },
        find: async ({ where }: any = {}) => {
            const codes = where?.order_code?._value;
            if (Array.isArray(codes)) return orderList.filter(o => codes.includes(o.order_code));
            return orderList;
        },
        save: async (r: any) => r,
    };
    const customer = { id: 10, name: 'Khách hàng Demo 01', credit_balance: 0 };
    const creditRows: any[] = [];
    let nextCreditId = 1;
    const customersRepo: any = {
        findOne: async ({ where }: any = {}) => (where?.id === customer.id ? customer : null),
        save: async (c: any) => Object.assign(customer, c),
    };
    const creditRepo: any = {
        create: (d: any) => ({ ...d }),
        findOne: async ({ where }: any = {}) => {
            if (where?.idempotency_key) {
                return creditRows.find(
                    c => c.customer_id === where.customer_id && c.idempotency_key === where.idempotency_key,
                ) ?? null;
            }
            return null;
        },
        save: async (d: any) => {
            const saved = { id: d.id ?? nextCreditId++, ...d };
            creditRows.push(saved);
            return saved;
        },
    };
    let row: any;
    let nextId = 1;
    const rowsById = new Map<number, any>();
    const transactions: any = {
        create: (data: any) => ({ ...data }),
        save: async (data: any) => {
            const saved = { id: data.id ?? nextId++, ...data };
            row = saved;
            rowsById.set(saved.id, saved);
            return saved;
        },
        update: async (id: number, data: any) => {
            const target = rowsById.get(id) ?? row;
            if (target) Object.assign(target, data);
        },
        delete: async (id: number) => {
            rowsById.delete(id);
            if (row?.id === id) row = undefined;
        },
        findOne: async ({ where }: any = {}) => {
            if (where?.client_request_id) {
                const match = [...rowsById.values()].find(r => r.client_request_id === where.client_request_id);
                return match ? { ...match } : null;
            }
            if (where?.id != null) {
                const match = rowsById.get(where.id);
                return match ? { ...match } : null;
            }
            return row ? { ...row } : null;
        },
        find: async ({ where }: any = {}) => {
            const all = [...rowsById.values()];
            if (!Array.isArray(where)) return all;
            return all.filter(item =>
                where.some(filter =>
                    (filter.status === undefined || filter.status === item.status) &&
                    (filter.type === undefined || filter.type === item.type),
                ),
            );
        },
    };
    const manager = {
        getRepository: (entity: any) => {
            if (entity === Transaction) return transactions;
            if (entity === CashAccount) return {
                findOne: async ({ where }: any) => ({ id: where.id, type: where.id === 2 ? 'BANK' : 'CASH' }),
            };
            if (entity === Customer) return customersRepo;
            if (entity === CustomerCredit) return creditRepo;
            return orders;
        },
    };
    let txQueue: Promise<any> = Promise.resolve();
    transactions.manager = {
        transaction: (fn: any) => {
            const run = txQueue.then(() => fn(manager));
            txQueue = run.catch(() => undefined);
            return run;
        },
    };
    const customersService = new CustomersService(
        customersRepo,
        null as any,
        null as any,
        null as any,
        creditRepo,
        null as any,
        null as any,
    );
    const ownerScope = opts?.ownerScoped
        ? new SalesOwnerScopeService(
            { getValue: async () => 'true' } as any,
            { hasAny: async () => false } as any,
        )
        : undefined;
    const service = new FinanceService(
        transactions,
        null,
        orders as any,
        null,
        { getPOByCode: async () => null } as any,
        null,
        null,
        { resolveAccountForWrite: async (id: any) => { if (!id) throw Error('Missing account'); return id; } } as any,
        undefined,
        customersRepo,
        creditRepo,
        undefined,
        undefined,
        ownerScope,
        customersService,
    );
    const controller = new FinanceController(service);
    const groups = [
        {
            module_code: 'SALES',
            can_view: Boolean(flags.salesView),
            can_create: Boolean(flags.salesCreate),
            can_update: Boolean(flags.salesUpdate),
            can_delete: false,
        },
        {
            module_code: 'FINANCE',
            can_view: Boolean(flags.financeView),
            can_create: Boolean(flags.financeCreate),
            can_update: Boolean(flags.financeUpdate),
            can_delete: Boolean(flags.financeDelete),
        },
    ];
    const guard = new PermissionsGuard(
        new Reflector(),
        {
            find: async () => groups,
            findOne: async ({ where }: any) => groups.find(p => p.module_code === where.module_code),
        } as any,
        {} as any,
    );
    async function call(name: keyof FinanceController, ...args: any[]) {
        const req = { user: { id: opts?.actorId ?? 1, username: 'demo_actor', groupId: 1 }, headers: {} };
        await guard.canActivate({
            getHandler: () => controller[name],
            getClass: () => FinanceController,
            switchToHttp: () => ({ getRequest: () => req }),
        } as any);
        return (controller[name] as any)(...args, req);
    }
    function draft(overrides: Record<string, any> = {}) {
        row = {
            id: 1,
            reference_code: order.order_code,
            reference_type: 'SALES',
            type: 'INCOME',
            status: 'DRAFT',
            amount: 300,
            date: '2026-12-30',
            ...overrides,
        };
        rowsById.set(1, row);
        nextId = 2;
    }
    return {
        call,
        order,
        order2,
        customer,
        creditRows,
        draft,
        current: () => row,
        remaining: () => service.getOrderRemainingReceivable(order as any),
    };
}

const receipt = { refCode: 'SO-DEMO', amount: 300, date: '2026-12-30' };
const account = { cash_account_id: 1 };

describe('REV-FIX-BE', () => {
    it.each([{}, { draftChanges: account }, account])('kiểm tra tài khoản cuối của chuyển khoản %j', async changes => {
        const f = fixture(true, true);
        f.draft({ payment_method: 'QR', cash_account_id: Object.keys(changes).length ? 2 : 1 });
        await expect(f.call('approveTransaction', 1, changes)).rejects.toMatchObject({
            status: 400, response: { code: 'TRANSFER_NEEDS_BANK_ACCOUNT',
                message: 'Khoản chuyển khoản phải ghi vào tài khoản ngân hàng. Vui lòng chọn lại tài khoản nhận tiền.' },
        });
        expect(f.current().status).toBe('DRAFT');
        await expect(f.call('approveTransaction', 1, { cash_account_id: 2 })).resolves.toMatchObject({ success: true });
    });

    const over = { ...receipt, ...account, status: 'COMPLETED', amount: 1250, overpayment_to_credit: true };
    it('ghi Credit đúng phần dư sau lần thu trước và không ghi lại khi gửi lại yêu cầu', async () => {
        const f = fixture(true, true);
        await f.call('createPayment', { ...receipt, ...account });
        const body = { ...over, client_request_id: 'demo-01' };
        const first = await f.call('createPayment', body);
        expect((await f.call('createPayment', body)).id).toBe(first.id);
        expect(f.creditRows).toMatchObject([{ amount: 550, transaction_id: first.id }]);
        expect(f.customer.credit_balance).toBe(550);
    });

    it('tạo qua transactions cũng ghi phần dư', async () => {
        const f = fixture(true, true);
        await f.call('createTransaction', { ...over, type: 'INCOME', reference_type: 'SALES', reference_code: receipt.refCode });
        expect(f.customer.credit_balance).toBe(250);
    });

    it('thiếu khách thì từ chối trước khi lưu', async () => {
        const f = fixture(true, true, { customerId: null });
        await expect(f.call('createPayment', over)).rejects.toMatchObject({ status: 400 });
        expect(f.current()).toBeUndefined();
        expect(f.creditRows).toHaveLength(0);
    });

    it.each([true, false])('phiếu nháp bỏ qua cờ Credit, financeUpdate=%s', async finance => {
        const f = fixture(true, finance);
        await f.call('createPayment', { ...over, status: finance ? 'DRAFT' : 'COMPLETED' });
        expect(f.current().status).toBe('DRAFT');
        expect(f.creditRows).toHaveLength(0);
    });
});

describe.each([[true, false], [false, true], [true, true], [false, false]])('SALES %s FINANCE %s', (sales, finance) => {
    it.each(['COMPLETED', 'DRAFT'])('tạo %s và kiểm tra đường tạo chung', async status => {
        const { call } = fixture(sales, finance);
        const expected = finance ? status : 'DRAFT';
        const create = call('createPayment', { ...receipt, status, ...(finance ? account : {}) });
        if (sales) await expect(create).resolves.toMatchObject({ status: expected });
        else await expect(create).rejects.toMatchObject({ status: 403 });

        const generic = call('createTransaction', {
            ...account,
            type: 'INCOME',
            reference_type: 'SALES',
            reference_code: receipt.refCode,
            amount: 100,
            date: receipt.date,
            status,
        });
        if (sales && finance) await expect(generic).resolves.toMatchObject({ status });
        else await expect(generic).rejects.toMatchObject({ status: 403 });
    });

    it.each(['updateTransaction', 'deleteTransaction', 'approveTransaction', 'returnPayment'] as const)('%s', async name => {
        const { call, draft } = fixture(sales, finance);
        draft();
        const operation = call(name, 1, ...(name === 'deleteTransaction' ? [] :
            [name === 'updateTransaction' ? { amount: 200 } : name === 'returnPayment' ? { reason: 'Chưa có tiền' } : account]));
        if (name === 'updateTransaction' || name === 'deleteTransaction' ? sales : finance) await operation;
        else await expect(operation).rejects.toMatchObject({ status: 403 });
    });

    it('không thể đổi thu tự do thành thu đơn nếu thiếu quyền', async () => {
        const { call, current, draft } = fixture(sales, finance);
        draft();
        Object.assign(current(), { reference_type: null, reference_code: null });
        const change = call('updateTransaction', 1, { reference_code: receipt.refCode, reference_type: 'SALES' });
        if (sales && finance) await change;
        else await expect(change).rejects.toMatchObject({ status: 403 });
    });
});

it('SALES:create (không có SALES:update) tạo được DRAFT nhưng không sửa/xóa được DRAFT; EXPENSE cần FINANCE:create', async () => {
    const salesCreateOnly = fixture({ salesCreate: true, salesUpdate: false, financeCreate: false });
    const created = await salesCreateOnly.call('createPayment', { ...receipt, status: 'COMPLETED', cash_account_id: 1 });
    expect(created).toMatchObject({ status: 'DRAFT' });
    expect(created.cash_account_id).toBeUndefined();
    await expect(salesCreateOnly.call('updateTransaction', 1, { amount: 200 })).rejects.toMatchObject({ status: 403 });
    await expect(salesCreateOnly.call('deleteTransaction', 1)).rejects.toMatchObject({ status: 403 });
    await expect(salesCreateOnly.call('createPayment', { ...receipt, type: 'EXPENSE', reference_type: 'SALES_REFUND' }))
        .rejects.toMatchObject({ status: 403 });

    const financeOnly = fixture({ salesCreate: false, salesUpdate: false, financeCreate: true });
    await expect(financeOnly.call('createTransaction', {
        ...account,
        type: 'INCOME',
        amount: 250,
        date: receipt.date,
        status: 'COMPLETED',
        description: 'Thu khác ngoài đơn',
    })).resolves.toMatchObject({ status: 'COMPLETED', amount: 250 });
});

it('chặn người kinh doanh thao tác phiếu của đơn không thuộc phạm vi phụ trách', async () => {
    const otherSales = fixture({ salesCreate: true, salesUpdate: true }, false, { ownerScoped: true, orderOwnerId: 99, actorId: 10 });
    await expect(otherSales.call('createPayment', { ...receipt, status: 'DRAFT' })).rejects.toMatchObject({ status: 404 });
    otherSales.draft();
    await expect(otherSales.call('updateTransaction', 1, { amount: 200 })).rejects.toMatchObject({ status: 404 });
    await expect(otherSales.call('deleteTransaction', 1)).rejects.toMatchObject({ status: 404 });
});

it('chỉ trừ nợ một lần khi xác nhận, hỗ trợ idempotency và chặn vượt nợ', async () => {
    const { call, order, remaining, current } = fixture(true, true);
    await call('createPayment', { ...receipt, status: 'DRAFT', client_request_id: 'req-pay-1' });
    await call('createPayment', { ...receipt, status: 'DRAFT', client_request_id: 'req-pay-1' });
    expect(await remaining()).toBe(1000);
    expect(order.payment_status).toBe('UNPAID');

    await expect(call('approveTransaction', 1, {})).rejects.toThrow('tài khoản');
    current().amount = 1001;
    await expect(call('approveTransaction', 1, account)).rejects.toThrow('vượt');
    current().amount = 300;
    await call('approveTransaction', 1, account);
    await expect(call('approveTransaction', 1, account)).rejects.toThrow();
    await expect(call('returnPayment', 1, { reason: 'Trễ' })).rejects.toThrow();
    await expect(call('updateTransaction', 1, { amount: 100 })).rejects.toThrow();
    await expect(call('deleteTransaction', 1)).rejects.toThrow();
    expect(order).toMatchObject({ payment_status: 'PARTIAL_PAID', paid_amount: 300 });
    expect(await remaining()).toBe(700);

    await call('createPayment', { ...receipt, amount: 700, status: 'COMPLETED', ...account });
    expect(order).toMatchObject({ payment_status: 'PAID', paid_amount: 1000 });
    expect(await remaining()).toBe(0);
});

it('kế toán không thể sửa số tiền, trả lại phải có lý do và không thể duyệt tiếp', async () => {
    const { call, draft, current, remaining } = fixture(false, true);
    draft();
    await expect(call('approveTransaction', 1, { ...account, draftChanges: { amount: 1 } })).rejects.toThrow('Số tiền do kinh doanh nhập');
    await expect(call('returnPayment', 1, { reason: '   ' })).rejects.toThrow();
    await call('returnPayment', 1, { reason: ' Sai số tiền ' });
    expect(current().payment_return_reason).toBe('Sai số tiền');
    await expect(call('returnPayment', 1, { reason: 'Lặp' })).rejects.toThrow();
    await expect(call('approveTransaction', 1, account)).rejects.toThrow('trả lại');
    expect(await remaining()).toBe(1000);
});

it('kinh doanh gửi lại, không thể sửa liên kết hoặc duyệt qua PUT', async () => {
    const { call, draft, current } = fixture(true, false);
    draft();
    current().payment_return_reason = 'Sai ngày';
    await expect(call('updateTransaction', 1, { status: 'COMPLETED' })).rejects.toThrow();
    await expect(call('updateTransaction', 1, { reference_code: 'SO-02' })).rejects.toThrow();
    await call('updateTransaction', 1, { date: '2026-12-29', attachments: [], description: 'Đã sửa' });
    expect(current()).toMatchObject({ payment_return_reason: null, status: 'DRAFT', date: '2026-12-29' });
});

it('SALES:view chỉ xem được khoản thu SALES của đơn, không lộ phiếu chi hay tài khoản tiền; tính lô has_pending_payment', async () => {
    const rows = [
        { id: 1, reference_code: 'SO-DEMO', reference_type: 'SALES', type: 'INCOME', status: 'DRAFT', amount: 300, is_external_order: false, cash_account: { id: 9, name: 'TK 1' }, description: 'Đợt 1', attachments: ['a.png'], payment_return_reason: null },
        { id: 2, reference_code: 'SO-DEMO', reference_type: 'SALES_REFUND', type: 'EXPENSE', status: 'COMPLETED', amount: 50, is_external_order: false, cash_account: { id: 9, name: 'TK 1' } },
        { id: 3, reference_code: 'SO-DEMO', reference_type: 'SALES', type: 'INCOME', status: 'COMPLETED', amount: 200, is_external_order: true, cash_account: { id: 9, name: 'TK 1' } },
    ];
    const transRepo = {
        find: jest.fn(async ({ where }: any) => {
            if (Array.isArray(where) && where[0]?.status === 'DRAFT') {
                return [{ reference_code: 'SO-DEMO', status: 'DRAFT' }];
            }
            return rows;
        }),
    };
    const orderRepo = {
        createQueryBuilder: () => ({
            orderBy() { return this; },
            addOrderBy() { return this; },
            setFindOptions() { return this; },
            getMany: () => orderRepo.find(),
        }),
        find: jest.fn().mockResolvedValue([{ id: 1, order_code: 'SO-DEMO', total_amount: 1000, paid_amount: 0 }]),
        findOne: jest.fn().mockResolvedValue({ id: 1, order_code: 'SO-DEMO', total_amount: 1000, paid_amount: 0 }),
    };
    const salesService = Object.assign(Object.create(SalesService.prototype), { transRepo, orderRepo }) as SalesService;
    const controller = new SalesController(salesService);
    const guard = new PermissionsGuard(
        new Reflector(),
        { find: async () => [{ module_code: 'SALES', can_view: true }], findOne: async () => ({ module_code: 'SALES', can_view: true }) } as any,
        {} as any,
    );
    const req: any = { user: { id: 1, groupId: 1 }, headers: {} };
    await guard.canActivate({ getHandler: () => controller.getPaymentHistory, getClass: () => SalesController, switchToHttp: () => ({ getRequest: () => req }) } as any);

    const history = await controller.getPaymentHistory('SO-DEMO', req);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ id: 1, type: 'INCOME', reference_type: 'SALES', status: 'DRAFT', amount: 300 });
    expect(history[0]).not.toHaveProperty('cash_account');

    const orders = await salesService.findAll() as any[];
    expect(orders[0].has_pending_payment).toBe(true);
    expect(orders[0].remaining_amount).toBe(1000);
});

describe('PAY-CONFIRM-2: chuyển thừa, phiếu COD, nhãn trả lại và nhánh quyền', () => {
    it('chỉ SALES tạo/sửa DRAFT vượt số còn phải thu; cả hai quyền tạo DRAFT vượt vẫn được và giữ luồng ghi nhận luôn', async () => {
        const salesOnly = fixture({ salesCreate: true, salesUpdate: true, salesView: true });
        const created = await salesOnly.call('createPayment', { ...receipt, amount: 1200, status: 'COMPLETED', cash_account_id: 1 });
        expect(created).toMatchObject({ status: 'DRAFT', amount: 1200 });
        await expect(salesOnly.call('updateTransaction', created.id, { amount: 1350 })).resolves.toMatchObject({ amount: 1350, status: 'DRAFT' });

        const both = fixture(true, true);
        await expect(both.call('createPayment', { ...receipt, amount: 1250, status: 'DRAFT' })).resolves.toMatchObject({ status: 'DRAFT', amount: 1250 });
        await expect(both.call('createPayment', { ...receipt, amount: 1250, status: 'COMPLETED', allow_overpayment: true, ...account }))
            .resolves.toMatchObject({ status: 'COMPLETED', amount: 1250 });

        const bothApprove = fixture(true, true);
        bothApprove.draft({ amount: 1100 });
        await expect(bothApprove.call('approveTransaction', 1, {
            ...account,
            draftChanges: { amount: 1300 },
            overpayment_to_credit: true,
        })).resolves.toMatchObject({ success: true, transaction: { status: 'COMPLETED', amount: 1300 } });
        expect(bothApprove.customer.credit_balance).toBe(300);
    });

    it('approve vượt không gửi overpayment_to_credit trả 400 kèm code RECEIPT_OVERPAID và excess; gửi cờ thì ghi Credit cùng transaction và idempotent', async () => {
        const { call, draft, order, customer, creditRows } = fixture(false, true);
        draft({ amount: 1200 });
        await expect(call('approveTransaction', 1, account)).rejects.toMatchObject({
            status: 400,
            response: expect.objectContaining({ code: 'RECEIPT_OVERPAID', excess: 200 }),
        });

        await expect(call('approveTransaction', 1, { ...account, overpayment_to_credit: true })).resolves.toMatchObject({
            success: true,
            transaction: { id: 1, status: 'COMPLETED', amount: 1200 },
        });
        expect(order).toMatchObject({ payment_status: 'PAID', paid_amount: 1200 });
        expect(customer.credit_balance).toBe(200);
        expect(creditRows).toHaveLength(1);
        expect(creditRows[0]).toMatchObject({
            customer_id: 10,
            type: CreditTransactionType.ADD,
            amount: 200,
            idempotency_key: 'receipt-overpay-1',
            transaction_id: 1,
            sales_order_id: 1,
        });
    });

    it('gọi lặp hoặc hai người cùng bấm approve vượt: Credit chỉ ghi một lần', async () => {
        const { call, draft, customer, creditRows } = fixture(false, true);
        draft({ amount: 1250 });
        const [r1, r2] = await Promise.allSettled([
            call('approveTransaction', 1, { ...account, overpayment_to_credit: true }),
            call('approveTransaction', 1, { ...account, overpayment_to_credit: true }),
        ]);
        expect([r1.status, r2.status].filter(s => s === 'fulfilled')).toHaveLength(1);
        expect(customer.credit_balance).toBe(250);
        expect(creditRows).toHaveLength(1);
    });

    it('overpayment_to_credit khi đơn chưa gắn khách hàng -> 400 rõ; phiếu phân bổ nhiều đơn vượt -> 400 yêu cầu trả lại', async () => {
        const noCust = fixture(false, true, { customerId: null });
        noCust.draft({ amount: 1200 });
        await expect(noCust.call('approveTransaction', 1, { ...account, overpayment_to_credit: true })).rejects.toMatchObject({
            status: 400,
        });
        expect(noCust.current().status).toBe('DRAFT');
        expect(noCust.creditRows).toHaveLength(0);

        const multi = fixture(false, true);
        multi.draft({
            reference_code: null,
            amount: 1600,
            allocations: [{ refCode: 'SO-DEMO', amount: 1100 }, { refCode: 'SO-DEMO-2', amount: 500 }],
        });
        await expect(multi.call('approveTransaction', 1, account)).rejects.toMatchObject({ status: 400 });
        await expect(multi.call('approveTransaction', 1, { ...account, overpayment_to_credit: true })).rejects.toMatchObject({ status: 400 });
        expect(multi.creditRows).toHaveLength(0);
    });

    it('phiếu COD (cod_tracking_code != null): FINANCE sửa/xóa/xác nhận bình thường, không áp trả lại; SALES không sửa/xóa được', async () => {
        const financeOnly = fixture(false, true);
        financeOnly.draft({ cod_tracking_code: 'COD-GHTK-01', amount: 400 });
        await expect(financeOnly.call('returnPayment', 1, { reason: 'Test' })).rejects.toMatchObject({ status: 400 });
        await expect(financeOnly.call('updateTransaction', 1, { amount: 450, date: '2026-12-28' })).resolves.toMatchObject({ amount: 450 });
        await expect(financeOnly.call('approveTransaction', 1, { ...account, draftChanges: { amount: 500 } })).resolves.toMatchObject({
            success: true,
            transaction: { amount: 500, status: 'COMPLETED' },
        });

        const financeDel = fixture(false, true);
        financeDel.draft({ cod_tracking_code: 'COD-GHTK-02', amount: 300 });
        await expect(financeDel.call('deleteTransaction', 1)).resolves.toEqual({ deleted: true });

        const salesOnly = fixture({ salesCreate: true, salesUpdate: true, salesView: true });
        salesOnly.draft({ cod_tracking_code: 'COD-GHTK-03', amount: 300 });
        await expect(salesOnly.call('updateTransaction', 1, { amount: 250 })).rejects.toMatchObject({ status: 403 });
        await expect(salesOnly.call('deleteTransaction', 1)).rejects.toMatchObject({ status: 403 });
    });

    it('SalesService.prepareSalesOrders trả has_returned_payment chung 1 truy vấn lô với has_pending_payment và bỏ qua COD', async () => {
        const transRepo = {
            find: jest.fn(async ({ where }: any) => {
                if (Array.isArray(where) && where[0]?.status === 'DRAFT') {
                    return [
                        { reference_code: 'SO-PEND', status: 'DRAFT', payment_return_reason: null, cod_tracking_code: null },
                        { reference_code: 'SO-RET', status: 'DRAFT', payment_return_reason: 'Chưa thấy tiền', cod_tracking_code: null },
                        { reference_code: 'SO-COD', status: 'DRAFT', payment_return_reason: null, cod_tracking_code: 'COD-1' },
                    ];
                }
                return [];
            }),
        };
        const orderRepo = {
            createQueryBuilder: () => ({
                orderBy() { return this; },
                addOrderBy() { return this; },
                setFindOptions() { return this; },
                getMany: () => orderRepo.find(),
            }),
            find: jest.fn().mockResolvedValue([
                { id: 1, order_code: 'SO-PEND', total_amount: 1000, paid_amount: 0 },
                { id: 2, order_code: 'SO-RET', total_amount: 1000, paid_amount: 0 },
                { id: 3, order_code: 'SO-COD', total_amount: 1000, paid_amount: 0 },
            ]),
        };
        const salesService = Object.assign(Object.create(SalesService.prototype), { transRepo, orderRepo }) as SalesService;
        const orders = await salesService.findAll() as any[];
        expect(transRepo.find).toHaveBeenCalledTimes(2);
        expect(orders[0]).toMatchObject({ order_code: 'SO-PEND', has_pending_payment: true });
        expect(orders[0]).not.toHaveProperty('has_returned_payment');
        expect(orders[1]).toMatchObject({ order_code: 'SO-RET', has_returned_payment: true });
        expect(orders[1]).not.toHaveProperty('has_pending_payment');
        expect(orders[2]).not.toHaveProperty('has_pending_payment');
        expect(orders[2]).not.toHaveProperty('has_returned_payment');
    });

    it('getPaymentHistory với SALES:view gắn is_cod_receipt cho phiếu COD để FE không cho sửa/xóa', async () => {
        const rows = [
            { id: 1, reference_code: 'SO-DEMO', reference_type: 'SALES', type: 'INCOME', status: 'DRAFT', amount: 300, is_external_order: false, cod_tracking_code: 'COD-99' },
        ];
        const salesService = Object.assign(Object.create(SalesService.prototype), {
            transRepo: { find: async () => rows },
        }) as SalesService;
        const history = await salesService.getPaymentHistory('SO-DEMO', null, true) as any[];
        expect(history).toHaveLength(1);
        expect(history[0].is_cod_receipt).toBe(true);
    });
});
