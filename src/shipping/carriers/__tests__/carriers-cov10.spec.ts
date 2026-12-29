import axios from 'axios';
import * as crypto from 'crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import { In } from 'typeorm';
import { saveCarrierDelivery } from '../../delivery-export-status';
import { GhtkService, extractAddressString } from '../ghtk.service';
import { LalamoveService, normalizeLalamoveServiceType } from '../lalamove.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('Shipping Carriers & Delivery Export Status (TEST-COV10)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('saveCarrierDelivery', () => {
    const logger = new Logger('TestDeliveryExportStatus');

    it('saves metadata without status update when reportedStatus is omitted', async () => {
      const repo = { save: jest.fn(), update: jest.fn() };
      const delivery = { id: 1, status: 'SHIPPED', shipping_status_text: 'ASSIGNING_DRIVER' };

      await saveCarrierDelivery(repo as any, delivery, logger, undefined);

      expect(repo.save).toHaveBeenCalledWith({ id: 1, shipping_status_text: 'ASSIGNING_DRIVER' });
      expect(repo.update).not.toHaveBeenCalled();
      expect(delivery.status).toBe('SHIPPED');
    });

    it.each([
      ['SHIPPED', 'SHIPPED', [], false, 'SHIPPED'],
      ['SHIPPED', 'DELIVERING', ['SHIPPED'], true, 'DELIVERING'],
      ['SHIPPED', 'DELIVERED', ['SHIPPED', 'DELIVERING'], true, 'DELIVERED'],
      ['DELIVERING', 'COMPLETED', ['SHIPPED', 'DELIVERING', 'DELIVERED'], true, 'COMPLETED'],
      ['COMPLETED', 'DELIVERING', ['SHIPPED'], false, 'COMPLETED'],
    ] as const)(
      'from %s with reportedStatus %s updates earlier=%j (affected=%s -> %s)',
      async (initialStatus, reportedStatus, expectedEarlier, affected, finalStatus) => {
        const repo = {
          save: jest.fn(),
          update: jest.fn().mockResolvedValue({ affected: affected ? 1 : 0 }),
        };
        const delivery = { id: 10, status: initialStatus };

        await saveCarrierDelivery(repo as any, delivery, logger, reportedStatus);

        if (expectedEarlier.length === 0) {
          expect(repo.update).not.toHaveBeenCalled();
        } else {
          expect(repo.update).toHaveBeenCalledWith(
            { id: 10, status: In([...expectedEarlier]) },
            { status: reportedStatus },
          );
        }
        expect(delivery.status).toBe(finalStatus);
      },
    );
  });

  describe('GhtkService pure & table-driven behavior', () => {
    let service: GhtkService;
    let mockConfigRepo: any;
    let mockDeliveryRepo: any;

    const makeRuntimeToken = () => `test-${crypto.randomUUID()}`;

    beforeEach(() => {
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
      service = new GhtkService(mockConfigRepo, mockDeliveryRepo, {} as any, { guard: jest.fn().mockReturnValue(false) } as any);
    });

    it.each([
      [null, '', ''],
      [undefined, 'Khác', 'Khác'],
      ['', 'fallback', 'fallback'],
      ['  Quận 1  ', '', 'Quận 1'],
      [0, 'fallback', 'fallback'],
      [79, '', '79'],
      [{ name: '  Hồ Chí Minh  ' }, '', 'Hồ Chí Minh'],
      [{ title: '  Quận 7  ' }, '', 'Quận 7'],
      [{ address_name: '  Phường Tân Phú  ' }, '', 'Phường Tân Phú'],
      [{ address: '  Số 10 Đường Test  ' }, '', 'Số 10 Đường Test'],
      [{}, 'fallback', 'fallback'],
      [true, '', 'true'],
    ])('extractAddressString(%p, %p) -> %p', (input, fallback, expected) => {
      expect(extractAddressString(input, fallback)).toBe(expected);
    });

    it.each([
      [-1, 'Hủy đơn hàng', 'SHIPPED'],
      [1, 'Chưa tiếp nhận', 'SHIPPED'],
      [2, 'Đã tiếp nhận', 'SHIPPED'],
      [3, 'Đã lấy hàng/Đã nhập kho', 'SHIPPED'],
      [4, 'Đang giao hàng', 'DELIVERING'],
      [5, 'Đã giao hàng/Chưa đối soát', 'DELIVERED'],
      [6, 'Đã đối soát', 'DELIVERED'],
      [7, 'Không lấy được hàng', 'SHIPPED'],
      [8, 'Hoãn lấy hàng', 'SHIPPED'],
      [9, 'Không giao được hàng', 'SHIPPED'],
      [10, 'Delay giao hàng', 'SHIPPED'],
      [11, 'Đã đối soát công nợ trả hàng', 'SHIPPED'],
      [12, 'Đang lấy hàng', 'SHIPPED'],
      [13, 'Đơn hàng bồi hoàn', 'SHIPPED'],
      [20, 'Đang trả hàng', 'SHIPPED'],
      [21, 'Đã trả hàng', 'SHIPPED'],
      [999, 'Trạng thái (999)', 'SHIPPED'],
    ])('handleWebhook maps GHTK status_id=%i -> "%s" (delivery.status=%s)', async (statusId, expectedText, expectedDeliveryStatus) => {
      const delivery = {
        id: 50,
        status: 'SHIPPED',
        tracking_code: 'S-TEST-01',
        shipping_metadata: {},
      } as any;
      mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);

      const res = await service.handleWebhook({ tracking_id: 'S-TEST-01', status_id: statusId });

      expect(res).toEqual({ success: true });
      expect(delivery.shipping_status_id).toBe(statusId);
      expect(delivery.shipping_status_text).toBe(expectedText);
      expect(delivery.status).toBe(expectedDeliveryStatus);
    });

    it.each([
      [
        '10 Đường Test, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
        { province: 'Hồ Chí Minh', district: 'Quận 1', ward: 'Phường Bến Nghé', street: '10 Đường Test' },
      ],
      [
        '10 Đường Test, Phường Phú Cường, Bình Dương',
        { province: 'Bình Dương', district: 'Thành Phố Thủ Dầu Một', ward: 'Phường Phú Cường', street: '10 Đường Test' },
      ],
      [
        '10 Đường Test, Quận Cầu Giấy, Hà Nội',
        { province: 'Hà Nội', district: 'Quận Cầu Giấy', ward: '', street: '10 Đường Test' },
      ],
      [
        '10 Đường Test, Trung Tâm, Đồng Nai',
        { province: 'Đồng Nai', district: 'Trung Tâm', ward: '', street: '10 Đường Test, Trung Tâm' },
      ],
      [
        '10 Đường Test, Long An',
        { province: 'Long An', district: '', ward: '', street: '10 Đường Test' },
      ],
    ])('parseAddress SMART_PARSER handles comma-separated "%s"', async (rawAddress, expected) => {
      const parsed = await service.parseAddress(rawAddress);
      expect(parsed.source).toBe('SMART_PARSER');
      expect(parsed).toMatchObject(expected);
    });

    it('smartParseVietnameseAddress extracts ward/district/province from comma-less addresses', async () => {
      const parsed = await service.parseAddress('10 Lê Lợi Phường Bến Nghé Quận 1 Hồ Chí Minh');
      expect(parsed.ward).toBe('Phường Bến Nghé');
      expect(parsed.district).toBe('Quận 1');
      expect(parsed.province).toBe('Hồ Chí Minh');
    });

    it.each([
      [500, 500000, 'road', 25000, 0],
      [1000, 1000000, 'road', 25000, 0],
      [1001, 1000001, 'fly', 30000, 5000],
      [1500, 2000000, 'road', 30000, 10000],
      [2200, 0, 'fly', 40000, 0],
    ])(
      'calculateFee mock mode: weight=%ig, value=%i, transport=%s -> fee=%i, insurance=%i',
      async (weight, value, transport, expectedFee, expectedInsurance) => {
        const res = await service.calculateFee({
          address: '10 Đường Test, Phường 1, Quận 1, Hồ Chí Minh',
          weight,
          value,
          transport: transport as 'road' | 'fly',
        });

        expect(res.is_mock).toBe(true);
        expect(res.fee.fee).toBe(expectedFee);
        expect(res.fee.insurance_fee).toBe(expectedInsurance);
        expect(res.fee.delivery_type).toBe(transport);
      },
    );

    it.each([
      [800, 30, 20, 10, 1000], // volumetric = round(6000/6) = 1000 > 800
      [2500, 20, 20, 10, 2500], // volumetric = round(4000/6) = 667 < 2500
    ])(
      'calculateFee API GET uses max(weight=%i, %i*%i*%i/6) -> %ig',
      async (weight, length, width, height, expectedWeight) => {
        mockConfigRepo.find.mockResolvedValue([
          { key: 'GHTK_API_TOKEN', value: makeRuntimeToken() },
          { key: 'GHTK_SANDBOX', value: 'true' },
        ]);
        mockedAxios.get.mockResolvedValueOnce({
          data: { success: true, fee: { fee: 35000, insurance_fee: 0 } },
        });

        const res = await service.calculateFee({
          province: 'Hồ Chí Minh',
          district: 'Quận 1',
          pick_province: 'Hồ Chí Minh',
          pick_district: 'Quận 7',
          weight,
          length,
          width,
          height,
        });

        expect(res.is_mock).toBe(false);
        expect(mockedAxios.get).toHaveBeenCalledWith(
          'https://services-staging.ghtklab.com/services/shipment/fee',
          expect.objectContaining({
            params: expect.objectContaining({ weight: expectedWeight }),
          }),
        );
      },
    );

    it('calculateFee throws BadRequestException when GHTK API returns success=false on both GET and POST', async () => {
      mockConfigRepo.find.mockResolvedValue([
        { key: 'GHTK_API_TOKEN', value: makeRuntimeToken() },
        { key: 'GHTK_SANDBOX', value: 'true' },
      ]);
      mockedAxios.get.mockResolvedValueOnce({ data: { success: false } });
      mockedAxios.post.mockResolvedValueOnce({ data: { success: false } });

      await expect(
        service.calculateFee({ province: 'Hà Nội', district: 'Quận Hoàn Kiếm', weight: 500 }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('LalamoveService pure & table-driven behavior', () => {
    let service: LalamoveService;
    let mockConfigRepo: any;
    let mockDeliveryRepo: any;

    const makeRuntimeKey = () => `pk_test_${crypto.randomBytes(8).toString('hex')}`;
    const makeRuntimeSecret = () => `sk_test_${crypto.randomBytes(12).toString('hex')}`;

    beforeEach(() => {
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
      service = new LalamoveService(
        mockConfigRepo,
        mockDeliveryRepo,
        {} as any,
        { guard: jest.fn().mockReturnValue(false) } as any,
      );
    });

    it.each([
      [undefined, 'VAN'],
      ['', 'VAN'],
      ['  van_500kg  ', 'VAN'],
      ['VAN500', 'VAN'],
      ['VAN_1000KG', 'VAN1000'],
      ['VAN1000KG', 'VAN1000'],
      ['TRUCK_1000KG', 'TRUCK175'],
      ['TRUCK1000', 'TRUCK175'],
      ['TRUCK_1500KG', 'TRUCK_1500'],
      ['TRUCK1500', 'TRUCK_1500'],
      ['TRUCK_2000KG', 'TRUCK175'],
      ['TRUCK2000', 'TRUCK175'],
      ['MOTORCYCLE', 'MOTORCYCLE'],
    ])('normalizeLalamoveServiceType(%p) -> %p', (input, expected) => {
      expect(normalizeLalamoveServiceType(input)).toBe(expected);
    });

    it.each([
      ['MOTORCYCLE', 'Xe máy', 64800],
      ['VAN_500KG', 'Xe bán tải 500kg (Van)', 172800],
      ['VAN_1000KG', 'Xe bán tải 1 tấn (Van)', 270000],
      ['TRUCK_1000KG', 'Xe tải 1 tấn', 345600],
      ['TRUCK_1500KG', 'Xe tải 1.5 tấn', 453600],
      ['TRUCK_2000KG', 'Xe tải 2 tấn', 594000],
      ['UNKNOWN_TYPE', 'Xe bán tải 500kg (Van)', 64800],
    ])('estimateFee mock quotation for %s -> %s, total=%i', async (serviceType, expectedName, expectedTotal) => {
      const res = await service.estimateFee({
        dropoffAddress: '10 Đường Test, Quận 1, TP.HCM',
        dropoffLat: '10.77',
        dropoffLng: '106.70',
        serviceType,
        weight: 35000,
      });

      expect(res.is_mock).toBe(true);
      expect(res.vehicleName).toBe(expectedName);
      expect(res.estimatedFee).toBe(expectedTotal);
      expect(res.distanceKm).toBe('12.5');
    });

    it('estimateFee rejects empty dropoffAddress and geocodes when drop coordinates are omitted', async () => {
      await expect(service.estimateFee({ dropoffAddress: '   ' })).rejects.toThrow(BadRequestException);

      mockedAxios.get.mockResolvedValueOnce({
        data: [{ lat: '10.78', lon: '106.69' }],
      });

      const res = await service.estimateFee({
        dropoffAddress: 'Số 10 Đường Test, Quận 1, Hồ Chí Minh',
      });
      expect(res.dropCoordinates).toEqual({ lat: '10.7800000', lng: '106.6900000' });
    });

    it.each([
      ['ASSIGNING_DRIVER', 'SHIPPED'],
      ['PICKED_UP', 'DELIVERING'],
      ['ON_GOING', 'DELIVERING'],
      ['COMPLETED', 'COMPLETED'],
      ['CANCELED', 'SHIPPED'],
      ['EXPIRED', 'SHIPPED'],
    ])('handleWebhook maps Lalamove status=%s -> delivery.status=%s', async (carrierStatus, expectedDeliveryStatus) => {
      const delivery = {
        id: 80,
        status: 'SHIPPED',
        tracking_code: 'LLM-WH-01',
        shipping_cost: 150000,
        shipping_metadata: {},
      } as any;
      mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);

      const res = await service.handleWebhook({
        event: 'ORDER_STATUS_CHANGED',
        data: {
          orderId: 'LLM-WH-01',
          status: carrierStatus,
          priceBreakdown: { total: '185000' },
          stops: [{ POD: { status: 'DELIVERED', image: 'https://example.com/pod-test.jpg', deliveredAt: '2026-12-09T00:00:00Z' } }],
        },
      });

      expect(res).toMatchObject({
        success: true,
        event: 'ORDER_STATUS_CHANGED',
        orderId: 'LLM-WH-01',
        status: carrierStatus,
        cost: 185000,
      });
      expect(delivery.status).toBe(expectedDeliveryStatus);
      expect(delivery.shipping_metadata.lalamove.pod.image).toBe('https://example.com/pod-test.jpg');
    });

    it('handleWebhook remains resilient when COMPLETED lacks fee and getOrderDetails throws', async () => {
      mockConfigRepo.find.mockResolvedValue([
        { key: 'LALAMOVE_API_KEY', value: makeRuntimeKey() },
        { key: 'LALAMOVE_API_SECRET', value: makeRuntimeSecret() },
      ]);
      const delivery = {
        id: 81,
        status: 'DELIVERING',
        tracking_code: 'LLM-WH-02',
        shipping_cost: 0,
        shipping_metadata: {},
      } as any;
      mockDeliveryRepo.findOne.mockResolvedValueOnce(delivery);
      mockedAxios.get.mockRejectedValueOnce(new Error('Lalamove timeout'));

      const res = await service.handleWebhook({
        data: { event: 'ORDER_COMPLETED', order: { orderId: 'LLM-WH-02', status: 'COMPLETED' } },
      });

      expect(res.success).toBe(true);
      expect(delivery.status).toBe('COMPLETED');
      expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('LLM-WH-02'));
    });
  });
});
