jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ProductionService } from '../production.service';
import { ProductionController } from '../production.controller';
import { WorkOrderStatus } from '../work-order.entity';
import { PfoStatus } from '../../planning/pfo.entity';
import { QcResult, QcStage } from '../../planning/pfo-qc-record.entity';

describe('ProductionService & Controller — PRD-019 Consumption & PRD-028 Order Complete', () => {
  function buildHarness(overrides?: {
    order?: any;
    siblingOrders?: any[];
    pfo?: any;
    workOrders?: any[];
    boms?: any[];
    confirmedIssues?: any[];
    draftIssues?: any[];
    draftReceipts?: any[];
    completedReceipts?: any[];
    existingStockImports?: any[];
    hasOpenPos?: boolean;
    latestQc?: any;
    existingConsumptions?: any[];
    existingConsumptionItems?: any[];
    inactiveWarehouse?: boolean;
    disallowProductWarehouse?: boolean;
    otherOrderWithReceipt?: any;
  }) {
    const order = {
      id: 1,
      code: 'LSX-261203-0001',
      product_id: 10,
      pfo_id: 5,
      sales_order_code: 'SO-001',
      assigned_supplier_id: null,
      quantity: 100,
      start_date: '2026-12-03',
      due_date: '2026-12-10',
      status: 'IN_PROGRESS',
      actual_received_quantity: null,
      completed_warehouse_code: null,
      completed_by: null,
      completed_by_id: null,
      completed_at: null,
      completion_stock_history_id: null,
      completion_receipt_id: null,
      completion_idempotency_key: null,
      completion_note: null,
      product: { id: 10, sku: 'SP-010', name: 'Áo sơ mi Demo', unit: 'Cái' },
      ...(overrides?.order || {}),
    };

    const state = {
      orders: [order, ...(overrides?.siblingOrders || [])],
      pfo:
        overrides && 'pfo' in overrides
          ? overrides.pfo
          : { id: 5, code: 'PFO-SO-001', status: PfoStatus.IN_PRODUCTION, progress: 50 },
      workOrders: overrides?.workOrders ?? [
        {
          id: 11,
          code: 'WO-LSX-261203-0001',
          production_order_id: 1,
          status: WorkOrderStatus.COMPLETED,
          steps: [{ id: 101, step_name: 'May', status: 'COMPLETED' }],
        },
      ],
      consumptions: [...(overrides?.existingConsumptions || [])] as any[],
      consumptionItems: [...(overrides?.existingConsumptionItems || [])] as any[],
      nextConsumptionId: 100,
      nextConsumptionItemId: 500,
      nextHistoryId: 900,
      stockImports: [...(overrides?.existingStockImports ?? [])],
    };

    const confirmedIssues = overrides?.confirmedIssues ?? [
      {
        id: 201,
        code: 'PXK-LSX-261203-0001',
        type: 'PRODUCTION',
        status: 'CONFIRMED',
        issue_date: '2026-12-03',
        production_order_id: 1,
        items: [
          {
            id: 301,
            issue_id: 201,
            material_id: 50,
            quantity: 120,
            material: { id: 50, code: 'VAI-01', name: 'Vải Cotton Demo', unit: 'Mét' },
          },
        ],
      },
    ];

    const txProdRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id != null) {
          return state.orders.find((o) => Number(o.id) === Number(where.id)) || null;
        }
        if (where?.completion_idempotency_key) {
          return (
            state.orders.find(
              (o) => o.completion_idempotency_key === where.completion_idempotency_key,
            ) || null
          );
        }
        if (where?.completion_receipt_id != null) {
          if (overrides?.otherOrderWithReceipt) return overrides.otherOrderWithReceipt;
          return (
            state.orders.find(
              (o) => Number(o.completion_receipt_id) === Number(where.completion_receipt_id),
            ) || null
          );
        }
        return null;
      }),
      find: jest.fn(async ({ where }: any) => {
        if (where?.pfo_id != null) {
          return state.orders.filter((o) => Number(o.pfo_id) === Number(where.pfo_id));
        }
        return state.orders;
      }),
      save: jest.fn(async (entity: any) => {
        const idx = state.orders.findIndex((o) => Number(o.id) === Number(entity.id));
        if (idx >= 0) state.orders[idx] = { ...state.orders[idx], ...entity };
        else state.orders.push(entity);
        return entity;
      }),
    };

    const txWoRepo = {
      find: jest.fn(async ({ where }: any) =>
        state.workOrders.filter(
          (w) => Number(w.production_order_id) === Number(where?.production_order_id),
        ),
      ),
      save: jest.fn(async (w: any) => w),
    };

    const txPfoRepo = {
      findOne: jest.fn(async ({ where }: any) =>
        state.pfo && Number(state.pfo.id) === Number(where?.id) ? state.pfo : null,
      ),
      save: jest.fn(async (p: any) => {
        state.pfo = { ...p };
        return state.pfo;
      }),
    };

    const txQcRepo = {
      findOne: jest.fn(async () => overrides?.latestQc ?? null),
      find: jest.fn(async () => (overrides?.latestQc ? [overrides.latestQc] : [])),
    };

    const txProductRepo = {
      findOne: jest.fn(async () => order.product),
    };

    const txConsRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.idempotency_key) {
          const found = state.consumptions.find(
            (c) => c.idempotency_key === where.idempotency_key,
          );
          if (!found) return null;
          return {
            ...found,
            items: state.consumptionItems.filter((ci) => ci.consumption_id === found.id),
          };
        }
        return null;
      }),
      find: jest.fn(async ({ where }: any) => {
        return state.consumptions
          .filter((c) => Number(c.production_order_id) === Number(where?.production_order_id))
          .map((c) => ({
            ...c,
            items: state.consumptionItems.filter((ci) => ci.consumption_id === c.id),
          }));
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        const saved = { ...data, id: data.id || state.nextConsumptionId++ };
        state.consumptions.push(saved);
        return saved;
      }),
    };

    const txConsItemRepo = {
      find: jest.fn(async ({ where }: any) => {
        const rawIds = where?.goods_issue_item_id?._value || where?.goods_issue_item_id;
        if (Array.isArray(rawIds)) {
          return state.consumptionItems.filter((ci) =>
            rawIds.includes(ci.goods_issue_item_id),
          );
        }
        return state.consumptionItems;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (items: any[]) => {
        const saved = items.map((it) => ({
          ...it,
          id: state.nextConsumptionItemId++,
        }));
        state.consumptionItems.push(...saved);
        return saved;
      }),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || entity;
        if (name === 'BOM') return { find: () => productsService.getProductBOM() };
        if (['Material', 'ProductRouting', 'ProductLogistics', 'ProductComponent'].includes(name)) return { find: async () => [] };
        if (name === 'ProductionOrder') return txProdRepo;
        if (name === 'WorkOrder') return txWoRepo;
        if (name === 'ProductionFulfillmentOrder') return txPfoRepo;
        if (name === 'PfoQcRecord') return txQcRepo;
        if (name === 'Product') return txProductRepo;
        if (name === 'ProductionConsumption') return txConsRepo;
        if (name === 'ProductionConsumptionItem') return txConsItemRepo;
        throw new Error(`Unexpected repo ${name}`);
      }),
    };

    const prodRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        state.orders.find((o) => Number(o.id) === Number(where?.id)) || null,
      ),
      manager: {
        getRepository: manager.getRepository,
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      },
    };

    const inventoryService: any = {
      adjustStock: jest.fn(async (_type, _itemType, itemId, qty, ref, _note, warehouse, _actor, _manager, requestId) => {
        const history = {
          id: state.nextHistoryId++,
          item_id: itemId,
          quantity: qty,
          reference_code: ref,
          warehouse,
          client_request_id: requestId,
        };
        state.stockImports.push(history);
        return history;
      }),
      createConfirmedProductionIssue: jest.fn(async (params) => ({
        id: 299,
        code: `PXK-${params.productionOrderCode}`,
        ...params,
      })),
      getProductionOrderConfirmedIssues: jest.fn(async () => confirmedIssues),
      getProductionOrderAllocatedIssues: jest.fn(async () => confirmedIssues),
      lockAndFetchConfirmedIssueItemsForOrder: jest.fn(async (itemIds: number[]) => {
        const map = new Map<number, any>();
        for (const issue of confirmedIssues) {
          for (const it of issue.items || []) {
            if (itemIds.includes(Number(it.id))) {
              if (issue.status !== 'CONFIRMED' && issue.status !== 'DELIVERED') {
                throw new BadRequestException(
                  `Phiếu xuất ${issue.code} chưa xác nhận xuất kho`,
                );
              }
              map.set(Number(it.id), { item: it, issue });
            }
          }
        }
        return map;
      }),
      findDraftGoodsIssuesForProductionOrder: jest.fn(
        async () => overrides?.draftIssues ?? [],
      ),
      findReceiptsAndImportsForProductionOrder: jest.fn(async ({ productionOrderCode }) => ({
        draftReceipts: overrides?.draftReceipts ?? [],
        completedReceipts: overrides?.completedReceipts ?? [],
        existingStockImports: state.stockImports.filter((row) => row.reference_code === productionOrderCode),
      })),
      findProductionStockImportByRequest: jest.fn(async (requestId) =>
        state.stockImports.find((row) => row.client_request_id === requestId) ?? null,
      ),
      hasOpenPurchaseOrdersForPfo: jest.fn(
        async () => overrides?.hasOpenPos ?? false,
      ),
      getMaterialWarehouseStocks: jest.fn(async () => ({ 50: 500 })),
    };

    const productsService: any = {
      getProductBOM: jest.fn(
        async () =>
          overrides?.boms ?? [
            {
              material_id: 50,
              quantity: 1.2,
              waste_percent: 5,
              material: { id: 50, code: 'VAI-01', name: 'Vải Cotton Demo', unit: 'Mét' },
            },
          ],
      ),
    };

    const warehousesService: any = {
      assertActiveWarehouse: jest.fn(async (code: string) => {
        if (overrides?.inactiveWarehouse) {
          throw new BadRequestException(`Kho ${code} đang ngừng hoạt động`);
        }
        return {
          code,
          name: `Kho ${code}`,
          is_active: true,
          allowed_types: overrides?.disallowProductWarehouse ? ['MATERIAL'] : ['PRODUCT'],
        };
      }),
    };

    const service = new ProductionService(
      prodRepo,
      {} as any,
      {} as any,
      {} as any,
      inventoryService,
      productsService,
      txConsRepo as any,
      txConsItemRepo as any,
      warehousesService,
    );

    return {
      service,
      state,
      inventoryService,
      productsService,
      warehousesService,
      txConsRepo,
      txConsItemRepo,
    };
  }

  describe('PRD-019: Actual Material Consumption (Q6)', () => {
    it('startProduction delegates BOM stock issue & confirmation flow through createConfirmedProductionIssue', async () => {
      const { service, state, inventoryService } = buildHarness({
        order: { status: 'PLANNED' },
        pfo: { id: 5, code: 'PFO-SO-001', status: PfoStatus.MATERIAL_PREP, progress: 10 },
        confirmedIssues: [],
      });

      const started = await service.startProduction(1, { id: 7, name: 'Planner Demo' });

      expect(started.status).toBe('IN_PROGRESS');
      // Uses single unified GoodsIssue confirmation path rather than parallel adjustStock loop
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(inventoryService.createConfirmedProductionIssue).toHaveBeenCalledWith(
        expect.objectContaining({
          productionOrderId: 1,
          productionOrderCode: 'LSX-261203-0001',
          type: 'PRODUCTION',
          supplierId: null,
          updatedBy: 'Planner Demo',
          items: [expect.objectContaining({ material_id: 50, quantity: 126 })],
        }),
        expect.any(Object),
      );
      expect(state.pfo.status).toBe(PfoStatus.IN_PRODUCTION);
    });

    it('startProduction for outsourcing order passes OUTSOURCING + supplierId and skips duplicate issue if PFO already confirmed PXK for BOM', async () => {
      const outsourcing = buildHarness({
        order: { status: 'PLANNED', assigned_supplier_id: 5 },
        pfo: { id: 5, code: 'PFO-SO-001', status: PfoStatus.MATERIAL_PREP, progress: 10 },
        confirmedIssues: [],
      });

      await outsourcing.service.startProduction(1, { id: 7, name: 'Planner Demo' });
      expect(outsourcing.inventoryService.createConfirmedProductionIssue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'OUTSOURCING',
          supplierId: 5,
          pfoId: 5,
          updatedBy: 'Planner Demo',
          items: [expect.objectContaining({ material_id: 50, quantity: 126 })],
        }),
        expect.any(Object),
      );

      // If PFO already has a confirmed manual GoodsIssue covering the BOM -> do NOT deduct KHO_NPL twice
      const alreadyIssued = buildHarness({
        order: { status: 'PLANNED', assigned_supplier_id: 5 },
        pfo: { id: 5, code: 'PFO-SO-001', status: PfoStatus.IN_PRODUCTION, progress: 20 },
        confirmedIssues: [
          {
            id: 210,
            code: 'PXK-MANUAL-01',
            type: 'OUTSOURCING',
            status: 'CONFIRMED',
            supplier_id: 5,
            pfo_id: 5,
            production_order_id: null,
            items: [{ id: 310, material_id: 50, quantity: 126 }],
          },
        ],
      });
      const started = await alreadyIssued.service.startProduction(1, { id: 7, name: 'Planner Demo' });
      expect(started.status).toBe('IN_PROGRESS');
      expect(alreadyIssued.inventoryService.createConfirmedProductionIssue).not.toHaveBeenCalled();
      expect(alreadyIssued.inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('records consumption from confirmed GoodsIssueItem WITHOUT calling adjustStock (no double stock deduction)', async () => {
      const { service, inventoryService, state } = buildHarness();

      const recorded = await service.recordConsumption(
        1,
        {
          consumption_date: '2026-12-03',
          idempotency_key: 'cons-key-1',
          note: 'Ca sáng',
          items: [{ goods_issue_item_id: 301, quantity: 110, note: 'Thực dùng vải' }],
        },
        { id: 9, name: 'Thủ kho Demo' },
      );

      expect(recorded.code).toMatch(/^TH-LSX-261203-0001-/);
      expect(recorded.recorded_by).toBe('Thủ kho Demo');
      expect(recorded.items).toHaveLength(1);
      expect(recorded.items[0]).toMatchObject({
        goods_issue_id: 201,
        goods_issue_item_id: 301,
        item_code: 'VAI-01',
        unit: 'Mét',
        bom_quantity: 126,
        issued_quantity: 120,
        quantity: 110,
      });
      // Q6 critical assertion: NEVER deduct stock on consumption recording
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(state.consumptionItems).toHaveLength(1);
    });

    it('N4: prevents consuming another order’s share of a common issue line', async () => {
      const { service, inventoryService, state } = buildHarness({
        existingConsumptionItems: [
          { production_order_id: 2, goods_issue_item_id: 301, quantity: 4 },
        ],
      });
      inventoryService.lockAndFetchConfirmedIssueItemsForOrder.mockResolvedValue(new Map([
        [301, {
          item: { id: 301, material_id: 50, quantity: 5 },
          issue: { id: 201, code: 'PXK-201' },
          lineQuantity: 10,
        }],
      ]));

      await expect(service.recordConsumption(1, {
        items: [{ goods_issue_item_id: 301, quantity: 5.01 }],
      })).rejects.toThrow(BadRequestException);
      expect(state.consumptionItems).toHaveLength(1);
      const recorded = await service.recordConsumption(1, {
        items: [{ goods_issue_item_id: 301, quantity: 5 }],
      });
      expect(recorded.items[0]).toMatchObject({ issued_quantity: 5, quantity: 5 });
    });

    it('rejects consumption when cumulative quantity exceeds issued quantity on source line', async () => {
      const { service, inventoryService } = buildHarness({
        existingConsumptionItems: [
          {
            id: 1,
            consumption_id: 99,
            production_order_id: 1,
            goods_issue_id: 201,
            goods_issue_item_id: 301,
            material_id: 50,
            quantity: 80,
          },
        ],
      });

      // 80 already consumed + 45 requested = 125 > 120 issued
      await expect(
        service.recordConsumption(1, {
          items: [{ goods_issue_item_id: 301, quantity: 45 }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();

      // Splitting into 2 lines in same payload (25 + 20 = 45) also fails cumulative check
      await expect(
        service.recordConsumption(1, {
          items: [
            { goods_issue_item_id: 301, quantity: 25 },
            { goods_issue_item_id: 301, quantity: 20 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // 80 + 40 = 120 <= 120 succeeds
      const ok = await service.recordConsumption(1, {
        items: [{ goods_issue_item_id: 301, quantity: 40 }],
      });
      expect(ok.items[0].quantity).toBe(40);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('rejects outsourcing orders (Q6 internal only), non-IN_PROGRESS orders, and draft issue lines', async () => {
      const outsourcing = buildHarness({ order: { assigned_supplier_id: 15 } });
      await expect(
        outsourcing.service.recordConsumption(1, {
          items: [{ goods_issue_item_id: 301, quantity: 10 }],
        }),
      ).rejects.toThrow(BadRequestException);

      const planned = buildHarness({ order: { status: 'PLANNED' } });
      await expect(
        planned.service.recordConsumption(1, {
          items: [{ goods_issue_item_id: 301, quantity: 10 }],
        }),
      ).rejects.toThrow(BadRequestException);

      const draftSource = buildHarness({
        confirmedIssues: [
          {
            id: 202,
            code: 'PXK-DRAFT',
            status: 'DRAFT',
            items: [{ id: 302, issue_id: 202, material_id: 50, quantity: 50 }],
          },
        ],
      });
      await expect(
        draftSource.service.recordConsumption(1, {
          items: [{ goods_issue_item_id: 302, quantity: 10 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('handles duplicate consumption submission idempotently via idempotency_key', async () => {
      const { service, state } = buildHarness();

      const first = await service.recordConsumption(1, {
        idempotency_key: 'idem-cons-123',
        items: [{ goods_issue_item_id: 301, quantity: 50 }],
      });
      const second = await service.recordConsumption(1, {
        idempotency_key: 'idem-cons-123',
        items: [{ goods_issue_item_id: 301, quantity: 50 }],
      });

      expect((second as any).idempotent).toBe(true);
      expect(second.id).toBe(first.id);
      expect(state.consumptions).toHaveLength(1);
    });

    it('summarizes BOM vs issued vs consumed and enforces INVENTORY:view when include_stock=true', async () => {
      const { service, inventoryService } = buildHarness({
        existingConsumptions: [
          { id: 10, code: 'TH-1', production_order_id: 1, consumption_date: '2026-12-03' },
        ],
        existingConsumptionItems: [
          {
            id: 1,
            consumption_id: 10,
            production_order_id: 1,
            goods_issue_id: 201,
            goods_issue_item_id: 301,
            material_id: 50,
            quantity: 105,
          },
        ],
      });

      const summary = await service.getOrderConsumptions(1);
      expect(summary.bom_summary[0]).toMatchObject({
        material_id: 50,
        item_code: 'VAI-01',
        bom_planned_quantity: 126,
        issued_quantity: 120,
        consumed_quantity: 105,
        variance_vs_bom: -21,
        remaining_unconsumed_issued: 15,
      });
      expect(summary.source_issue_items[0]).toMatchObject({
        goods_issue_item_id: 301,
        issued_quantity: 120,
        consumed_quantity: 105,
        remaining_quantity: 15,
      });
      expect(inventoryService.getMaterialWarehouseStocks).not.toHaveBeenCalled();

      // Controller permission check when include_stock=true
      const permCacheMock = {
        hasAny: jest.fn(async (_gid: number, reqs: any[]) =>
          reqs.some((r) => r.module !== 'INVENTORY'),
        ),
      };
      const controller = new ProductionController(service, permCacheMock as any);

      // Without include_stock -> works with PRODUCTION:view alone
      await expect(
        controller.getOrderConsumptions(1, undefined, { user: { groupId: 2 } }),
      ).resolves.toHaveProperty('bom_summary');

      // With include_stock=true and missing INVENTORY:view -> ForbiddenException
      await expect(
        controller.getOrderConsumptions(1, 'true', { user: { groupId: 2 } }),
      ).rejects.toThrow(ForbiddenException);

      // With INVENTORY:view granted -> includes warehouse_stock_qty
      permCacheMock.hasAny.mockResolvedValueOnce(true);
      const withStock = await controller.getOrderConsumptions(1, 'true', {
        user: { groupId: 2 },
      });
      expect(withStock.bom_summary[0].warehouse_stock_qty).toBe(500);
    });
  });

  describe('PRD-028: Complete Production Order (Q8)', () => {
    it('completes order atomically with actual received quantity and advances PFO to CLOSED without regression', async () => {
      const { service, state, inventoryService } = buildHarness();

      const completed = await service.finishProduction(
        1,
        {
          received_quantity: 100,
          warehouse_code: 'KHO_TP',
          idempotency_key: 'comp-1',
          note: 'Đạt chuẩn 100 cái',
        },
        { id: 3, name: 'Điều độ Demo' },
      );

      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'IMPORT',
        'PRODUCT',
        10,
        100,
        'LSX-261203-0001',
        'Đạt chuẩn 100 cái',
        'KHO_TP',
        'Điều độ Demo',
        expect.any(Object),
        expect.any(String),
      );
      expect(completed.status).toBe('COMPLETED');
      expect(completed.actual_received_quantity).toBe(100);
      expect(completed.completed_by).toBe('Điều độ Demo');
      expect(completed.completed_at).toBeInstanceOf(Date);
      expect(completed.completion_stock_history_id).toBe(900);
      expect(state.pfo.status).toBe(PfoStatus.CLOSED);
      expect(state.pfo.progress).toBe(100);
    });

    it('updates PFO to RECEIVING when open POs remain and never regresses PFO from CLOSED/RECONCILIATION', async () => {
      const withOpenPos = buildHarness({
        hasOpenPos: true,
        pfo: { id: 5, code: 'PFO-SO-001', status: PfoStatus.IN_PRODUCTION, progress: 40 },
      });
      await withOpenPos.service.finishProduction(1, { received_quantity: 100 });
      expect(withOpenPos.state.pfo.status).toBe(PfoStatus.RECEIVING);

      const alreadyReconciling = buildHarness({
        hasOpenPos: true,
        pfo: { id: 5, code: 'PFO-SO-001', status: PfoStatus.RECONCILIATION, progress: 90 },
      });
      await alreadyReconciling.service.finishProduction(1, { received_quantity: 100 });
      expect(alreadyReconciling.state.pfo.status).toBe(PfoStatus.RECONCILIATION);
    });

    it('is idempotent on matching completion_idempotency_key and blocks duplicate non-idempotent complete', async () => {
      const { service, inventoryService } = buildHarness();

      const first = await service.finishProduction(1, {
        received_quantity: 100,
        idempotency_key: 'idem-complete-01',
      });
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
      expect(first.status).toBe('COMPLETED');

      // Retry with same idempotency key -> returns idempotent without calling adjustStock again
      const retry = await service.finishProduction(1, {
        received_quantity: 100,
        idempotency_key: 'idem-complete-01',
      });
      expect((retry as any).idempotent).toBe(true);
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);

      // New request without matching idempotency key -> ConflictException, no adjustStock
      await expect(
        service.finishProduction(1, { received_quantity: 95 }),
      ).rejects.toThrow(ConflictException);
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
    });

    it('receives several batches under the order lock and completes at the cumulative plan quantity', async () => {
      const { service, state, inventoryService } = buildHarness();
      const firstBatch = { received_quantity: 35.25, idempotency_key: 'demo-batch-1' };
      const first = await service.finishProduction(1, firstBatch);
      expect(first).toMatchObject({ status: 'IN_PROGRESS', actual_received_quantity: 35.25, completed_at: null });
      expect(state.pfo.status).toBe(PfoStatus.IN_PRODUCTION);
      expect(await service.getCompletionPreview(1)).toMatchObject({
        can_complete: true, requires_reconciliation: false, max_direct_receipt_quantity: 64.75,
      });

      await expect(service.finishProduction(1, { received_quantity: 64.76 })).rejects.toMatchObject({
        status: 400, message: expect.stringContaining('kế hoạch còn lại (64.75)'),
      });
      await service.finishProduction(1, { received_quantity: 10, idempotency_key: 'demo-batch-2' });
      const replay = await service.finishProduction(1, firstBatch);
      expect(replay).toMatchObject({ idempotent: true, already_completed: false, actual_received_quantity: 45.25 });
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);

      const completed = await service.finishProduction(1);
      expect(completed).toMatchObject({ status: 'COMPLETED', actual_received_quantity: 100 });
      expect(state.stockImports.map((history) => history.quantity)).toEqual([35.25, 10, 54.75]);
      expect(state.pfo.status).toBe(PfoStatus.CLOSED);
      expect(await service.finishProduction(1, firstBatch)).toMatchObject({
        idempotent: true, already_completed: true, actual_received_quantity: 100,
      });
    });

    it('applies the conditional final QC limit across batches and sibling orders on the PFO', async () => {
      const { service, inventoryService } = buildHarness({
        latestQc: { result: QcResult.CONDITIONAL_PASS, passed_quantity: 70 },
        siblingOrders: [{ id: 2, pfo_id: 5, status: 'COMPLETED', actual_received_quantity: '20.00' }],
      });

      await service.finishProduction(1, { received_quantity: 35 });
      await expect(service.finishProduction(1, { received_quantity: 16 })).rejects.toMatchObject({
        status: 400, message: expect.stringContaining('QC cuối (15)'),
      });
      expect(await service.finishProduction(1, { received_quantity: 15 })).toMatchObject({
        status: 'IN_PROGRESS', actual_received_quantity: 50,
      });
      await expect(service.finishProduction(1, { received_quantity: 1 })).rejects.toMatchObject({
        status: 400, message: 'Đã nhập hết số lượng đạt của QC cuối',
      });
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
    });

    it.each([undefined, 0])('blocks conditional final QC with passed quantity %s', async (passed_quantity) => {
      const { service, inventoryService } = buildHarness({
        latestQc: { result: QcResult.CONDITIONAL_PASS, passed_quantity },
      });
      expect(await service.getCompletionPreview(1)).toMatchObject({ can_complete: false });
      await expect(service.finishProduction(1, { received_quantity: 1 })).rejects.toMatchObject({
        status: 400, message: expect.stringContaining('chưa có số lượng đạt'),
      });
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('blocks reconciling a receipt whose quantity exceeds the conditional QC limit', async () => {
      const { service, state } = buildHarness({
        latestQc: { result: QcResult.CONDITIONAL_PASS, passed_quantity: 60 },
        completedReceipts: [{ id: 77, code: 'PNK-DEMO', product_quantity: 61 }],
      });
      await expect(service.finishProduction(1, { receipt_id: 77 })).rejects.toMatchObject({
        status: 400, message: expect.stringContaining('QC cuối (60)'),
      });
      expect(state.orders[0].completion_receipt_id).toBeNull();
    });

    it('reconciles existing COMPLETED GoodsReceipt without importing stock twice and blocks un-reconciled duplicate import', async () => {
      const harness = buildHarness({
        completedReceipts: [
          {
            id: 77,
            code: 'PNK-20261203-01',
            status: 'COMPLETED',
            actual_receive_date: '2026-12-03',
            delivery_date: '2026-12-03',
            product_quantity: 98,
          },
        ],
      });

      // Attempting to complete without receipt_id -> ConflictException (blocks double stock import!)
      await expect(
        harness.service.finishProduction(1, { received_quantity: 98 }),
      ).rejects.toThrow(ConflictException);
      expect(harness.inventoryService.adjustStock).not.toHaveBeenCalled();

      // Mismatch quantity against receipt -> BadRequestException
      await expect(
        harness.service.finishProduction(1, { receipt_id: 77, received_quantity: 90 }),
      ).rejects.toThrow(BadRequestException);
      expect(harness.inventoryService.adjustStock).not.toHaveBeenCalled();

      // Matching receipt_id + quantity -> completes order and reconciles WITHOUT adjustStock
      const reconciled = await harness.service.finishProduction(1, {
        receipt_id: 77,
        received_quantity: 98,
      });
      expect(reconciled.status).toBe('COMPLETED');
      expect(reconciled.completion_receipt_id).toBe(77);
      expect(reconciled.actual_received_quantity).toBe(98);
      expect(harness.inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('blocks completion when StockHistory IMPORT already exists for order code', async () => {
      const { service, inventoryService } = buildHarness({
        existingStockImports: [
          { id: 800, warehouse: 'KHO_TP', quantity: 100, reference_code: 'LSX-261203-0001' },
        ],
      });

      await expect(
        service.finishProduction(1, { received_quantity: 100 }),
      ).rejects.toThrow(ConflictException);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('blocks completion when draft PXK (R4), incomplete steps, draft receipt, QC REJECT, or invalid state', async () => {
      // 1. Draft GoodsIssue (R4)
      const draftGi = buildHarness({
        draftIssues: [{ id: 1, code: 'PXK-DRAFT-01', type: 'PRODUCTION', status: 'DRAFT' }],
      });
      await expect(
        draftGi.service.finishProduction(1, { received_quantity: 100 }),
      ).rejects.toThrow(BadRequestException);
      expect(draftGi.inventoryService.adjustStock).not.toHaveBeenCalled();

      // 2. Incomplete WorkOrder steps
      const incompleteSteps = buildHarness({
        workOrders: [
          {
            id: 11,
            code: 'WO-1',
            production_order_id: 1,
            status: WorkOrderStatus.IN_PROGRESS,
            steps: [{ id: 101, step_name: 'Đóng gói', status: 'IN_PROGRESS' }],
          },
        ],
      });
      await expect(
        incompleteSteps.service.finishProduction(1, { received_quantity: 100 }),
      ).rejects.toThrow(BadRequestException);

      // 3. Draft GoodsReceipt
      const draftReceipt = buildHarness({
        draftReceipts: [{ id: 55, code: 'PNK-DRAFT', status: 'DRAFT', product_quantity: 100 }],
      });
      await expect(
        draftReceipt.service.finishProduction(1, { received_quantity: 100 }),
      ).rejects.toThrow(BadRequestException);

      // 4. QC REJECT
      const qcRejected = buildHarness({
        latestQc: { id: 9, qc_stage: QcStage.FINAL_INCOMING, result: QcResult.REJECT },
      });
      await expect(
        qcRejected.service.finishProduction(1, { received_quantity: 100 }),
      ).rejects.toThrow(BadRequestException);

      // 5. Invalid warehouse (PRODUCT not allowed) & PLANNED order
      const badWh = buildHarness({ disallowProductWarehouse: true });
      await expect(
        badWh.service.finishProduction(1, { received_quantity: 100, warehouse_code: 'KHO_NPL' }),
      ).rejects.toThrow(BadRequestException);

      const planned = buildHarness({ order: { status: 'PLANNED' } });
      await expect(
        planned.service.finishProduction(1, { received_quantity: 100 }),
      ).rejects.toThrow(BadRequestException);

      // 6. Preview reflects blocking reasons accurately
      const preview = await draftGi.service.getCompletionPreview(1);
      expect(preview.can_complete).toBe(false);
      expect(preview.block_reasons[0]).toContain('PXK-DRAFT-01');
    });

    it('allows completing second order on same PFO & product_id after first order reconciled the PO receipt, while blocking reuse of same receipt', async () => {
      const sharedReceipt = {
        id: 77,
        code: 'PNK-001',
        status: 'COMPLETED',
        actual_receive_date: '2026-12-03',
        delivery_date: '2026-12-03',
        product_quantity: 50,
      };
      const order2 = {
        id: 2,
        code: 'LSX-02',
        product_id: 10,
        pfo_id: 5,
        quantity: 50,
        status: 'IN_PROGRESS',
        completion_receipt_id: null,
        completed_at: null,
        completion_stock_history_id: null,
        product: { id: 10, sku: 'SP-010', name: 'Áo sơ mi Demo', unit: 'Cái' },
      };
      const harness = buildHarness({
        order: { id: 1, code: 'LSX-01', quantity: 50 },
        siblingOrders: [order2],
        workOrders: [
          {
            id: 11,
            code: 'WO-LSX-01',
            production_order_id: 1,
            status: WorkOrderStatus.COMPLETED,
            steps: [{ id: 101, step_name: 'May', status: 'COMPLETED' }],
          },
          {
            id: 12,
            code: 'WO-LSX-02',
            production_order_id: 2,
            status: WorkOrderStatus.COMPLETED,
            steps: [{ id: 102, step_name: 'May', status: 'COMPLETED' }],
          },
        ],
        completedReceipts: [sharedReceipt],
      });

      // Simulate excludeReceiptIds filtering inside findReceiptsAndImportsForProductionOrder
      harness.inventoryService.findReceiptsAndImportsForProductionOrder.mockImplementation(
        async (params: any) => {
          const excluded = new Set<number>(params.excludeReceiptIds || []);
          return {
            draftReceipts: [],
            completedReceipts: excluded.has(sharedReceipt.id) ? [] : [sharedReceipt],
            existingStockImports: [],
          };
        },
      );

      // 1. Complete LSX-01 by reconciling PNK-001
      const c1 = await harness.service.finishProduction(1, { receipt_id: 77 });
      expect(c1.completion_receipt_id).toBe(77);
      expect(harness.inventoryService.adjustStock).not.toHaveBeenCalled();

      // 2. Preview for LSX-02 does NOT require reconciling PNK-001 again
      const preview2 = await harness.service.getCompletionPreview(2);
      expect(preview2.can_complete).toBe(true);
      expect(preview2.requires_reconciliation).toBe(false);
      expect(preview2.existing_completed_receipts).toEqual([]);

      // 3. Passing PNK-001 explicitly to LSX-02 is still blocked with 409 ConflictException
      await expect(
        harness.service.finishProduction(2, { receipt_id: 77 }),
      ).rejects.toThrow(ConflictException);

      // 4. Completing LSX-02 normally succeeds and imports its 50 units
      const c2 = await harness.service.finishProduction(2, { received_quantity: 50 });
      expect(c2.status).toBe('COMPLETED');
      expect(c2.actual_received_quantity).toBe(50);
      expect(harness.inventoryService.adjustStock).toHaveBeenCalledTimes(1);
    });
  });
});
