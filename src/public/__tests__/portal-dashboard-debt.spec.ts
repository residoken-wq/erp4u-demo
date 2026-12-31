import { PortalController } from '../portal.controller';
import { SalesService } from '../../sales/sales.service';

describe('PortalController.getDashboard receivables with returns', () => {
    it('returns remaining_amount, net_order_amount, paid_amount and payment_status for no-return, refund and credit', async () => {
        const orders = [
            { id: 1, uuid: 'u1', order_code: 'SO-PORTAL-1', status: 'CONFIRMED', total_amount: 1000, paid_amount: 400, payment_status: 'PARTIAL_PAID', items: [] },
            { id: 2, uuid: 'u2', order_code: 'SO-PORTAL-2', status: 'COMPLETED', total_amount: 1000, paid_amount: 900, payment_status: 'PARTIAL_PAID', items: [] },
            { id: 3, uuid: 'u3', order_code: 'SO-PORTAL-3', status: 'COMPLETED', total_amount: 1000, paid_amount: 1000, payment_status: 'PAID', items: [] },
        ];
        const transRepo = {
            find: jest.fn(async () => [
                { id: 11, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-PORTAL-1', amount: 400, date: '2026-12-01' },
                { id: 12, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-PORTAL-2', amount: 900, date: '2026-12-02' },
                { id: 13, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-PORTAL-2', amount: 400, date: '2026-12-02' },
                { id: 14, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-PORTAL-3', amount: 1000, date: '2026-12-03' },
            ]),
        };
        const salesReturnService = {
            getOrderReturnFinancialSummaryWithLinksMap: jest.fn(async () => new Map([
                [2, { returned_amount: 400, refunded_amount: 400, credited_amount: 0, refund_transaction_ids: [13] }],
                [3, { returned_amount: 400, refunded_amount: 0, credited_amount: 400, refund_transaction_ids: [], credited_ids: [50] }],
            ])),
        };
        const salesService = Object.assign(Object.create(SalesService.prototype), {
            transRepo,
            salesReturnService,
            getActivePromotionsForCustomer: jest.fn(async () => []),
        }) as SalesService;

        const statsQb: any = {
            select: () => statsQb,
            addSelect: () => statsQb,
            where: () => statsQb,
            setParameters: () => statsQb,
            getRawOne: jest.fn(async () => ({ total_orders: orders.length, total_revenue: 3000, active_orders: 0 })),
        };
        const controller = Object.assign(Object.create(PortalController.prototype), {
            validateSession: jest.fn(async () => ({ slug: 'demo-1', customer_id: 1 })),
            customerRepo: { findOne: jest.fn(async () => ({ id: 1, name: 'Khách hàng Demo 01', code: 'KH-01' })) },
            salesOrderRepo: { find: jest.fn(async () => orders), createQueryBuilder: jest.fn(() => statsQb) },
            configRepo: { findOne: jest.fn(async () => null) },
            salesService,
        }) as PortalController;

        const res: any = await controller.getDashboard('demo-1', 'Bearer hdr');
        expect(res.orders[0]).toMatchObject({ order_code: 'SO-PORTAL-1', total_amount: 1000, net_order_amount: 1000, returned_amount: 0, paid_amount: 400, remaining_amount: 600, payment_status: 'PARTIAL_PAID' });
        expect(res.orders[1]).toMatchObject({ order_code: 'SO-PORTAL-2', total_amount: 1000, net_order_amount: 600, returned_amount: 400, paid_amount: 500, remaining_amount: 100, payment_status: 'PARTIAL_PAID' });
        expect(res.orders[2]).toMatchObject({ order_code: 'SO-PORTAL-3', total_amount: 1000, net_order_amount: 600, returned_amount: 400, paid_amount: 600, remaining_amount: 0, payment_status: 'PAID' });
    });
});
