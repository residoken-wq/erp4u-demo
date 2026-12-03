import { BookingStatus, SalesOrderItem } from '../sales/sales-order-item.entity';
import { SalesOrder } from '../sales/sales-order.entity';
import { Product } from '../products/product.entity';
import { PlanningService } from './planning.service';

describe('Revert confirmed booking', () => {
    function setup(deliveries: unknown[]) {
        const update = jest.fn();
        const item = {
            id: 3, order_id: 4, sku: 'DEMO', booking_status: BookingStatus.CONFIRMED,
            booked_quantity: 2, product: { id: 5 }, order: { deliveries },
        };
        const items = { findOneBy: jest.fn().mockResolvedValue(item), findOne: jest.fn().mockResolvedValue(item), update };
        const orders = { findOneOrFail: jest.fn().mockResolvedValue({ id: 4 }) };
        const qb = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(), execute: jest.fn() };
        const products = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
        const repos = new Map<unknown, unknown>([[SalesOrderItem, items], [SalesOrder, orders], [Product, products]]);
        const manager = { getRepository: entity => repos.get(entity) };
        const service = { orderItemRepo: { manager: { transaction: callback => callback(manager) } } };
        return { run: () => PlanningService.prototype.revertBooking.call(service, 3), items, orders, qb };
    }

    it('checks exports inside the shared order lock and blocks an exported SKU', async () => {
        const { run, items, orders, qb } = setup([{ status: 'SHIPPED', items: [{ sku: 'DEMO', quantity: 1 }] }]);
        await expect(run()).rejects.toThrow('đã xuất kho');
        expect(orders.findOneOrFail).toHaveBeenCalledWith({ where: { id: 4 }, lock: { mode: 'pessimistic_write' } });
        expect(orders.findOneOrFail.mock.invocationCallOrder[0]).toBeLessThan(items.findOne.mock.invocationCallOrder[0]);
        expect(qb.execute).not.toHaveBeenCalled();
        expect(items.update).not.toHaveBeenCalled();
    });

    it('moves the booking back to temporary and releases its approved stock', async () => {
        const { run, items, qb } = setup([{ status: 'PENDING_EXPORT', items: [{ sku: 'DEMO', quantity: 1 }] }]);
        await run();
        expect(qb.where).toHaveBeenCalledWith('id = :id', { id: 5, quantity: 2 });
        expect(items.update).toHaveBeenCalledWith(3, {
            booking_status: BookingStatus.TEMPORARY, booking_expires_at: expect.any(Date),
        });
    });
});
