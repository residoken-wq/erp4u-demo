import { SalesService } from '../sales.service';

describe('SalesService.findOrdersByFilters receivables with returns', () => {
    it('computes net_order_amount, returned_amount, paid_amount and remaining_amount for no-return, refund and credit', async () => {
        const orders = [
            { id: 1, order_code: 'SO-FILTER-1', total_amount: 1000, order_date: new Date('2026-12-01T00:00:00Z'), customer: { id: 1, name: 'Khách hàng Demo 01' } },
            { id: 2, order_code: 'SO-FILTER-2', total_amount: 1000, order_date: new Date('2026-12-02T00:00:00Z'), customer: { id: 1, name: 'Khách hàng Demo 01' } },
            { id: 3, order_code: 'SO-FILTER-3', total_amount: 1000, order_date: new Date('2026-12-03T00:00:00Z'), customer: { id: 1, name: 'Khách hàng Demo 01' } },
        ];
        const qb = {
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue(orders),
        };
        const transRepo = {
            find: jest.fn().mockResolvedValue([
                { id: 11, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-FILTER-1', amount: 400, date: '2026-12-01' },
                { id: 12, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-FILTER-2', amount: 900, date: '2026-12-02' },
                { id: 13, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-FILTER-2', amount: 400, date: '2026-12-02' },
                { id: 14, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-FILTER-3', amount: 1000, date: '2026-12-03' },
            ]),
        };
        const salesReturnService = {
            getOrderReturnFinancialSummaryWithLinksMap: jest.fn(async () => new Map([
                [2, { returned_amount: 400, refunded_amount: 400, credited_amount: 0, refund_transaction_ids: [13] }],
                [3, { returned_amount: 400, refunded_amount: 0, credited_amount: 400, refund_transaction_ids: [], credited_ids: [50] }],
            ])),
        };
        const service = Object.assign(Object.create(SalesService.prototype), {
            orderRepo: { createQueryBuilder: () => qb },
            transRepo,
            salesReturnService,
        }) as SalesService;

        const res = await service.findOrdersByFilters({});
        expect(res[0]).toMatchObject({ order_code: 'SO-FILTER-1', total_amount: 1000, net_order_amount: 1000, returned_amount: 0, paid_amount: 400, remaining_amount: 600, payment_status: 'PARTIAL_PAID' });
        expect(res[1]).toMatchObject({ order_code: 'SO-FILTER-2', total_amount: 1000, net_order_amount: 600, returned_amount: 400, paid_amount: 500, remaining_amount: 100, payment_status: 'PARTIAL_PAID' });
        expect(res[2]).toMatchObject({ order_code: 'SO-FILTER-3', total_amount: 1000, net_order_amount: 600, returned_amount: 400, paid_amount: 600, remaining_amount: 0, payment_status: 'PAID' });
    });
});
