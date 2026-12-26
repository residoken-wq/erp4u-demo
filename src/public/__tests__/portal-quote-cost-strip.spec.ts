import { PublicController } from '../public.controller';

describe('toPublicQuote — không trả giá vốn cho khách', () => {
    const controller = Object.create(PublicController.prototype) as PublicController;

    it('loại expected_cost_snapshot và trường giá vốn khỏi dòng hàng và phiếu giao', () => {
        const safe = (controller as any).toPublicQuote({
            id: 1,
            order_code: 'BG-TEST-01',
            total_amount: 1000000,
            items: [{
                id: 11, order_id: 1, sku: 'TEST-001', quantity: 2, unit_price: 500000,
                expected_cost_snapshot: { unit_cost: 300000 }, cost_price: 300000, profit: 400000,
            }],
            deliveries: [{ id: 5, code: 'PX-TEST', items: [{ sku: 'TEST-001', quantity: 2, cost_price: 300000 }] }],
        });
        expect(safe.items[0]).toMatchObject({ sku: 'TEST-001', quantity: 2, unit_price: 500000 });
        expect(safe.items[0]).not.toHaveProperty('expected_cost_snapshot');
        expect(safe.items[0]).not.toHaveProperty('cost_price');
        expect(safe.items[0]).not.toHaveProperty('profit');
        expect(safe.deliveries[0].items[0]).not.toHaveProperty('cost_price');
        expect(safe.total_amount).toBe(1000000);
    });
});
