import axios from 'axios';
import * as crypto from 'crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GhtkService, extractAddressString } from '../ghtk.service';
import { SalesOrderStatus } from '../../../sales/sales-order.entity';
import { DemoModeService } from '../../../common/services/demo-mode.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('GhtkService', () => {
    let service: GhtkService;
    let mockConfigRepo: any;
    let mockDeliveryRepo: any;
    let mockOrderRepo: any;
    let mockDemoModeService: any;

    const fakeToken = 'test-ghtk-token-01';
    const fakeWebhookToken = 'test-ghtk-webhook-token-01';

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

        service = new GhtkService(
            mockConfigRepo,
            mockDeliveryRepo,
            mockOrderRepo,
            mockDemoModeService,
        );
    });

    const configureToken = (token = fakeToken, extra: Array<{ key: string; value: string }> = []) => {
        mockConfigRepo.find.mockResolvedValue([
            { key: 'GHTK_TOKEN', value: token },
            { key: 'GHTK_SANDBOX', value: 'true' },
            { key: 'GHTK_API_URL', value: 'https://services-staging.ghtklab.com/' },
            ...extra,
        ]);
    };

    describe('helpers & config', () => {
        it('extractAddressString handles empty, string, number, and object forms', () => {
            expect(extractAddressString(null, 'fallback')).toBe('fallback');
            expect(extractAddressString('  Hà Nội  ')).toBe('Hà Nội');
            expect(extractAddressString(123)).toBe('123');
            expect(extractAddressString({ name: 'Quận 1' })).toBe('Quận 1');
            expect(extractAddressString({ title: 'Phường 2' })).toBe('Phường 2');
            expect(extractAddressString({ address_name: 'Số 10' })).toBe('Số 10');
            expect(extractAddressString({ address: 'Đường Test' })).toBe('Đường Test');
            expect(extractAddressString({}, 'none')).toBe('none');
        });

        it('getConfig & getWebhookToken support both configRepo and TenantConfigService', async () => {
            configureToken(fakeToken, [{ key: 'GHTK_PARTNER_CODE', value: 'PARTNER-01' }]);
            const cfg = await service.getConfig();
            expect(cfg.apiUrl).toBe('https://services-staging.ghtklab.com');
            expect(cfg.token).toBe(fakeToken);
            expect(cfg.partnerCode).toBe('PARTNER-01');
            expect(cfg.isSandbox).toBe(true);

            mockConfigRepo.findOne.mockResolvedValueOnce({ key: 'GHTK_WEBHOOK_TOKEN', value: fakeWebhookToken });
            expect(await service.getWebhookToken()).toBe(fakeWebhookToken);

            const mockTenantCfg = {
                getMany: jest.fn().mockResolvedValue({
                    GHTK_SANDBOX: 'false',
                    GHTK_TOKEN: fakeToken,
                    GHTK_DEFAULT_PICK_OPTION: 'post',
                }),
                get: jest.fn().mockResolvedValue(fakeWebhookToken),
                set: jest.fn().mockResolvedValue(undefined),
            } as any;
            const tenantService = new GhtkService(
                mockConfigRepo,
                mockDeliveryRepo,
                mockOrderRepo,
                mockDemoModeService,
                mockTenantCfg,
            );
            const tCfg = await tenantService.getConfig();
            expect(tCfg.isSandbox).toBe(false);
            expect(tCfg.apiUrl).toBe('https://services.giaohangtietkiem.vn');
            expect(tCfg.defaultPickOption).toBe('post');
            expect(await tenantService.getWebhookToken()).toBe(fakeWebhookToken);

            await tenantService.saveConfig({ webhookToken: fakeWebhookToken, token: fakeToken, isSandbox: true });
            expect(mockTenantCfg.set).toHaveBeenCalledTimes(3);
        });

        it('saveConfig validates webhookToken and creates/updates config entries', async () => {
            await expect(service.saveConfig({ webhookToken: 'too-short' })).rejects.toThrow(BadRequestException);

            mockConfigRepo.findOne.mockResolvedValueOnce(null);
            mockConfigRepo.findOne.mockResolvedValueOnce({ key: 'GHTK_TOKEN', value: 'old' });

            const res = await service.saveConfig({
                webhookToken: fakeWebhookToken,
                token: `  ${fakeToken}  `,
                isSandbox: true,
                apiUrl: 'https://services-staging.ghtklab.com',
                partnerCode: 'P01',
                defaultPickAddressId: 'PICK-1',
                defaultPickOption: 'cod',
            });
            expect(res.success).toBe(true);
            expect(mockConfigRepo.save).toHaveBeenCalledTimes(7);
        });
    });

    describe('testConnection, parseAddress & getPickAddresses', () => {
        it('testConnection handles missing token, primary/fallback endpoints, and 401 error', async () => {
            const noToken = await service.testConnection({ token: '' });
            expect(noToken).toEqual(expect.objectContaining({ success: false, isConfigured: false }));

            mockedAxios.get.mockRejectedValueOnce(new Error('404 primary')).mockResolvedValueOnce({
                data: { success: true, data: [{ pick_address_id: '101' }] },
            });
            const ok = await service.testConnection({ token: fakeToken, isSandbox: true, partnerCode: 'P1' });
            expect(ok.success).toBe(true);
            expect(ok.endpointUsed).toBe('/open/api/v1/pick-address');
            expect(ok.pickAddresses).toHaveLength(1);

            mockedAxios.get.mockRejectedValue({
                response: { status: 401, data: { message: 'Unauthorized' } },
                message: 'Request failed',
            });
            const unauth = await service.testConnection({ token: fakeToken });
            expect(unauth.success).toBe(false);
            expect(unauth.statusCode).toBe(401);
        });

        it('parseAddress rejects empty address, uses GHTK API when available, and falls back to smart parser', async () => {
            await expect(service.parseAddress('   ')).rejects.toThrow(BadRequestException);

            configureToken();
            mockedAxios.get.mockResolvedValueOnce({
                data: {
                    success: true,
                    data: { province: { name: 'Hồ Chí Minh' }, district: 'Quận 1', ward: 'Phường Bến Nghé', street: '10 Lê Lợi' },
                },
            });
            const apiParsed = await service.parseAddress('10 Lê Lợi, Phường Bến Nghé, Quận 1, TP.HCM');
            expect(apiParsed.source).toBe('GHTK_API');
            expect(apiParsed.province).toBe('Hồ Chí Minh');

            mockedAxios.get.mockRejectedValueOnce(new Error('timeout'));
            const heuristicParsed = await service.parseAddress('123 Đường Test, Phường 8, TP. Vũng Tàu, Bà Rịa - Vũng Tàu');
            expect(heuristicParsed.source).toBe('SMART_PARSER');
            expect(heuristicParsed.province).toBe('Bà Rịa - Vũng Tàu');
        });

        it('getPickAddresses returns default without token and falls back gracefully on API failure', async () => {
            const def = await service.getPickAddresses();
            expect(def[0].pick_address_id).toBe('DEFAULT');

            configureToken();
            mockedAxios.get.mockRejectedValue(new Error('network down'));
            expect(await service.getPickAddresses()).toEqual([]);
        });
    });

    describe('calculateFee', () => {
        it('calculates mock fee when token is absent (including weight > 1000g and insurance > 1M)', async () => {
            const res = await service.calculateFee({
                address: '10 Đường Test, Phường 1, Quận 1, TP. Hồ Chí Minh',
                weight: 1600,
                value: 2000000,
                transport: 'fly',
            });

            expect(res.is_mock).toBe(true);
            expect(res.fee.fee).toBe(35000); // 25000 + ceil(600/500)*5000
            expect(res.fee.insurance_fee).toBe(10000);
            expect(res.fee.delivery_type).toBe('fly');
        });

        it('calls GHTK fee API with volumetric weight and falls back from GET to POST', async () => {
            configureToken();
            mockedAxios.get.mockRejectedValueOnce(new Error('GET unsupported'));
            mockedAxios.post.mockResolvedValueOnce({
                data: { success: true, fee: { fee: 42000, insurance_fee: 0 } },
            });

            const res = await service.calculateFee({
                province: 'Hà Nội',
                district: 'Quận Cầu Giấy',
                pick_province: 'Hà Nội',
                pick_district: 'Quận Ba Đình',
                weight: 500,
                length: 60,
                width: 40,
                height: 30, // volumetric = 12000g > 500g
            });

            expect(res.is_mock).toBe(false);
            expect(res.fee.fee).toBe(42000);
            expect(mockedAxios.post).toHaveBeenCalledWith(
                'https://services-staging.ghtklab.com/open/api/v1/order/fee',
                expect.objectContaining({ weight: 12000 }),
                expect.any(Object),
            );
        });

        it('throws BadRequestException when GHTK fee API fails', async () => {
            configureToken();
            mockedAxios.get.mockRejectedValueOnce(new Error('fail get'));
            mockedAxios.post.mockRejectedValueOnce({ response: { data: { message: 'Sai địa chỉ' } }, message: '400' });

            await expect(
                service.calculateFee({ province: 'Hà Nội', district: 'Quận 1', pick_province: 'Hà Nội', pick_district: 'Ba Đình', weight: 500 }),
            ).rejects.toThrow(BadRequestException);
        });

        it('real token + no pick province/district -> takes them from configured pickup point, never HCM Q7', async () => {
            configureToken(fakeToken, [{ key: 'GHTK_DEFAULT_PICK_ADDRESS_ID', value: 'P9' }]);
            mockedAxios.get
                .mockResolvedValueOnce({ data: { success: true, data: [{ pick_address_id: 'P9', address: 'Kho Test', province: 'Hà Nội', district: 'Quận Ba Đình' }] } })
                .mockResolvedValueOnce({ data: { success: true, fee: { fee: 30000 } } });
            const res = await service.calculateFee({ province: 'Đà Nẵng', district: 'Hải Châu', weight: 500 });
            expect(res.is_mock).toBe(false);
            const feeCall = mockedAxios.get.mock.calls.find(c => String(c[0]).includes('/shipment/fee'))!;
            expect((feeCall[1] as any).params.pick_province).toBe('Hà Nội');
            expect((feeCall[1] as any).params.pick_district).toBe('Quận Ba Đình');
        });

        it('real token + pickup point unknown -> rejects with "Chưa chọn điểm lấy hàng GHTK"', async () => {
            configureToken();
            mockedAxios.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
            await expect(service.calculateFee({ province: 'Đà Nẵng', district: 'Hải Châu', weight: 500 }))
                .rejects.toThrow('Chưa chọn điểm lấy hàng GHTK');
        });

        it('no token (simulated) still returns the mock fee without pickup info', async () => {
            const res = await service.calculateFee({ province: 'Đà Nẵng', district: 'Hải Châu', weight: 500 });
            expect(res.is_mock).toBe(true);
        });

        it('real token + tracking API failure -> success:false, no fake timeline', async () => {
            configureToken();
            mockDeliveryRepo.findOne.mockResolvedValue({ id: 7, tracking_code: 'S777', sales_order: {} });
            mockedAxios.get.mockRejectedValue(new Error('network down'));
            const res: any = await service.getTracking(7);
            expect(res.success).toBe(false);
            expect(res.timeline).toEqual([]);
            expect(res.is_mock).toBeUndefined();
            expect(res.message).toContain('network down');
            const sync: any = await service.syncDeliveryStatus(7);
            expect(sync.success).toBe(false);
        });

        it('does not save a status from a failed tracking response with HTTP 200', async () => {
            configureToken();
            mockDeliveryRepo.findOne.mockResolvedValue({ id: 7, tracking_code: 'S777' });
            mockedAxios.get.mockResolvedValueOnce({ data: { success: false, data: { status: 5 } } });
            await expect(service.getTracking(7)).resolves.toMatchObject({
                success: false, timeline: [], message: expect.stringContaining('GHTK'),
            });
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
        });

        it('demo tracking code keeps the simulated timeline', async () => {
            configureToken();
            mockDeliveryRepo.findOne.mockResolvedValue({ id: 8, tracking_code: 'GHTK-DEMO-123456', sales_order: {} });
            const res: any = await service.getTracking(8);
            expect(res.is_mock).toBe(true);
        });
    });

    describe('pushDeliveryToGhtk & cancelGhtkOrder', () => {
        it('guards against missing delivery, cancelled SO, and duplicate tracking code', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.pushDeliveryToGhtk(99, {})).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                sales_order: { status: SalesOrderStatus.CANCELLED },
            });
            await expect(service.pushDeliveryToGhtk(1, {})).rejects.toThrow(BadRequestException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 2,
                tracking_code: 'S123456',
                shipping_carrier: 'GHTK',
                shipping_status_id: 2,
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            await expect(service.pushDeliveryToGhtk(2, {})).rejects.toThrow(BadRequestException);
        });

        it('handles DemoModeService guard and simulation mode without token', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 3,
                code: 'PXK-03',
                status: 'DRAFT',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockDemoModeService.guard.mockReturnValueOnce(true);
            const demoRes = await service.pushDeliveryToGhtk(3, {});
            expect(demoRes.demo).toBe(true);
            expect(mockDeliveryRepo.save).toHaveBeenCalledTimes(1);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 4,
                code: 'PXK-04',
                status: 'SHIPPED',
                delivery_address: '15 Đường Test, Phường 2, Vĩnh Long',
                items: [{ sku: 'SKU-01', quantity: 2 }],
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, total_amount: 500000, items: [] },
            });
            const mockRes = await service.pushDeliveryToGhtk(4, { pick_option: 'post', weight_gram: 25000 });
            expect(mockRes.is_mock).toBe(true);
            expect(mockRes.tracking_code).toMatch(/^GHTK-DEMO-/);
        });

        it('pushes delivery to GHTK API, retries on ORDER_ID_EXIST, and saves tracking code', async () => {
            configureToken();
            mockedAxios.get.mockResolvedValueOnce({
                data: { success: true, data: [{ pick_address_id: 'PA-1', address: 'Kho Test', province: 'HCM', district: 'Q7', ward: 'Tân Phú' }] },
            });
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 5,
                code: 'PXK-05',
                status: 'SHIPPED',
                delivery_address: '20 Đường Test, Phường 1, Quận 1, TP. Hồ Chí Minh',
                contact_name: 'Khách hàng Test 01',
                contact_phone: '0900000001',
                items: [{ sku: 'SKU-01', quantity: '1.5' }],
                sales_order: {
                    status: SalesOrderStatus.IN_PRODUCTION,
                    items: [{ sku: 'SKU-01', quantity: 4, unit_price: 100000 }],
                    discount_rate: 10,
                    discount_amount: '40000',
                    vat_rate: 8,
                    shipping_fee: 30000,
                    total_amount: 418800,
                },
            });

            mockedAxios.post
                .mockRejectedValueOnce({ response: { data: { code: 'ORDER_ID_EXIST', message: 'Mã đã tồn tại' } } })
                .mockResolvedValueOnce({
                    data: {
                        success: true,
                        order: { label: 'S999888', fee: 28000, estimated_deliver_time: '2026-12-10' },
                    },
                });

            const res = await service.pushDeliveryToGhtk(5, {
                package_length: 120,
                package_count: 2,
                products: [{ name: 'Sản phẩm Test', product_code: 'SKU-01', quantity: 1.5, price: 100000 }],
            });

            expect(res.success).toBe(true);
            expect(res.tracking_code).toBe('S999888');
            expect(res.fee).toBe(28000);
            expect(mockedAxios.post).toHaveBeenCalledTimes(2);
            expect(mockedAxios.post.mock.calls[1][1]).toEqual(expect.objectContaining({
                order: expect.objectContaining({ value: 145800 }),
            }));
        });

        it('real token + no pickup point anywhere -> rejects instead of sending a sample warehouse', async () => {
            configureToken();
            mockedAxios.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 6,
                code: 'PXK-06',
                status: 'SHIPPED',
                delivery_address: '20 Đường Test, Phường 1, Quận 1, TP. Hồ Chí Minh',
                contact_phone: '0900000001',
                items: [{ sku: 'SKU-01', quantity: 1 }],
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, items: [], total_amount: 100000 },
            });
            await expect(service.pushDeliveryToGhtk(6, {})).rejects.toThrow('điểm lấy hàng GHTK');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('real token + explicit pickup address/phone in options -> sends without sample values', async () => {
            configureToken();
            mockedAxios.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 7,
                code: 'PXK-07',
                status: 'SHIPPED',
                delivery_address: '20 Đường Test, Phường 1, Quận 1, TP. Hồ Chí Minh',
                contact_phone: '0900000001',
                items: [{ sku: 'SKU-01', quantity: 1 }],
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, items: [], total_amount: 100000 },
            });
            mockedAxios.post.mockResolvedValueOnce({ data: { success: true, order: { label: 'S777', fee: 20000 } } });
            await service.pushDeliveryToGhtk(7, { pick_address: 'Kho Test 01', pick_tel: '0900000002' });
            const order = (mockedAxios.post.mock.calls[0][1] as any).order;
            expect(order.pick_address).toBe('Kho Test 01');
            expect(JSON.stringify(order)).not.toContain('ERP4U');
        });

        it('cancelGhtkOrder validates missing delivery/tracking and cancels mock or real order', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.cancelGhtkOrder(1)).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 1, tracking_code: null });
            await expect(service.cancelGhtkOrder(1)).rejects.toThrow(BadRequestException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'DRAFT', tracking_code: 'GHTK-DEMO-1' });
            const mockCancel = await service.cancelGhtkOrder(1);
            expect(mockCancel.success).toBe(true);

            configureToken();
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 2, status: 'SHIPPED', tracking_code: 'S123' });
            mockedAxios.post.mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce({ data: { success: true } });
            const apiCancel = await service.cancelGhtkOrder(2);
            expect(apiCancel.success).toBe(true);
            expect(mockedAxios.post).toHaveBeenCalledTimes(2);
        });

        it.each(['GHTK-DEMO-1', 'DEMO-GHTK-1-123'])('cancels simulated tracking %s locally with a configured token', async (trackingCode) => {
            configureToken();
            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'DRAFT', tracking_code: trackingCode });

            await expect(service.cancelGhtkOrder(1)).resolves.toMatchObject({ success: true });
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('cancels a real tracking code locally in demo mode', async () => {
            configureToken();
            mockDemoModeService.guard.mockReturnValue(true);
            const delivery = { id: 1, status: 'SHIPPED', tracking_code: 'S123' };
            mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);

            await expect(service.cancelGhtkOrder(1)).resolves.toMatchObject({ success: true });
            expect(delivery).toMatchObject({ shipping_status_id: -1 });
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });
    });

    describe('labels, tracking & webhook', () => {
        it('getLabelUrl & getLabelBuffer validate state and return HTML demo or PDF buffer', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.getLabelUrl(1)).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                sales_order: { status: SalesOrderStatus.CANCELLED },
            });
            await expect(service.getLabelUrl(1)).rejects.toThrow(BadRequestException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                tracking_code: null,
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            await expect(service.getLabelUrl(1)).rejects.toThrow(BadRequestException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                tracking_code: 'S123',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            expect(await service.getLabelUrl(1, '80x103')).toBe('/api/shipping/delivery/1/print-label?pageSize=80x103');

            // Demo HTML label
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 1,
                code: 'PXK-01',
                tracking_code: 'GHTK-DEMO-1',
                pick_money: 150000,
                items: [{ sku: 'SKU-1', quantity: 1 }],
                sales_order: { order_code: 'SO-01', status: SalesOrderStatus.IN_PRODUCTION, customer: { name: 'Khách hàng Test 01' } },
            });
            const htmlRes = await service.getLabelBuffer(1, 'A6');
            expect(htmlRes.isHtml).toBe(true);
            expect(htmlRes.buffer.toString('utf8')).toContain('GHTK-DEMO-1');

            // Real PDF buffer
            configureToken();
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 2,
                tracking_code: 'S123',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockedAxios.get.mockResolvedValueOnce({ data: Buffer.from('%PDF-1.4 mock content') });
            const pdfRes = await service.getLabelBuffer(2);
            expect(pdfRes.contentType).toBe('application/pdf');
            expect(pdfRes.isHtml).toBe(false);

            // Non-PDF JSON error response
            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 2,
                tracking_code: 'S123',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            mockedAxios.get.mockResolvedValueOnce({ data: Buffer.from(JSON.stringify({ message: 'Không tìm thấy đơn' })) });
            await expect(service.getLabelBuffer(2)).rejects.toThrow('Không tìm thấy đơn');

            const errHtml = service.renderErrorHtml('S123', 'Lỗi test');
            expect(errHtml).toContain('S123');
            expect(errHtml).toContain('Lỗi test');
        });

        it('getTracking & syncDeliveryStatus update export progress and handle errors gracefully', async () => {
            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.getTracking(999)).rejects.toThrow(NotFoundException);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({ id: 1, tracking_code: null });
            const noTrack = await service.getTracking(1);
            expect(noTrack.success).toBe(false);

            configureToken();
            const delivery = {
                id: 5,
                status: 'SHIPPED',
                tracking_code: 'S555',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            };
            mockDeliveryRepo.findOne.mockResolvedValue(delivery);
            mockedAxios.get.mockRejectedValueOnce(new Error('v2 404')).mockResolvedValueOnce({
                data: { success: true, order: { status: 4 } },
            });

            const syncRes = await service.syncDeliveryStatus(5);
            expect(syncRes.success).toBe(true);
            expect(delivery.status).toBe('DELIVERING');
        });

        it('handleWebhook validates label_id, handles missing delivery, and updates status + export progress', async () => {
            expect(await service.handleWebhook({})).toEqual({ success: false, message: 'Missing label_id' });

            mockDeliveryRepo.findOne.mockResolvedValueOnce(null);
            expect(await service.handleWebhook({ label_id: 'S_MISSING', status_id: 5 })).toEqual({
                success: false,
                message: 'Delivery not found',
            });

            const delivery = {
                id: 10,
                status: 'SHIPPED',
                tracking_code: 'S100',
                shipping_metadata: {},
            } as any;
            mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);

            const ok = await service.handleWebhook({ label_id: 'S100', status_id: 5 });
            expect(ok).toEqual({ success: true });
            expect(delivery.shipping_status_id).toBe(5);
            expect(delivery.shipping_status_text).toBe('Đã giao hàng/Chưa đối soát');
            expect(delivery.status).toBe('DELIVERED');
        });
    });

    describe('production no-mock guard', () => {
        const origNodeEnv = process.env.NODE_ENV;
        const origDemoMode = process.env.DEMO_MODE;

        const createGhtkWithRealDemo = () => {
            const realDemoMode = new DemoModeService({
                get: (k: string) => (k === 'DEMO_MODE' ? process.env.DEMO_MODE : k === 'DEMO_MODE_ALLOW_PRODUCTION' ? 'true' : undefined),
            } as any);
            return new GhtkService(mockConfigRepo, mockDeliveryRepo, mockOrderRepo, realDemoMode);
        };

        afterEach(() => {
            if (origNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = origNodeEnv;
            if (origDemoMode === undefined) delete process.env.DEMO_MODE;
            else process.env.DEMO_MODE = origDemoMode;
        });

        it('rejects create and cancel without running mock when NODE_ENV=production, DEMO_MODE is off, and token is missing', async () => {
            process.env.NODE_ENV = 'production';
            delete process.env.DEMO_MODE;
            const prodService = createGhtkWithRealDemo();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 101,
                code: 'PXK-101',
                status: 'DRAFT',
                delivery_address: '10 Đường Test, Quận 1, TP. Hồ Chí Minh',
                items: [{ sku: 'SKU-01', quantity: 1 }],
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, total_amount: 100000, items: [] },
            });

            await expect(prodService.pushDeliveryToGhtk(101, {})).rejects.toThrow(
                new BadRequestException('Chưa cấu hình GHTK — liên hệ quản trị'),
            );
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 102,
                status: 'SHIPPED',
                tracking_code: `ORD-${crypto.randomBytes(4).toString('hex')}`,
            });

            await expect(prodService.cancelGhtkOrder(102)).rejects.toThrow(
                new BadRequestException('Chưa cấu hình GHTK — liên hệ quản trị'),
            );
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();

        });

        it.each([
            ['S123', 'Chưa cấu hình GHTK'],
            ['GHTK-DEMO-1', 'mô phỏng'],
            ['DEMO-GHTK-1', 'mô phỏng'],
        ])('blocks production tracking, sync and labels for %s', async (tracking_code, error) => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            if (tracking_code !== 'S123') configureToken();
            const prod = createGhtkWithRealDemo();
            const delivery = { id: 1, tracking_code, shipping_status_id: 2 };
            mockDeliveryRepo.findOne.mockResolvedValue(delivery);
            if (tracking_code === 'S123') await expect(prod.cancelGhtkOrder(1)).rejects.toThrow(error);
            await expect(prod.getTracking(1)).rejects.toThrow(error);
            await expect(prod.syncDeliveryStatus(1)).rejects.toThrow(error);
            await expect(prod.getLabelUrl(1)).rejects.toThrow(error);
            await expect(prod.getLabelBuffer(1)).rejects.toThrow(error);
            expect(() => prod.renderDemoLabelHtml(delivery as any)).toThrow('mô phỏng');
            expect(delivery).toEqual({ id: 1, tracking_code, shipping_status_id: 2 });
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockDeliveryRepo.update).not.toHaveBeenCalled();
            expect(mockedAxios.get).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it.each([true, false])('cancels old simulated tracking locally in production (token configured: %p)', async hasToken => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            if (hasToken) configureToken();
            mockDeliveryRepo.findOne.mockResolvedValue({ id: 1, tracking_code: 'GHTK-DEMO-1', shipping_status_id: 2 });
            await expect(createGhtkWithRealDemo().cancelGhtkOrder(1)).resolves.toMatchObject({ success: true });
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('keeps simulated tracking, sync and labels in production demo mode', async () => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'true';
            const demo = createGhtkWithRealDemo();
            mockDeliveryRepo.findOne.mockResolvedValue({ id: 1, tracking_code: 'DEMO-GHTK-1' });
            await expect(demo.getTracking(1)).resolves.toMatchObject({ is_mock: true });
            await expect(demo.syncDeliveryStatus(1)).resolves.toMatchObject({ success: true, tracking: { is_mock: true } });
            await expect(demo.getLabelBuffer(1)).resolves.toMatchObject({ isHtml: true });
        });

        it.each([undefined, {}, { label: '   ' }])('does not save or retry success without tracking in %p', async order => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            configureToken();
            mockedAxios.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
            const delivery = {
                id: 1, code: 'PXK-1', status: 'SHIPPED', delivery_address: 'Kho Demo, Quận 1, TP. Hồ Chí Minh',
                contact_phone: '0900000001', items: [{ sku: 'SKU-01', quantity: 1 }],
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, items: [], total_amount: 100000 },
            };
            mockDeliveryRepo.findOne.mockResolvedValue(delivery);
            mockedAxios.post.mockResolvedValueOnce({ data: { success: true, order } });
            await expect(createGhtkWithRealDemo().pushDeliveryToGhtk(1, {
                pick_address: 'Kho Demo 01', pick_tel: '0900000002',
            })).rejects.toThrow(new BadRequestException('Hãng đã nhận yêu cầu nhưng không trả mã đơn. Kiểm tra trên trang của hãng trước khi tạo lại.'));
            expect(delivery).not.toHaveProperty('tracking_code');
            expect(mockDeliveryRepo.save).not.toHaveBeenCalled();
            expect(mockedAxios.post).toHaveBeenCalledTimes(1);
        });

        it('rejects pickup addresses and fees without a production token', async () => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'false';
            const prodService = createGhtkWithRealDemo();
            await expect(prodService.getPickAddresses()).rejects.toThrow('Chưa cấu hình GHTK');
            await expect(prodService.calculateFee({
                province: 'Hồ Chí Minh',
                district: 'Quận 1',
                weight: 500,
            })).rejects.toThrow('Chưa cấu hình GHTK');
        });

        it('allows mock create and cancel in production when DEMO_MODE=true', async () => {
            process.env.NODE_ENV = 'production';
            process.env.DEMO_MODE = 'true';
            const prodDemoService = createGhtkWithRealDemo();
            await expect(prodDemoService.getPickAddresses()).resolves.toMatchObject([{ pick_address_id: 'DEFAULT' }]);
            await expect(prodDemoService.calculateFee({ province: 'Hà Nội', district: 'Ba Đình', weight: 500 }))
                .resolves.toMatchObject({ is_mock: true });

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 103,
                code: 'PXK-103',
                status: 'DRAFT',
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION },
            });
            const createRes = await prodDemoService.pushDeliveryToGhtk(103, {});
            expect(createRes.success).toBe(true);
            expect(createRes.demo).toBe(true);
            expect(mockedAxios.post).not.toHaveBeenCalled();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 104,
                status: 'DRAFT',
                tracking_code: `DEMO-GHTK-104`,
            });
            const cancelRes = await prodDemoService.cancelGhtkOrder(104);
            expect(cancelRes.success).toBe(true);
            expect(cancelRes.demo).toBe(true);
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('keeps mock create and cancel in non-production when token is missing', async () => {
            process.env.NODE_ENV = 'development';
            delete process.env.DEMO_MODE;
            const devService = createGhtkWithRealDemo();

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 105,
                code: 'PXK-105',
                status: 'SHIPPED',
                delivery_address: '15 Đường Test, Phường 2, Vĩnh Long',
                items: [{ sku: 'SKU-01', quantity: 1 }],
                sales_order: { status: SalesOrderStatus.IN_PRODUCTION, total_amount: 200000, items: [] },
            });
            const createRes = await devService.pushDeliveryToGhtk(105, {});
            expect(createRes.is_mock).toBe(true);
            expect(createRes.tracking_code).toMatch(/^GHTK-DEMO-/);

            mockDeliveryRepo.findOne.mockResolvedValueOnce({
                id: 106,
                status: 'DRAFT',
                tracking_code: createRes.tracking_code,
            });
            const cancelRes = await devService.cancelGhtkOrder(106);
            expect(cancelRes.success).toBe(true);
        });
    });
});
