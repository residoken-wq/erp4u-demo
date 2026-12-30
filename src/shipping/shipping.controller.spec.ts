import { ShippingController } from './shipping.controller';

describe('ShippingController Lalamove details', () => {
    const delivery = { id: 12, shipping_provider: 'LALAMOVE', tracking_code: 'LLM_DEMO_01' };
    const findOne = jest.fn();
    const getOrderDetails = jest.fn();
    const getDriverDetails = jest.fn();
    const controller = new ShippingController(
        null,
        { getOrderDetails, getDriverDetails } as unknown as ConstructorParameters<typeof ShippingController>[1],
        null,
        { findOne } as unknown as ConstructorParameters<typeof ShippingController>[3],
        null,
    );

    beforeEach(() => {
        jest.resetAllMocks();
        findOne.mockResolvedValue(delivery);
    });

    it('returns 404 on both routes when the delivery is missing', async () => {
        findOne.mockResolvedValue(null);
        await expect(controller.getLalamoveOrderDetails('12', 'LLM_DEMO_01')).rejects.toMatchObject({ status: 404 });
        await expect(controller.getLalamoveDriverDetails('12', 'DRV_DEMO')).rejects.toMatchObject({ status: 404 });
        expect(getOrderDetails).not.toHaveBeenCalled();
        expect(getDriverDetails).not.toHaveBeenCalled();
    });

    it('returns 404 for an order outside the delivery', async () => {
        await expect(controller.getLalamoveOrderDetails('12', 'LLM_DEMO_02')).rejects.toMatchObject({ status: 404 });
        expect(getOrderDetails).not.toHaveBeenCalled();
    });

    it('returns the order details for the matching tracking code', async () => {
        const order = { orderId: 'LLM_DEMO_01' };
        getOrderDetails.mockResolvedValue(order);
        await expect(controller.getLalamoveOrderDetails('12', order.orderId)).resolves.toEqual(order);
        expect(findOne).toHaveBeenCalledWith({ where: { id: 12 } });
        expect(getOrderDetails).toHaveBeenCalledWith(order.orderId);
    });

    it('looks up the driver using the stored carrier order ID', async () => {
        const driver = { driverId: 'DRV_DEMO' };
        getDriverDetails.mockResolvedValue(driver);
        await expect(controller.getLalamoveDriverDetails('12', driver.driverId)).resolves.toEqual(driver);
        expect(findOne).toHaveBeenCalledWith({ where: { id: 12 } });
        expect(getDriverDetails).toHaveBeenCalledWith('LLM_DEMO_01', driver.driverId);
    });

    it.each([
        { ...delivery, tracking_code: null },
        { ...delivery, shipping_provider: 'GHTK' },
    ])('rejects a delivery without a Lalamove tracking code', async (record) => {
        findOne.mockResolvedValue(record);
        await expect(controller.getLalamoveOrderDetails('12', 'LLM_DEMO_01')).rejects.toMatchObject({ status: 404 });
        await expect(controller.getLalamoveDriverDetails('12', 'DRV_DEMO')).rejects.toMatchObject({
            status: 400,
            message: 'Phiếu giao chưa có mã vận đơn Lalamove',
        });
        expect(getOrderDetails).not.toHaveBeenCalled();
        expect(getDriverDetails).not.toHaveBeenCalled();
    });

    it('computes order_paid_amount, order_net_amount and order_remaining_amount with returns for finance viewers', async () => {
        const deliveries = [
            { id: 1, code: 'GH-1', order_id: 1, delivery_date: '2026-12-01', shipping_cost: 0, pick_money: 0, items: [], sales_order: { id: 1, order_code: 'SO-SHIP-1', total_amount: 1000, paid_amount: 400, status: 'CONFIRMED', customer: { id: 10, name: 'Khách hàng Demo 01' } } },
            { id: 2, code: 'GH-2', order_id: 2, delivery_date: '2026-12-02', shipping_cost: 0, pick_money: 0, items: [], sales_order: { id: 2, order_code: 'SO-SHIP-2', total_amount: 1000, paid_amount: 900, status: 'COMPLETED', customer: { id: 10, name: 'Khách hàng Demo 01' } } },
            { id: 3, code: 'GH-3', order_id: 3, delivery_date: '2026-12-03', shipping_cost: 0, pick_money: 0, items: [], sales_order: { id: 3, order_code: 'SO-SHIP-3', total_amount: 1000, paid_amount: 1000, status: 'COMPLETED', customer: { id: 10, name: 'Khách hàng Demo 01' } } },
        ];
        const qb = {
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue(deliveries),
        };
        const deliveryRepo = { createQueryBuilder: jest.fn(() => qb), find: jest.fn(async () => deliveries) };
        const transRepo = {
            find: jest.fn(async (opts: any) => {
                if (opts?.where?.type === 'EXPENSE') return [];
                return [
                    { id: 11, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-SHIP-1', amount: 400, date: '2026-12-01' },
                    { id: 12, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-SHIP-2', amount: 900, date: '2026-12-02' },
                    { id: 13, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-SHIP-2', amount: 400, date: '2026-12-02' },
                    { id: 14, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-SHIP-3', amount: 1000, date: '2026-12-03' },
                ];
            }),
        };
        const permCache = { hasAny: jest.fn(async () => true) };
        const returnLoader = {
            getOrderReturnFinancialSummaryWithLinksMap: jest.fn(async () => new Map([
                [2, { returned_amount: 400, refunded_amount: 400, credited_amount: 0, refund_transaction_ids: [13] }],
                [3, { returned_amount: 400, refunded_amount: 0, credited_amount: 400, refund_transaction_ids: [], credited_ids: [50] }],
            ])),
        };
        const ctrl = new ShippingController(null as any, null as any, null as any, deliveryRepo as any, transRepo as any, permCache as any, undefined, returnLoader as any);
        const res: any = await ctrl.getAllDeliveries(undefined, undefined, undefined, undefined, undefined, { user: { groupId: 1 } });
        expect(res.data[0]).toMatchObject({ code: 'GH-1', order_total_amount: 1000, order_net_amount: 1000, order_paid_amount: 400, order_remaining_amount: 600 });
        expect(res.data[1]).toMatchObject({ code: 'GH-2', order_total_amount: 1000, order_net_amount: 600, order_paid_amount: 500, order_remaining_amount: 100 });
        expect(res.data[2]).toMatchObject({ code: 'GH-3', order_total_amount: 1000, order_net_amount: 600, order_paid_amount: 600, order_remaining_amount: 0 });
    });
});
