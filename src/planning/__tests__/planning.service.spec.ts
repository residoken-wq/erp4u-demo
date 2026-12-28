import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { PlanningController } from '../planning.controller';
import { PlanningService } from '../planning.service';
import { PfoStatus } from '../pfo.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { BookingStatus } from '../../sales/sales-order-item.entity';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { WorkOrderStatus } from '../../production/work-order.entity';

describe('PlanningService unit tests (TEST-COV15)', () => {
  function createHarness() {
    const planQb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const planRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      findOneBy: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      remove: jest.fn().mockResolvedValue({}),
      createQueryBuilder: jest.fn(() => planQb),
      manager: {
        query: jest.fn().mockResolvedValue([]),
        getRepository: jest.fn(),
      },
    };
    const historyRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    };
    const orderRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn(async (d) => d),
    };
    const orderItemQb: any = {
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
    };
    const orderItemRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(() => orderItemQb),
      manager: { transaction: jest.fn() },
    };
    const poRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    };
    const poItemRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    };
    const woRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    };
    const productRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (d) => d),
    };
    const productsService: any = {
      getComboComponents: jest.fn().mockResolvedValue([]),
      findOneBySku: jest.fn().mockResolvedValue(null),
      getRoutings: jest.fn().mockResolvedValue([]),
      productRepo,
    };
    const materialsService: any = {
      materialRepo: {
        find: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      },
    };
    const inventoryService: any = {
      getAllStocks: jest.fn().mockResolvedValue([]),
    };
    const ganttService: any = {
      getGanttData: jest.fn().mockResolvedValue([{ id: 1 }]),
      saveGanttConfig: jest.fn().mockResolvedValue({ saved: true }),
    };

    const service = new PlanningService(
      planRepo,
      historyRepo,
      orderRepo,
      orderItemRepo,
      poRepo,
      poItemRepo,
      woRepo,
      productsService,
      materialsService,
      inventoryService,
      ganttService,
    );

    return {
      service,
      planRepo,
      planQb,
      historyRepo,
      orderRepo,
      orderItemRepo,
      orderItemQb,
      poRepo,
      woRepo,
      productRepo,
      productsService,
      materialsService,
      inventoryService,
      ganttService,
    };
  }

  it('getSuggestion enriches standard and combo orders while excluding KHO_MAU', async () => {
    const { service, orderRepo, inventoryService, productsService } = createHarness();
    inventoryService.getAllStocks.mockResolvedValueOnce([
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 5 },
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_PHU', quantity: 5 },
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 100 },
      { item_type: 'PRODUCT', item_id: 20, warehouse_code: 'KHO_TP', quantity: 10 },
    ]);
    productsService.getComboComponents.mockResolvedValueOnce([
      { quantity: 2, child_product: { id: 10, approved_booking_stock: 2 } }, // avail=8 -> possible=4
    ]);
    orderRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        customer: { name: 'Khách hàng Test 01' },
        deliveries: [{ status: 'PENDING_EXPORT' }],
        items: [
          { quantity: 3, product: { id: 20, sku: 'STD', product_type: 'SINGLE', approved_booking_stock: 1 } },
          { quantity: 2, product: { id: 30, sku: 'CMB', product_type: 'COMBO', approved_booking_stock: 0 } },
        ],
      },
      {
        id: 2,
        customer_name: 'Khách hàng Test 02',
        deliveries: [],
        items: [{ quantity: 50, product: { id: 20, sku: 'STD', product_type: 'SINGLE', approved_booking_stock: 0 } }],
      },
    ]);

    const res = await service.getSuggestion();
    expect(res).toHaveLength(2);
    expect(res[0]).toMatchObject({
      customer_name: 'Khách hàng Test 01',
      can_fulfill_stock: true,
      has_pending_export: true,
    });
    expect(res[0].items[1]).toMatchObject({ available_stock_tp: 2, total_stock: 5, available_stock: 4 });
    expect(res[1].can_fulfill_stock).toBe(false);
  });

  it('createPlan validates empty orders, saves plan and updates orders to PLANNED', async () => {
    const { service, orderRepo, planRepo } = createHarness();
    orderRepo.find.mockResolvedValueOnce([]);
    await expect(service.createPlan({ orderCodes: ['SO-NONE'] })).rejects.toThrow(BadRequestException);

    orderRepo.find.mockResolvedValueOnce([{ id: 5 }]);
    const saved = await service.createPlan({ code: 'PFO-01', name: 'Plan 01', orderCodes: ['SO-01'] });
    expect(saved.status).toBe(PfoStatus.DRAFT);
    expect(planRepo.save).toHaveBeenCalled();
    expect(orderRepo.update).toHaveBeenCalled();
  });

  it('findOne, findAll, deletePlan, obsolete methods and gantt delegation work as expected', async () => {
    const { service, planRepo, poRepo, orderRepo, ganttService } = createHarness();
    await service.findOne(1);
    expect(planRepo.findOne).toHaveBeenCalled();

    await expect(service.calculateMaterialNeeds(1)).rejects.toThrow('Obsolete method');
    await expect(service.syncPoPrices(1)).rejects.toThrow('Obsolete method');

    expect(await service.getGanttData()).toEqual([{ id: 1 }]);
    expect(await service.saveGanttConfig(1, { zoom: 1 })).toEqual({ saved: true });
    expect(ganttService.saveGanttConfig).toHaveBeenCalledWith(1, { zoom: 1 });

    planRepo.find.mockResolvedValueOnce([
      { id: 1, vendor_name: null, milestones: [{ vendor_name: 'NCC A' }, { vendor_name: 'NCC A' }, { vendor_name: 'NCC B' }] },
      { id: 2, vendor_name: 'NCC C', milestones: [] },
    ]);
    const all = await service.findAll();
    expect(all[0].vendor_name).toBe('NCC A, NCC B');
    expect(all[1].vendor_name).toBe('NCC C');

    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.deletePlan(999)).rejects.toThrow(NotFoundException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1 });
    poRepo.count.mockResolvedValueOnce(2);
    await expect(service.deletePlan(1)).rejects.toThrow(BadRequestException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1, sales_order: { id: 10 } });
    poRepo.count.mockResolvedValueOnce(0);
    await expect(service.deletePlan(1)).resolves.toEqual({ message: 'Đã xóa kế hoạch sản xuất' });
    expect(orderRepo.update).toHaveBeenCalled();
    expect(planRepo.remove).toHaveBeenCalled();
  });

  it('saveAnalysis, updateMaterialReservedStock, requestAdditionalMaterial and invalidateAnalysisCache', async () => {
    const { service, planRepo, historyRepo, materialsService } = createHarness();
    planRepo.findOneBy.mockResolvedValueOnce(null);
    await expect(service.saveAnalysis(99, [], [], [])).rejects.toThrow(NotFoundException);

    planRepo.findOneBy.mockResolvedValueOnce({ id: 1, gantt_config: { k: 1 } });
    historyRepo.findOne.mockResolvedValueOnce({ version: 2 });
    planRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        mrp_data: [
          { material_id: 5, gross_requirement: 100, net_requirement: 40, available_stock: 50, use_stock: true },
          { material_id: 6, gross_requirement: 100, net_requirement: 40, available_stock: 50, use_stock: false },
        ],
      },
    ]);

    const res = await service.saveAnalysis(1, [{ material_id: 5 }, { material_id: 6 }], [], null);
    expect(res.version).toBe(3);
    expect(materialsService.materialRepo.update).toHaveBeenCalledWith(5, { reserved_stock: 50 });
    expect(materialsService.materialRepo.update).toHaveBeenCalledWith(6, { reserved_stock: 0 });

    await service.updateMaterialReservedStock([]);

    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.requestAdditionalMaterial(99, { material_id: 1, requested_qty: 5 })).rejects.toThrow(NotFoundException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1, mrp_data: '[{"material_id":5,"net_requirement":10,"gross_requirement":20}]' });
    await expect(service.requestAdditionalMaterial(1, { material_id: 999, requested_qty: 5 })).rejects.toThrow(BadRequestException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1, mrp_data: '[{"material_id":5,"net_requirement":10,"gross_requirement":20,"note":"old"}]' });
    const addRes = await service.requestAdditionalMaterial(1, { material_id: 5, requested_qty: 5, note: 'urgent' });
    expect(addRes.mrp_data[0]).toMatchObject({ net_requirement: 15, gross_requirement: 25 });
    expect(addRes.mrp_data[0].note).toContain('Bổ sung: 5 - urgent');

    await service.invalidateAnalysisCache(1);
    expect(planRepo.update).toHaveBeenCalledWith(1, { mrp_data: null, outsourcing_data: null, logistics_data: null });
  });

  it('updatePfoQuantity and updatePfoCustomQuantities handle 404 and save updates', async () => {
    const { service, planRepo } = createHarness();
    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.updatePfoQuantity(99, 10)).rejects.toThrow(NotFoundException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1, quantity: 5 });
    const qRes = await service.updatePfoQuantity(1, 25);
    expect(qRes.pfo.quantity).toBe(25);

    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.updatePfoCustomQuantities(99, { a: 1 })).rejects.toThrow(NotFoundException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1, custom_quantities: { a: 1 } });
    const cRes = await service.updatePfoCustomQuantities(1, { b: 2 });
    expect(cRes.pfo.custom_quantities).toEqual({ a: 1, b: 2 });
  });

  it('getBookingItemsWithStock throws 404 when missing and computes stock for standard & combo items', async () => {
    const { service, planRepo, inventoryService } = createHarness();
    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.getBookingItemsWithStock(99)).rejects.toThrow(NotFoundException);

    inventoryService.getAllStocks.mockResolvedValueOnce([
      { item_type: 'PRODUCT', item_id: 1, warehouse_code: 'KHO_TP', quantity: 10 },
      { item_type: 'PRODUCT', item_id: 1, warehouse_code: 'KHO_MAU', quantity: 99 },
    ]);
    planRepo.findOne.mockResolvedValueOnce({
      id: 1,
      code: 'PFO-01',
      sales_order: {
        order_code: 'SO-01',
        customer: { name: 'Khách hàng Test 01' },
        items: [
          { id: 10, sku: 'SP-1', quantity: 2, booked_quantity: 2, product: { id: 1, sku: 'SP-1', name: 'SP 1', product_type: 'STANDARD', approved_booking_stock: 3, booking_stock: 4 } },
          { id: 11, sku: 'CMB-1', quantity: 1, booked_quantity: 1, product: { id: 2, sku: 'CMB-1', name: 'CMB 1', product_type: 'COMBO', components: [{ quantity: 2, child_product: { id: 1, sku: 'SP-1', name: 'SP 1', approved_booking_stock: 2, booking_stock: 4 } }] } },
        ],
      },
    });

    const res = await service.getBookingItemsWithStock(1);
    expect(res.items[0]).toMatchObject({ real_stock: 10, available_stock: 7 });
    expect(res.items[1]).toMatchObject({ real_stock: 5, available_stock: 4, booking_stock: 2 });
  });

  it('getBookingStats, syncBookingStock, getAllBookings and getBookingsBySku aggregate bookings accurately', async () => {
    const { service, orderItemQb, productsService, productRepo, orderItemRepo, inventoryService, planRepo } = createHarness();

    orderItemQb.getRawMany.mockResolvedValueOnce([
      { sku: 'SP-1', status: BookingStatus.TEMPORARY, total_quantity: '4' },
      { sku: 'CMB-1', status: BookingStatus.CONFIRMED, total_quantity: '2' },
      { sku: null, status: BookingStatus.TEMPORARY, total_quantity: '1' },
    ]);
    productsService.findOneBySku
      .mockResolvedValueOnce({ sku: 'SP-1', product_type: 'STANDARD' })
      .mockResolvedValueOnce({ sku: 'CMB-1', product_type: 'COMBO' });
    productsService.getComboComponents.mockResolvedValueOnce([
      { quantity: 3, child_product: { sku: 'SP-1' } },
    ]);

    const decStats = await service.getBookingStats('12', '2026');
    expect(orderItemQb.andWhere).toHaveBeenCalledWith(
      '(order.status IS NULL OR order.status != :cancelledStatus)',
      { cancelledStatus: SalesOrderStatus.CANCELLED },
    );
    expect(orderItemQb.andWhere).toHaveBeenCalledWith('order.delivery_date < :nextMonthDate', { nextMonthDate: '2027-01-01' });
    expect(decStats['SP-1']).toEqual({ booking_stock: 10, approved_booking_stock: 6 });

    orderItemQb.getRawMany.mockResolvedValueOnce([]);
    await service.getBookingStats(undefined, '2026');
    expect(orderItemQb.andWhere).toHaveBeenCalledWith('order.delivery_date < :nextYearDate', { nextYearDate: '2027-01-01' });

    // syncBookingStock preserves invariant: booking_stock = TEMPORARY + CONFIRMED, approved_booking_stock = CONFIRMED
    orderItemQb.getRawMany.mockResolvedValueOnce([
      { sku: 'SP-1', status: BookingStatus.TEMPORARY, total_quantity: '5' },
      { sku: 'SP-1', status: BookingStatus.CONFIRMED, total_quantity: '6' },
    ]);
    productsService.findOneBySku
      .mockResolvedValueOnce({ sku: 'SP-1', product_type: 'STANDARD' })
      .mockResolvedValueOnce({ sku: 'SP-1', product_type: 'STANDARD' });
    const sp1 = { id: 1, sku: 'SP-1', booking_stock: 5, approved_booking_stock: 6 };
    const sp2 = { id: 2, sku: 'SP-2', booking_stock: 0, approved_booking_stock: 0 };
    productRepo.find.mockResolvedValueOnce([sp1, sp2]);
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    planRepo.manager.query.mockRejectedValueOnce(new Error('raw query skip'));
    const syncRes = await service.syncBookingStock();
    expect(syncRes.updated).toBe(1);
    expect(sp1.booking_stock).toBe(11);
    expect(sp1.approved_booking_stock).toBe(6);
    expect(productRepo.save).toHaveBeenCalledWith(expect.objectContaining({ sku: 'SP-1', booking_stock: 11, approved_booking_stock: 6 }));
    errSpy.mockRestore();

    // getAllBookings & getBookingsBySku
    orderItemRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        sku: 'CMB-1',
        quantity: 2,
        booked_quantity: 2,
        booking_status: BookingStatus.CONFIRMED,
        order: { id: 10, order_code: 'SO-10', customer_name: 'Khách hàng Test 01' },
        product: { id: 2, sku: 'CMB-1', name: 'Combo', product_type: 'COMBO' },
      },
    ]);
    inventoryService.getAllStocks.mockResolvedValueOnce([
      { item_type: 'PRODUCT', item_id: 5, warehouse_code: 'KHO_TP', quantity: 12 },
    ]);
    productsService.getComboComponents.mockResolvedValueOnce([
      { quantity: 3, child_product: { id: 5, sku: 'CHILD-1', name: 'Child', approved_booking_stock: 2, booking_stock: 4 } },
    ]);

    const bySku = await service.getBookingsBySku('CHILD-1');
    expect(bySku).toHaveLength(1);
    expect(bySku[0]).toMatchObject({ sku: 'CHILD-1', booked_quantity: 6, quantity: 6 });
  });

  it('getSummaryDashboard filters by date/customer and aggregates MRP and outsourcing', async () => {
    const { service, planQb, materialsService } = createHarness();
    planQb.getMany.mockResolvedValueOnce([
      {
        code: 'PFO-1',
        sales_order: { customer: { name: 'Khách hàng Test 01' } },
        mrp_data: [
          {
            material_id: 10,
            material_code: 'NL-1',
            material_name: 'Vai',
            unit: 'm',
            supplier_name: 'NCC 1',
            reference_price: 1000,
            wastage_percent: 5,
            gross_requirement: 100,
            gross_raw: 95,
            supplier_stock: 10,
            details: [{ product_name: 'SP A', qty_needed: 10, gross_req: 12 }],
          },
        ],
        outsourcing_data: [{ product_sku: 'SP-A', step_name: 'May', supplier_name: 'NCC 2', unit_price: 500, quantity: 10, total_cost: 5000 }],
      },
      {
        code: 'PFO-2',
        sales_order: { customer_name: 'Khách hàng Test 02' },
        mrp_data: [
          {
            material_id: 10,
            wastage_percent: 8,
            gross_requirement: 50,
            gross_raw: 46,
            supplier_stock: 20,
            details: [{ product_name: 'SP A', qty_needed: 5, gross_req: 6 }],
          },
        ],
        outsourcing_data: [{ product_sku: 'SP-A', step_name: 'May', supplier_name: 'NCC 2', unit_price: 500, quantity: 5, total_cost: 2500 }],
      },
    ]);
    materialsService.materialRepo.find.mockResolvedValueOnce([{ id: 10, quantity_in_stock: 30 }]);

    const summary = await service.getSummaryDashboard({
      from_date: '2026-01-01',
      to_date: '2026-12-31',
      customers: 'Khách hàng Test 01, Khách hàng Test 02',
    });

    expect(summary.customer_list).toEqual(['Khách hàng Test 01', 'Khách hàng Test 02']);
    expect(summary.plan_codes).toEqual(['PFO-1', 'PFO-2']);
    expect(summary.mrp_summary[0]).toMatchObject({
      material_id: 10,
      gross_requirement: 150,
      supplier_stock: 20,
      available_stock: 30,
      net_requirement: 100, // 150 - (30 + 20)
      wastage_percent: 8,
    });
    expect(summary.mrp_summary[0].details[0]).toMatchObject({ product_name: 'SP A', qty_needed: 15, gross_req: 18 });
    expect(summary.outsourcing_summary[0]).toMatchObject({ quantity: 15, total_cost: 7500 });
  });

  it('getHistory, getProductionStatus, initProduction and syncBodFollowUp cover workflow lifecycle', async () => {
    const { service, historyRepo, woRepo, poRepo, planRepo, productsService, orderRepo } = createHarness();

    await service.getHistory(1);
    expect(historyRepo.find).toHaveBeenCalledWith({ where: { pfo_id: 1 }, order: { version: 'DESC' } });

    woRepo.find.mockResolvedValueOnce([{ id: 1, status: WorkOrderStatus.IN_PROGRESS }]);
    poRepo.find.mockResolvedValueOnce([{ id: 2, type: POType.MATERIAL, status: POStatus.DELIVERED }]);
    planRepo.findOne.mockResolvedValueOnce({ id: 1, sales_order: { id: 10 } });
    const status = await service.getProductionStatus(1);
    expect(status.salesOrders).toHaveLength(1);

    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.initProduction(99)).rejects.toThrow(NotFoundException);

    planRepo.findOne.mockResolvedValueOnce({ id: 1 });
    woRepo.find.mockResolvedValueOnce([{ id: 5 }]);
    expect(await service.initProduction(1)).toEqual({ message: 'Đã khởi tạo Lệnh sản xuất rồi' });

    planRepo.findOne.mockResolvedValueOnce({
      id: 1,
      code: 'PFO-01',
      sales_order: {
        items: [
          { quantity: 10, product: { id: 1, sku: 'SP-1' } },
          { quantity: 5, product: { id: 2, sku: 'SP-2' } },
        ],
      },
    });
    woRepo.find.mockResolvedValueOnce([]);
    productsService.getRoutings
      .mockResolvedValueOnce([{ step_name: 'Cat', supplier: { name: 'NCC A' }, supplier_id: 3 }])
      .mockResolvedValueOnce([]);
    const initRes = await service.initProduction(1);
    expect(initRes).toEqual({ message: 'Đã khởi tạo 2 Lệnh sản xuất', planId: 1 });
    expect(woRepo.save).toHaveBeenCalledTimes(2);

    planRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.syncBodFollowUp(99)).rejects.toThrow(NotFoundException);

    const so = { id: 10, bod_follow_up: { npl_checkboxes: ['other'], npl_note: 'Init.' } };
    planRepo.findOne
      .mockResolvedValueOnce({ id: 1, sales_order: so })
      .mockResolvedValueOnce({ id: 1, sales_order: so });
    woRepo.find.mockResolvedValueOnce([{ status: WorkOrderStatus.COMPLETED }]);
    poRepo.find.mockResolvedValueOnce([{ type: POType.MATERIAL, status: POStatus.DELIVERED }]);
    const bodRes = await service.syncBodFollowUp(1);
    expect(bodRes).toEqual({ message: 'Đồng bộ BOD FollowUp thành công', planId: 1 });
    expect(orderRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        bod_follow_up: expect.objectContaining({
          npl_checkboxes: expect.arrayContaining(['other', 'fabric', 'quilt']),
          prod_checkboxes: expect.arrayContaining(['fabric', 'process']),
        }),
      }),
    );
  });

  it('findAll keeps legacy relations without params and drops milestones/material_requirements in lite mode', async () => {
    const { service, planRepo } = createHarness();

    planRepo.find.mockResolvedValueOnce([
      { id: 2, vendor_name: null, milestones: [{ vendor_name: 'NCC A' }, { vendor_name: 'NCC A' }] },
    ]);
    const full = await service.findAll();
    expect(planRepo.find).toHaveBeenLastCalledWith({
      order: { id: 'DESC' },
      relations: ['sales_order', 'sales_order.customer', 'milestones', 'material_requirements'],
    });
    expect(full[0].vendor_name).toBe('NCC A');

    const liteRows = [{ id: 2, code: 'PFO-02', vendor_name: null, sales_order: { customer: { name: 'Khách Demo' } } }];
    planRepo.find.mockResolvedValueOnce(liteRows);
    const lite = await service.findAll({ lite: true });
    expect(planRepo.find).toHaveBeenLastCalledWith({
      order: { id: 'DESC' },
      relations: ['sales_order', 'sales_order.customer'],
    });
    const liteArgs = planRepo.find.mock.calls[1][0];
    expect(liteArgs.relations).not.toContain('milestones');
    expect(liteArgs.relations).not.toContain('material_requirements');
    expect(lite[0].vendor_name).toBeNull();
  });

  it('PlanningController.findAll routes lite=1 while preserving @Perm(PRODUCTION, view)', () => {
    const planningSvc = { findAll: jest.fn(async () => []) } as any;
    const controller = new PlanningController(planningSvc, {} as any, {} as any, {} as any, {} as any);

    controller.findAll();
    expect(planningSvc.findAll).toHaveBeenLastCalledWith(undefined);

    controller.findAll('1');
    expect(planningSvc.findAll).toHaveBeenLastCalledWith({ lite: true });

    controller.findAll('true');
    expect(planningSvc.findAll).toHaveBeenLastCalledWith({ lite: true });

    controller.findAll('0');
    expect(planningSvc.findAll).toHaveBeenLastCalledWith(undefined);

    const rbacMeta = Reflect.getMetadata(RBAC_KEY, PlanningController.prototype.findAll);
    expect(rbacMeta).toEqual({ tier: 'PERM', any: [{ module: 'PRODUCTION', action: 'view' }] });
  });
});
