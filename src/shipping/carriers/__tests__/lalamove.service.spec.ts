import axios from 'axios';
import * as crypto from 'crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LalamoveService } from '../lalamove.service';
import { SalesOrderStatus } from '../../../sales/sales-order.entity';
import { DemoModeService } from '../../../common/services/demo-mode.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('LalamoveService', () => {
    let service: LalamoveService;
    let mockConfigRepo: any;
    let mockDeliveryRepo: any;
    let mockOrderRepo: any;
    let mockDemoModeService: any;

    const fakeTestKey = 'pk_test_demo_001';
    const fakeProdKey = 'pk_prod_demo_001';
    const fakeSecret = 'sk_test_demo_secret_001';
    const fakeWebhookToken = 'test-lalamove-wh-token-01';

    beforeEach(() => {
        jest.clearAllMocks();

        mockConfigRepo = {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((d) => ({ ...d })),
            save: jest.fn(async (d) => d),
        };

        mockDeliveryRepo = {
            findOne: jest.fn(),
            save: jest.fn(async (d) => d),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        mockOrderRepo = {};
        mockDemoModeService = {
            guard: jest.fn().mockReturnValue(false),
        };

        service = new LalamoveService(
            mockConfigRepo,
            mockDeliveryRepo,
            mockOrderRepo,
            mockDemoModeService,
        );
    });

    const pickupRows = [
        { key: 'LALAMOVE_DEFAULT_PICK_ADDRESS', value: 'Kho Test 01, Quận 7' },
        { key: 'LALAMOVE_DEFAULT_PICK_LAT', value: '10.73' },
        { key: 'LALAMOVE_DEFAULT_PICK_LNG', value: '106.72' },
        { key: 'LALAMOVE_DEFAULT_SENDER_NAME', value: 'Thủ kho Test' },
        { key: 'LALAMOVE_DEFAULT_SENDER_PHONE', value: '0900000001' },
    ];

    const configureKeys = (apiKey = fakeTestKey, apiSecret = fakeSecret, sandbox?: string, withPickup = true) => {
        const rows: Array<{ key: string; value: string }> = [
            { key: 'LALAMOVE_API_KEY', value: apiKey },
            { key: 'LALAMOVE_API_SECRET', value: apiSecret },
        ];
        if (sandbox !== undefined) {
            rows.push({ key: 'LALAMOVE_SANDBOX', value: sandbox });
        }
        if (withPickup) rows.push(...pickupRows);
        mockConfigRepo.find.mockResolvedValue(rows);
    };

    describe('config & testConnection', () => {
        it('getConfig auto-detects production for pk_prod_ and supports TenantConfigService', async () => {
            configureKeys(fakeProdKey, fakeSecret);
            const prodCfg = await service.getConfig();
            expect(prodCfg.isSandbox).toBe(false);
            expect(prodCfg.apiUrl).toBe('https://rest.lalamove.com');

            const mockTenantCfg = {
                getMany: jest.fn().mockResolvedValue({
                    LALAMOVE_API_KEY: fakeTestKey,
                    LALAMOVE_API_SECRET: fakeSecret,
                    LALAMOVE_SANDBOX: 'true',
                    LALAMOVE_MARKET: 'VN',
                }),
                get: jest.fn().mockResolvedValue(fakeWebhookToken),
                set: jest.fn().mockResolvedValue(undefined),
            } as any;

            const tenantService = new LalamoveService(
                mockConfigRepo,
                mockDeliveryRepo,
                mockOrderRepo,
                mockDemoModeService,
                mockTenantCfg,
            );
            const tCfg = await tenantService.getConfig();
            expect(tCfg.isSandbox).toBe(true);
            expect(tCfg.apiUrl).toBe('https://rest.sandbox.lalamove.com');
            expect(await tenantService.getWebhookToken()).toBe(fakeWebhookToken);

            await tenantService.saveConfig({
                webhookToken: fakeWebhookToken,
                apiKey: fakeTestKey,
                apiSecret: fakeSecret,
                isSandbox: true,
                market: 'VN',
            });
            expect(mockTenantCfg.set).toHaveBeenCalled();
        });

        it('saveConfig stores credentials and validates webhookToken', async () => {
            await expect(service.saveConfig({ webhookToken: 'short' })).rejects.toThrow(BadRequestException);

            mockConfigRepo.findOne.mockResolvedValue(null);
            const res = await service.saveConfig({
                webhookToken: fakeWebhookToken,
                apiKey: ` ${fakeTestKey} `,
                apiSecret: ` ${fakeSecret} `,
                isSandbox: false,
                defaultPickAddress: 'Kho Test 01',
                defaultPickLat: 10.8,
                defaultPickLng: 106.6,
                defaultSenderName: 'Thủ kho Test',
                defaultSenderPhone: '0900000001',
            });
            expect(res.success).toBe(true);
            expect(mockConfigRepo.save).toHaveBeenCalled();

            mockConfigRepo.findOne.mockResolvedValueOnce({ key: 'LALAMOVE_WEBHOOK_TOKEN', value: fakeWebhookToken });
            expect(await service.getWebhookToken()).toBe(fakeWebhookToken);
        });

        it('testConnection validates missing credentials, filters VN cities, and diagnoses 401 mismatches', async () => {
            const missing = await service.testConnection({ apiKey: '', apiSecret: '' });
            expect(missing.success).toBe(false);

            mockedAxios.get.mockResolvedValueOnce({
                status: 200,
                data: { data: [{ locode: 'VN SGN', name: 'Ho Chi Minh' }, { locode: 'TH BKK', name: 'Bangkok' }] },
            });
            const ok = await service.testConnection({ apiKey: fakeTestKey, apiSecret: fakeSecret, isSandbox: true });
            expect(ok.success).toBe(true);
            expect(ok.cities).toHaveLength(1);

            mockedAxios.get.mockRejectedValueOnce({ response: { status: 401, data: {} }, message: 'Unauthorized' });
            const prodOnSandbox = await service.testConnection({ apiKey: fakeProdKey, apiSecret: fakeSecret, isSandbox: true });
            expect(prodOnSandbox.success).toBe(false);
            expect(prodOnSandbox.message).toContain('Production');

            mockedAxios.get.mockRejectedValueOnce({ response: { status: 401, data: {} }, message: 'Unauthorized' });
            const testOnProd = await service.testConnection({ apiKey: fakeTestKey, apiSecret: fakeSecret, isSandbox: false });
            expect(testOnProd.success).toBe(false);
            expect(testOnProd.message).toContain('Sandbox');
        });
    });

    describe('geocodeAddress, getQuotation & estimateFee', () => {
        it('geocodeAddress returns default on empty, resolves via Nominatim, or falls back to province dictionary', async () => {
            expect(await service.geocodeAddress('  ')).toEqual({ lat: '10.8230989', lng: '106.6296638' });

            mockedAxios.get.mockResolvedValueOnce({ data: [{ lat: '10.254', lon: '105.972' }] });
            const nom = await service.geocodeAddress('Phường 1, Vĩnh Long');
            expect(nom).toEqual({ lat: '10.2540000', lng: '105.9720000' });
            expect(mockedAxios.get).toHaveBeenCalledWith(
                expect.stringContaining('https://nominatim.openstreetmap.org/search?'),
                expect.any(Object),
            );

            mockedAxios.get.mockRejectedValue(new Error('nominatim unavailable'));
            const prov = await service.geocodeAddress('Số 10 Đường Test, Hà Nội');
            expect(prov.lat).toBe('21.0285110');

            const fallback = await service.geocodeAddress('Unknown Place XYZ');
            expect(fallback).toEqual({ lat: '10.776889', lng: '106.700806' });
        });

        it('geocodes locally in demo mode', async () => {
            mockDemoModeService.guard.mockReturnValue(true);

            await expect(service.geocodeAddress('Demo 01, Hà Nội')).resolves.toMatchObject({ lat: '21.0285110' });
            expect(mockedAxios.get).not.toHaveBeenCalled();
        });

        it('getQuotation returns mock when unconfigured and calls HMAC API when configured', async () => {
            const mockQuo = await service.getQuotation({
                serviceType: 'TRUCK_2000KG',
                stops: [
                    { coordinates: { lat: '10.8', lng: '106.6' }, address: 'Kho A' },
                    { coordinates: { lat: '10.7', lng: '106.7' }, address: 'Kho B' },
                ],
            });
            expect((mockQuo as any).is_mock).toBe(true);
            expect(mockQuo.data.priceBreakdown.base).toBe('550000');

            configureKeys();
            mockedAxios.post.mockResolvedValueOnce({
                data: {
                    data: {
                        quotationId: 'QUO-123',
                        priceBreakdown: { total: '195000', currency: 'VND' },
                        distance: { value: '8500', unit: 'm' },
                        stops: [{ stopId: 'S1' }, { stopId: 'S2' }],
                    },
                },
            });

            const est = await service.estimateFee({
                dropoffAddress: '10 Lê Lợi, Quận 1, TP.HCM',
                dropoffLat: '10.77',
                dropoffLng: '106.70',
                serviceType: 'VAN_500KG',
            });
            expect(est.success).toBe(true);
            expect(est.estimatedFee).toBe(195000);
            expect(est.distanceKm).toBe('8.5');

            await expect(service.estimateFee({ dropoffAddress: '' })).rejects.toThrow(BadRequestException);
        });
    });

    describe('pushDeliveryToLalamove, details, priorityFee & cancelOrder', () => {
        it('rejects missing delivery or cancelled SO on push', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.pushDeliveryToLalamove(1, {})).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                sales_order: { status: SalesOrderStatus.CANCELLED },
            });
            await expect(service.pushDeliveryToLalamove(1, {})).rejects.toThrow(BadRequestException);
        });

        it('creates mock LLM_ order when unconfigured and real order when configured', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 10,
                code: 'PXK-10',
                status: 'DRAFT',
                delivery_address: 'Số 5, Quận 1, TP.HCM',
                contact_phone: '0900000001',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockedAxios.get.mockResolvedValueOnce({ data: [{ lat: '10.77', lng: '106.70' }] });

            const mockRes = await service.pushDeliveryToLalamove(10, { serviceType: 'MOTORCYCLE' });
            expect(mockRes.is_mock).toBe(true);
            expect(mockRes.cost).toBe(45000);
            expect(mockRes.tracking_code).toMatch(/^LLM_/);

            configureKeys();
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 11,
                code: 'PXK-11',
                status: 'SHIPPED',
                delivery_address: 'Số 8, Quận 3, TP.HCM',
                contact_phone: '0900000002',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, code: 'SO-11' },
            });
            mockedAxios.post
                .mockResolvedValueOnce({
                    data: {
                        data: {
                            quotationId: 'Q-11',
                            priceBreakdown: { total: '210000' },
                            stops: [{ stopId: 'STOP-1' }, { stopId: 'STOP-2' }],
                        },
                    },
                })
                .mockResolvedValueOnce({
                    data: {
                        data: {
                            orderId: 'LLM-REAL-11',
                            status: 'ASSIGNING_DRIVER',
                            shareLink: 'https://share.lalamove.com/11',
                            priceBreakdown: { total: '210000' },
                        },
                    },
                });

            const realRes = await service.pushDeliveryToLalamove(11, {
                recipientLat: '10.78',
                recipientLng: '106.69',
            });
            expect(realRes.is_mock).toBe(false);
            expect(realRes.tracking_code).toBe('LLM-REAL-11');
            expect(realRes.cost).toBe(210000);
        });

        it('validates delivery order/driver details, addPriorityFee, and cancelOrder', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.getDeliveryOrderDetails(1, 'ORD-1')).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                tracking_code: 'ORD-1',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            await expect(service.getDeliveryOrderDetails(1, 'ORD-OTHER')).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                tracking_code: 'LLM_123',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            const mockOrder = await service.getDeliveryOrderDetails(1, 'LLM_123');
            expect(mockOrder.is_mock).toBe(true);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                tracking_code: 'LLM_123',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            const mockDriver = await service.getDeliveryDriverDetails(1, 'DRV-1');
            expect(mockDriver.is_mock).toBe(true);

            // addPriorityFee
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.addPriorityFee(1, 20000)).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                tracking_code: 'ORD-1',
                sales_order: { status: SalesOrderStatus.CANCELLED },
            });
            await expect(service.addPriorityFee(1, 20000)).rejects.toThrow(BadRequestException);

            configureKeys();
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 2,
                tracking_code: 'REAL-2',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockedAxios.post.mockResolvedValueOnce({ data: { data: { priorityFee: '25000' } } });
            const feeRes = await service.addPriorityFee(2, 25000);
            expect(feeRes.success).toBe(true);

            // cancelOrder
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 2, status: 'SHIPPED', tracking_code: 'LLM_2', shipping_metadata: { lalamove: {} } });
            const mockCancel = await service.cancelOrder(2);
            expect(mockCancel.success).toBe(true);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 3, status: 'SHIPPED', tracking_code: 'REAL-3', shipping_metadata: { lalamove: {} } });
            mockedAxios.delete.mockResolvedValueOnce({ data: {} });
            const realCancel = await service.cancelOrder(3);
            expect(realCancel.success).toBe(true);
        });
    });

    describe('syncDeliveryStatus & handleWebhook', () => {
        it('syncDeliveryStatus handles missing tracking, mock LLM_ orders, and real Lalamove orders with POD', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 1, tracking_code: null });
            const noCode = await service.syncDeliveryStatus(1);
            expect(noCode.success).toBe(false);

            const mockDelivery = {
                id: 2,
                status: 'SHIPPED',
                tracking_code: 'LLM_2',
                shipping_status_text: 'ASSIGNING_DRIVER',
                shipping_cost: 0,
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            };
            mockDeliveryRepo.findOne.mockResolvedValueOnce(mockDelivery);
            const mockSync = await service.syncDeliveryStatus(2);
            expect(mockSync.is_mock).toBe(true);
            expect(mockDelivery.shipping_status_text).toBe('COMPLETED');
            expect(mockDelivery.shipping_cost).toBe(180000);
            expect(mockDelivery.status).toBe('COMPLETED');

            configureKeys();
            const realDelivery = {
                id: 3,
                status: 'SHIPPED',
                tracking_code: 'REAL-3',
                shipping_metadata: {},
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            } as any;
            mockDeliveryRepo.findOne.mockResolvedValueOnce(realDelivery);
            mockedAxios.get.mockResolvedValueOnce({
                data: {
                    data: {
                        orderId: 'REAL-3',
                        status: 'ON_GOING',
                        driverId: 'DRV-9',
                        shareLink: 'https://share.lalamove.com/3',
                        priceBreakdown: { total: '220000' },
                        stops: [{ POD: { status: 'DELIVERED', image: 'https://example.com/pod.jpg', deliveredAt: '2026-12-08T00:00:00Z' } }],
                    },
                },
            });
            const realSync = await service.syncDeliveryStatus(3);
            expect(realSync.success).toBe(true);
            expect(realDelivery.shipping_cost).toBe(220000);
            expect(realDelivery.status).toBe('DELIVERING');
        });

        it('processes a completed webhook locally in demo mode when the fee is missing', async () => {
            configureKeys();
            mockDemoModeService.guard.mockReturnValue(true);
            const delivery = {
                id: 7,
                status: 'DELIVERING',
                tracking_code: 'REAL-7',
                shipping_cost: 10000,
                shipping_metadata: {},
            };
            mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);

            await expect(service.handleWebhook({
                eventType: 'ORDER_STATUS_CHANGED',
                data: { order: { orderId: 'REAL-7', status: 'COMPLETED' } },
            })).resolves.toMatchObject({ success: true });
            expect(delivery).toMatchObject({
                shipping_cost: 10000,
                shipping_metadata: { lalamove: { status: 'COMPLETED' } },
            });
            expect(mockedAxios.get).not.toHaveBeenCalled();
        });

        it('handleWebhook ignores missing orderId/delivery and fetches order details when COMPLETED lacks fee', async () => {
            expect(await service.handleWebhook({ data: {} })).toEqual({
                success: true,
                message: 'Ignored: No orderId found',
            });

            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            expect(await service.handleWebhook({ data: { order: { orderId: 'MISS-1' } } })).toEqual({
                success: true,
                message: 'Delivery not found in ERP',
            });

            configureKeys();
            const delivery = {
                id: 7,
                status: 'DELIVERING',
                tracking_code: 'REAL-7',
                shipping_cost: 0,
                shipping_metadata: {},
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            } as any;
            mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);
            mockedAxios.get.mockResolvedValueOnce({
                data: {
                    data: {
                        orderId: 'REAL-7',
                        priceBreakdown: { total: '245000' },
                        stops: [{ POD: { status: 'DELIVERED', image: 'https://example.com/pod7.jpg' } }],
                    },
                },
            });

            const res = await service.handleWebhook({
                eventType: 'ORDER_STATUS_CHANGED',
                data: { order: { orderId: 'REAL-7', status: 'COMPLETED', driverId: 'DRV-7' } },
            });

            expect(res.success).toBe(true);
            expect(res.cost).toBe(245000);
            expect(mockedAxios.get).toHaveBeenCalledWith(
                expect.stringContaining('/v3/orders/REAL-7'),
                expect.any(Object),
            );
            expect(delivery.status).toBe('COMPLETED');
            expect(delivery.shipping_metadata.lalamove.pod.image).toBe('https://example.com/pod7.jpg');
        });
    });

    describe('production no-mock guard & sandbox resolution', () => {
        const origNodeEnv = process.env.NODE_ENV;
        const origDemoMode = process.env.DEMO_MODE;
        const origLalamoveSandbox = process.env.LALAMOVE_SANDBOX;
        const origLalamoveEnv = process.env.LALAMOVE_ENVIRONMENT;

        const createLalamoveWithRealDemo = () => {
            const realDemoMode = new DemoModeService({
                get: (k: string) => (k === 'DEMO_MODE' ? process.env.DEMO_MODE : k === 'DEMO_MODE_ALLOW_PRODUCTION' ? 'true' : undefined),
            } as any);
            return new LalamoveService(mockConfigRepo, mockDeliveryRepo, mockOrderRepo, realDemoMode);
        };

        afterEach(() => {
            if (origNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = origNodeEnv;
            if (origDemoMode === undefined) delete process.env.DEMO_MODE;
            else process.env.DEMO_MODE = origDemoMode;
            if (origLalamoveSandbox === undefined) delete process.env.LALAMOVE_SANDBOX;
            else process.env.LALAMOVE_SANDBOX = origLalamoveSandbox;
            if (origLalamoveEnv === undefined) delete process.env.LALAMOVE_ENVIRONMENT;
            else process.env.LALAMOVE_ENVIRONMENT = origLalamoveEnv;
        });

        it('keeps the safe default: without a stored LALAMOVE_SANDBOX value, only pk_prod_ keys use the live API', async () => {
            const randomKey = `key_${crypto.randomBytes(6).toString('hex')}`;
            const randomSecret = `sec_${crypto.randomBytes(8).toString('hex')}`;
            process.env.LALAMOVE_SANDBOX = 'false';
            mockConfigRepo.find.mockResolvedValueOnce([
                { key: 'LALAMOVE_API_KEY', value: randomKey },
                { key: 'LALAMOVE_API_SECRET', value: randomSecret },
            ]);

            const cfg = await service.getConfig();
            expect(cfg.isSandbox).toBe(true);
            expect(cfg.apiUrl).toBe('https://rest.sandbox.lalamove.com');
        });

        it('uses the stored LALAMOVE_SANDBOX value when the tenant has saved one', async () => {
            const randomKey = `key_${crypto.randomBytes(6).toString('hex')}`;
            const randomSecret = `sec_${crypto.randomBytes(8).toString('hex')}`;
            mockConfigRepo.find.mockResolvedValueOnce([
                { key: 'LALAMOVE_API_KEY', value: randomKey },
                { key: 'LALAMOVE_API_SECRET', value: randomSecret },
                { key: 'LALAMOVE_SANDBOX', value: 'false' },
            ]);

            const cfg = await service.getConfig();
            expect(cfg.isSandbox).toBe(false);
        });

        it('rejects order placement, priority fee, and cancel without running mock when NODE_ENV=production, DEMO_MODE is off, and keys are missing', async () => {
            process.env.NODE_ENV = 'production';
            delete process.env.DEMO_MODE;
            const prodService = createLalamoveWithRealDemo();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 201,
                code: 'PXK-201',
                status: 'DRAFT',
                delivery_address: 'Số 5, Quận 1, TP.HCM',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });

            await expect(prodService.pushDeliveryToLalamove(201, { serviceType: 'MOTORCYCLE' })).rejects.toThrow(
                new BadRequestException('Chưa cấu hình Lalamove — liên hệ quản trị'),
            );
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockedAxios.get).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 202,
                tracking_code: `ORD-${crypto.randomBytes(4).toString('hex')}`,
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            await expect(prodService.addPriorityFee(202, 20000)).rejects.toThrow(
                new BadRequestException('Chưa cấu hình Lalamove — liên hệ quản trị'),
            );

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 203,
                status: 'SHIPPED',
                tracking_code: `ORD-${crypto.randomBytes(4).toString('hex')}`,
                shipping_metadata: { lalamove: {} },
            });
            await expect(prodService.cancelOrder(203)).rejects.toThrow(
                new BadRequestException('Chưa cấu hình Lalamove — liên hệ quản trị'),
            );
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockedAxios.delete).not.toHaveBeenCalled();

        });

        it.each([
            ['ORD-1', 'Chưa cấu hình Lalamove'],
            ['LLM_1', 'mô phỏng'],
        ])('blocks production sync, driver lookup and priority fee for %s', async (tracking_code, error) => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            if (tracking_code === 'LLM_1') configureKeys();
            const prod = createLalamoveWithRealDemo();
            const delivery = { id: 1, tracking_code, shipping_status_text: 'ASSIGNING_DRIVER', shipping_cost: 0 };
            mockDeliveryRepo.findOne.mockResolvedValue(delivery);
            await expect(prod.syncDeliveryStatus(1)).rejects.toThrow(error);
            await expect(prod.getDeliveryDriverDetails(1, 'D1')).rejects.toThrow(error);
            await expect(prod.addPriorityFee(1, 10000)).rejects.toThrow(error);
            expect(delivery).toMatchObject({ shipping_status_text: 'ASSIGNING_DRIVER', shipping_cost: 0 });
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockDeliveryRepo.update).not.toHaveBeenCalled();
            expect(mockedAxios.get).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it.each([true, false])('cancels legacy LLM_ locally in production with credentials = %s', async configured => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            if (configured) configureKeys();
            const delivery = { id: 1, tracking_code: 'LLM_1', shipping_metadata: { lalamove: {} } };
            mockDeliveryRepo.findOne.mockResolvedValue(delivery);
            await expect(createLalamoveWithRealDemo().cancelOrder(1)).resolves.toMatchObject({
                success: true, message: expect.stringContaining('tại chỗ'),
            });
            expect(delivery).toMatchObject({ shipping_status_text: 'CANCELED', shipping_metadata: { lalamove: { status: 'CANCELED' } } });
            expect(mockDeliveryRepo.save).toHaveBeenCalledTimes(1);
            expect(mockedAxios.delete).not.toHaveBeenCalled();
        });

        it('keeps simulated sync, driver and fee in production demo mode', async () => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'true';
            const demo = createLalamoveWithRealDemo();
            mockDeliveryRepo.findOne.mockResolvedValue({ id: 1, tracking_code: 'LLM_1', shipping_status_text: 'ASSIGNING_DRIVER' });
            await expect(demo.syncDeliveryStatus(1)).resolves.toMatchObject({ is_mock: true, cost: 180000, status: 'COMPLETED' });
            await expect(demo.getDeliveryDriverDetails(1, 'D1')).resolves.toMatchObject({ is_mock: true });
            await expect(demo.addPriorityFee(1, 10000)).resolves.toMatchObject({ success: true });
        });

        it.each([undefined, '   '])('does not save or retry a successful order with orderId %p', async orderId => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            configureKeys();
            const delivery = {
                id: 1, code: 'PXK-1', status: 'SHIPPED', delivery_address: 'Kho Demo 01',
                contact_phone: '0900000001', sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            };
            mockDeliveryRepo.findOne.mockResolvedValue(delivery);
            mockedAxios.post.mockResolvedValueOnce({ data: { data: {
                quotationId: 'Q1', stops: [{ stopId: 'A' }, { stopId: 'B' }],
            } } }).mockResolvedValueOnce({ data: { data: { orderId } } });
            await expect(createLalamoveWithRealDemo().pushDeliveryToLalamove(1, {
                recipientLat: '10.78', recipientLng: '106.69',
            })).rejects.toThrow(new BadRequestException('Hãng đã nhận yêu cầu nhưng không trả mã đơn. Kiểm tra trên trang của hãng trước khi tạo lại.'));
            expect(delivery).not.toHaveProperty('tracking_code');
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockedAxios.post).toHaveBeenCalledTimes(2);
        });

        it('rejects quotations and order details before any external lookup without production credentials', async () => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            const prodService = createLalamoveWithRealDemo();
            const error = new BadRequestException('Chưa cấu hình Lalamove. Vào Cài đặt hệ thống > Vận chuyển để nhập khoá.');
            await expect(prodService.getQuotation({
                serviceType: 'VAN_500KG',
                stops: [
                    { coordinates: { lat: '10.8', lng: '106.6' }, address: 'Kho Demo' },
                    { coordinates: { lat: '10.7', lng: '106.7' }, address: 'Khách Demo' },
                ],
            })).rejects.toThrow(error);
            await expect(prodService.estimateFee({ dropoffAddress: 'Kho Demo' })).rejects.toThrow(error);
            await expect(prodService.getOrderDetails('REAL123')).rejects.toThrow(error);
            await expect(prodService.getOrderDetails('LLM_123')).rejects.toThrow(error);
            configureKeys();
            await expect(prodService.getOrderDetails('LLM_123')).rejects.toThrow('mô phỏng');
            expect(mockedAxios.get).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('allows mock order placement and cancel in production when DEMO_MODE=true', async () => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'true';
            const prodDemoService = createLalamoveWithRealDemo();
            await expect(prodDemoService.getOrderDetails('LLM_123')).resolves.toMatchObject({ is_mock: true });
            await expect(prodDemoService.getQuotation({ serviceType: 'VAN_500KG', stops: [] }))
                .resolves.toMatchObject({ is_mock: true });

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 204,
                code: 'PXK-204',
                status: 'DRAFT',
                delivery_address: 'Số 5, Quận 1, TP.HCM',
                contact_phone: '0900000001',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockedAxios.get.mockResolvedValueOnce({ data: [{ lat: '10.77', lng: '106.70' }] });

            const createRes = await prodDemoService.pushDeliveryToLalamove(204, { serviceType: 'MOTORCYCLE' });
            expect(createRes.is_mock).toBe(true);
            expect(createRes.tracking_code).toMatch(/^LLM_/);
            expect(mockedAxios.post).not.toHaveBeenCalled();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 205,
                status: 'SHIPPED',
                tracking_code: createRes.tracking_code,
                shipping_metadata: { lalamove: {} },
            });
            const cancelRes = await prodDemoService.cancelOrder(205);
            expect(cancelRes.success).toBe(true);
            expect(mockedAxios.delete).not.toHaveBeenCalled();
        });

        it('keeps mock order placement and cancel in non-production when keys are missing', async () => {
            process.env.NODE_ENV = 'development';
            delete process.env.DEMO_MODE;
            const devService = createLalamoveWithRealDemo();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 206,
                code: 'PXK-206',
                status: 'DRAFT',
                delivery_address: 'Số 5, Quận 1, TP.HCM',
                contact_phone: '0900000001',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockedAxios.get.mockResolvedValueOnce({ data: [{ lat: '10.77', lng: '106.70' }] });

            const createRes = await devService.pushDeliveryToLalamove(206, { serviceType: 'MOTORCYCLE' });
            expect(createRes.is_mock).toBe(true);
            expect(createRes.tracking_code).toMatch(/^LLM_/);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 207,
                status: 'SHIPPED',
                tracking_code: createRes.tracking_code,
                shipping_metadata: { lalamove: {} },
            });
            const cancelRes = await devService.cancelOrder(207);
            expect(cancelRes.success).toBe(true);
        });
    });

    describe('pickup point must be configured (no sample warehouse)', () => {
        const drop = { dropoffAddress: '10 Lê Lợi, Quận 1', dropoffLat: '10.77', dropoffLng: '106.70' };
        const quoteOk = () => mockedAxios.post.mockResolvedValue({
            data: { data: { quotationId: 'Q-1', priceBreakdown: { total: '100000' }, distance: { value: '5000' }, stops: [{ stopId: 'S1' }, { stopId: 'S2' }] } },
        });
        const withRows = (extra: Array<{ key: string; value: string }>) => mockConfigRepo.find.mockResolvedValue([
            { key: 'LALAMOVE_API_KEY', value: fakeTestKey },
            { key: 'LALAMOVE_API_SECRET', value: fakeSecret },
            ...extra,
        ]);

        it('getConfig leaves pickup empty/undefined when missing (0 counts as missing)', async () => {
            mockConfigRepo.find.mockResolvedValue([{ key: 'LALAMOVE_DEFAULT_PICK_LAT', value: '0' }]);
            const cfg = await service.getConfig();
            expect(cfg.defaultPickAddress).toBe('');
            expect(cfg.defaultPickLat).toBeUndefined();
            expect(cfg.defaultPickLng).toBeUndefined();
            expect(cfg.defaultSenderName).toBe('');
            expect(cfg.defaultSenderPhone).toBe('');
        });

        it('real mode + missing address -> estimateFee rejects', async () => {
            withRows([{ key: 'LALAMOVE_DEFAULT_PICK_LAT', value: '10.7' }, { key: 'LALAMOVE_DEFAULT_PICK_LNG', value: '106.7' }]);
            await expect(service.estimateFee(drop)).rejects.toThrow('Chưa cấu hình điểm lấy hàng Lalamove');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('real mode + missing coordinates -> estimateFee rejects', async () => {
            withRows([{ key: 'LALAMOVE_DEFAULT_PICK_ADDRESS', value: 'Kho Test 01' }]);
            await expect(service.estimateFee(drop)).rejects.toThrow(BadRequestException);
        });

        it('real mode + full config -> estimateFee uses configured pickup', async () => {
            configureKeys();
            quoteOk();
            const est = await service.estimateFee(drop);
            expect(est.success).toBe(true);
            const sent = JSON.stringify(mockedAxios.post.mock.calls[0][1]);
            expect(sent).toContain('Kho Test 01, Quận 7');
            expect(sent).not.toContain('ERP4U');
        });

        it('real mode + request supplies pickup -> no config needed', async () => {
            configureKeys(fakeTestKey, fakeSecret, undefined, false);
            quoteOk();
            const est = await service.estimateFee({ ...drop, pickupAddress: 'Kho Test 02', pickupLat: 10.8, pickupLng: 106.6 });
            expect(est.success).toBe(true);
        });

        it('simulated mode + missing pickup -> still quotes', async () => {
            mockConfigRepo.find.mockResolvedValue([]);
            const est = await service.estimateFee(drop);
            expect(est.success).toBe(true);
            expect(est.is_mock).toBe(true);
        });

        it('real mode createOrder rejects missing pickup and missing sender phone', async () => {
            const delivery = { id: 20, code: 'PXK-20', delivery_address: 'Số 5, Quận 1', contact_phone: '0900000001', sales_order: { status: SalesOrderStatus.IN_PRODUCTION } };
            configureKeys(fakeTestKey, fakeSecret, undefined, false);
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ ...delivery });
            await expect(service.pushDeliveryToLalamove(20, {})).rejects.toThrow('điểm lấy hàng Lalamove');

            withRows(pickupRows.filter(r => r.key !== 'LALAMOVE_DEFAULT_SENDER_PHONE'));
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ ...delivery });
            await expect(service.pushDeliveryToLalamove(20, {})).rejects.toThrow('số điện thoại');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('simulated createOrder with missing pickup still creates a mock order', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 21, code: 'PXK-21', delivery_address: 'Số 5, Quận 1', contact_phone: '0900000001', sales_order: { status: SalesOrderStatus.IN_PRODUCTION } });
            mockedAxios.get.mockResolvedValueOnce({ data: [{ lat: '10.77', lng: '106.70' }] });
            const res = await service.pushDeliveryToLalamove(21, {});
            expect(res.is_mock).toBe(true);
        });
    });
    it('chế độ demo có sẵn key vẫn báo giá mô phỏng, không gọi API thật', async () => {
        configureKeys(fakeTestKey, fakeSecret, undefined, false);
        mockDemoModeService.guard.mockReturnValue(true);
        const post = jest.spyOn(axios, 'post');
        const callsBefore = post.mock.calls.length;
        const res: any = await service.estimateFee({ dropoffAddress: 'Địa chỉ Demo 01' } as any);
        expect(res).toBeDefined();
        expect(post.mock.calls.length).toBe(callsBefore);
    });

    describe('real mode must not book with invented recipient data', () => {
        beforeEach(() => {
            mockedAxios.get.mockReset();
            mockedAxios.post.mockReset();
        });
        const mkDelivery = (over: any = {}) => ({
            id: 30, code: 'PXK-30', delivery_address: 'Số 5, Quận 1', contact_phone: '0900000001',
            sales_order: { status: SalesOrderStatus.IN_PRODUCTION }, ...over,
        });
        const quoteOk = () => mockedAxios.post.mockResolvedValue({
            data: { data: { quotationId: 'Q-1', priceBreakdown: { total: '100000' }, distance: { value: '5000' }, stops: [{ stopId: 'S1' }, { stopId: 'S2' }] } },
        });

        it('real + missing recipient phone -> rejects; real + phone ok proceeds past the check', async () => {
            configureKeys();
            mockDeliveryRepo.findOne.mockResolvedValueOnce(mkDelivery({ contact_phone: '' }));
            await expect(service.pushDeliveryToLalamove(30, { recipientLat: 10.7, recipientLng: 106.7 } as any))
                .rejects.toThrow('số điện thoại người nhận');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('real + missing drop address and coordinates -> rejects', async () => {
            configureKeys();
            mockDeliveryRepo.findOne.mockResolvedValueOnce(mkDelivery({ delivery_address: '' }));
            await expect(service.pushDeliveryToLalamove(30, {})).rejects.toThrow('địa chỉ giao hàng');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('real + geocode cannot resolve -> rejects with map message, never books', async () => {
            configureKeys();
            mockedAxios.get.mockRejectedValue(new Error('down'));
            mockDeliveryRepo.findOne.mockResolvedValueOnce(mkDelivery({ delivery_address: 'Unknown Place XYZ' }));
            await expect(service.pushDeliveryToLalamove(30, {})).rejects.toThrow('Không xác định được toạ độ điểm giao');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('real + province-only match is rejected when booking, but allowed (approximate) when quoting', async () => {
            configureKeys();
            mockedAxios.get.mockRejectedValue(new Error('down'));
            mockDeliveryRepo.findOne.mockResolvedValueOnce(mkDelivery({ delivery_address: 'Số 10 Đường Test, Hà Nội' }));
            await expect(service.pushDeliveryToLalamove(30, {})).rejects.toThrow('Không xác định được toạ độ điểm giao');

            quoteOk();
            const est = await service.estimateFee({ dropoffAddress: 'Số 10 Đường Test, Hà Nội' });
            expect(est.success).toBe(true);
            expect((est as any).approximate).toBe(true);
        });

        it('real + user-supplied coordinates are used as-is (no geocode, no approximate flag)', async () => {
            configureKeys();
            quoteOk();
            const est = await service.estimateFee({ dropoffAddress: 'Unknown Place XYZ', dropoffLat: '10.77', dropoffLng: '106.70' });
            expect((est as any).approximate).toBeUndefined();
            expect(mockedAxios.get).not.toHaveBeenCalled();
        });

        it('real + estimateFee with unresolvable address rejects', async () => {
            configureKeys();
            mockedAxios.get.mockRejectedValue(new Error('down'));
            await expect(service.estimateFee({ dropoffAddress: 'Unknown Place XYZ' })).rejects.toThrow('Không xác định được toạ độ điểm giao');
        });

        it('simulated mode keeps the fake phone / default coordinates', async () => {
            mockConfigRepo.find.mockResolvedValue([]);
            mockedAxios.get.mockRejectedValue(new Error('down'));
            mockDeliveryRepo.findOne.mockResolvedValueOnce(mkDelivery({ contact_phone: '', delivery_address: '' }));
            const res = await service.pushDeliveryToLalamove(30, {});
            expect(res.is_mock).toBe(true);
        });

        it('geocodeAddressDetailed reports precision', async () => {
            mockedAxios.get.mockResolvedValueOnce({ data: [{ lat: '10.1', lon: '106.1' }] });
            expect((await service.geocodeAddressDetailed('Phường 1, Quận 2, Vĩnh Long')).precision).toBe('exact');
            mockedAxios.get.mockRejectedValue(new Error('down'));
            expect((await service.geocodeAddressDetailed('Unknown Place XYZ')).precision).toBe('default');
        });

        it('getOrderDetails: no keys + real code -> not-configured error; LLM_ code -> mock', async () => {
            mockConfigRepo.find.mockResolvedValue([]);
            await expect(service.getOrderDetails('REAL123')).rejects.toThrow('Chưa cấu hình Lalamove');
            const mock = await service.getOrderDetails('LLM_123');
            expect(mock.is_mock).toBe(true);
        });

        it('getOrderDetails: keys configured -> calls API', async () => {
            configureKeys();
            mockedAxios.get.mockResolvedValue({ data: { data: { orderId: 'REAL123', status: 'ASSIGNING_DRIVER' } } });
            const d: any = await service.getOrderDetails('REAL123');
            expect(d.status).toBe('ASSIGNING_DRIVER');
        });
    });
});
