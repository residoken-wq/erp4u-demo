import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';

describe('manual transaction retries', () => {
    const receipt = {
        type: 'INCOME', reference_type: 'SALES', reference_code: 'SO-1',
        status: 'COMPLETED', amount: 100, cash_account_id: 1, client_request_id: 'tx-1',
    };

    function setup() {
        const rows: any[] = [];
        const order = { id: 1, order_code: 'SO-1', total_amount: 100, paid_amount: 0 };
        const orders = { findOne: jest.fn(async () => order), save: jest.fn() };
        const repo: any = {
            create: data => ({ ...data }),
            save: jest.fn(async data => {
                const row = { ...data, id: rows.length + 1 };
                rows.push(row);
                return row;
            }),
            findOne: jest.fn(async ({ where }) => rows.find(t => t.client_request_id === where.client_request_id)),
            find: async () => rows,
        };
        const manager = {
            connection: { options: { type: 'postgres' } },
            query: jest.fn(),
            getRepository: entity => entity === Transaction ? repo : orders,
        };
        repo.manager = { transaction: callback => callback(manager) };
        const po = { id: 2, po_code: 'PO-2', supplier_id: 3 };
        const purchasing = {
            lockPaymentOrders: jest.fn(async () => ({
                byRef: new Map([['code:PO-2', po]]), locked: new Map([[2, po]]),
            })),
            updatePayments: jest.fn(),
        };
        const suppliers = { adjustDebt: jest.fn() };
        const service = new FinanceService(repo, null, orders as any, null, purchasing as any, suppliers as any, null);
        return { service, repo, manager, rows, order, orders, purchasing, suppliers };
    }

    it('locks before lookup and records cash and SO payment once, even after full payment', async () => {
        const { service, manager, repo, rows, order, orders } = setup();
        const first = await service.createTransaction(receipt);
        expect(await service.createTransaction(Object.fromEntries(Object.entries(receipt).reverse()))).toEqual(first);
        expect(manager.query).toHaveBeenCalledTimes(2);
        for (const i of [0, 1]) {
            expect(manager.query.mock.invocationCallOrder[i]).toBeLessThan(repo.findOne.mock.invocationCallOrder[i]);
        }
        expect(repo.findOne.mock.invocationCallOrder[0]).toBeLessThan(repo.save.mock.invocationCallOrder[0]);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ amount: 100, cash_account_id: 1 });
        expect(order.paid_amount).toBe(100);
        expect(orders.save).toHaveBeenCalledTimes(1);
    });

    it('rejects different content before another write', async () => {
        const { service, rows } = setup();
        await service.createTransaction(receipt);
        await expect(service.createTransaction({ ...receipt, amount: 50 })).rejects.toMatchObject({ status: 409 });
        expect(rows).toHaveLength(1);
    });

    it('allows identical expenses without a request ID', async () => {
        const { service, rows, repo } = setup();
        const expense = { type: 'EXPENSE', amount: 50, cash_account_id: 1 };
        await service.createTransaction(expense);
        await service.createTransaction(expense);
        expect(rows).toHaveLength(2);
        expect(repo.findOne).not.toHaveBeenCalled();
    });

    it('replays a full refund without checking the depleted balance again', async () => {
        const { service, rows, order, orders } = setup();
        await service.createTransaction(receipt);
        const refund = { ...receipt, type: 'EXPENSE', reference_type: 'SALES_REFUND', client_request_id: 'tx-1-refund' };
        const first = await service.createTransaction(refund);
        expect(await service.createTransaction(refund)).toEqual(first);
        expect(rows).toHaveLength(2);
        expect(order.paid_amount).toBe(0);
        expect(orders.save).toHaveBeenCalledTimes(2);
    });

    it.each(['COMPLETED', 'DRAFT'])('records a %s PO expense once', async status => {
        const { service, rows, purchasing, suppliers, manager } = setup();
        const expense = { ...receipt, type: 'EXPENSE', reference_type: 'PURCHASE', reference_code: 'PO-2', status };
        const first = await service.createTransaction(expense);
        expect(await service.createTransaction(expense)).toEqual(first);
        expect(rows).toHaveLength(1);
        expect(purchasing.lockPaymentOrders).toHaveBeenCalledTimes(1);
        const writes = status === 'COMPLETED' ? 1 : 0;
        expect(purchasing.updatePayments).toHaveBeenCalledTimes(writes);
        expect(suppliers.adjustDebt).toHaveBeenCalledTimes(writes);
        if (writes) expect(suppliers.adjustDebt).toHaveBeenCalledWith(3, -100, manager);
    });
});
