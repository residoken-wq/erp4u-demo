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
});
