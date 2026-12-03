import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProductionService } from '../production.service';
import { WorkOrderStatus } from '../work-order.entity';

describe('ProductionService — Create Production Order (PRD-015)', () => {
  function setupHarness(options?: {
    existingOrderCode?: string;
    existingWoCode?: string;
    product?: any;
    pfo?: any;
    routings?: any[];
    failWoSave?: boolean;
  }) {
    const state = {
      orders: options?.existingOrderCode
        ? [{ id: 99, code: options.existingOrderCode, status: 'PLANNED' }]
        : ([] as any[]),
      workOrders: options?.existingWoCode
        ? [{ id: 88, code: options.existingWoCode }]
        : ([] as any[]),
      nextOrderId: 1,
      nextWoId: 1,
    };

    const product =
      options && 'product' in options
        ? options.product
        : { id: 10, sku: 'SP-010', name: 'Áo sơ mi Linen' };
    const pfo =
      options && 'pfo' in options
        ? options.pfo
        : { id: 5, code: 'PFO-SO-001', status: 'IN_PRODUCTION', sales_order: { order_code: 'SO-001' } };

    const txProdRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.code) {
          return state.orders.find((o) => o.code === where.code) || null;
        }
        if (where?.id) {
          const found = state.orders.find((o) => o.id === where.id);
          if (!found) return null;
          return {
            ...found,
            product,
            pfo: found.pfo_id ? pfo : null,
            work_orders: state.workOrders.filter((w) => w.production_order_id === found.id),
          };
        }
        return null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        const saved = { ...data, id: state.nextOrderId++ };
        state.orders.push(saved);
        return saved;
      }),
    };

    const txWoRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.code) {
          return state.workOrders.find((w) => w.code === where.code) || null;
        }
        return null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        if (options?.failWoSave) {
          throw new Error('DB failure creating WorkOrderStep');
        }
        const saved = { ...data, id: state.nextWoId++ };
        state.workOrders.push(saved);
        return saved;
      }),
    };

    const txProductRepo = {
      findOne: jest.fn(async ({ where }: any) => (product && where?.id === product.id ? product : null)),
    };

    const txPfoRepo = {
      findOne: jest.fn(async ({ where }: any) => (pfo && where?.id === pfo.id ? pfo : null)),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || '';
        if (name === 'ProductionOrder') return txProdRepo;
        if (name === 'WorkOrder') return txWoRepo;
        if (name === 'Product') return txProductRepo;
        if (name === 'ProductionFulfillmentOrder') return txPfoRepo;
        throw new Error(`Unexpected repo ${name}`);
      }),
    };

    const prodRepo: any = {
      find: jest.fn(async () => state.orders),
      findOne: jest.fn(async ({ where }: any) => state.orders.find((o) => o.id === where.id) || null),
      manager: {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => {
          const ordersSnap = state.orders.map((o) => ({ ...o }));
          const wosSnap = state.workOrders.map((w) => ({ ...w }));
          try {
            return await cb(manager);
          } catch (err) {
            state.orders = ordersSnap;
            state.workOrders = wosSnap;
            throw err;
          }
        }),
      },
    };

    const productsService: any = {
      getRoutings: jest.fn(async () => options?.routings ?? []),
    };

    const service = new ProductionService(
      prodRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      productsService,
    );

    return { service, state, prodRepo, txProdRepo, txWoRepo };
  }

  it('creates a ProductionOrder with WorkOrder & steps atomically when product has routing', async () => {
    const { service, state } = setupHarness({
      routings: [
        { order_index: 2, step_name: 'May', supplier_id: 22, supplier: { name: 'Xưởng May A' } },
        { order_index: 1, step_name: 'Cắt vải', supplier_id: null },
      ],
    });

    const created = await service.createOrder({
      code: 'lsx-2026-001',
      product_id: 10,
      pfo_id: 5,
      quantity: 150,
      start_date: '2026-12-03',
      due_date: '2026-12-10',
    });

    expect(created.code).toBe('LSX-2026-001');
    expect(created.status).toBe('PLANNED');
    expect(created.sales_order_code).toBe('SO-001'); // auto-resolved from PFO
    expect(state.orders).toHaveLength(1);
    expect(state.workOrders).toHaveLength(1);
    expect(state.workOrders[0]).toMatchObject({
      code: 'WO-LSX-2026-001',
      product_sku: 'SP-010',
      quantity: 150,
      production_order_id: 1,
      pfo_id: 5,
      status: WorkOrderStatus.PENDING,
    });
    expect(state.workOrders[0].steps).toEqual([
      {
        step_name: 'Cắt vải',
        order_index: 1,
        assigned_to: null,
        supplier_id: null,
        status: 'PENDING',
      },
      {
        step_name: 'May',
        order_index: 2,
        assigned_to: 'Xưởng May A',
        supplier_id: 22,
        status: 'PENDING',
      },
    ]);
  });

  it('creates a standalone ProductionOrder without WorkOrder when product has no routing', async () => {
    const { service, state } = setupHarness({ routings: [] });

    const created = await service.createOrder({
      product_id: 10,
      quantity: 25,
    });

    expect(created.code).toMatch(/^LSX-/);
    expect(created.status).toBe('PLANNED');
    expect(created.pfo_id).toBeNull();
    expect(state.orders).toHaveLength(1);
    expect(state.workOrders).toHaveLength(0);
  });

  it('rolls back ProductionOrder creation if WorkOrder/step persistence fails', async () => {
    const { service, state } = setupHarness({
      routings: [{ order_index: 1, step_name: 'Cắt vải' }],
      failWoSave: true,
    });

    await expect(
      service.createOrder({
        code: 'LSX-ROLLBACK',
        product_id: 10,
        quantity: 10,
        start_date: '2026-12-03',
        due_date: '2026-12-05',
      }),
    ).rejects.toThrow('DB failure creating WorkOrderStep');
    expect(state.orders).toHaveLength(0);
    expect(state.workOrders).toHaveLength(0);
  });

  it('rejects duplicate code, non-positive quantity, missing product, invalid date range, and closed PFO', async () => {
    const dupHarness = setupHarness({ existingOrderCode: 'LSX-DUP' });
    await expect(
      dupHarness.service.createOrder({ code: 'LSX-DUP', product_id: 10, quantity: 10 }),
    ).rejects.toThrow(ConflictException);

    const { service } = setupHarness({ product: null });
    await expect(service.createOrder({ product_id: 0, quantity: 10 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.createOrder({ product_id: 10, quantity: 0 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.createOrder({
        product_id: 10,
        quantity: 5,
        start_date: '2026-12-10',
        due_date: '2026-12-05',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(service.createOrder({ product_id: 10, quantity: 5 })).rejects.toThrow(
      BadRequestException,
    );

    const closedPfoHarness = setupHarness({
      pfo: { id: 9, code: 'PFO-CLOSED', status: 'CLOSED' },
    });
    await expect(
      closedPfoHarness.service.createOrder({ product_id: 10, quantity: 5, pfo_id: 9 }),
    ).rejects.toThrow(BadRequestException);

    const missingPfoHarness = setupHarness({ pfo: null });
    await expect(
      missingPfoHarness.service.createOrder({ product_id: 10, quantity: 5, pfo_id: 999 }),
    ).rejects.toThrow(NotFoundException);
  });

  it('queries getAllOrders with pfo relation (not plan) and validates step status transitions', async () => {
    const { service, prodRepo } = setupHarness();
    await service.getAllOrders();
    expect(prodRepo.find).toHaveBeenCalledWith({
      order: { created_at: 'DESC' },
      relations: ['product', 'pfo', 'work_orders', 'work_orders.steps'],
    });

    await expect(service.updateStepStatus(1, 'INVALID_STATUS')).rejects.toThrow(
      BadRequestException,
    );
  });
});
