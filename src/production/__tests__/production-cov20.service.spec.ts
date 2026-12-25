jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);
jest.mock('../../inventory/inventory.service', () => ({
  InventoryService: class {},
}));
jest.mock('../../products/products.service', () => ({
  ProductsService: class {},
}));
jest.mock('../../inventory/warehouses.service', () => ({
  WarehousesService: class {},
}));

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProductionService } from '../production.service';
import { ProductionOrder } from '../entities/production-order.entity';
import { WorkOrder, WorkOrderStatus } from '../work-order.entity';
import { WorkOrderStep } from '../work-order-step.entity';
import { AssignmentStatus, OutsourcingAssignment } from '../entities/outsourcing-assignment.entity';
import { Product } from '../../products/product.entity';
import { ProductionFulfillmentOrder, PfoStatus } from '../../planning/pfo.entity';
import { PfoQcRecord } from '../../planning/pfo-qc-record.entity';
import { ProductionConsumption } from '../entities/production-consumption.entity';

function createHarness(overrides?: {
  orders?: any[];
  workOrders?: any[];
  steps?: any[];
  assignments?: any[];
  products?: any[];
  pfos?: any[];
  qcRecords?: any[];
  consumptions?: any[];
  routings?: any[];
  boms?: Record<string, any[]>;
  inventoryService?: Record<string, any>;
  warehousesService?: any;
}) {
  const orders = (overrides?.orders ?? []).map((o) => ({ ...o }));
  const workOrders = (overrides?.workOrders ?? []).map((w) => ({ ...w }));
  const steps = (overrides?.steps ?? []).map((s) => ({ ...s }));
  const assignments = (overrides?.assignments ?? []).map((a) => ({ ...a }));
  const products = (overrides?.products ?? []).map((p) => ({ ...p }));
  const pfos = (overrides?.pfos ?? []).map((p) => ({ ...p }));
  const qcRecords = (overrides?.qcRecords ?? []).map((q) => ({ ...q }));
  const consumptions = (overrides?.consumptions ?? []).map((c) => ({ ...c }));

  const prodRepo: any = {
    findOne: jest.fn(async ({ where }: any) => {
      if (where?.id !== undefined) return orders.find((o) => o.id === where.id) ?? null;
      if (where?.code !== undefined) return orders.find((o) => o.code === where.code) ?? null;
      if (where?.completion_idempotency_key) {
        return orders.find((o) => o.completion_idempotency_key === where.completion_idempotency_key) ?? null;
      }
      if (where?.completion_receipt_id !== undefined) {
        return orders.find((o) => o.completion_receipt_id === where.completion_receipt_id) ?? null;
      }
      return null;
    }),
    find: jest.fn(async ({ where }: any = {}) => {
      if (where?.pfo_id !== undefined) return orders.filter((o) => o.pfo_id === where.pfo_id);
      return orders.filter((o) => o.completion_receipt_id != null);
    }),
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (d: any) => {
      if (!d.id) {
        d.id = orders.length + 1;
        orders.push(d);
      } else {
        const idx = orders.findIndex((o) => o.id === d.id);
        if (idx >= 0) orders[idx] = d;
        else orders.push(d);
      }
      return d;
    }),
  };

  const woRepo: any = {
    findOne: jest.fn(async ({ where }: any) => {
      if (where?.code !== undefined) return workOrders.find((w) => w.code === where.code) ?? null;
      const wo = workOrders.find((w) => w.id === where?.id);
      if (!wo) return null;
      return { ...wo, steps: steps.filter((s) => s.work_order_id === wo.id) };
    }),
    find: jest.fn(async ({ where }: any = {}) => {
      const list = where?.pfo_id !== undefined
        ? workOrders.filter((w) => w.pfo_id === where.pfo_id)
        : where?.production_order_id !== undefined
          ? workOrders.filter((w) => w.production_order_id === where.production_order_id)
          : workOrders;
      return list.map((w) => ({ ...w, steps: steps.filter((s) => s.work_order_id === w.id) }));
    }),
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (d: any) => {
      if (!d.id) {
        d.id = workOrders.length + 1;
        workOrders.push(d);
      } else {
        const idx = workOrders.findIndex((w) => w.id === d.id);
        if (idx >= 0) workOrders[idx] = d;
      }
      return d;
    }),
  };

  const stepRepo: any = {
    findOne: jest.fn(async ({ where }: any) => steps.find((s) => s.id === where?.id) ?? null),
    delete: jest.fn(async (id: number) => {
      const idx = steps.findIndex((s) => s.id === id);
      if (idx >= 0) steps.splice(idx, 1);
      return { affected: idx >= 0 ? 1 : 0 };
    }),
  };

  const assignRepo: any = {
    manager: {
      transaction: async (fn: (manager: any) => Promise<unknown>) =>
        fn({ getRepository: () => assignRepo }),
    },
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (d: any) => {
      if (!d.id) {
        d.id = assignments.length + 1;
        assignments.push(d);
      } else {
        const idx = assignments.findIndex((a) => a.id === d.id);
        if (idx >= 0) assignments[idx] = d;
      }
      return d;
    }),
    find: jest.fn(async ({ where }: any = {}) =>
      assignments.filter((a) => {
        if (where?.pfo_id !== undefined && a.pfo_id !== where.pfo_id) return false;
        if (where?.supplier_id !== undefined && a.supplier_id !== where.supplier_id) return false;
        if (where?.step_id !== undefined && a.step_id !== where.step_id) return false;
        return true;
      }),
    ),
    findOne: jest.fn(async ({ where }: any) => assignments.find((a) => a.id === where?.id) ?? null),
    delete: jest.fn(async (id: number) => {
      const idx = assignments.findIndex((a) => a.id === id);
      if (idx >= 0) assignments.splice(idx, 1);
      return { affected: idx >= 0 ? 1 : 0 };
    }),
  };

  const productRepo: any = {
    findOne: jest.fn(async ({ where }: any) => products.find((p) => p.id === where?.id) ?? null),
  };

  const pfoRepo: any = {
    findOne: jest.fn(async ({ where }: any) => pfos.find((p) => p.id === where?.id) ?? null),
    save: jest.fn(async (d: any) => d),
  };

  const qcRepo: any = {
    find: jest.fn(async ({ where }: any = {}) => qcRecords.filter((q) => q.pfo_id === where?.pfo_id)),
    findOne: jest.fn(async ({ where }: any = {}) =>
      qcRecords.find((q) => q.pfo_id === where?.pfo_id && q.qc_stage === where?.qc_stage) ?? null,
    ),
  };

  const consumptionRepo: any = {
    find: jest.fn(async () => consumptions),
  };

  const inventoryService: any = {
    getProductionOrderDraftIssues: jest.fn().mockResolvedValue([]),
    findReceiptsAndImportsForProductionOrder: jest.fn().mockResolvedValue({
      draftReceipts: [],
      completedReceipts: [],
      existingStockImports: [],
    }),
    adjustStock: jest.fn().mockResolvedValue({ id: 501 }),
    createGoodsIssue: jest.fn().mockResolvedValue({ id: 701 }),
    confirmGoodsIssue: jest.fn().mockResolvedValue({ id: 701 }),
    hasOpenPurchaseOrdersForPfo: jest.fn().mockResolvedValue(false),
    ...(overrides?.inventoryService ?? {}),
  };

  const productsService: any = {
    getRoutings: jest.fn(async () => overrides?.routings ?? []),
    getProductBOM: jest.fn(async (sku: string) => overrides?.boms?.[sku] ?? []),
  };

  const manager: any = {
    getRepository: jest.fn((entity: any) => {
      if (entity === 'BOM') return { find: ({ where }) => productsService.getProductBOM(products.find(p => p.id === where.product_id)?.sku) };
      if (entity === ProductionOrder) return prodRepo;
      if (entity === WorkOrder) return woRepo;
      if (entity === WorkOrderStep) return stepRepo;
      if (entity === OutsourcingAssignment) return assignRepo;
      if (entity === Product) return productRepo;
      if (entity === ProductionFulfillmentOrder) return pfoRepo;
      if (entity === PfoQcRecord) return qcRepo;
      if (entity === ProductionConsumption) return consumptionRepo;
      return { find: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue(null) };
    }),
  };

  prodRepo.manager = {
    transaction: jest.fn(async (cb: any) => cb(manager)),
  };

  const service = new ProductionService(
    prodRepo,
    woRepo,
    stepRepo,
    assignRepo,
    inventoryService,
    productsService,
    consumptionRepo,
    undefined,
    overrides?.warehousesService,
  );

  return {
    service,
    prodRepo,
    woRepo,
    stepRepo,
    assignRepo,
    pfoRepo,
    inventoryService,
    productsService,
    orders,
    assignments,
  };
}

