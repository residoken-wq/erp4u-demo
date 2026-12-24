import { aggregateBuilder } from './__tests__/finance-aggregate.mock';
﻿import { NotFoundException } from '@nestjs/common';
import { FinanceService } from './finance.service';
import { CashAccountsController } from './cash-accounts.controller';
import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';

const actor = { id: 7, groupId: 2 };
const order = { id: 1, order_code: 'SO-DEMO-01', status: 'DELIVERED', total_amount: 500, customer_id: 10 };
const otherOrder = { ...order, id: 2, order_code: 'SO-DEMO-02', assigned_to_id: 8 };
const receipt = {
    id: 1, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: order.order_code,
    amount: 300, description: 'Demo receipt',
    allocations: [{ refCode: order.order_code, amount: 100 }, { refCode: otherOrder.order_code, amount: 200 }],
};

function scope(enabled: boolean, full: boolean) {
    return new SalesOwnerScopeService(
        { getValue: async () => String(enabled) } as any,
        { hasAny: async () => full } as any,
    );
}

function build(enabled: boolean, full: boolean, owned: boolean, customerOwned = true) {
    const parent = { ...order, assigned_to_id: owned ? actor.id : 8 };
    const deliveries = [parent, otherOrder].map(row => ({
        id: row.id, order_id: row.id, sales_order: row, code: 'DO-DEMO-' + row.id, shipping_cost: 150,
    }));
    const orderRepo = {
        findOne: jest.fn(async ({ where }) => [parent, otherOrder].find(row =>
            Object.entries(where).every(([key, value]) => row[key] === value)) ?? null),
        find: jest.fn(async ({ where }) => where.order_code ? [parent, otherOrder] : [parent]),
    };
    const customerRepo = { findOne: jest.fn(async () => ({ id: 10, assigned_to_id: customerOwned ? actor.id : 8 })) };
    const original = { id: 5, customer_id: 10, sales_order_id: order.id, type: 'USE', amount: 20, note: 'Demo offset' };
    const creditRepo = {
        findOne: jest.fn(async ({ where }) => {
            if (where.idempotency_key === 'reverse') return { type: 'ADD', reversed_credit_id: 5, idempotency_fingerprint: 'demo' };
            return original;
        }),
        save: jest.fn(),
    };
    const deliveryRepo = {
        find: jest.fn(async ({ where }) => where.id ? deliveries.filter(row => where.id.value.includes(row.id)) : deliveries),
        findOne: jest.fn(async ({ where }) => deliveries.find(row =>
            Object.entries(where).every(([key, value]) => row[key] === value)) ?? null),
    };
    const transRepo = {
        find: jest.fn(async () => [receipt]),
        findOne: jest.fn(async () => null),
        create: jest.fn(row => row),
        save: jest.fn(async row => ({ id: 2, ...row })),
        manager: {
            transaction: fn => fn({
                getRepository: entity => ({
                    SalesOrder: orderRepo, SalesDelivery: deliveryRepo, Customer: customerRepo,
                    CustomerCredit: creditRepo, Transaction: transRepo,
                })[entity.name],
            }),
        },
    };
    const ownerScope = scope(enabled, full);
    const service: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
        ownerScope, orderRepo, customerRepo, creditRepo, transRepo, deliveryRepo,
        purchasingService: { getPOByCode: async code => code === 'PO-DEMO' ? { id: 9 } : null },
        productsService: { getCostBreakdowns: async () => new Map() },
        ensureShippingCategory: jest.fn(async () => ({ id: 1 })),
        creditRequestFingerprint: jest.fn(() => 'demo'),
    });
    return { service, transRepo, orderRepo, customerRepo, creditRepo, ownerScope };
}

