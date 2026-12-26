import { BadRequestException, HttpStatus, NotFoundException } from '@nestjs/common';
import { PortalController } from '../portal.controller';
import { SalesService } from '../../sales/sales.service';
import { Promotion, DiscountType } from '../../sales/promotion.entity';
import { SalesOrder, SalesOrderStatus } from '../../sales/sales-order.entity';
import { Customer } from '../../customers/customer.entity';
import { calculateOrderTotals } from '../../sales/sales-calculation.util';

describe('Portal server-side pricing & promotion validation (FIX-PUB1)', () => {
  const validSession = {
    token: 'demo-portal-token',
    slug: 'khach-hang-demo-1',
    customer_id: 1,
    expires_at: new Date(Date.now() + 60 * 60 * 1000),
  };

  function makePortalController(overrides?: {
    salesOrderRepo?: any;
    customerRepo?: any;
    salesService?: any;
  }) {
    const sessionRepo = {
      findOne: jest.fn().mockResolvedValue(validSession),
    };
    const salesOrderRepo = overrides?.salesOrderRepo || {
      findOne: jest.fn(),
    };
    const customerRepo = overrides?.customerRepo || {
      findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', history: [] }),
      save: jest.fn(async (c) => c),
    };
    const salesService = overrides?.salesService || {
      createOrder: jest.fn(async (dto) => ({ id: 99, order_code: 'SO-DEMO-01', ...dto })),
      getPromotionWithProducts: jest.fn(),
      getActiveProductForPortal: jest.fn(),
      createOrderFromPromotion: jest.fn(async (_id, dto) => ({ id: 100, order_code: 'BG-DEMO-01', ...dto })),
    };

    const controller = new PortalController(
      customerRepo,
      {} as any,
      {} as any,
      sessionRepo as any,
      salesOrderRepo,
      {} as any,
      {} as any,
      salesService,
      {} as any,
    );

    return { controller, salesOrderRepo, customerRepo, salesService };
  }

  describe('PortalController.reorder', () => {
    it('creates a B2B quotation with product and quantity only and ignores client pricing fields', async () => {
      const salesOrderRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          order_code: 'SO-2612-0001',
          customer_id: 1,
          customer_name: 'Khách hàng Demo 01',
          customer: { id: 1, name: 'Khách hàng Demo 01' },
          items: [
            { sku: 'SKU-DEMO-01', product_id: 11, quantity: 2, unit_price: 250000 },
          ],
        }),
      };
      const { controller, salesService } = makePortalController({ salesOrderRepo });

      const res = await controller.reorder('khach-hang-demo-1', 'Bearer demo-portal-token', {
        order_id: 10,
        items: [
          {
            sku: 'SKU-DEMO-01',
            quantity: 5,
            unit_price: 1,
            total_price: 5,
          } as any,
        ],
        discount_rate: 99,
        discount_amount: 999999,
        vat_rate: 0,
        shipping_fee: -50000,
        note: 'Giao buổi sáng',
      } as any);

      expect(res.success).toBe(true);
      expect(salesService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          customer_id: 1,
          items: [{ sku: 'SKU-DEMO-01', quantity: 5 }],
          is_quotation: true,
          vat_rate: 0,
          shipping_fee: 0,
          discount_rate: 0,
          discount_amount: 0,
          order_source: 'B2B_PORTAL',
        }),
        undefined, undefined,
      );
    });

    it('rejects items not present in original order and non-positive quantities with 400', async () => {
      const salesOrderRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          order_code: 'SO-2612-0001',
          customer_id: 1,
          items: [{ sku: 'SKU-DEMO-01', product_id: 11, quantity: 2, unit_price: 250000 }],
        }),
      };
      const { controller, salesService } = makePortalController({ salesOrderRepo });

      await expect(
        controller.reorder('khach-hang-demo-1', 'Bearer demo-portal-token', {
          order_id: 10,
          items: [{ sku: 'SKU-OTHER', quantity: 1 }],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      await expect(
        controller.reorder('khach-hang-demo-1', 'Bearer demo-portal-token', {
          order_id: 10,
          items: [{ sku: 'SKU-DEMO-01', quantity: 0 }],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      expect(salesService.createOrder).not.toHaveBeenCalled();
    });
  });

  describe('PortalController.orderFromPromotion', () => {
    const activePromo = {
      id: 7,
      name: 'KM Demo Tháng 12',
      discount_type: DiscountType.PERCENTAGE,
      discount_value: 10,
      start_date: '2020-01-01',
      end_date: '2099-12-31',
      is_active: true,
      applicable_product_ids: [101],
      min_quantity: 5,
      min_order_value: 500000,
      max_uses: 10,
      used_count: 2,
    };

    const promoProducts = [
      { id: 101, sku: 'SKU-PROMO-01', name: 'Sản phẩm KM 01', base_price: 120000 },
    ];

    it('ignores client price/discount/shipping/vat and uses DB base_price & promotion discount', async () => {
      const salesService = {
        getPromotionWithProducts: jest.fn().mockResolvedValue({
          promotion: activePromo,
          products: promoProducts,
        }),
        createOrderFromPromotion: jest.fn(async (_id, dto) => ({
          id: 200,
          order_code: 'BG-PROMO-01',
          ...dto,
        })),
      };
      const { controller } = makePortalController({ salesService });

      const res = await controller.orderFromPromotion(
        'khach-hang-demo-1',
        '7',
        'Bearer demo-portal-token',
        {
          items: [{ sku: 'SKU-PROMO-01', quantity: 5, unit_price: 1 } as any],
          discount_rate: 90,
          shipping_fee: -1000,
          vat_rate: 50,
        } as any,
      );

      expect(res.success).toBe(true);
      expect(salesService.createOrderFromPromotion).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          customer_id: 1,
          items: [{ sku: 'SKU-PROMO-01', quantity: 5, unit_price: 120000 }],
          is_quotation: true,
          discount_rate: 10,
          discount_amount: 0,
          vat_rate: 0,
          shipping_fee: 0,
          order_source: 'B2B_PORTAL_PROMO',
        }),
        undefined,
      );
    });

    it('returns 400 when promotion reached max_uses, SKU not in promotion, or min_quantity / min_order_value not met', async () => {
      const salesService = {
        getPromotionWithProducts: jest.fn(),
        createOrderFromPromotion: jest.fn(),
      };
      const { controller } = makePortalController({ salesService });

      // 1. Exhausted max_uses -> 400
      salesService.getPromotionWithProducts.mockResolvedValueOnce({
        promotion: { ...activePromo, max_uses: 5, used_count: 5 },
        products: promoProducts,
      });
      await expect(
        controller.orderFromPromotion('khach-hang-demo-1', '7', 'Bearer demo-portal-token', {
          items: [{ sku: 'SKU-PROMO-01', quantity: 5 }],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      // 2. SKU not in applicable_product_ids -> 400
      salesService.getPromotionWithProducts.mockResolvedValueOnce({
        promotion: activePromo,
        products: promoProducts,
      });
      await expect(
        controller.orderFromPromotion('khach-hang-demo-1', '7', 'Bearer demo-portal-token', {
          items: [{ sku: 'SKU-NOT-IN-PROMO', quantity: 10 }],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      // 3. Below min_quantity -> 400
      salesService.getPromotionWithProducts.mockResolvedValueOnce({
        promotion: activePromo,
        products: promoProducts,
      });
      await expect(
        controller.orderFromPromotion('khach-hang-demo-1', '7', 'Bearer demo-portal-token', {
          items: [{ sku: 'SKU-PROMO-01', quantity: 4 }],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      // 4. Below min_order_value (even with inflated client unit_price) -> 400
      salesService.getPromotionWithProducts.mockResolvedValueOnce({
        promotion: { ...activePromo, min_quantity: 1, min_order_value: 1000000 },
        products: promoProducts,
      });
      await expect(
        controller.orderFromPromotion('khach-hang-demo-1', '7', 'Bearer demo-portal-token', {
          items: [{ sku: 'SKU-PROMO-01', quantity: 5, unit_price: 9999999 } as any],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      // 5. Negative/zero quantity -> 400
      await expect(
        controller.orderFromPromotion('khach-hang-demo-1', '7', 'Bearer demo-portal-token', {
          items: [{ sku: 'SKU-PROMO-01', quantity: -2 }],
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      expect(salesService.createOrderFromPromotion).not.toHaveBeenCalled();
    });

    describe('VN business date boundary at 2027-01-04T18:30:00Z (= 2027-01-05 01:30 VN)', () => {
      beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2027-01-04T18:30:00Z'));
      });
      afterEach(() => jest.useRealTimers());

      it('accepts promotion starting 2027-01-05 on portal order', async () => {
        const salesService = {
          getPromotionWithProducts: jest.fn().mockResolvedValue({
            promotion: {
              ...activePromo,
              start_date: '2027-01-05',
              end_date: '2027-01-31',
            },
            products: promoProducts,
          }),
          createOrderFromPromotion: jest.fn(async (_id, dto) => ({
            id: 201,
            order_code: 'BG-PROMO-VN-01',
            ...dto,
          })),
        };
        const { controller } = makePortalController({ salesService });

        const res = await controller.orderFromPromotion(
          'khach-hang-demo-1',
          '7',
          'Bearer demo-portal-token',
          { items: [{ sku: 'SKU-PROMO-01', quantity: 5 }] },
        );

        expect(res.success).toBe(true);
        expect(salesService.createOrderFromPromotion).toHaveBeenCalledTimes(1);
      });

      it('rejects promotion ending 2027-01-04 on portal order', async () => {
        const salesService = {
          getPromotionWithProducts: jest.fn().mockResolvedValue({
            promotion: {
              ...activePromo,
              start_date: '2027-01-01',
              end_date: '2027-01-04',
            },
            products: promoProducts,
          }),
          createOrderFromPromotion: jest.fn(),
        };
        const { controller } = makePortalController({ salesService });

        await expect(
          controller.orderFromPromotion(
            'khach-hang-demo-1',
            '7',
            'Bearer demo-portal-token',
            { items: [{ sku: 'SKU-PROMO-01', quantity: 5 }] },
          ),
        ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

        expect(salesService.createOrderFromPromotion).not.toHaveBeenCalled();
      });
    });
  });

  describe('PortalController.createCustomOrder', () => {
    it('ignores client total_price/unit_price and creates quotation with unit_price 0, blocking non-positive quantity', async () => {
      const { controller, salesService } = makePortalController();

      const res = await controller.createCustomOrder('khach-hang-demo-1', 'Bearer demo-portal-token', {
        category: 'Hộp cứng',
        subcategory: 'Hộp nam châm',
        quantity: 100,
        total_price: 50,
        selections: [{ step_label: 'Chất liệu', option_name: 'Giấy mỹ thuật', modifier: -9999 } as any],
        notes: 'In logo 1 màu',
      } as any);

      expect(res.success).toBe(true);
      expect(salesService.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          customer_id: 1,
          items: [{ sku: 'CUSTOM-B2B', quantity: 100, unit_price: 0 }],
          is_quotation: true,
          vat_rate: 0,
          shipping_fee: 0,
          discount_rate: 0,
          discount_amount: 0,
          order_source: 'B2B_PORTAL_CUSTOM',
        }),
        undefined, undefined,
      );

      await expect(
        controller.createCustomOrder('khach-hang-demo-1', 'Bearer demo-portal-token', {
          category: 'Hộp cứng',
          subcategory: 'Hộp nam châm',
          quantity: 0,
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });
  });

  describe('SalesService atomic promotion usage & bounds', () => {
    function makeSalesService(
      executeResult: { affected: number },
      product: Record<string, unknown> = { id: 101, sku: 'SKU-PROMO-01', base_price: 120000, is_active: true },
    ) {
      const qb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue(executeResult),
      };
      const promoRepo = {
        findOne: jest.fn(),
        createQueryBuilder: jest.fn(() => qb),
      };
      const orderQb = {
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      };
      const orderRepo = {
        update: jest.fn(async () => ({ affected: 1 })),
        create: jest.fn((o) => ({ id: 55, ...o })),
        save: jest.fn(async (o) => ({ id: 55, ...o })),
        createQueryBuilder: jest.fn(() => orderQb),
        manager: { create: jest.fn((_e, data) => data) },
      };
      const customerRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01' }),
      };
      const manager = {
        getRepository: jest.fn((entity: any) => {
          if (entity === Promotion) return promoRepo;
          if (entity === SalesOrder) return orderRepo;
          if (entity === Customer) return customerRepo;
          return {};
        }),
        create: jest.fn((_e, data) => data),
        createQueryBuilder: jest.fn(() => ({
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 1 }),
        })),
      };
      const dataSource = {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      };
      const checklistRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
      };
      const checklistItemRepo = {
        find: jest.fn().mockResolvedValue([]),
        create: jest.fn((x) => x),
        save: jest.fn(async (x) => x),
      };
      const inventoryService = {
        getProductStocks: jest.fn(async (ids: number[]) =>
          ids.map((id) => ({ item_type: 'PRODUCT', item_id: id, warehouse_code: 'KHO_TP', quantity: 100 })),
        ),
      };
      const service = new SalesService(
        orderRepo as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        checklistRepo as any,
        checklistItemRepo as any,
        { logAction: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        customerRepo as any,
        { findOneBySku: jest.fn().mockResolvedValue(product) } as any,
        inventoryService as any,
        {} as any,
        { create: jest.fn() } as any,
        {} as any,
        promoRepo as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        undefined,
        dataSource as any,
      );

      return { service, promoRepo, qb, orderRepo, dataSource };
    }

    it('rejects atomic increment when affected === 0 (400) without saving order', async () => {
      const { service, qb, orderRepo, dataSource } = makeSalesService({ affected: 0 });

      await expect(
        service.createOrderFromPromotion(7, {
          customer_id: 1,
          items: [{ sku: 'SKU-PROMO-01', quantity: 2, unit_price: 120000 }],
          is_quotation: true,
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(qb.andWhere).toHaveBeenCalledWith('(max_uses IS NULL OR used_count < max_uses)');
      expect(orderRepo.save).not.toHaveBeenCalled();
    });

    it('atomically increments used_count and creates quotation in the same transaction when affected === 1', async () => {
      const { service, qb, orderRepo, dataSource } = makeSalesService({ affected: 1 });

      const saved = await service.createOrderFromPromotion(7, {
        customer_id: 1,
        items: [{ sku: 'SKU-PROMO-01', quantity: 2, unit_price: 1 }],
        order_source: 'B2B_PORTAL_PROMO',
        is_quotation: true,
        discount_rate: 10,
      });

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(qb.set).toHaveBeenCalled();
      expect(orderRepo.save).toHaveBeenCalledTimes(1);
      expect(saved.status).toBe(SalesOrderStatus.QUOTATION);
      expect(saved.order_source).toBe('B2B_PORTAL_PROMO');
      expect(saved.total_amount).toBe(216000);
      expect(saved.contract_variables).toMatchObject({ promotion_id: 7 });
      expect(orderRepo.update).toHaveBeenCalledWith({ id: saved.id }, { contract_variables: expect.objectContaining({ promotion_id: 7 }) });
    });

    it.each(['WEBSITE', 'B2B_PORTAL'])('uses the current catalog price for %s and retains the source', async order_source => {
      const { service } = makeSalesService({ affected: 1 });
      const is_quotation = order_source === 'B2B_PORTAL';
      const saved = await service.createOrder({
        customer_id: 1,
        order_source,
        is_quotation,
        items: [
          { sku: 'SKU-PROMO-01', quantity: 2, unit_price: 1 },
          { sku: 'SKU-PROMO-01', quantity: 1, price: 2 },
        ],
      });

      expect(saved.order_source).toBe(order_source);
      expect(saved.status).toBe(is_quotation ? SalesOrderStatus.QUOTATION : SalesOrderStatus.SO_PENDING);
      expect(saved.items.map(item => item.unit_price)).toEqual([120000, 120000]);
      expect(saved.total_amount).toBe(360000);
    });

    it.each([
      [{ website_sale_price: 99000, website_price: 110000 }, 99000],
      [{ website_sale_price: 0, website_price: 110000 }, 110000],
      [{ website_sale_price: 0, website_price: 0 }, 120000],
    ])('prices WEBSITE orders like the storefront (%o → %d)', async (webPrices, expected) => {
      const { service } = makeSalesService({ affected: 1 }, {
        id: 101, sku: 'SKU-PROMO-01', base_price: 120000, is_active: true, ...webPrices,
      });
      const saved = await service.createOrder({
        customer_id: 1,
        order_source: 'WEBSITE',
        items: [{ sku: 'SKU-PROMO-01', quantity: 1, unit_price: 1 }],
      });
      expect(saved.items[0].unit_price).toBe(expected);
    });

    it('getPromotionWithProducts throws 400 when promotion reached max_uses', async () => {
      const { service, promoRepo } = makeSalesService({ affected: 0 });
      promoRepo.findOne.mockResolvedValue({
        id: 7,
        is_active: true,
        start_date: '2020-01-01',
        end_date: '2099-12-31',
        applicable_customer_ids: [],
        applicable_product_ids: [101],
        max_uses: 3,
        used_count: 3,
      });

      await expect(service.getPromotionWithProducts(7, 1)).rejects.toThrow(BadRequestException);
    });

    describe('getPromotionWithProducts VN date boundary at 2027-01-04T18:30:00Z (= 2027-01-05 01:30 VN)', () => {
      beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date('2027-01-04T18:30:00Z'));
      });
      afterEach(() => jest.useRealTimers());

      it('accepts promotion starting 2027-01-05', async () => {
        const { service, promoRepo } = makeSalesService({ affected: 1 });
        promoRepo.findOne.mockResolvedValue({
          id: 7,
          name: 'KM 05/01',
          is_active: true,
          start_date: '2027-01-05',
          end_date: '2027-01-31',
          applicable_customer_ids: [],
          applicable_product_ids: [],
          max_uses: null,
          used_count: 0,
        });

        const res = await service.getPromotionWithProducts(7, 1);
        expect(res.promotion.id).toBe(7);
      });

      it('rejects promotion ending 2027-01-04 as expired', async () => {
        const { service, promoRepo } = makeSalesService({ affected: 1 });
        promoRepo.findOne.mockResolvedValue({
          id: 8,
          name: 'KM hết hạn 04/01',
          is_active: true,
          start_date: '2027-01-01',
          end_date: '2027-01-04',
          applicable_customer_ids: [],
          applicable_product_ids: [],
          max_uses: null,
          used_count: 0,
        });

        await expect(service.getPromotionWithProducts(8, 1)).rejects.toThrow(NotFoundException);
      });
    });

    it('blocks negative numbers in calculateOrderTotals', () => {
      expect(() =>
        calculateOrderTotals({
          items: [{ quantity: 1, unit_price: -100 }],
        }),
      ).toThrow(BadRequestException);
      expect(() =>
        calculateOrderTotals({
          items: [{ quantity: -1, unit_price: 100 }],
        }),
      ).toThrow(BadRequestException);
      expect(() =>
        calculateOrderTotals({
          items: [{ quantity: 1, unit_price: 100 }],
          shipping_fee: -1,
        }),
      ).toThrow(BadRequestException);
      expect(() =>
        calculateOrderTotals({
          items: [{ quantity: 1, unit_price: 100 }],
          vat_rate: -5,
        }),
      ).toThrow(BadRequestException);
    });
  });
});
