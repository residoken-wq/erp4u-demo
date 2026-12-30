import { BadRequestException } from '@nestjs/common';
import { getMetadataArgsStorage } from 'typeorm';
import { CustomerCredit } from '../../customers/customer-credit.entity';
import { GoodsIssue, GoodsIssueStatus } from '../../inventory/entities/goods-issue.entity';
import { InventoryService } from '../../inventory/inventory.service';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { normalizeDateOnly } from '../accounting-periods.service';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';

function setupFinance() {
    const tx = {
        id: 4, date: '2026-11-10', type: 'EXPENSE', reference_type: 'SHIPPING', reference_code: 'DELIVERY',
        status: 'DRAFT', is_accounting: false, partner_name: 'Demo',
    };
    const repo = {
        find: jest.fn().mockResolvedValue([tx]),
        findOne: jest.fn(async (_options: { lock?: unknown }) => ({ ...tx })),
        create: jest.fn(data => ({ ...data })),
        save: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        manager: { transaction: jest.fn() },
    };
    const orders = { findOne: jest.fn(async ({ where }) => ({
        id: where.order_code === 'SO-Z' ? 1 : 2,
        order_code: where.order_code,
        status: 'DELIVERED',
    })) };
    const manager = { getRepository: jest.fn((entity): unknown =>
        entity === Transaction ? repo : entity.name === 'SalesDelivery' ? deliveries : orders) };
    repo.manager.transaction.mockImplementation(callback => callback(manager));
    const periods = {
        assertPeriodOpenForDate: jest.fn(async date => normalizeDateOnly(date)),
        assertPeriodsOpen: jest.fn(),
        resolveOpenAccountingDate: jest.fn(async date => ({ date })),
    };
    const purchasing = { lockPaymentOrders: jest.fn().mockResolvedValue({ locked: new Map(), byRef: new Map() }) };
    const delivery = { id: 1, code: 'DELIVERY', shipping_cost: 10, sales_order: { order_code: 'SO-Z' } };
    const deliveries = { find: jest.fn().mockResolvedValue([delivery]), findOne: jest.fn().mockResolvedValue(delivery) };
    const suppliers = { findAll: jest.fn().mockResolvedValue([{ id: 9, name: 'Demo' }]) };
    const finance = new FinanceService(
        repo as any, {} as any, orders as any, deliveries as any, purchasing as any,
        suppliers as any, {} as any, undefined, periods as any,
    );
    return { finance, tx, repo, orders, manager, periods };
}

