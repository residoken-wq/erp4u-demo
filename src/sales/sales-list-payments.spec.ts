import { SalesService } from './sales.service';

describe('SalesService.findAll', () => {
    it('preserves order, customer fallbacks and payment summaries with one batch', async () => {
        const orders = [
            { total_amount: 10, order_code: 'DEMO-03', customer_name: 'Old name', customer: { name: 'Demo 03' } },
            { total_amount: 10, order_code: 'DEMO-02', customer_name: 'Demo 02' },
            { total_amount: 25, order_code: 'DEMO-01' },
        ];
        const orderRepo = { find: jest.fn().mockResolvedValue(orders) };
        const transRepo = { find: jest.fn().mockResolvedValue([
            { reference_code: 'DEMO-01', date: '2026-01-01', amount: '15.50' },
            { reference_code: 'DEMO-03', date: '2026-01-02', amount: '5.50' },
            { reference_code: 'DEMO-01', date: '2026-01-03', amount: '2.50' },
            { reference_code: 'BULK', date: '2026-01-04', amount: 20,
                allocations: [{ refCode: 'DEMO-03', amount: 5 }, { refCode: 'DEMO-01', amount: 7 }] },
            { reference_code: 'DEMO-01', date: '2026-01-05', amount: 8, reference_type: 'CUSTOMER_CREDIT_OFFSET' },
            { reference_code: 'DEMO-01', date: '2026-01-06', amount: -8, reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL' },
        ]) };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;

        expect(await service.findAll()).toEqual([
            { ...orders[0], customer_name: 'Demo 03', paid_amount: 10.5, payment_status: 'PAID', deposit_date: '2026-01-02' },
            { ...orders[1], paid_amount: 0, payment_status: 'UNPAID', deposit_date: null },
            { ...orders[2], customer_name: null, paid_amount: 25, payment_status: 'PAID', deposit_date: '2026-01-01' },
        ]);
        expect(orderRepo.find).toHaveBeenCalledWith({
            order: { order_date: 'DESC' }, relations: ['customer', 'customer.assigned_to', 'assigned_to'],
        });
        expect(transRepo.find).toHaveBeenCalledTimes(1);
        expect(transRepo.find).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.arrayContaining([
                expect.objectContaining({ type: 'INCOME', status: 'COMPLETED', reference_code: expect.anything() }),
                expect.objectContaining({ type: 'INCOME', status: 'COMPLETED', allocations: expect.anything() }),
                expect.objectContaining({ type: 'EXPENSE', status: 'COMPLETED', reference_type: expect.anything(), reference_code: expect.anything() }),
                expect.objectContaining({ type: 'EXPENSE', status: 'COMPLETED', reference_type: expect.anything(), allocations: expect.anything() }),
            ]),
        }));
    });

    it('returns only safe owner name fields for order and customer assigned_to', async () => {
        const orders = [
            {
                total_amount: 100,
                order_code: 'DEMO-OWNER-1',
                assigned_to_id: 2,
                assigned_to: { id: 2, full_name: '', username: 'staff02', email: 'staff02@example.com', phone: '0900000002', ip_address: '127.0.0.1' },
                customer: {
                    name: 'Khách hàng Demo 01',
                    assigned_to_id: 3,
                    assigned_to: { id: 3, full_name: 'Nhân viên Demo 03', username: 'staff03', email: 'staff03@example.com' },
                },
            },
            {
                total_amount: 200,
                order_code: 'DEMO-OWNER-2',
                assigned_to_id: null,
                assigned_to: null,
                customer: {
                    name: 'Khách hàng Demo 02',
                    assigned_to_id: 4,
                    assigned_to: { id: 4, full_name: 'Nhân viên Demo 04', username: 'staff04', email: 'staff04@example.com', password: 'secret' },
                },
            },
        ];
        const orderRepo = { find: jest.fn().mockResolvedValue(orders) };
        const transRepo = { find: jest.fn().mockResolvedValue([]) };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;

        const result = (await service.findAll()) as any[];

        expect(result[0].assigned_to).toEqual({ id: 2, full_name: '', username: 'staff02' });
        expect(result[0].customer?.assigned_to).toEqual({ id: 3, full_name: 'Nhân viên Demo 03', username: 'staff03' });
        expect(result[1].assigned_to).toBeNull();
        expect(result[1].customer?.assigned_to).toEqual({ id: 4, full_name: 'Nhân viên Demo 04', username: 'staff04' });
        expect(result[0].assigned_to).not.toHaveProperty('email');
        expect(result[0].assigned_to).not.toHaveProperty('phone');
        expect(result[1].customer?.assigned_to).not.toHaveProperty('email');
        expect(result[1].customer?.assigned_to).not.toHaveProperty('password');
    });
});
