import { FinanceService } from './finance.service';

function setup(cancelled = false) {
    const locks: string[] = [];
    const order = { id: 4, assigned_to_id: 7, order_code: 'SO-DEMO', status: 'DELIVERED' };
    const delivery = { id: 1, code: 'PXK-DEMO', order_id: 4, sales_order: order, shipping_cost: 0 };
    const orders = { findOne: jest.fn(async ({ lock }) => {
        if (lock) locks.push('order');
        return lock && cancelled ? { ...order, status: 'CANCELLED' } : order;
    }) };
    const deliveries = {
        find: async () => [delivery],
        findOne: async ({ lock }) => {
            if (!lock) return delivery;
            locks.push('delivery');
            return { ...delivery, shipping_cost: 250, shipping_carrier: 'Demo 02' };
        },
    };
    const rows: any[] = [];
    const transactions = {
        manager: { transaction: fn => fn({ getRepository: entity => ({
            SalesOrder: orders, SalesDelivery: deliveries, Transaction: transactions,
        })[entity.name] }) },
        findOne: async ({ where }) => rows.find(row => row.status !== 'CANCELLED' &&
            (where.id ? row.id === where.id : where.some(w => w.reference_code === row.reference_code &&
                (w.reference_type === row.reference_type || (!row.reference_type && typeof w.reference_type !== 'string'))))),
        find: async ({ where }) => rows.filter(row => where.status.value.includes(row.status)),
        create: data => data,
        save: jest.fn(async data => {
            const row = { ...data, id: rows.length + 12 };
            rows.push(row);
            return row;
        }),
        update: async () => ({ affected: 1 }),
    };
    const service: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
        deliveryRepo: deliveries, transRepo: transactions, ensureShippingCategory: async () => ({ id: 1 }),
        ownerScope: { predicate: async () => ({ parameters: { salesOwnerScopeActorId: 7 } }) },
    });
    const write = (batch: boolean, scoped = false) => {
        const actor = scoped ? { id: 7, groupId: 1 } : undefined;
        return batch ? service.createBatchDeliveryExpense([1, 1], {}, actor)
            : service.createOrUpdateDeliveryShippingExpense(1, {}, actor);
    };
    return { write, rows, locks, delivery };
}

describe('Shipping expense serialization', () => {
    it.each([[true, true], [false, true], [true, false], [false, false]])(
        'uses locked cost and carrier once (batch=%s, scoped=%s)', async (batch, scoped) => {
            const { write, locks } = setup();
            const result = await write(batch, scoped);
            expect(locks).toEqual(['order', 'delivery']);
            expect(result.transaction).toMatchObject({ amount: 250, partner_name: 'Demo 02',
                allocations: [{ deliveryId: 1, amount: 250, carrier: 'Demo 02' }] });
        });

    it('does not mistake the goods issue entry of the same delivery for its shipping expense', async () => {
        const { write, rows } = setup();
        rows.push({ id: 5, type: 'EXPENSE', status: 'COMPLETED', reference_code: 'PXK-DEMO', reference_type: 'GOODS_ISSUE_PRODUCT', allocations: [] });
        await expect(write(false)).resolves.toMatchObject({ success: true, transaction: { reference_type: 'SHIPPING', amount: 250 } });
    });

    it('reports cancellation during lock acquisition in Vietnamese', async () => {
        const { write, delivery } = setup(true);
        delivery.shipping_cost = 100;
        await expect(write(true, true)).rejects.toThrow('Không thể lập phiếu chi cước cho đơn bán đã hủy.');
    });

    it.each([[true, true], [true, false], [false, true]])(
        'rejects overlapping expenses (first batch=%s, next batch=%s)', async (first, next) => {
            const { write, rows, delivery } = setup();
            delivery.shipping_cost = 100;
            await write(first, true);
            await expect(write(next, true)).rejects.toMatchObject({ status: 400,
                message: 'Phiếu xuất PXK-DEMO đã có phiếu chi cước #12 (Nháp). Xoá hoặc huỷ phiếu đó trước khi lập phiếu mới.' });
            expect(rows).toHaveLength(1);
        });

    it('updates a single draft, ignores cancelled rows and blocks completed expenses', async () => {
        const { write, rows } = setup();
        await write(false);
        expect((await write(false)).transaction?.id).toBe(12);
        rows[0].status = 'CANCELLED';
        await write(true);
        rows[1].status = 'COMPLETED';
        await expect(write(false)).rejects.toThrow('#13 (Hoàn thành)');
    });
});