describe('Finance review regressions', () => {
    it('locks periods before SOs sorted by ID, then locks the draft before approval', async () => {
        const { finance, tx, repo, orders, manager, periods } = setupFinance();
        Object.assign(tx, {
            type: 'INCOME', reference_code: 'SO-A', allocations: [{ refCode: 'SO-Z', amount: 10 }],
        });
        repo.save.mockImplementation(async row => row);
        jest.spyOn(finance, 'syncSOPaymentStatus').mockResolvedValue(undefined);
        await finance.approveTransaction(tx.id, { date: '2026-12-02' });
        const lockCalls = orders.findOne.mock.calls
            .map(([args], index) => ({ args, index })).filter(({ args }) => args.lock);
        expect(lockCalls.map(({ args }) => args.where.order_code)).toEqual(['SO-Z', 'SO-A']);
        expect(periods.assertPeriodsOpen).toHaveBeenCalledWith([tx.date, undefined, '2026-12-02'], manager);
        const txLock = repo.findOne.mock.calls.findIndex(([args]) => args.lock);
        expect(periods.assertPeriodsOpen.mock.invocationCallOrder[0]).toBeLessThan(
            orders.findOne.mock.invocationCallOrder[lockCalls[0].index],
        );
        expect(orders.findOne.mock.invocationCallOrder[lockCalls[1].index]).toBeLessThan(
            repo.findOne.mock.invocationCallOrder[txLock],
        );
    });

    it('rolls back earlier PO changes when a later PO save or transaction delete fails', async () => {
        const { finance, repo, manager, tx } = setupFinance();
        const committed = new Map([[1, 100], [2, 100]]);
        let staged: Map<number, number>;
        const lockedIds: number[] = [];
        const poRepo = {
            findOne: jest.fn(async options => {
                const id = options.where.id;
                if (options.lock) lockedIds.push(id);
                return id ? { id, supplier_id: 9, total_amount: 200, paid_amount: staged.get(id), status: 'ORDERED' } : null;
            }),
            save: jest.fn(async row => staged.set(row.id, row.paid_amount)),
        };
        const purchasing = Object.assign(Object.create(PurchasingService.prototype), {
            poRepo,
            purchaseReturnsService: { getPurchaseReversalBalance: async () => ({ received_payable_amount: 200 }) },
        });
        Object.assign(finance, { purchasingService: purchasing });
        manager.getRepository.mockImplementation(entity => entity === PurchaseOrder ? poRepo : entity === Transaction ? repo : { findOne: jest.fn().mockResolvedValue(null) });
        // The mock manager commits staged writes only if the outer callback resolves.
        repo.findOne.mockImplementation(async (options: any) => options?.where?.client_request_id ? null : { ...tx });
        repo.manager.transaction.mockImplementation(async callback => {
            staged = new Map(committed);
            const result = await callback(manager);
            for (const [id, amount] of staged) committed.set(id, amount);
            return result;
        });
        const allocations = [{ po_id: 2, amount: 10 }, { po_id: 1, amount: 20 }];
        const update = jest.spyOn(purchasing, 'updatePayments');
        poRepo.save.mockImplementationOnce(async row => staged.set(row.id, row.paid_amount))
            .mockRejectedValueOnce(new Error('Second PO save failed'));
        await expect(finance.createBulkPoPayment({ client_request_id: 'golive-createBulkPoPayment-1', allocations, amount: 30 })).rejects.toThrow('Second PO save failed');
        expect(update).toHaveBeenCalledWith(expect.any(Array), manager, expect.objectContaining({ locked: expect.any(Map) }));
        expect(lockedIds).toEqual([1, 2]);
        expect(committed.get(2)).toBe(100);
        expect(repo.save).not.toHaveBeenCalled();

        Object.assign(tx, { reference_type: 'PURCHASE', status: 'COMPLETED', allocations });
        repo.delete.mockRejectedValueOnce(new Error('Delete failed'));
        await expect(finance.deleteTransaction(tx.id)).rejects.toThrow('Delete failed');
        expect(update).toHaveBeenLastCalledWith(expect.arrayContaining([{ id: 2, code: undefined, amount: -10 }]), manager, expect.anything());
        expect([...committed.values()]).toEqual([100, 100]);
    });

    it('checks single, existing and batch shipping drafts with the writer manager', async () => {
        const { finance, repo, manager, periods } = setupFinance();
        const locked = new BadRequestException('Period locked during write');
        repo.findOne.mockResolvedValueOnce(null);
        periods.resolveOpenAccountingDate.mockRejectedValueOnce(locked);
        await expect(finance.createOrUpdateDeliveryShippingExpense(1, { date: '2026-11-01' })).rejects.toBe(locked);
        expect(periods.resolveOpenAccountingDate).toHaveBeenCalledWith('2026-11-01', manager, expect.anything());
        periods.assertPeriodsOpen.mockRejectedValueOnce(locked);
        await expect(finance.createOrUpdateDeliveryShippingExpense(1)).rejects.toBe(locked);
        expect(periods.assertPeriodsOpen).toHaveBeenCalledWith(['2026-11-10', undefined], manager);
        periods.assertPeriodOpenForDate.mockRejectedValueOnce(locked);
        await expect(finance.createBatchDeliveryExpense([1], { date: '2026-11-01' })).rejects.toBe(locked);
        expect(periods.assertPeriodOpenForDate).toHaveBeenCalledWith('2026-11-01', manager, expect.anything());
        expect(repo.save).not.toHaveBeenCalled();
        expect(repo.update).not.toHaveBeenCalled();
    });

    it('rolls back NPL stock and leaves the issue draft when posting cost fails', async () => {
        const issue = {
            id: 7, code: 'DEMO-GI', issue_date: '2026-11-10', pfo_id: 3, status: GoodsIssueStatus.DRAFT,
            items: [{ material_id: 1, quantity: 2, material: { cost_price: 5 } }],
        };
        let balance = 10;
        let staged: number;
        const issueRepo = {
            findOne: jest.fn(async () => ({ ...issue })),
            save: jest.fn(),
            manager: { transaction: jest.fn() },
        };
        const manager = { getRepository: entity => entity === GoodsIssue ? issueRepo : {} };
        issueRepo.manager.transaction.mockImplementation(async callback => {
            staged = balance;
            const result = await callback(manager);
            balance = staged;
            return result;
        });
        const financeService = {
            resolveAccountingDate: jest.fn().mockResolvedValue({ date: '2026-12-01', adjustedFromDate: issue.issue_date }),
            createTransaction: jest.fn().mockRejectedValue(new Error('Posting failed')),
        };
        const inventory: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
            goodsIssueRepo: issueRepo,
            validateGoodsIssueParents: jest.fn(),
            adjustStock: jest.fn(async (...args) => {
                expect(args.at(-1)).toBe(manager);
                staged -= 2;
            }),
            financeService,
            planningService: { findOne: jest.fn().mockResolvedValue({ sales_order: { order_code: 'SO-DEMO' } }) },
        });
        await expect(inventory.confirmGoodsIssue(issue.id)).rejects.toThrow('Posting failed');
        expect(financeService.createTransaction).toHaveBeenCalledWith(expect.objectContaining({
            business_date: '2026-11-10', date: '2026-12-01', amount: 10,
        }), manager);
        expect(balance).toBe(10);
        expect(issueRepo.save).not.toHaveBeenCalled();
    });

    it('checks period and current row when mapping suppliers and updates only supplier_id', async () => {
        const { finance, tx, repo, manager, periods } = setupFinance();
        periods.assertPeriodsOpen.mockRejectedValueOnce(new BadRequestException('Period locked'));
        expect(await finance.mapOldTransactions()).toMatchObject({ mapped: 0, skippedLocked: 1 });
        expect(repo.update).not.toHaveBeenCalled();
        repo.findOne.mockResolvedValueOnce({ ...tx, date: '2026-12-01' });
        expect(await finance.mapOldTransactions()).toMatchObject({ mapped: 0 });
        expect(repo.update).not.toHaveBeenCalled();
        expect(await finance.mapOldTransactions()).toMatchObject({ mapped: 1 });
        expect(periods.assertPeriodsOpen).toHaveBeenLastCalledWith([tx.date], manager);
        expect(repo.update).toHaveBeenCalledWith(expect.objectContaining({ id: tx.id }), { supplier_id: 9 });
        expect(repo.save).not.toHaveBeenCalled();
    });

    it('declares the migration indexes and foreign key constraint names in TypeORM metadata', () => {
        const metadata = getMetadataArgsStorage();
        expect(metadata.indices.filter(entry => entry.target === CustomerCredit).map(entry => entry.name)).toEqual(
            expect.arrayContaining(['IDX_customer_credits_sales_order', 'IDX_customer_credits_transaction', 'IDX_customer_credits_reversed']),
        );
        expect(metadata.indices.find(entry => entry.name === 'UQ_customer_credits_customer_idempotency')).toMatchObject({
            unique: true, where: '"idempotency_key" IS NOT NULL',
        });
        for (const [entity, names] of [
            [CustomerCredit, ['FK_customer_credits_sales_order', 'FK_customer_credits_transaction', 'FK_customer_credits_reversed']],
            [AccountingPeriodReconciliation, ['FK_period_recon_period', 'FK_period_recon_account']],
            [Transaction, ['FK_transactions_cash_account']],
        ] as const) {
            expect(metadata.joinColumns.filter(entry => entry.target === entity).map(entry => entry.foreignKeyConstraintName))
                .toEqual(expect.arrayContaining(names));
        }
        expect(metadata.indices.find(entry => entry.name === 'IDX_transactions_cash_account_date')?.columns)
            .toEqual(['cash_account_id', 'date']);
    });
});
