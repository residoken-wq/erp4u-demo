/**
 * Harness dùng chung cho các spec luồng LSX (dựng InventoryService + ProductionService thật trên repo giả lập).
 * Tách từ golive-fix12.spec.ts; spec gọi harness phải tự jest.mock inventory-lock.helper như golive-fix12.
 */
import { InventoryService } from '../../inventory/inventory.service';
import { ProductionService } from '../production.service';
import { PlanningService } from '../../planning/planning.service';

// Tránh import enum từ entity gói khác (module-boundaries guard): dùng literal.
const PfoStatus = { MATERIAL_PREP: 'MATERIAL_PREP' } as const;

export function matchesWhere(row: any, where: any): boolean {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((clause) => matchesWhere(row, clause));
  return Object.entries(where).every(([k, v]) => {
    if (v === undefined) return true;
    if (v && typeof v === 'object' && '@instanceof' in v) {
      if (Array.isArray((v as any)._value)) return (v as any)._value.includes(row[k]);
      if (Array.isArray((v as any).value)) return (v as any).value.includes(row[k]);
    }
    if (v && typeof v === 'object' && Array.isArray((v as any)._value)) {
      return (v as any)._value.includes(row[k]);
    }
    if (v && typeof v === 'object' && Array.isArray((v as any).value)) {
      return (v as any).value.includes(row[k]);
    }
    if (v === null) return row[k] == null;
    return row[k] === v;
  });
}