describe('ProductionService (cov20 rejection & boundary cases)', () => {
  it('createOrder validates invalid inputs, PFO relations, and WorkOrder code conflict', async () => {
    const h = createHarness({
      products: [{ id: 1, sku: 'SP-01', name: 'San pham Test 01' }],
      pfos: [
        { id: 10, code: 'PFO-10', status: PfoStatus.IN_PRODUCTION, sales_order: { order_code: 'SO-10' } },
      ],
      workOrders: [{ id: 1, code: 'WO-LSX-DUP' }],
      routings: [{ step_name: 'May', order_index: 1 }],
    });

    await expect(h.service.createOrder(null)).rejects.toThrow(BadRequestException);
    await expect(h.service.createOrder({ product_id: 1, quantity: 5, start_date: 'not-a-date' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(h.service.createOrder({ product_id: 1, quantity: 5, pfo_id: -2 })).rejects.toThrow(
      'pfo_id không hợp lệ',
    );
    await expect(
      h.service.createOrder({ product_id: 1, quantity: 5, assigned_supplier_id: 'abc' }),
    ).rejects.toThrow('assigned_supplier_id không hợp lệ');

    await expect(
      h.service.createOrder({ product_id: 1, quantity: 5, code: 'LSX-DUP' }),
    ).rejects.toThrow(ConflictException);

    const created = await h.service.createOrder({
      product_id: 1,
      quantity: 3,
      pfo_id: 10,
      code: 'LSX-OK-01',
    });
    expect(created.sales_order_code).toBe('SO-10');
  });

  it('query helpers & deleteStep cover found and NotFoundException branches', async () => {
    const h = createHarness({
      orders: [{ id: 1, code: 'LSX-01' }],
      workOrders: [{ id: 5, code: 'WO-05', pfo_id: 9 }],
      steps: [{ id: 12, work_order_id: 5, step_name: 'Cat', status: 'PENDING' }],
    });

    await expect(h.service.getOrderById(1)).resolves.toMatchObject({ id: 1, code: 'LSX-01' });
    await expect(h.service.getOrderById(999)).rejects.toThrow(NotFoundException);

    await expect(h.service.getWorkOrdersByPlan(9)).resolves.toHaveLength(1);
    await expect(h.service.getWorkOrderDetail(5)).resolves.toMatchObject({ id: 5 });
    await expect(h.service.getWorkOrderDetail(999)).rejects.toThrow(NotFoundException);

    await expect(h.service.deleteStep(999)).rejects.toThrow(NotFoundException);
    await expect(h.service.deleteStep(12)).resolves.toEqual({ success: true });
  });

  it('startProduction handles status/product guards, issue-pool allocation with siblings, and legacy fallback', async () => {
    const h = createHarness({
      orders: [
        { id: 1, code: 'LSX-1', status: 'IN_PROGRESS', product_id: 1, quantity: 5 },
        { id: 2, code: 'LSX-2', status: 'PLANNED', product_id: 999, quantity: 5 },
        { id: 3, code: 'LSX-3', status: 'PLANNED', product_id: 1, quantity: 2, pfo_id: 50, assigned_supplier_id: null },
        { id: 4, code: 'LSX-4', status: 'IN_PROGRESS', product_id: 2, quantity: 3, pfo_id: 50, assigned_supplier_id: null },
      ],
      products: [
        { id: 1, sku: 'SP-1' },
        { id: 2, sku: 'SP-2' },
      ],
      pfos: [{ id: 50, code: 'PFO-50', status: PfoStatus.IN_PRODUCTION, sales_order_id: 77 }],
      boms: {
        'SP-1': [{ material_id: 101, quantity: 2 }],
        'SP-2': [{ material_id: 101, quantity: 1 }],
      },
      inventoryService: {
        allocateProductionOrderIssuePool: jest.fn().mockResolvedValue({ itemsToIssue: [] }),
      },
    });

    await expect(h.service.startProduction(1)).rejects.toThrow(BadRequestException);
    await expect(h.service.startProduction(2)).rejects.toThrow(BadRequestException);

    const started = await h.service.startProduction(3, { id: 1, name: 'Planner 01' });
    expect(started.status).toBe('IN_PROGRESS');
    expect(h.inventoryService.allocateProductionOrderIssuePool).toHaveBeenCalledWith(
      expect.objectContaining({
        productionOrderId: 3,
        legacySiblingNeeds: [{ orderId: 4, assignedSupplierId: null, items: [{ material_id: 101, quantity: 3 }] }],
      }),
      expect.anything(),
    );

    const hFallback = createHarness({
      orders: [
        { id: 10, code: 'LSX-10', status: 'PLANNED', product_id: 1, quantity: 2, pfo_id: 60, assigned_supplier_id: null },
        { id: 11, code: 'LSX-11', status: 'IN_PROGRESS', product_id: 2, quantity: 3, pfo_id: 60, assigned_supplier_id: null },
      ],
      products: [
        { id: 1, sku: 'SP-1' },
        { id: 2, sku: 'SP-2' },
      ],
      pfos: [{ id: 60, code: 'PFO-60', status: PfoStatus.IN_PRODUCTION }],
      boms: {
        'SP-1': [{ material_id: 101, quantity: 2 }],
        'SP-2': [{ material_id: 101, quantity: 1 }],
      },
      inventoryService: {
        getProductionOrderConfirmedIssues: jest
          .fn()
          .mockResolvedValueOnce([{ id: 1, type: 'PRODUCTION', items: [{ material_id: 101, quantity: 5 }] }])
          .mockResolvedValueOnce([]),
      },
    });

    await hFallback.service.startProduction(10, { name: 'Planner 02' });
    expect(hFallback.inventoryService.adjustStock).toHaveBeenCalledWith(
      'EXPORT',
      'MATERIAL',
      101,
      2,
      'LSX-10',
      expect.any(String),
      'KHO_NPL',
      'Planner 02',
      expect.anything(),
    );
  });

  it('finishProduction covers idempotency conflict, CANCELLED, reconcile_only, claimReceipt, and PFO progression', async () => {
    const h = createHarness({
      orders: [
        { id: 1, code: 'LSX-DONE', status: 'COMPLETED', completion_idempotency_key: 'dup-key', product_id: 1, quantity: 5 },
        { id: 2, code: 'LSX-CANC', status: 'CANCELLED', product_id: 1, quantity: 5 },
        { id: 3, code: 'LSX-REC', status: 'IN_PROGRESS', product_id: 1, quantity: 5, pfo_id: 80 },
        { id: 4, code: 'LSX-SIB', status: 'IN_PROGRESS', product_id: 1, quantity: 5, pfo_id: 80 },
        { id: 5, code: 'LSX-ZERO', status: 'IN_PROGRESS', product_id: 1, quantity: 0 },
      ],
      workOrders: [{ id: 20, production_order_id: 3, status: WorkOrderStatus.IN_PROGRESS }],
      steps: [{ id: 21, work_order_id: 20, step_name: 'Hoan thien', status: 'COMPLETED' }],
      pfos: [{ id: 80, code: 'PFO-80', status: PfoStatus.IN_PRODUCTION }],
      inventoryService: {
        findReceiptsAndImportsForProductionOrder: jest.fn().mockResolvedValue({
          draftReceipts: [],
          completedReceipts: [{ id: 300, code: 'PNK-300', product_quantity: 5 }],
          existingStockImports: [],
        }),
        claimReceiptForProductionOrder: jest.fn().mockResolvedValue({ receiptId: 300, allocatedQuantity: 5 }),
        hasOpenPurchaseOrdersForPfo: jest.fn().mockResolvedValue(true),
      },
    });

    await expect(
      h.service.finishProduction(3, { idempotency_key: 'dup-key' }),
    ).rejects.toThrow(ConflictException);
    await expect(h.service.finishProduction(2, {})).rejects.toThrow(BadRequestException);
    await expect(
      h.service.finishProduction(3, { received_quantity: null as any }),
    ).rejects.toThrow(BadRequestException);

    const claimed = await h.service.finishProduction(3, { reconcile_only: true }, { id: 1, name: 'Kho 01' });
    expect(claimed.status).toBe('COMPLETED');
    expect(claimed.completion_receipt_id).toBe(300);
    expect(h.inventoryService.claimReceiptForProductionOrder).toHaveBeenCalledWith(
      expect.objectContaining({ hasUncompletedSameSkuSiblings: true }),
      expect.anything(),
    );

    const hNoClaim = createHarness({
      orders: [{ id: 6, code: 'LSX-6', status: 'IN_PROGRESS', product_id: 1, quantity: 0 }],
    });
    await expect(hNoClaim.service.finishProduction(6, { receipt_id: 999 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(hNoClaim.service.finishProduction(6, {})).rejects.toThrow(
      'Lượng thực nhận thành phẩm phải lớn hơn 0',
    );
  });

  it('requires an action and a valid source to change assignment status', async () => {
    const { service, assignRepo } = createHarness();
    assignRepo.findOne.mockResolvedValue({ id: 90, status: AssignmentStatus.PLANNED });
    await expect(service.updateAssignment(90, { status: AssignmentStatus.COMPLETED })).rejects.toThrow(BadRequestException);
    await expect(service.transitionAssignment(90, AssignmentStatus.COMPLETED)).rejects.toThrow(BadRequestException);
    expect(assignRepo.save).not.toHaveBeenCalled();
  });

  it('outsourcing assignments CRUD validates NotFoundException and PLANNED delete guard', async () => {
    const h = createHarness();

    const a1 = await h.service.createAssignment({
      supplier_id: 10,
      pfo_id: 20,
      step_id: 30,
      assigned_quantity: 100,
      unit_price: 25000,
      note: 'Gia cong Test 01',
    });
    expect(a1.status).toBe(AssignmentStatus.PLANNED);

    await expect(h.service.getAssignments({ pfo_id: 20, supplier_id: 10, step_id: 30 })).resolves.toHaveLength(1);
    await expect(h.service.getAssignments({ pfo_id: 999 })).resolves.toHaveLength(0);

    await expect(h.service.getAssignmentDetail(a1.id)).resolves.toMatchObject({ id: a1.id });
    await expect(h.service.getAssignmentDetail(999)).rejects.toThrow(NotFoundException);

    await expect(h.service.updateAssignment(999, { status: AssignmentStatus.IN_PROGRESS })).rejects.toThrow(
      NotFoundException,
    );
    await h.service.transitionAssignment(a1.id, AssignmentStatus.ASSIGNED);
    await h.service.transitionAssignment(a1.id, AssignmentStatus.IN_PROGRESS);
    const updated = await h.service.updateAssignment(a1.id, {
      completed_quantity: 50,
      defect_quantity: 2,
      actual_completion_date: '2026-12-08',
      unit_price: 26000,
      note: 'Updated',
    });
    expect(updated.status).toBe(AssignmentStatus.IN_PROGRESS);

    await expect(h.service.deleteAssignment(999)).rejects.toThrow(NotFoundException);
    await expect(h.service.deleteAssignment(a1.id)).rejects.toThrow(BadRequestException);

    const a2 = await h.service.createAssignment({ supplier_id: 10, assigned_quantity: 10 });
    await expect(h.service.deleteAssignment(a2.id)).resolves.toEqual({ success: true });
  });
});
