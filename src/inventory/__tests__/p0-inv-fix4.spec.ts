jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';
import { ProductionService } from '../../production/production.service';
import { GoodsIssueDeliveryMode, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { PfoStatus } from '../../planning/pfo.entity';

describe('P0-INV-FIX4: F1 direct PXK confirmed before startProduction', () => {
  function matchesIn(val: any, cond: any): boolean {
    if (cond == null) return true;
    if (typeof cond === 'object' && cond['@instanceof'] && Array.isArray(cond.value)) {
      return cond.value.map(Number).includes(Number(val));
    }
    if (typeof cond === 'object' && Array.isArray(cond._value)) {
      return cond._value.map(Number).includes(Number(val));
    }
    if (typeof cond === 'object' && Array.isArray(cond.value)) {
      return cond.value.map(Number).includes(Number(val));
    }
    return Number(val) === Number(cond);
  }

  function createF1Harness(bomsBySku: Record<string, Array<{ material_id: number; quantity: number }>>) {
    const locks: string[] = [];
    const state = {
      pfos: [{ id: 5, code: 'PFO-5', status: PfoStatus.MATERIAL_PREP, sales_order_id: 50 }] as any[],
      orders: [] as any[],
      products: [{ id: 10, sku: 'SP-10', name: 'Sản phẩm Demo' }] as any[],
      materials: [
        { id: 50, code: 'NPL-50', name: 'Vải chính', cost_price: 0, quantity_in_stock: 100 },
        { id: 51, code: 'NPL-51', name: 'Chỉ may', cost_price: 0, quantity_in_stock: 100 },
        { id: 52, code: 'NPL-52', name: 'Cúc áo', cost_price: 0, quantity_in_stock: 100 },
      ] as any[],
      warehouses: [
        { id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] },
      ] as any[],
      stocks: [
        { id: 1, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 50, quantity: 100 },
        { id: 2, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 51, quantity: 100 },
        { id: 3, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 52, quantity: 100 },
      ] as any[],
      supplierStocks: [] as any[],
      supplierTxs: [] as any[],
      histories: [] as any[],
      issues: [] as any[],
      issueItems: [] as any[],
      allocations: [] as any[],
      nextIssueId: 200,
      nextItemId: 2000,
      nextAllocId: 1,
    };

    const giRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (g: any) => {
        if (!g.id) {
          const created = { ...g, id: state.nextIssueId++ };
          state.issues.push(created);
          return created;
        }
        const idx = state.issues.findIndex((x) => Number(x.id) === Number(g.id));
        if (idx >= 0) {
          state.issues[idx] = { ...state.issues[idx], ...g };
          return state.issues[idx];
        }
        state.issues.push(g);
        return g;
      }),
      find: jest.fn(async ({ where }: any) => {
        const clauses = Array.isArray(where) ? where : [where];
        return state.issues
          .filter((gi) =>
            clauses.some((c: any) => {
              if (c.production_order_id != null && Number(gi.production_order_id) !== Number(c.production_order_id)) return false;
              if (c.pfo_id != null && Number(gi.pfo_id) !== Number(c.pfo_id)) return false;
              if (c.po_id != null && !matchesIn(gi.po_id, c.po_id)) return false;
              if (c.status != null) {
                if (typeof c.status === 'string') return gi.status === c.status;
                if (Array.isArray(c.status.value)) return c.status.value.includes(gi.status);
                if (Array.isArray(c.status._value)) return c.status._value.includes(gi.status);
              }
              return true;
            }),
          )
          .map((gi) => ({
            ...gi,
            items: state.issueItems
              .filter((it) => Number(it.issue_id) === Number(gi.id))
              .map((it) => ({ ...it })),
          }));
      }),
      findOne: jest.fn(async ({ where, relations, lock }: any) => {
        if (lock) locks.push(`GoodsIssue:${where?.id}`);
        const found = where?.id != null
          ? state.issues.find((g) => Number(g.id) === Number(where.id))
          : where?.code != null
            ? state.issues.find((g) => g.code === where.code)
            : null;
        if (!found) return null;
        const copy = { ...found };
        if (relations?.includes('items')) {
          copy.items = state.issueItems
            .filter((it) => Number(it.issue_id) === Number(found.id))
            .map((it) => ({ ...it, material: state.materials.find((m) => m.id === it.material_id) }));
        }
        return copy;
      }),
    };

    const giItemRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`GoodsIssueItem:issue=${where?.issue_id}`);
        return state.issueItems
          .filter((it) => (where?.issue_id != null ? Number(it.issue_id) === Number(where.issue_id) : true))
          .sort((a, b) => a.id - b.id)
          .map((it) => ({ ...it }));
      }),
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`GoodsIssueItem:${where?.id}`);
        const it = state.issueItems.find((x) => Number(x.id) === Number(where.id));
        return it ? { ...it } : null;
      }),
      save: jest.fn(async (rows: any) => {
        const list = Array.isArray(rows) ? rows : [rows];
        const saved = list.map((it) => {
          if (!it.id) {
            const created = { allocated_quantity: 0, ...it, id: state.nextItemId++ };
            state.issueItems.push(created);
            return { ...created };
          }
          const idx = state.issueItems.findIndex((x) => Number(x.id) === Number(it.id));
          if (idx >= 0) {
            state.issueItems[idx] = { ...state.issueItems[idx], ...it };
            return { ...state.issueItems[idx] };
          }
          state.issueItems.push({ ...it });
          return { ...it };
        });
        return Array.isArray(rows) ? saved : saved[0];
      }),
    };

    const allocRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where }: any) =>
        state.allocations
          .filter((a) => {
            if (where?.goods_issue_item_id != null && !matchesIn(a.goods_issue_item_id, where.goods_issue_item_id)) {
              return false;
            }
            if (where?.production_order_id != null && Number(a.production_order_id) !== Number(where.production_order_id)) {
              return false;
            }
            return true;
          })
          .map((a) => ({ ...a })),
      ),
      save: jest.fn(async (rows: any) => {
        const list = Array.isArray(rows) ? rows : [rows];
        for (const r of list) {
          // Enforce unique constraint (production_order_id, goods_issue_item_id) like DB
          const existingIdx = state.allocations.findIndex(
            (a) =>
              Number(a.production_order_id) === Number(r.production_order_id) &&
              Number(a.goods_issue_item_id) === Number(r.goods_issue_item_id),
          );
          if (existingIdx >= 0) {
            if (!r.id) {
              throw new Error('duplicate key value violates unique constraint "UQ_prod_order_issue_alloc"');
            }
            state.allocations[existingIdx] = { ...state.allocations[existingIdx], ...r };
          } else {
            state.allocations.push({ id: state.nextAllocId++, ...r });
          }
        }
        return rows;
      }),
    };

    const warehouseRepo: any = {
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`Warehouse:${where?.code}`);
        return state.warehouses.find((w) => w.code === where.code) || null;
      }),
    };

    const materialRepo: any = {
      find: jest.fn(async () => state.materials),
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`Material:${where?.id}`);
        return state.materials.find((m) => Number(m.id) === Number(where.id)) || null;
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const m = state.materials.find((x) => Number(x.id) === Number(id));
        if (m) Object.assign(m, patch);
        return { affected: 1 };
      }),
    };

    const stockRepo: any = {
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`InventoryStock:${where?.warehouse_code}:${where?.item_id}`);
        return (
          state.stocks.find(
            (s) =>
              s.warehouse_code === where.warehouse_code &&
              s.item_type === where.item_type &&
              Number(s.item_id) === Number(where.item_id),
          ) || null
        );
      }),
      find: jest.fn(async ({ where }: any) =>
        state.stocks.filter(
          (s) => s.item_type === where.item_type && Number(s.item_id) === Number(where.item_id),
        ),
      ),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (s: any) => {
        const idx = state.stocks.findIndex(
          (x) =>
            x.warehouse_code === s.warehouse_code &&
            x.item_type === s.item_type &&
            Number(x.item_id) === Number(s.item_id),
        );
        if (idx >= 0) state.stocks[idx] = { ...state.stocks[idx], ...s };
        else state.stocks.push({ ...s });
        return s;
      }),
    };

    const supplierStockRepo: any = {
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`SupplierStock:${where?.supplier_id}:${where?.material_id}`);
        return (
          state.supplierStocks.find(
            (s) =>
              Number(s.supplier_id) === Number(where.supplier_id) &&
              Number(s.material_id) === Number(where.material_id),
          ) || null
        );
      }),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (s: any) => {
        const idx = state.supplierStocks.findIndex(
          (x) =>
            Number(x.supplier_id) === Number(s.supplier_id) &&
            Number(x.material_id) === Number(s.material_id),
        );
        if (idx >= 0) state.supplierStocks[idx] = { ...state.supplierStocks[idx], ...s };
        else state.supplierStocks.push({ ...s });
        return s;
      }),
    };

    const supplierTxRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (t: any) => {
        state.supplierTxs.push({ ...t });
        return t;
      }),
    };

    const historyRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (h: any) => {
        state.histories.push({ ...h });
        return h;
      }),
    };

    const prodRepo: any = {
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`ProductionOrder:${where?.id}`);
        const o = state.orders.find((x) => Number(x.id) === Number(where.id));
        return o ? { ...o } : null;
      }),
      find: jest.fn(async ({ where }: any) =>
        state.orders.filter((x) => Number(x.pfo_id) === Number(where.pfo_id)).map((x) => ({ ...x })),
      ),
      save: jest.fn(async (o: any) => {
        const idx = state.orders.findIndex((x) => Number(x.id) === Number(o.id));
        if (idx >= 0) state.orders[idx] = { ...state.orders[idx], ...o };
        return o;
      }),
    };

    const pfoRepo: any = {
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`PFO:${where?.id}`);
        const p = state.pfos.find((x) => Number(x.id) === Number(where.id));
        return p ? { ...p } : null;
      }),
      save: jest.fn(async (p: any) => {
        const idx = state.pfos.findIndex((x) => Number(x.id) === Number(p.id));
        if (idx >= 0) state.pfos[idx] = { ...state.pfos[idx], ...p };
        return p;
      }),
    };

    const soRepo: any = {
      findOne: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`SalesOrder:${where?.id}`);
        return { id: where.id };
      }),
    };
    const soItemRepo: any = {
      find: jest.fn(async ({ where, lock }: any) => {
        if (lock) locks.push(`SalesOrderItem:${where?.order_id}`);
        return [];
      }),
    };

    const manager: any = {
      findOne: jest.fn(async (entity: any, opts: any) => {
        const name = entity?.name || entity;
        if (name === 'ProductionFulfillmentOrder') return pfoRepo.findOne(opts);
        return null;
      }),
      update: jest.fn(async (entity: any, idOrWhere: any, patch: any) => {
        const name = entity?.name || entity;
        if (name === 'ProductionFulfillmentOrder') {
          const p = state.pfos.find((x) => Number(x.id) === Number(idOrWhere));
          if (p) Object.assign(p, patch);
        }
        return { affected: 1 };
      }),
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || entity;
        if (name === 'GoodsIssue') return giRepo;
        if (name === 'GoodsIssueItem') return giItemRepo;
        if (name === 'ProductionOrderIssueAllocation') return allocRepo;
        if (name === 'PurchaseOrder') return { find: jest.fn(async () => []), findOne: jest.fn(async () => null) };
        if (name === 'ProductionOrder') return prodRepo;
        if (name === 'ProductionFulfillmentOrder') return pfoRepo;
        if (name === 'SalesOrder') return soRepo;
        if (name === 'SalesOrderItem') return soItemRepo;
        if (name === 'Product') return { findOne: jest.fn(async ({ where }: any) => state.products.find((p) => Number(p.id) === Number(where.id)) || null) };
        if (name === 'Warehouse') return warehouseRepo;
        if (name === 'BOM') return { find: async ({ where }) => {
          const product = state.products.find(p => p.id === where.product_id);
          return bomsBySku[product.sku] || [];
        } };
        if (['ProductRouting', 'ProductLogistics', 'ProductComponent'].includes(name)) return { find: async () => [] };
        if (name === 'Material') return materialRepo;
        if (name === 'InventoryStock') return stockRepo;
        if (name === 'StockHistory') return historyRepo;
        if (name === 'SupplierStock') return supplierStockRepo;
        if (name === 'SupplierTransaction') return supplierTxRepo;
        return null;
      }),
    };

    giRepo.manager = { getRepository: manager.getRepository, transaction: jest.fn(async (cb: any) => cb(manager)) };
    prodRepo.manager = { getRepository: manager.getRepository, transaction: jest.fn(async (cb: any) => cb(manager)) };

    const invService = new InventoryService(
      historyRepo, stockRepo, {} as any, materialRepo, {} as any, {} as any,
      {} as any, {} as any, { find: jest.fn(async () => []), findOne: jest.fn(async () => null) } as any,
      {} as any, {} as any, giRepo, giItemRepo, supplierStockRepo, supplierTxRepo,
      { getProductBOM: jest.fn(async () => []) } as any,
      {
        resolveAccountingDate: jest.fn(async (date: string) => {
          locks.push(`Period:${date}`);
          return { date: '2026-06-01', adjustedFromDate: date, adjustedFromPeriod: '2026-05' };
        }),
        createTransaction: jest.fn(),
      } as any,
      { findOne: jest.fn(async () => ({ code: 'PFO-5', sales_order: { order_code: 'SO-50' } })) } as any,
      warehouseRepo,
    );

    const prodService = new ProductionService(
      prodRepo, {} as any, {} as any, {} as any, invService,
      { getProductBOM: jest.fn(async (sku: string) => bomsBySku[sku] || []) } as any,
    );

    return { state, locks, invService, prodService, manager };
  }

  it('xuất từ yêu cầu khóa kỳ trước kế hoạch, đơn bán, yêu cầu và nguyên liệu', async () => {
    const h = createF1Harness({});
    const getRepo = h.manager.getRepository.getMockImplementation();
    const reqRepo = {
      findOne: async ({ lock }: any) => {
        if (lock) h.locks.push('requirement');
        return { id: 8, pfo_id: 5, material_id: 50, planned_quantity: 10, issued_quantity: 0 };
      },
    };
    h.manager.getRepository.mockImplementation(entity =>
      entity === 'PfoMaterialRequirement' ? reqRepo : getRepo(entity),
    );
    await h.invService.issueMaterialForPfoRequirement({ reqId: 8, issueQty: 1, client_request_id: 'demo-8' });
    expect(h.locks.slice(0, 5)).toEqual([
      `Period:${h.state.issues[0].issue_date}`, 'PFO:5', 'SalesOrder:50', 'SalesOrderItem:50', 'requirement',
    ]);
    expect(h.locks.indexOf('Material:50')).toBeGreaterThan(4);
  });

  it('F1: direct PXK confirmed before startProduction covers BOM without issuing NPL a second time, and locks in canonical order', async () => {
    const h = createF1Harness({
      'SP-10': [{ material_id: 50, quantity: 0.5 }],
    });
    h.state.orders.push({
      id: 1,
      code: 'LSX-01',
      product_id: 10,
      pfo_id: 5,
      assigned_supplier_id: null,
      quantity: 10, // needs 5 kg material 50
      status: 'PLANNED',
    });
    h.state.issues.push({
      id: 101,
      code: 'PXK-DIRECT-01',
      issue_date: '2026-05-20',
      type: GoodsIssueType.PRODUCTION,
      delivery_mode: GoodsIssueDeliveryMode.PER_ORDER,
      status: GoodsIssueStatus.DRAFT,
      pfo_id: 5,
      po_id: null,
      production_order_id: 1,
      supplier_id: null,
    });
    h.state.issueItems.push({
      id: 1001,
      issue_id: 101,
      material_id: 50,
      quantity: 5,
      allocated_quantity: 0,
    });

    h.state.materials[0].cost_price = 10;
    await h.invService.confirmGoodsIssue(101, 'Thu kho');
    expect((h.invService as any).financeService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-06-01', business_date: '2026-05-20', amount: 50 }), h.manager,
    );

    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(95);
    expect(h.state.issueItems[0].allocated_quantity).toBe(5);
    expect(h.state.allocations).toEqual([
      expect.objectContaining({
        production_order_id: 1,
        goods_issue_id: 101,
        goods_issue_item_id: 1001,
        material_id: 50,
        allocated_quantity: 5,
      }),
    ]);
    // Verify canonical lock order during confirmGoodsIssue
    expect(h.locks).toEqual([
      'Period:2026-05-20',
      'PFO:5',
      'ProductionOrder:1',
      'SalesOrder:50',
      'SalesOrderItem:50',
      'GoodsIssue:101',
      'GoodsIssueItem:issue=101',
      'Warehouse:KHO_NPL',
      'Warehouse:KHO_NPL',
      'Material:50',
      'InventoryStock:KHO_NPL:50',
    ]);

    const started = await h.prodService.startProduction(1, { name: 'Planner' });

    expect(started.status).toBe('IN_PROGRESS');
    // Must NOT create a second PXK or deduct KHO_NPL a second time
    expect(h.state.issues).toHaveLength(1);
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(95);
    expect(h.state.issueItems[0].allocated_quantity).toBe(5);
    expect(h.state.allocations).toHaveLength(1);
  });

  it('F1 variant (partial PXK): partial direct PXK + shared PFO PXK deducts correctly and issues only remaining quantity', async () => {
    const h = createF1Harness({
      'SP-10': [{ material_id: 50, quantity: 1 }],
    });
    h.state.orders.push({
      id: 1,
      code: 'LSX-PARTIAL',
      product_id: 10,
      pfo_id: 5,
      assigned_supplier_id: null,
      quantity: 10, // needs 10 kg material 50
      status: 'PLANNED',
    });
    // Direct PXK: 4 kg
    h.state.issues.push({
      id: 101,
      code: 'PXK-DIRECT-4',
      type: GoodsIssueType.PRODUCTION,
      status: GoodsIssueStatus.DRAFT,
      pfo_id: 5,
      po_id: null,
      production_order_id: 1,
      supplier_id: null,
    });
    h.state.issueItems.push({
      id: 1001,
      issue_id: 101,
      material_id: 50,
      quantity: 4,
      allocated_quantity: 0,
    });
    // Shared PFO PXK already confirmed: 3 kg
    h.state.issues.push({
      id: 102,
      code: 'PXK-SHARED-3',
      type: GoodsIssueType.PRODUCTION,
      status: GoodsIssueStatus.CONFIRMED,
      pfo_id: 5,
      po_id: null,
      production_order_id: null,
      supplier_id: null,
    });
    h.state.issueItems.push({
      id: 1002,
      issue_id: 102,
      material_id: 50,
      quantity: 3,
      allocated_quantity: 0,
    });

    await h.invService.confirmGoodsIssue(101, 'Thu kho');
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(96);

    h.locks.length = 0;
    const started = await h.prodService.startProduction(1, { name: 'Planner' });
    expect(started.status).toBe('IN_PROGRESS');

    // Only remaining 3 kg (10 - 4 - 3) is issued on start
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(93);
    expect(h.state.issues).toHaveLength(3);
    const autoIssue = h.state.issues[2];
    expect(h.locks.slice(0, 2)).toEqual([`Period:${autoIssue.issue_date}`, 'PFO:5']);
    expect(h.locks.filter(lock => lock.startsWith('Period:'))).toHaveLength(1);
    const autoItems = h.state.issueItems.filter((it) => it.issue_id === autoIssue.id);
    expect(autoItems).toHaveLength(1);
    expect(autoItems[0]).toMatchObject({ material_id: 50, quantity: 3, allocated_quantity: 3 });

    // No line exceeds its own quantity
    for (const it of h.state.issueItems) {
      expect(it.allocated_quantity).toBeLessThanOrEqual(it.quantity);
    }
  });

  it('F1 variant (multi-line & excess direct PXK): reconciles multiple lines/materials without over-allocating', async () => {
    const h = createF1Harness({
      'SP-10': [
        { material_id: 50, quantity: 1 }, // needs 5
        { material_id: 51, quantity: 1.6 }, // needs 8
        { material_id: 52, quantity: 0.8 }, // needs 4
      ],
    });
    h.state.orders.push({
      id: 1,
      code: 'LSX-MULTI',
      product_id: 10,
      pfo_id: 5,
      assigned_supplier_id: 7,
      quantity: 5,
      status: 'PLANNED',
    });
    h.state.issues.push({
      id: 101,
      code: 'PXK-GC-MULTI',
      type: GoodsIssueType.OUTSOURCING,
      status: GoodsIssueStatus.DRAFT,
      pfo_id: 5,
      po_id: null,
      production_order_id: 1,
      supplier_id: 7,
    });
    h.state.issueItems.push(
      { id: 1001, issue_id: 101, material_id: 50, quantity: 7, allocated_quantity: 0 }, // excess over 5 needed
      { id: 1002, issue_id: 101, material_id: 51, quantity: 3, allocated_quantity: 0 }, // partial 3 + 2 = 5 of 8
      { id: 1003, issue_id: 101, material_id: 51, quantity: 2, allocated_quantity: 0 },
    );

    await h.invService.confirmGoodsIssue(101, 'Thu kho');
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(93);
    expect(h.state.stocks.find((s) => s.item_id === 51).quantity).toBe(95);
    expect(h.state.stocks.find((s) => s.item_id === 52).quantity).toBe(100);

    await h.prodService.startProduction(1, { name: 'Planner' });

    // M50: 0 additional; M51: 3 additional (8 - 3 - 2); M52: 4 additional
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(93);
    expect(h.state.stocks.find((s) => s.item_id === 51).quantity).toBe(92);
    expect(h.state.stocks.find((s) => s.item_id === 52).quantity).toBe(96);

    const autoIssue = h.state.issues[1];
    const autoItems = h.state.issueItems.filter((it) => it.issue_id === autoIssue.id);
    expect(autoItems).toEqual([
      expect.objectContaining({ material_id: 51, quantity: 3, allocated_quantity: 3 }),
      expect.objectContaining({ material_id: 52, quantity: 4, allocated_quantity: 4 }),
    ]);
    expect(h.state.issueItems.find((it) => it.id === 1001).allocated_quantity).toBe(7);
    expect(h.state.issueItems.find((it) => it.id === 1002).allocated_quantity).toBe(3);
    expect(h.state.issueItems.find((it) => it.id === 1003).allocated_quantity).toBe(2);
  });

  it('F1 variant (idempotency & calling start twice): pool/direct allocation and startProduction do not duplicate allocations or issues', async () => {
    const h = createF1Harness({
      'SP-10': [{ material_id: 50, quantity: 1 }],
    });
    h.state.orders.push({
      id: 1,
      code: 'LSX-IDEM',
      product_id: 10,
      pfo_id: 5,
      assigned_supplier_id: null,
      quantity: 5,
      status: 'PLANNED',
    });
    h.state.issues.push({
      id: 101,
      code: 'PXK-IDEM',
      type: GoodsIssueType.PRODUCTION,
      status: GoodsIssueStatus.DRAFT,
      pfo_id: null,
      po_id: null,
      production_order_id: 1,
      supplier_id: null,
    });
    h.state.issueItems.push({
      id: 1001,
      issue_id: 101,
      material_id: 50,
      quantity: 5,
      allocated_quantity: 0,
    });

    const confirmed = await h.invService.confirmGoodsIssue(101, 'Thu kho');
    // Calling allocateDirectGoodsIssue again is idempotent (no duplicate key error, no over-allocation)
    await (h.invService as any).allocateDirectGoodsIssue(confirmed, h.manager);
    expect(h.state.allocations).toHaveLength(1);
    expect(h.state.issueItems[0].allocated_quantity).toBe(5);

    // Calling allocateProductionOrderIssuePool twice directly returns itemsToIssue=[] both times
    const pool1 = await h.invService.allocateProductionOrderIssuePool(
      { productionOrderId: 1, pfoId: 5, plannedItems: [{ material_id: 50, quantity: 5 }] },
      h.manager,
    );
    const pool2 = await h.invService.allocateProductionOrderIssuePool(
      { productionOrderId: 1, pfoId: 5, plannedItems: [{ material_id: 50, quantity: 5 }] },
      h.manager,
    );
    expect(pool1.itemsToIssue).toEqual([]);
    expect(pool2.itemsToIssue).toEqual([]);
    expect(h.state.allocations).toHaveLength(1);

    h.state.orders[0].assigned_supplier_id = 15;
    await expect(h.prodService.startProduction(1, { name: 'Planner' })).rejects.toThrow(/đã được cấp NPL/);
    expect(h.state.issues).toHaveLength(1);
    expect(h.state.stocks.find(s => s.item_id === 50).quantity).toBe(95);
    h.state.orders[0].assigned_supplier_id = null;

    // First startProduction succeeds without issuing stock again
    const started = await h.prodService.startProduction(1, { name: 'Planner' });
    expect(started.status).toBe('IN_PROGRESS');
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(95);
    expect(h.state.issues).toHaveLength(1);

    // Second startProduction rejects cleanly and leaves stock & allocations untouched
    await expect(h.prodService.startProduction(1, { name: 'Planner' })).rejects.toThrow(BadRequestException);
    expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(95);
    expect(h.state.issues).toHaveLength(1);
    expect(h.state.allocations).toHaveLength(1);
  });
});