export function buildFix12Harness() {
  const advisoryLocks: Array<{ ns: number; key: string }> = [];
  const state = {
    pfos: [
      { id: 10, code: 'PFO-DEMO-10', status: PfoStatus.MATERIAL_PREP, sales_order_id: 500, progress: 0 },
    ] as any[],
    pfoReqs: [
      {
        id: 101,
        pfo_id: 10,
        material_id: 50,
        material_code: 'NPL-50',
        planned_quantity: 20,
        issued_quantity: 0,
      },
    ] as any[],
    milestones: [] as any[],
    orders: [
      {
        id: 1,
        code: 'LSX-DEMO-01',
        product_id: 20,
        pfo_id: 10,
        assigned_supplier_id: null,
        quantity: 10,
        status: 'PLANNED',
        actual_received_quantity: null,
        bom_snapshot: [{ material_id: 50, quantity: 2, waste_percent: 0 }],
      },
    ] as any[],
    workOrders: [] as any[],
    steps: [] as any[],
    assignments: [] as any[],
    products: [{ id: 20, sku: 'SP-DEMO-20', name: 'Áo Demo 01', cost_price: 50000, quantity_in_stock: 0 }] as any[],
    materials: [{ id: 50, code: 'NPL-50', name: 'Vải Demo 01', cost_price: 10000, quantity_in_stock: 100 }] as any[],
    warehouses: [
      { id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] },
      { id: 2, code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] },
    ] as any[],
    stocks: [
      { id: 1, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 50, quantity: 100 },
      { id: 2, warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 20, quantity: 0 },
    ] as any[],
    histories: [] as any[],
    issues: [] as any[],
    issueItems: [] as any[],
    issueAllocs: [] as any[],
    receipts: [] as any[],
    receiptItems: [] as any[],
    receiptAllocs: [] as any[],
    consumptions: [] as any[],
    consumptionItems: [] as any[],
    qcRecords: [] as any[],
    pos: [] as any[],
    poItems: [] as any[],
    nextId: 1000,
  };

  function makeRepo(list: any[], hydrate?: (row: any, relations?: string[]) => any) {
    const repo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where, relations }: any = {}) =>
        list
          .filter((r) => matchesWhere(r, where))
          .map((r) => (hydrate ? hydrate({ ...r }, relations) : { ...r })),
      ),
      findOne: jest.fn(async ({ where, relations, order }: any = {}) => {
        let matches = list.filter((r) => matchesWhere(r, where));
        if (order?.id === 'DESC') matches = [...matches].sort((a, b) => b.id - a.id);
        const found = matches[0];
        if (!found) return null;
        return hydrate ? hydrate({ ...found }, relations) : { ...found };
      }),
      save: jest.fn(async (data: any) => {
        const items = Array.isArray(data) ? data : [data];
        const saved = items.map((row) => {
          if (!row.id) {
            const created = { ...row, id: ++state.nextId };
            list.push(created);
            return hydrate ? hydrate({ ...created }) : { ...created };
          }
          const idx = list.findIndex((x) => Number(x.id) === Number(row.id));
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...row };
            return hydrate ? hydrate({ ...list[idx] }) : { ...list[idx] };
          }
          list.push({ ...row });
          return hydrate ? hydrate({ ...row }) : { ...row };
        });
        return Array.isArray(data) ? saved : saved[0];
      }),
      update: jest.fn(async (idOrWhere: any, patch: any) => {
        for (const r of list) {
          if (typeof idOrWhere === 'number' ? r.id === idOrWhere : matchesWhere(r, idOrWhere)) {
            Object.assign(r, patch);
          }
        }
        return { affected: 1 };
      }),
      delete: jest.fn(async (id: number) => {
        const idx = list.findIndex((r) => Number(r.id) === Number(id));
        if (idx >= 0) list.splice(idx, 1);
        return { affected: idx >= 0 ? 1 : 0 };
      }),
      remove: jest.fn(async (rows: any) => {
        const arr = Array.isArray(rows) ? rows : [rows];
        for (const row of arr) {
          const idx = list.findIndex((r) => Number(r.id) === Number(row.id));
          if (idx >= 0) list.splice(idx, 1);
        }
      }),
    };
    return repo;
  }

  const pfoRepo = makeRepo(state.pfos, (pfo, relations) => ({
    ...pfo,
    ...(relations?.includes('milestones')
      ? { milestones: state.milestones.filter((m) => m.pfo_id === pfo.id) }
      : {}),
  }));
  const pfoReqRepo = makeRepo(state.pfoReqs);
  const milestoneRepo = makeRepo(state.milestones);
  const prodRepo = makeRepo(state.orders, (o, relations) => ({
    ...o,
    ...(relations?.includes('product')
      ? { product: state.products.find((p) => p.id === o.product_id) }
      : {}),
    ...(relations?.includes('pfo') ? { pfo: state.pfos.find((p) => p.id === o.pfo_id) } : {}),
    ...(relations?.includes('work_orders')
      ? {
          work_orders: state.workOrders
            .filter((w) => w.production_order_id === o.id)
            .map((w) => ({
              ...w,
              steps: state.steps.filter((s) => s.work_order_id === w.id),
            })),
        }
      : {}),
  }));
  const woRepo = makeRepo(state.workOrders, (w, relations) => ({
    ...w,
    ...(relations?.includes('steps')
      ? { steps: state.steps.filter((s) => s.work_order_id === w.id) }
      : {}),
  }));
  const stepRepo = makeRepo(state.steps, (s, relations) => ({
    ...s,
    ...(relations?.includes('work_order')
      ? { work_order: state.workOrders.find((w) => w.id === s.work_order_id) || null }
      : {}),
  }));
  const assignRepo = makeRepo(state.assignments);
  const productRepo = makeRepo(state.products);
  const materialRepo = makeRepo(state.materials);
  const warehouseRepo = makeRepo(state.warehouses);
  const stockRepo = makeRepo(state.stocks);
  const historyRepo = makeRepo(state.histories);
  const giRepo = makeRepo(state.issues, (gi, relations) => ({
    ...gi,
    ...(relations?.includes('items')
      ? {
          items: state.issueItems
            .filter((it) => it.issue_id === gi.id)
            .map((it) => ({
              ...it,
              material: state.materials.find((m) => m.id === it.material_id),
            })),
        }
      : {}),
  }));
  const giItemRepo = makeRepo(state.issueItems);
  const issueAllocRepo = makeRepo(state.issueAllocs);
  const receiptRepo = makeRepo(state.receipts, (r, relations) => ({
    ...r,
    ...(relations?.includes('items')
      ? { items: state.receiptItems.filter((it) => it.receipt_id === r.id) }
      : {}),
  }));
  receiptRepo.createQueryBuilder = jest.fn(() => {
    const qb: any = {
      leftJoinAndSelect: jest.fn(() => qb),
      where: jest.fn(() => qb),
      andWhere: jest.fn(() => qb),
      orderBy: jest.fn(() => qb),
      addOrderBy: jest.fn(() => qb),
      getMany: jest.fn(async () => []),
    };
    return qb;
  });
  const receiptItemRepo = makeRepo(state.receiptItems);
  const receiptAllocRepo = makeRepo(state.receiptAllocs);
  const consRepo = makeRepo(state.consumptions, (c, relations) => ({
    ...c,
    ...(relations?.includes('items')
      ? { items: state.consumptionItems.filter((it) => it.consumption_id === c.id) }
      : {}),
  }));
  const consItemRepo = makeRepo(state.consumptionItems);
  const qcRepo = makeRepo(state.qcRecords);
  const poRepo = makeRepo(state.pos);
  const poItemRepo = makeRepo(state.poItems);
  const soItemRepo = makeRepo([]);
  const soRepo = makeRepo([{ id: 500, status: 'CONFIRMED' }]);

  const repoByName: Record<string, any> = {
    ProductionFulfillmentOrder: pfoRepo,
    PfoMaterialRequirement: pfoReqRepo,
    PfoMilestone: milestoneRepo,
    ProductionOrder: prodRepo,
    WorkOrder: woRepo,
    WorkOrderStep: stepRepo,
    OutsourcingAssignment: assignRepo,
    Product: productRepo,
    Material: materialRepo,
    Warehouse: warehouseRepo,
    InventoryStock: stockRepo,
    StockHistory: historyRepo,
    GoodsIssue: giRepo,
    GoodsIssueItem: giItemRepo,
    ProductionOrderIssueAllocation: issueAllocRepo,
    GoodsReceipt: receiptRepo,
    GoodsReceiptItem: receiptItemRepo,
    ProductionOrderReceiptAllocation: receiptAllocRepo,
    ProductionConsumption: consRepo,
    ProductionConsumptionItem: consItemRepo,
    PfoQcRecord: qcRepo,
    PurchaseOrder: poRepo,
    PurchaseOrderItem: poItemRepo,
    SalesOrder: soRepo,
    SalesOrderItem: soItemRepo,
    // Nguồn định mức rỗng cho freezeStandardCost (tự chuyển PLANNED → IN_PROGRESS)
    BOM: { find: async () => [] },
    ProductRouting: { find: async () => [] },
    ProductLogistics: { find: async () => [] },
    ProductComponent: { find: async () => [] },
  };

  const manager: any = {
    connection: { options: { type: 'postgres' } },
    query: jest.fn(async (sql: string, params: any[]) => {
      if (sql.includes('pg_advisory_xact_lock')) {
        advisoryLocks.push({ ns: params[0], key: params[1] });
      }
      return [];
    }),
    getRepository: jest.fn((entity: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repoByName[name] ?? null;
    }),
    findOne: jest.fn(async (entity: any, opts: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repoByName[name]?.findOne(opts) ?? null;
    }),
    update: jest.fn(async (entity: any, where: any, patch: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repoByName[name]?.update(where, patch) ?? { affected: 0 };
    }),
  };

  const txWrapper = {
    getRepository: manager.getRepository,
    transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
  };
  for (const r of Object.values(repoByName)) {
    r.manager = txWrapper;
  }

  const invService = new InventoryService(
    historyRepo,
    stockRepo,
    productRepo,
    materialRepo,
    receiptRepo,
    receiptItemRepo,
    {} as any,
    {} as any,
    poRepo,
    poItemRepo,
    {} as any,
    giRepo,
    giItemRepo,
    makeRepo([]),
    makeRepo([]),
    { getProductBOM: jest.fn(async () => []) } as any,
    { createTransaction: jest.fn() } as any,
    { findOne: jest.fn(async () => null) } as any,
    undefined,
    undefined,
    undefined,
    { assertActiveWarehouse: jest.fn(async (code: string) => state.warehouses.find((w) => w.code === code)), assertAllowedItemType: jest.fn() } as any,
  );

  const prodService = new ProductionService(
    prodRepo,
    woRepo,
    stepRepo,
    assignRepo,
    invService,
    { getProductBOM: jest.fn(async () => [{ material_id: 50, quantity: 2, waste_percent: 0 }]), getRoutings: jest.fn(async () => []) } as any,
    consRepo,
  );

  const planningService = new PlanningService(
    pfoRepo,
    qcRepo,
    soRepo,
    soItemRepo,
    poRepo,
    poItemRepo,
    woRepo,
    {} as any,
    {} as any,
    invService,
    {} as any,
  );

  return { state, advisoryLocks, manager, invService, prodService, planningService };
}