describe('Finance sales owner scope', () => {
    it.each([
        [false, false, false, true],
        [false, true, true, true],
        [true, true, false, true],
        [true, false, true, true],
        [true, false, false, false],
    ])('applies flag=%s full=%s assigned=%s to history and shipping', async (enabled, full, owned, allowed) => {
        const { service, transRepo } = build(enabled, full, owned);
        if (!allowed) {
            await expect(service.getTransactionsByRef(order.order_code, actor)).rejects.toBeInstanceOf(NotFoundException);
            await expect(service.createOrUpdateDeliveryShippingExpense(1, {}, actor)).rejects.toBeInstanceOf(NotFoundException);
            expect(transRepo.find).not.toHaveBeenCalled();
            expect(transRepo.save).not.toHaveBeenCalled();
            return;
        }

        const history = await service.getTransactionsByRef(order.order_code, actor);
        if (enabled && !full) {
            expect(history).toEqual([expect.objectContaining({ amount: 100, allocated_amount: 100 })]);
            expect(history[0]).not.toHaveProperty('allocations');
            expect(history[0]).not.toHaveProperty('description');
            await expect(service.createBatchDeliveryExpense([1, 2], {}, actor)).rejects.toBeInstanceOf(NotFoundException);
            expect(transRepo.save).not.toHaveBeenCalled();
        } else {
            expect(history).toEqual([receipt]);
            await expect(service.createBatchDeliveryExpense([1, 2], {}, actor)).resolves.toMatchObject({ success: true });
        }
        await expect(service.createOrUpdateDeliveryShippingExpense(1, {}, actor)).resolves.toMatchObject({ success: true });
    });

    it('preserves known purchase history and hides unresolved sales references', async () => {
        const { service, transRepo } = build(true, false, true);
        const purchase = { ...receipt, reference_type: 'PURCHASE', reference_code: 'PO-DEMO', allocations: [] };
        const unresolved = { ...receipt, reference_code: 'SO-DEMO-UNKNOWN' };
        transRepo.find.mockResolvedValue([purchase, unresolved]);
        await expect(service.getTransactionsByRef('PO-DEMO', actor)).resolves.toEqual([purchase]);
        await expect(service.getTransactionsByRef(order.order_code, actor)).resolves.toEqual([]);
    });

    it('checks the current parent owner after locking a delivery batch', async () => {
        const { service, transRepo, orderRepo } = build(true, false, true);
        orderRepo.findOne.mockResolvedValueOnce({ ...order, assigned_to_id: actor.id });
        orderRepo.findOne.mockResolvedValueOnce({ ...order, assigned_to_id: 8 });
        await expect(service.createBatchDeliveryExpense([1], {}, actor)).rejects.toBeInstanceOf(NotFoundException);
        expect(orderRepo.findOne).toHaveBeenLastCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
        expect(transRepo.save).not.toHaveBeenCalled();
    });

    it.each([[false, false, true], [true, true, true], [true, false, false]])(
        'applies flag=%s full=%s to fund allocation', async (enabled, full, allowed) => {
            const allocateTransactions = jest.fn();
            const controller: CashAccountsController = Object.assign(Object.create(CashAccountsController.prototype), {
                service: { allocateTransactions }, ownerScope: scope(enabled, full),
            });
            const result = controller.allocateTransactions({}, { user: actor });
            if (allowed) await result;
            else await expect(result).rejects.toMatchObject({ status: 403 });
            expect(allocateTransactions).toHaveBeenCalledTimes(allowed ? 1 : 0);
        },
    );

    it.each([[true, false], [false, true]])('denies credit operations when order assigned=%s and customer assigned=%s',
        async (owned, customerOwned) => {
            const { service, transRepo, creditRepo, orderRepo, customerRepo } = build(true, false, owned, customerOwned);
            await expect(service.applyCreditOffset({ orderId: 1, amount: 20, idempotencyKey: 'apply' }, actor))
                .rejects.toBeInstanceOf(NotFoundException);
            const reversal = { reason: 'Demo', idempotencyKey: 'reverse' };
            await expect(service.reverseCreditOffset(5, reversal, actor)).rejects.toBeInstanceOf(NotFoundException);
            await expect(service.reverseCreditOffsetByTransaction(9, reversal, actor)).rejects.toBeInstanceOf(NotFoundException);
            expect(orderRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
            expect(customerRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
            expect(transRepo.save).not.toHaveBeenCalled();
            expect(creditRepo.save).not.toHaveBeenCalled();
        },
    );

    it.each([[false, false, false], [true, true, false], [true, false, true]])(
        'allows reversal replay with flag=%s full=%s assigned=%s', async (enabled, full, owned) => {
            const { service } = build(enabled, full, owned, owned);
            await expect(service.reverseCreditOffset(5, { reason: 'Demo', idempotencyKey: 'reverse' }, actor))
                .resolves.toMatchObject({ idempotent: true });
        },
    );

    it('counts a standard posted shipping voucher in scoped order profit', async () => {
        const { service, transRepo } = build(true, false, true);
        const draft = await service.createOrUpdateDeliveryShippingExpense(1, {}, actor);
        expect(draft.transaction).toMatchObject({
            reference_type: 'SHIPPING', reference_code: 'DO-DEMO-1',
            allocations: [expect.objectContaining({ refCode: order.order_code, amount: 150 })],
        });
        Object.assign(transRepo, { createQueryBuilder: aggregateBuilder([{ ...draft.transaction, status: 'COMPLETED' }]) });
        await expect(service.getSOProfitList(undefined, actor)).resolves.toMatchObject([{
            order_code: order.order_code, real_expense: 150, profit: -150,
            expense_transactions: [expect.objectContaining({ allocated_amount: 150 })],
        }]);
    });
});
