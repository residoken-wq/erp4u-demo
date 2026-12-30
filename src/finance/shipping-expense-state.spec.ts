import { FinanceService } from './finance.service';
import { SalesOrderStatus } from '../sales/sales-order.entity';

describe('Shipping expense state guards', () => {
    const build = (status: SalesOrderStatus, existing: object | null = null) => {
        const delivery = { id: 1, code: 'PXK-DEMO', shipping_cost: 100, sales_order: { status } };
        const deliveryRepo = { findOne: jest.fn().mockResolvedValue(delivery), find: jest.fn().mockResolvedValue([delivery]) };
        const transRepo = {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue(existing),
            create: jest.fn(value => value),
            save: jest.fn(async value => ({ id: 1, ...value })),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        const ensureShippingCategory = jest.fn().mockResolvedValue({ id: 1 });
        const service: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
            deliveryRepo, transRepo, ensureShippingCategory,
        });
        return { service, ensureShippingCategory, transRepo };
    };

    it('rejects cancelled orders in both expense paths before any write', async () => {
        const { service, ensureShippingCategory, transRepo } = build(SalesOrderStatus.CANCELLED);
        await expect(service.createOrUpdateDeliveryShippingExpense(1)).rejects.toThrow();
        await expect(service.createBatchDeliveryExpense([1])).rejects.toThrow();
        expect(ensureShippingCategory).not.toHaveBeenCalled();
        expect(transRepo.save).not.toHaveBeenCalled();
    });

    it.each([{ status: 'COMPLETED' }, { status: 'DRAFT', is_accounting: true }])('rejects processed expense %j', async existing => {
        const { service, ensureShippingCategory, transRepo } = build(SalesOrderStatus.DELIVERED, existing);
        await expect(service.createOrUpdateDeliveryShippingExpense(1)).rejects.toThrow();
        expect(ensureShippingCategory).not.toHaveBeenCalled();
        expect(transRepo.update).not.toHaveBeenCalled();
    });

    it.each([SalesOrderStatus.PARTIAL_DELIVERY, SalesOrderStatus.DELIVERED, SalesOrderStatus.COMPLETED])('creates and updates draft expenses for %s', async status => {
        const fresh = build(status);
        await expect(fresh.service.createOrUpdateDeliveryShippingExpense(1)).resolves.toMatchObject({
            transaction: { status: 'DRAFT' },
        });

        const existing = build(status, { id: 2, status: 'DRAFT', is_accounting: false });
        await expect(existing.service.createOrUpdateDeliveryShippingExpense(1)).resolves.toMatchObject({
            transaction: { id: 2, status: 'DRAFT', amount: 100 },
        });
        expect(existing.transRepo.update).toHaveBeenCalledWith(
            { id: 2, status: 'DRAFT', is_accounting: false }, expect.objectContaining({ amount: 100 }),
        );
    });
});
