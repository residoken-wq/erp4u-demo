import axios from 'axios';
import { GhtkService } from './carriers/ghtk.service';
import { LalamoveService } from './carriers/lalamove.service';
import { SalesOrderStatus } from '../sales/sales-order.entity';

jest.mock('axios');

describe('Carrier state guards', () => {
    const build = (status: SalesOrderStatus) => {
        const delivery = {
            id: 1, tracking_code: 'DEMO-01', sales_order: { status },
            status: 'COMPLETED', shipping_status_text: 'ASSIGNING_DRIVER',
        };
        const deliveryRepo = { findOne: jest.fn().mockResolvedValue(delivery), save: jest.fn(), update: jest.fn().mockResolvedValue({ affected: 0 }) };
        const getConfig = jest.fn().mockResolvedValue({});
        const getHeaders = jest.fn().mockResolvedValue({ headers: {}, cfg: { token: 'mock', apiUrl: 'https://example.com' } });
        const methods = { deliveryRepo, getConfig, getHeaders, logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() }, demoModeService: { guard: jest.fn().mockReturnValue(true) } };
        const ghtk: GhtkService = Object.assign(Object.create(GhtkService.prototype), methods);
        const lalamove: LalamoveService = Object.assign(Object.create(LalamoveService.prototype), methods);
        return { delivery, deliveryRepo, getConfig, getHeaders, ghtk, lalamove };
    };

    beforeEach(() => jest.clearAllMocks());

    it('rejects pushes, priority fees, labels and direct carrier detail calls for cancelled sales', async () => {
        const { ghtk, lalamove, deliveryRepo, getConfig, getHeaders } = build(SalesOrderStatus.CANCELLED);
        await expect(ghtk.pushDeliveryToGhtk(1, {})).rejects.toThrow();
        await expect(lalamove.pushDeliveryToLalamove(1, {})).rejects.toThrow();
        await expect(lalamove.addPriorityFee(1, 100)).rejects.toThrow();
        await expect(ghtk.getLabelUrl(1)).rejects.toThrow();
        await expect(ghtk.getLabelBuffer(1)).rejects.toThrow();
        await expect(lalamove.getDeliveryOrderDetails(1, 'DEMO-01')).rejects.toThrow();
        await expect(lalamove.getDeliveryDriverDetails(1, 'driver-demo')).rejects.toThrow();
        expect(getConfig).not.toHaveBeenCalled();
        expect(getHeaders).not.toHaveBeenCalled();
        expect(deliveryRepo.save).not.toHaveBeenCalled();
    });

    it.each([
        SalesOrderStatus.PARTIAL_DELIVERY, SalesOrderStatus.DELIVERED,
        SalesOrderStatus.COMPLETED, SalesOrderStatus.CANCELLED,
    ])('allows tracking and sync for %s while preserving completed deliveries', async status => {
        jest.mocked(axios.get).mockResolvedValue({ data: { order: { status: 5 } } });
        const { ghtk, lalamove, delivery, deliveryRepo } = build(status);
        await expect(ghtk.getTracking(1)).resolves.toMatchObject({ order: { status: 5 } });
        await expect(ghtk.syncDeliveryStatus(1)).resolves.toMatchObject({ success: true });
        await expect(lalamove.syncDeliveryStatus(1)).resolves.toMatchObject({ success: true });
        expect(delivery.status).toBe('COMPLETED');
        expect(deliveryRepo.save).toHaveBeenCalled();
    });

    it('allows both cancellation paths after sales cancellation', async () => {
        jest.mocked(axios.post).mockResolvedValue({ data: { success: true } });
        const { ghtk, lalamove } = build(SalesOrderStatus.CANCELLED);
        await expect(ghtk.cancelGhtkOrder(1)).resolves.toMatchObject({ success: true });
        await expect(lalamove.cancelOrder(1)).resolves.toMatchObject({ success: true });
    });
});
