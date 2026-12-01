import { In } from 'typeorm';
import { SalesService } from './sales.service';

describe('SalesService.findAll', () => {
    it('preserves order, customer fallbacks and payment summaries with one batch', async () => {
        const orders = [
            { order_code: 'DEMO-03', customer_name: 'Old name', customer: { name: 'Demo 03' } },
            { order_code: 'DEMO-02', customer_name: 'Demo 02' },
            { order_code: 'DEMO-01' },
        ];
        const orderRepo = { find: jest.fn().mockResolvedValue(orders) };
        const transRepo = { find: jest.fn().mockResolvedValue([
            { reference_code: 'DEMO-01', date: '2026-01-01', amount: '15.50' },
            { reference_code: 'DEMO-03', date: '2026-01-02', amount: '5.50' },
            { reference_code: 'DEMO-01', date: '2026-01-03', amount: '2.50' },
            { reference_code: 'DEMO-03', date: '2026-01-04', amount: 0 },
        ]) };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;

        expect(await service.findAll()).toEqual([
            { ...orders[0], customer_name: 'Demo 03', paid_amount: 5.5, deposit_date: '2026-01-02' },
            { ...orders[1], paid_amount: 0, deposit_date: null },
            { ...orders[2], customer_name: null, paid_amount: 18, deposit_date: '2026-01-01' },
        ]);
        expect(orderRepo.find).toHaveBeenCalledWith({
            order: { order_date: 'DESC' }, relations: ['customer', 'assigned_to'],
        });
        expect(transRepo.find).toHaveBeenCalledTimes(1);
        expect(transRepo.find).toHaveBeenCalledWith({
            where: { reference_code: In(['DEMO-03', 'DEMO-02', 'DEMO-01']), type: 'INCOME', status: 'COMPLETED' },
            select: ['reference_code', 'amount', 'date'],
            order: { date: 'ASC' },
        });
    });
});
