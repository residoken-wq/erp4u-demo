import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlanningService } from '../planning.service';
import { PfoStatus } from '../pfo.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { BookingStatus } from '../../sales/sales-order-item.entity';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';

describe('PlanningService — confirmBookings & generatePos (TEST-COV3)', () => {
  function createHarness(overrides?: {
    plan?: any;
    order?: any;
    orderItems?: any[];
    deliveries?: any[];
    products?: any[];
    stocks?: any[];
    vatBasis?: string;
  }) {
    const plan =
      overrides && 'plan' in overrides
        ? overrides.plan
        : { id: 10, code: 'PFO-DEMO-10', status: PfoStatus.IN_PRODUCTION, sales_order_id: 100 };

    const order =
      overrides && 'order' in overrides
        ? overrides.order
        : { id: 100, order_code: 'SO-DEMO-100', status: SalesOrderStatus.PLANNED };

    const orderItems = overrides?.orderItems ?? [];
    const deliveries = overrides?.deliveries ?? [];
    const products = overrides?.products ?? [];
    const stocks = overrides?.stocks ?? [];

    const productUpdateQb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const txPlanRepo = {
      findOne: jest.fn(async () => plan),
    };
    const txOrderRepo = {
      findOneOrFail: jest.fn(async () => order),
    };
    const txOrderItemRepo = {
      find: jest.fn(async () => orderItems),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const txDeliveryRepo = {
      find: jest.fn(async () => deliveries),
    };
    const txProductRepo = {
      findOne: jest.fn(async ({ where }: any) => products.find((p) => p.id === where.id) ?? null),
      createQueryBuilder: jest.fn(() => productUpdateQb),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = typeof entity === 'string' ? entity : entity?.name;
        if (name === 'ProductionFulfillmentOrder') return txPlanRepo;
        if (name === 'SalesOrder') return txOrderRepo;
        if (name === 'SalesOrderItem') return txOrderItemRepo;
        if (name === 'SalesDelivery') return txDeliveryRepo;
        if (name === 'Product') return txProductRepo;
        throw new Error(`Unexpected repository requested: ${name}`);
      }),
    };

    const planRepo: any = {
      findOne: jest.fn(async () => plan),
      save: jest.fn(async (p) => p),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const orderItemRepo: any = {
      manager: {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      },
    };

    const poRepo: any = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (po) => ({ id: po.id ?? 501, ...po })),
    };

    const poItemRepo: any = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (items) => items),
    };

    const inventoryService: any = {
      getProductStocks: jest.fn(async () => stocks),
    };

    const service = new PlanningService(
      planRepo,
      {} as any,
      {} as any,
      orderItemRepo,
      poRepo,
      poItemRepo,
      {} as any,
      {} as any,
      {} as any,
      inventoryService,
      {} as any,
      undefined,
      { getValue: jest.fn().mockResolvedValue(overrides?.vatBasis ?? null) } as any,
    );

    return {
      service,
      planRepo,
      orderItemRepo,
      txOrderItemRepo,
      txProductRepo,
      productUpdateQb,
      poRepo,
      poItemRepo,
      inventoryService,
    };
  }

  describe('confirmBookings', () => {
    it('throws NotFoundException when PFO does not exist', async () => {
      const { service } = createHarness({ plan: null });
      await expect(service.confirmBookings(999)).rejects.toThrow(NotFoundException);
    });

    it('returns 0 confirmed when plan has no linked sales_order_id', async () => {
      const { service, planRepo } = createHarness({
        plan: { id: 10, status: PfoStatus.DRAFT, sales_order_id: null, sales_order: null },
      });

      const res = await service.confirmBookings(10);
      expect(res.message).toContain('0');
      expect(planRepo.update).not.toHaveBeenCalled();
    });

    it.each([SalesOrderStatus.CANCELLED, SalesOrderStatus.COMPLETED])(
      'rejects confirming bookings when SalesOrder is %s',
      async (status) => {
        const { service } = createHarness({
          order: { id: 100, order_code: 'SO-100', status },
        });

        await expect(service.confirmBookings(10)).rejects.toThrow(BadRequestException);
      },
    );

    it('returns 0 when no TEMPORARY booking items match itemIds filter', async () => {
      const { service, planRepo } = createHarness({
        orderItems: [
          { id: 1, quantity: 5, booking_status: BookingStatus.CONFIRMED, product: { id: 11 } },
          { id: 2, quantity: 5, booking_status: BookingStatus.TEMPORARY, product: { id: 12 } },
        ],
      });

      const res = await service.confirmBookings(10, [999]);
      expect(res.message).toContain('0');
      expect(planRepo.update).not.toHaveBeenCalled();
    });

    it('excludes KHO_MAU stock, clamps to available stock, and releases excess previous temporary booking', async () => {
      const prod = {
        id: 21,
        sku: 'SP-DEMO-21',
        product_type: 'STANDARD',
        booking_stock: 8,
        approved_booking_stock: 4,
      };
      const item = {
        id: 1,
        quantity: 10,
        booked_quantity: 8,
        booking_status: BookingStatus.TEMPORARY,
        product: prod,
      };
      // Real stock excl KHO_MAU = 10; approved_booking_stock = 4 -> available = 6.
      // previousBookedQty = 8, openQty = 10 -> requested = 8 -> actualBookedQty = 6 -> bookingDelta = -2.
      const { service, txOrderItemRepo, productUpdateQb, planRepo } = createHarness({
        orderItems: [item],
        products: [prod],
        stocks: [
          { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_TP', quantity: 10 },
          { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_MAU', quantity: 50 },
        ],
      });

      const res = await service.confirmBookings(10);

      expect(res.message).toContain('1');
      expect(txOrderItemRepo.update).toHaveBeenCalledWith(1, {
        booking_status: BookingStatus.CONFIRMED,
        booking_expires_at: null,
        booked_quantity: 6,
      });
      expect(productUpdateQb.where).toHaveBeenCalledWith('id = :id', {
        id: 21,
        approvedDelta: 6,
        bookingRelease: 2,
      });
      expect(planRepo.update).toHaveBeenCalledWith(10, {
        mrp_data: null,
        outsourcing_data: null,
        logistics_data: null,
      });
    });

    it('calculates COMBO availability via floor(childAvailable / componentQty) across components', async () => {
      const childA = { id: 31, sku: 'CON-A', booking_stock: 0, approved_booking_stock: 1 };
      const childB = { id: 32, sku: 'CON-B', booking_stock: 0, approved_booking_stock: 0 };
      const comboProduct = {
        id: 30,
        sku: 'COMBO-DEMO',
        product_type: 'COMBO',
        components: [
          { child_product: childA, quantity: 2 },
          { child_product: childB, quantity: 3 },
        ],
      };
      const item = {
        id: 2,
        quantity: 5,
        booked_quantity: 0,
        booking_status: BookingStatus.TEMPORARY,
        product: comboProduct,
      };
      // childA: stock 9 - approved 1 = 8 -> floor(8 / 2) = 4 combos
      // childB: stock 7 - approved 0 = 7 -> floor(7 / 3) = 2 combos -> bottleneck = 2 combos
      const { service, txOrderItemRepo, productUpdateQb } = createHarness({
        orderItems: [item],
        products: [childA, childB],
        stocks: [
          { item_type: 'PRODUCT', item_id: 31, warehouse_code: 'KHO_TP', quantity: 9 },
          { item_type: 'PRODUCT', item_id: 32, warehouse_code: 'KHO_TP', quantity: 7 },
        ],
      });

      await service.confirmBookings(10);

      expect(txOrderItemRepo.update).toHaveBeenCalledWith(2, {
        booking_status: BookingStatus.CONFIRMED,
        booking_expires_at: null,
        booked_quantity: 2,
      });
      expect(productUpdateQb.where).toHaveBeenCalledWith('id = :id', {
        id: 31,
        approvedDelta: 4,
        bookingDelta: 4,
      });
      expect(productUpdateQb.where).toHaveBeenCalledWith('id = :id', {
        id: 32,
        approvedDelta: 6,
        bookingDelta: 6,
      });
    });

    it('sets booked_quantity to 0 when COMBO has zero available stock or no components', async () => {
      const emptyCombo = {
        id: 40,
        sku: 'COMBO-EMPTY',
        product_type: 'COMBO',
        components: [],
      };
      const item = {
        id: 3,
        quantity: 4,
        booked_quantity: 0,
        booking_status: BookingStatus.TEMPORARY,
        product: emptyCombo,
      };
      const { service, txOrderItemRepo, productUpdateQb } = createHarness({
        orderItems: [item],
      });

      await service.confirmBookings(10);

      expect(txOrderItemRepo.update).toHaveBeenCalledWith(3, {
        booking_status: BookingStatus.CONFIRMED,
        booking_expires_at: null,
        booked_quantity: 0,
      });
      expect(productUpdateQb.execute).not.toHaveBeenCalled();
    });
  });

  describe('generatePos', () => {
    it('skips zero/negative quantities and leaves PFO untouched when no POs are created', async () => {
      const { service, poRepo, planRepo } = createHarness();

      const res = await service.generatePos(10, [
        { material_id: 1, material_name: 'Vải A', net_requirement: 0, supplier_name: 'NCC Demo 01', reference_price: 50000 },
        { material_id: 2, material_name: 'Vải B', quantity: -3, supplier_name: 'NCC Demo 01', reference_price: 50000 },
      ]);

      expect(res.pos).toEqual([]);
      expect(poRepo.save).not.toHaveBeenCalled();
      expect(planRepo.save).not.toHaveBeenCalled();
    });

    it('groups material items by supplier, sums subtotals, and advances PFO to MATERIAL_PREP', async () => {
      const plan = { id: 10, status: PfoStatus.DRAFT };
      const { service, poRepo, poItemRepo, planRepo } = createHarness({ plan, vatBasis: 'PRE_VAT' });

      const res = await service.generatePos(10, [
        {
          material_id: 101,
          material_name: 'Vải Cotton Demo',
          net_requirement: 12.5,
          reference_price: 100000,
          supplier_name: 'NCC Vải Demo',
          gross_raw: 12,
          wastage_percent: 5,
          gross_requirement: 12.6,
        },
        {
          material_id: 102,
          material_name: 'Chỉ May Demo',
          net_requirement: 4,
          reference_price: 25000,
          supplier_name: 'NCC Vải Demo',
        },
      ]);

      expect(res.pos).toHaveLength(1);
      expect(res.pos[0]).toMatch(/^PO-NPL-10-/);
      expect(poRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: POType.MATERIAL,
          status: POStatus.DRAFT,
          pfo_id: 10,
          vat_basis: 'PRE_VAT',
        }),
      );
      expect(poItemRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ subtotal: 1250000, material_id: 101 }),
      );
      expect(poItemRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ subtotal: 100000, material_id: 102 }),
      );
      expect(poRepo.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ total_amount: 1350000 }),
      );
      expect(plan.status).toBe(PfoStatus.MATERIAL_PREP);
      expect(planRepo.save).toHaveBeenCalledWith(plan);
    });

    it('creates OUTSOURCING PO and transitions PFO to WAITING_VENDOR when outsourcing items exist', async () => {
      const plan = { id: 15, status: PfoStatus.MATERIAL_PREP };
      const { service, poRepo, poItemRepo, planRepo } = createHarness({ plan });

      const res = await service.generatePos(15, [
        {
          product_id: 201,
          product_sku: 'SP-GC-01',
          step_name: 'May hoàn thiện',
          quantity: 50,
          unit_price: 35000,
        },
      ]);

      expect(res.pos).toHaveLength(1);
      expect(res.pos[0]).toMatch(/^PO-GC-15-/);
      expect(poRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'OUTSOURCING',
          note: 'Tự động từ Kế hoạch 15. NCC: Unknown',
        }),
      );
      expect(poItemRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'May hoàn thiện (SP-GC-01)',
          product_id: 201,
          material_id: null,
          subtotal: 1750000,
        }),
      );
      expect(plan.status).toBe(PfoStatus.WAITING_VENDOR);
      expect(planRepo.save).toHaveBeenCalledWith(plan);
    });
  });
});
