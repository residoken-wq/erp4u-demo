import { BadRequestException } from '@nestjs/common';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { ProductionController } from '../production.controller';
import { ProductionService } from '../production.service';

describe('ProductionOrders lite mode (GET /production/orders?lite=1)', () => {
  const buildDataset = () => [
    {
      id: 101,
      code: 'LSX-101',
      product_id: 11,
      pfo_id: 5,
      sales_order_code: 'SO-05',
      assigned_supplier_id: null,
      quantity: 100,
      start_date: '2026-12-01',
      due_date: '2026-12-10',
      status: 'COMPLETED',
      cancellation_reason: null,
      actual_quantity: 100,
      actual_material_cost: 2500000,
      cost_snapshot: {
        version: 3,
        settlement: {
          status: 'FINAL',
          total: 3200000,
          documented_material: 2500000,
          charges: [],
          estimates: [],
        },
      },
      bom_snapshot: [{ material_id: 1, quantity: 2 }],
      created_at: new Date('2026-12-05T10:00:00.000Z'),
      updated_at: new Date('2026-12-06T10:00:00.000Z'),
      product: { id: 11, sku: 'SP-011', name: 'Áo Demo 01', unit: 'Cái', description: 'Heavy field' },
      pfo: { id: 5, code: 'PFO-05', material_requirements: [{ id: 1 }] },
      work_orders: [
        {
          id: 201,
          code: 'WO-LSX-101',
          status: 'IN_PROGRESS',
          production_order_id: 101,
          steps: [
            { id: 1, step_name: 'Cắt', status: 'COMPLETED' },
            { id: 2, step_name: 'May', status: 'IN_PROGRESS' },
            { id: 3, step_name: 'Ủi', status: 'PENDING' },
          ],
        },
      ],
    },
    {
      id: 102,
      code: 'LSX-102',
      product_id: 11,
      pfo_id: 5,
      sales_order_code: 'SO-05',
      assigned_supplier_id: 9,
      quantity: 50,
      start_date: '2026-12-02',
      due_date: '2026-12-12',
      status: 'COMPLETED',
      cancellation_reason: null,
      actual_quantity: 50,
      actual_material_cost: 1300000,
      cost_snapshot: {
        version: 3,
        settlement: {
          status: 'FINAL',
          total: 1600000,
          documented_material: 1300000,
          charges: [],
          estimates: [],
        },
      },
      created_at: new Date('2026-12-04T10:00:00.000Z'),
      updated_at: new Date('2026-12-04T12:00:00.000Z'),
      product: { id: 11, sku: 'SP-011', name: 'Áo Demo 01', unit: 'Cái' },
      pfo: { id: 5, code: 'PFO-05' },
      work_orders: [
        {
          id: 202,
          code: 'WO-LSX-102',
          status: 'COMPLETED',
          production_order_id: 102,
          steps: [
            { id: 4, step_name: 'Cắt', status: 'COMPLETED' },
            { id: 5, step_name: 'May', status: 'COMPLETED' },
          ],
        },
      ],
    },
    {
      id: 103,
      code: 'LSX-103',
      product_id: 12,
      pfo_id: null,
      sales_order_code: null,
      assigned_supplier_id: null,
      quantity: 20,
      start_date: '2026-12-03',
      due_date: '2026-12-15',
      status: 'CANCELLED',
      cancellation_reason: 'Khách đổi mẫu',
      actual_quantity: null,
      actual_material_cost: null,
      cost_snapshot: null,
      created_at: new Date('2026-12-03T10:00:00.000Z'),
      updated_at: new Date('2026-12-03T10:00:00.000Z'),
      product: { id: 12, sku: 'SP-012', name: 'Quần Demo 02', unit: 'Cái' },
      pfo: null,
      work_orders: [],
    },
  ];

  const createServiceWithDataset = (dataset: any[]) => {
    const liteOrders = dataset.map((o) => ({
      id: o.id,
      code: o.code,
      product_id: o.product_id,
      pfo_id: o.pfo_id,
      sales_order_code: o.sales_order_code,
      assigned_supplier_id: o.assigned_supplier_id,
      quantity: o.quantity,
      start_date: o.start_date,
      due_date: o.due_date,
      status: o.status,
      cancellation_reason: o.cancellation_reason,
      actual_quantity: o.actual_quantity,
      actual_material_cost: o.actual_material_cost,
      cost_snapshot: o.cost_snapshot,
      created_at: o.created_at,
      updated_at: o.updated_at,
      product: o.product
        ? { id: o.product.id, sku: o.product.sku, name: o.product.name, unit: o.product.unit }
        : null,
      pfo: o.pfo ? { id: o.pfo.id, code: o.pfo.code } : null,
      work_orders: (o.work_orders || []).map((wo: any) => ({
        id: wo.id,
        code: wo.code,
        status: wo.status,
        production_order_id: wo.production_order_id,
      })),
    }));

    let filterPfoId: number | undefined;
    const poQb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      where: jest.fn((_sql: string, params: { pfoId?: number }) => {
        filterPfoId = params?.pfoId;
        return poQb;
      }),
      getMany: jest.fn(async () =>
        filterPfoId !== undefined
          ? liteOrders.filter((o) => o.pfo_id === filterPfoId)
          : liteOrders,
      ),
    };

    let filteredWoIds: number[] | null = null;
    const stepQb: any = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn((_sql: string, params: { woIds?: number[] }) => {
        filteredWoIds = params?.woIds ?? null;
        return stepQb;
      }),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(async () => {
        const allWos = dataset.flatMap((o) => o.work_orders || []);
        const targetWos = filteredWoIds
          ? allWos.filter((wo) => filteredWoIds!.includes(wo.id))
          : allWos;
        return targetWos
          .filter((wo) => (wo.steps || []).length > 0)
          .map((wo) => ({
            work_order_id: wo.id,
            total_steps: wo.steps.length,
            completed_steps: wo.steps.filter((s: any) => s.status === 'COMPLETED').length,
            in_progress_steps: wo.steps.filter((s: any) => s.status === 'IN_PROGRESS').length,
          }));
      }),
    };

    const prodRepo: any = {
      find: jest.fn(async (opts?: any) => {
        const pfoId = opts?.where?.pfo_id;
        return pfoId !== undefined ? dataset.filter((o) => o.pfo_id === pfoId) : dataset;
      }),
      createQueryBuilder: jest.fn(() => poQb),
    };
    const stepRepo: any = {
      createQueryBuilder: jest.fn(() => stepQb),
    };

    const service: ProductionService = Object.assign(Object.create(ProductionService.prototype), {
      prodRepo,
      stepRepo,
    });

    return { service, prodRepo, stepRepo, poQb, stepQb };
  };

  it('computes identical closed_cost, pfo_sku_cost, list fields, and step counts as full mode without joining steps', async () => {
    const dataset = buildDataset();
    const { service, poQb, stepQb, stepRepo } = createServiceWithDataset(dataset);

    const fullResult = await service.getAllOrders();
    const liteResult = await service.getAllOrders({ lite: true });

    const joinedRelations = poQb.leftJoinAndSelect.mock.calls.map((c: any[]) => c[0]);
    expect(joinedRelations).toEqual(['po.product', 'po.pfo', 'po.work_orders']);
    expect(joinedRelations.some((r: string) => r.includes('steps'))).toBe(false);
    expect(stepRepo.createQueryBuilder).toHaveBeenCalledWith('s');
    expect(stepQb.groupBy).toHaveBeenCalledWith('wo.id');

    expect(liteResult).toHaveLength(fullResult.length);

    for (let i = 0; i < fullResult.length; i++) {
      const fullOrder: any = fullResult[i];
      const liteOrder: any = liteResult[i];

      expect(liteOrder.id).toBe(fullOrder.id);
      expect(liteOrder.code).toBe(fullOrder.code);
      expect(liteOrder.status).toBe(fullOrder.status);
      expect(liteOrder.cancellation_reason).toBe(fullOrder.cancellation_reason);
      expect(liteOrder.closed_cost).toEqual(fullOrder.closed_cost);
      expect(liteOrder.pfo_sku_cost).toEqual(fullOrder.pfo_sku_cost);
      expect(liteOrder.product).toEqual({
        id: fullOrder.product.id,
        sku: fullOrder.product.sku,
        name: fullOrder.product.name,
        unit: fullOrder.product.unit,
      });
      expect(liteOrder.pfo).toEqual(
        fullOrder.pfo ? { id: fullOrder.pfo.id, code: fullOrder.pfo.code } : null,
      );

      expect(liteOrder.work_orders).toHaveLength(fullOrder.work_orders.length);
      for (let j = 0; j < fullOrder.work_orders.length; j++) {
        const fullWo = fullOrder.work_orders[j];
        const liteWo = liteOrder.work_orders[j];
        expect(liteWo.steps).toBeUndefined();
        expect(liteWo.id).toBe(fullWo.id);
        expect(liteWo.code).toBe(fullWo.code);
        expect(liteWo.status).toBe(fullWo.status);
        expect(liteWo.step_summary).toEqual({
          total: fullWo.steps.length,
          completed: fullWo.steps.filter((s: any) => s.status === 'COMPLETED').length,
          in_progress: fullWo.steps.filter((s: any) => s.status === 'IN_PROGRESS').length,
        });
      }
    }
  });

  it('supports pfoId filter in lite mode and skips step aggregation when orders have no work_orders', async () => {
    const dataset = [buildDataset()[2]]; // LSX-103 has no work_orders
    const { service, poQb, stepRepo } = createServiceWithDataset(dataset);

    const res = await service.getAllOrders({ pfoId: 99, lite: true });
    expect(poQb.where).toHaveBeenCalledWith('po.pfo_id = :pfoId', { pfoId: 99 });
    expect(stepRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(res).toEqual([]);
  });

  it('controller routes lite=1 & pfo_id while preserving @Perm(PRODUCTION, view)', () => {
    const mockService = { getAllOrders: jest.fn(async () => []) } as any;
    const controller = new ProductionController(mockService);

    controller.getAllWorkOrders(undefined, '1');
    expect(mockService.getAllOrders).toHaveBeenLastCalledWith({ lite: true });

    controller.getAllWorkOrders('12', '1');
    expect(mockService.getAllOrders).toHaveBeenLastCalledWith({ pfoId: 12, lite: true });

    controller.getAllWorkOrders('12', undefined);
    expect(mockService.getAllOrders).toHaveBeenLastCalledWith({ pfoId: 12 });

    controller.getAllWorkOrders(undefined, undefined);
    expect(mockService.getAllOrders).toHaveBeenLastCalledWith();

    expect(() => controller.getAllWorkOrders('0', '1')).toThrow(BadRequestException);

    const rbacMeta = Reflect.getMetadata(RBAC_KEY, ProductionController.prototype.getAllWorkOrders);
    expect(rbacMeta).toEqual({ tier: 'PERM', any: [{ module: 'PRODUCTION', action: 'view' }] });
  });
});
