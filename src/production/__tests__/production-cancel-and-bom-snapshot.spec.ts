jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);

import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { InventoryService } from '../../inventory/inventory.service';
import { GoodsIssueDeliveryMode, GoodsIssueStatus, GoodsIssueType } from '../../inventory/entities/goods-issue.entity';
import { GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import { ProductionService } from '../production.service';
import { ProductionController } from '../production.controller';
import { PfoStatus } from '../../planning/pfo.entity';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';

function unwrapInValues(cond: any): any[] | null {
  if (cond == null || typeof cond !== 'object') return null;
  if (Array.isArray(cond.value)) return cond.value;
  if (Array.isArray(cond._value)) return cond._value;
  return null;
}

function matchCondition(val: any, cond: any): boolean {
  if (cond === undefined) return true;
  if (cond === null) return val == null;
  const inVals = unwrapInValues(cond);
  if (inVals) return inVals.map(String).includes(String(val));
  if (typeof cond === 'object' && cond._type === 'isNull') return val == null;
  if (typeof cond === 'object' && cond._type === 'not') {
    return !matchCondition(val, cond._value ?? cond.value);
  }
  return String(val) === String(cond);
}

describe('GOLIVE-FIX8 — Cancellation & BOM Snapshot with Waste Percent (33-01 & 33-05)', () => {
  function createHarness(options?: {
    initialBomsBySku?: Record<string, Array<{ material_id: number; quantity: number; waste_percent?: number; material?: any }>>;
    initialMaterialStock?: number;
    materialCostPrice?: number;
  }) {
    let bomsBySku = structuredClone(
      options?.initialBomsBySku ?? {
        'SP-10': [
          {
            material_id: 50,
            quantity: 2,
            waste_percent: 10,
            material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
          },
        ],
      },
    );

    const state = {
      pfos: [{ id: 5, code: 'PFO-5', status: PfoStatus.MATERIAL_PREP, sales_order_id: 50, sales_order: { id: 50, order_code: 'SO-DEMO' } }] as any[],
      orders: [] as any[],
      products: [{ id: 10, sku: 'SP-10', name: 'Áo sơ mi Demo', unit: 'Cái', cost_price: 0 }] as any[],
      materials: [
        {
          id: 50,
          code: 'NPL-50',
          name: 'Vải chính',
          unit: 'Mét',
          cost_price: options?.materialCostPrice ?? 20000,
          quantity_in_stock: options?.initialMaterialStock ?? 100,
        },
      ] as any[],
      warehouses: [
        { id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] },
        { id: 2, code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] },
      ] as any[],
      stocks: [
        { id: 1, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 50, quantity: options?.initialMaterialStock ?? 100 },
        { id: 2, warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 10, quantity: 0 },
      ] as any[],
      supplierStocks: [] as any[],
      supplierTxs: [] as any[],
      pfoRequirements: [] as any[],
      suppliers: [{ id: 15, name: 'Xưởng Gia Công Demo', debt: 0 }] as any[],
      pos: [] as any[],
      poItems: [] as any[],
      receipts: [] as any[],
      receiptItems: [] as any[],
      receiptAllocations: [] as any[],
      histories: [] as any[],
      issues: [] as any[],
      issueItems: [] as any[],
      issueAllocations: [] as any[],
      consumptions: [] as any[],
      consumptionItems: [] as any[],
      transactions: [] as any[],
      nextOrderId: 1,
      nextIssueId: 100,
      nextIssueItemId: 1000,
      nextIssueAllocId: 1,
      nextHistoryId: 500,
      nextConsumptionId: 300,
      nextConsumptionItemId: 3000,
      nextTxId: 700,
      nextReceiptId: 800,
      nextReceiptItemId: 8000,
    };

    const prodRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      findOne: jest.fn(async ({ where }: any) => {
        const o = where?.id != null
          ? state.orders.find((x) => Number(x.id) === Number(where.id))
          : where?.code != null
            ? state.orders.find((x) => x.code === where.code)
            : null;
        if (!o) return null;
        const copy = { ...o };
        copy.product = state.products.find((p) => Number(p.id) === Number(o.product_id)) || null;
        copy.pfo = o.pfo_id != null ? state.pfos.find((p) => Number(p.id) === Number(o.pfo_id)) || null : null;
        return copy;
      }),
      find: jest.fn(async ({ where }: any) => {
        const clauses = Array.isArray(where) ? where : [where || {}];
        return state.orders
          .filter((o) =>
            clauses.some((c: any) => {
              if (c.pfo_id !== undefined && !matchCondition(o.pfo_id, c.pfo_id)) return false;
              if (c.product_id !== undefined && !matchCondition(o.product_id, c.product_id)) return false;
              if (c.assigned_supplier_id !== undefined && !matchCondition(o.assigned_supplier_id, c.assigned_supplier_id)) return false;
              if (c.status !== undefined && !matchCondition(o.status, c.status)) return false;
              return true;
            }),
          )
          .map((o) => ({ ...o }));
      }),
      save: jest.fn(async (o: any) => {
        if (!o.id) {
          const created = { ...o, id: state.nextOrderId++ };
          state.orders.push(created);
          return { ...created };
        }
        const idx = state.orders.findIndex((x) => Number(x.id) === Number(o.id));
        if (idx >= 0) {
          state.orders[idx] = { ...state.orders[idx], ...o };
          return { ...state.orders[idx] };
        }
        state.orders.push({ ...o });
        return { ...o };
      }),
    };

    const giRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      findOne: jest.fn(async ({ where, relations }: any) => {
        const gi = where?.id != null
          ? state.issues.find((x) => Number(x.id) === Number(where.id))
          : where?.code != null
            ? state.issues.find((x) => x.code === where.code)
            : null;
        if (!gi) return null;
        const copy = { ...gi };
        if (relations?.includes('items')) {
          copy.items = state.issueItems
            .filter((it) => Number(it.issue_id) === Number(gi.id))
            .map((it) => ({
              ...it,
              material: it.material_id ? state.materials.find((m) => Number(m.id) === Number(it.material_id)) : undefined,
            }));
        }
        return copy;
      }),
      find: jest.fn(async ({ where }: any) => {
        const clauses = Array.isArray(where) ? where : [where || {}];
        return state.issues
          .filter((gi) =>
            clauses.some((c: any) => {
              if (c.production_order_id !== undefined && !matchCondition(gi.production_order_id, c.production_order_id)) return false;
              if (c.pfo_id !== undefined && !matchCondition(gi.pfo_id, c.pfo_id)) return false;
              if (c.po_id !== undefined && !matchCondition(gi.po_id, c.po_id)) return false;
              if (c.status !== undefined && !matchCondition(gi.status, c.status)) return false;
              return true;
            }),
          )
          .map((gi) => ({
            ...gi,
            items: state.issueItems
              .filter((it) => Number(it.issue_id) === Number(gi.id))
              .map((it) => ({
                ...it,
                material: it.material_id ? state.materials.find((m) => Number(m.id) === Number(it.material_id)) : undefined,
              })),
          }));
      }),
      save: jest.fn(async (gi: any) => {
        if (!gi.id) {
          const created = { ...gi, id: state.nextIssueId++ };
          state.issues.push(created);
          return { ...created };
        }
        const idx = state.issues.findIndex((x) => Number(x.id) === Number(gi.id));
        if (idx >= 0) {
          state.issues[idx] = { ...state.issues[idx], ...gi };
          return { ...state.issues[idx] };
        }
        state.issues.push({ ...gi });
        return { ...gi };
      }),
    };

    const giItemRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where }: any) =>
        state.issueItems
          .filter((it) => (where?.issue_id != null ? Number(it.issue_id) === Number(where.issue_id) : matchCondition(it.id, where?.id)))
          .sort((a, b) => a.id - b.id)
          .map((it) => ({ ...it })),
      ),
      findOne: jest.fn(async ({ where }: any) => {
        const it = state.issueItems.find((x) => Number(x.id) === Number(where?.id));
        return it ? { ...it } : null;
      }),
      save: jest.fn(async (rows: any) => {
        const list = Array.isArray(rows) ? rows : [rows];
        const saved = list.map((it) => {
          if (!it.id) {
            const created = { allocated_quantity: 0, ...it, id: state.nextIssueItemId++ };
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

    const issueAllocRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where }: any) =>
        state.issueAllocations
          .filter((a) => {
            if (where?.production_order_id !== undefined && !matchCondition(a.production_order_id, where.production_order_id)) return false;
            if (where?.goods_issue_item_id !== undefined && !matchCondition(a.goods_issue_item_id, where.goods_issue_item_id)) return false;
            return true;
          })
          .map((a) => ({ ...a })),
      ),
      save: jest.fn(async (rows: any) => {
        const list = Array.isArray(rows) ? rows : [rows];
        for (const r of list) {
          const idx = state.issueAllocations.findIndex(
            (a) =>
              Number(a.production_order_id) === Number(r.production_order_id) &&
              Number(a.goods_issue_item_id) === Number(r.goods_issue_item_id),
          );
          if (idx >= 0) {
            state.issueAllocations[idx] = { ...state.issueAllocations[idx], ...r };
          } else {
            state.issueAllocations.push({ id: state.nextIssueAllocId++, ...r });
          }
        }
        return rows;
      }),
    };

    const receiptRepo: any = {
      findOne: jest.fn(async ({ where, relations }: any) => {
        const r = where?.id != null ? state.receipts.find((x) => Number(x.id) === Number(where.id)) : null;
        if (!r) return null;
        const copy = { ...r };
        if (relations?.includes('items')) {
          copy.items = state.receiptItems.filter((it) => Number(it.receipt_id) === Number(r.id)).map((it) => ({ ...it }));
        }
        if (relations?.includes('purchase_order') && r.po_id != null) {
          const po = state.pos.find((p) => Number(p.id) === Number(r.po_id)) || null;
          copy.purchase_order = po ? { ...po, items: state.poItems.filter((pi) => Number(pi.po_id) === Number(po.id)) } : null;
        }
        return copy;
      }),
      find: jest.fn(async ({ where }: any) => {
        const clauses = Array.isArray(where) ? where : [where || {}];
        return state.receipts
          .filter((r) =>
            clauses.some((c: any) => {
              if (c.status !== undefined && !matchCondition(r.status, c.status)) return false;
              if (c.id !== undefined && !matchCondition(r.id, c.id)) return false;
              if (c.production_order_id !== undefined && !matchCondition(r.production_order_id, c.production_order_id)) {
                const itemsMatch = c.items?.production_order_id != null &&
                  state.receiptItems.some((it) => Number(it.receipt_id) === Number(r.id) && Number(it.production_order_id) === Number(c.items.production_order_id));
                if (!itemsMatch) return false;
              }
              return true;
            }),
          )
          .map((r) => ({
            ...r,
            items: state.receiptItems.filter((it) => Number(it.receipt_id) === Number(r.id)).map((it) => ({ ...it })),
          }));
      }),
      save: jest.fn(async (r: any) => {
        const idx = state.receipts.findIndex((x) => Number(x.id) === Number(r.id));
        if (idx >= 0) state.receipts[idx] = { ...state.receipts[idx], ...r };
        else state.receipts.push({ ...r });
        return r;
      }),
    };

    const receiptItemRepo: any = {
      save: jest.fn(async (it: any) => {
        const idx = state.receiptItems.findIndex((x) => Number(x.id) === Number(it.id));
        if (idx >= 0) state.receiptItems[idx] = { ...state.receiptItems[idx], ...it };
        return it;
      }),
    };

    const receiptAllocRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        state.receiptAllocations.filter(
          (a) => Number(a.production_order_id) === Number(where?.production_order_id),
        ),
      ),
    };

    const poRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        state.pos.filter((p) => {
          if (where?.pfo_id !== undefined && !matchCondition(p.pfo_id, where.pfo_id)) return false;
          if (where?.parent_po_id !== undefined && !matchCondition(p.parent_po_id, where.parent_po_id)) return false;
          if (where?.type !== undefined && !matchCondition(p.type, where.type)) return false;
          if (where?.status !== undefined && !matchCondition(p.status, where.status)) return false;
          return true;
        }),
      ),
      findOne: jest.fn(async ({ where }: any) => {
        const po = state.pos.find((p) => Number(p.id) === Number(where?.id));
        return po ? { ...po } : null;
      }),
      save: jest.fn(async (po: any) => {
        const idx = state.pos.findIndex((p) => Number(p.id) === Number(po.id));
        if (idx >= 0) state.pos[idx] = { ...state.pos[idx], ...po };
        return po;
      }),
    };

    const poItemRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        state.poItems.filter((pi) => Number(pi.po_id) === Number(where?.po_id)),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        state.poItems.find((pi) => Number(pi.id) === Number(where?.id)) || null,
      ),
      save: jest.fn(async (pi: any) => pi),
    };

    const materialRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        state.materials.filter((m) => matchCondition(m.id, where?.id)).map((m) => ({ ...m })),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        state.materials.find((m) => Number(m.id) === Number(where?.id)) || null,
      ),
      findOneByOrFail: jest.fn(async ({ id }: any) => {
        const m = state.materials.find((x) => Number(x.id) === Number(id));
        if (!m) throw new Error(`Material ${id} not found`);
        return { ...m };
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const m = state.materials.find((x) => Number(x.id) === Number(id));
        if (m) Object.assign(m, patch);
        return { affected: m ? 1 : 0 };
      }),
    };

    const productRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        state.products.filter((p) => matchCondition(p.id, where?.id)).map((p) => ({ ...p })),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        state.products.find((p) => Number(p.id) === Number(where?.id)) || null,
      ),
      update: jest.fn(async (id: number, patch: any) => {
        const p = state.products.find((x) => Number(x.id) === Number(id));
        if (p) Object.assign(p, patch);
        return { affected: p ? 1 : 0 };
      }),
    };

    const stockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        state.stocks.find(
          (s) =>
            s.warehouse_code === where.warehouse_code &&
            s.item_type === where.item_type &&
            Number(s.item_id) === Number(where.item_id),
        ) || null,
      ),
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

    const historyRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where }: any) => {
        const clauses = Array.isArray(where) ? where : [where || {}];
        return state.histories
          .filter((h) =>
            clauses.some((c: any) => {
              if (c.reference_code !== undefined && !matchCondition(h.reference_code, c.reference_code)) return false;
              if (c.type !== undefined && !matchCondition(h.type, c.type)) return false;
              if (c.item_type !== undefined && !matchCondition(h.item_type, c.item_type)) return false;
              if (c.item_id !== undefined && !matchCondition(h.item_id, c.item_id)) return false;
              if (c.warehouse !== undefined && !matchCondition(h.warehouse, c.warehouse)) return false;
              return true;
            }),
          )
          .map((h) => ({ ...h }));
      }),
      save: jest.fn(async (h: any) => {
        if (!h.id) {
          const created = { ...h, id: state.nextHistoryId++ };
          state.histories.push(created);
          return created;
        }
        const idx = state.histories.findIndex((x) => Number(x.id) === Number(h.id));
        if (idx >= 0) {
          state.histories[idx] = { ...state.histories[idx], ...h };
          return state.histories[idx];
        }
        state.histories.push(h);
        return h;
      }),
    };

    const supplierStockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        state.supplierStocks.find(
          (s) => Number(s.supplier_id) === Number(where.supplier_id) && Number(s.material_id) === Number(where.material_id),
        ) || null,
      ),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (s: any) => {
        const idx = state.supplierStocks.findIndex(
          (x) => Number(x.supplier_id) === Number(s.supplier_id) && Number(x.material_id) === Number(s.material_id),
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

    const consRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.idempotency_key) {
          return state.consumptions.find((c) => c.idempotency_key === where.idempotency_key) || null;
        }
        return null;
      }),
      find: jest.fn(async ({ where }: any) =>
        state.consumptions
          .filter((c) => Number(c.production_order_id) === Number(where?.production_order_id))
          .map((c) => ({
            ...c,
            items: state.consumptionItems.filter((ci) => Number(ci.consumption_id) === Number(c.id)),
          })),
      ),
      save: jest.fn(async (c: any) => {
        const saved = { ...c, id: c.id || state.nextConsumptionId++ };
        state.consumptions.push(saved);
        return saved;
      }),
    };

    const consItemRepo: any = {
      create: jest.fn((d: any) => ({ ...d })),
      find: jest.fn(async ({ where }: any) =>
        state.consumptionItems.filter((ci) => matchCondition(ci.goods_issue_item_id, where?.goods_issue_item_id)),
      ),
      save: jest.fn(async (items: any[]) => {
        const saved = items.map((it) => ({ ...it, id: state.nextConsumptionItemId++ }));
        state.consumptionItems.push(...saved);
        return saved;
      }),
    };

    const warehouseRepo: any = {
      findOne: jest.fn(async ({ where }: any) => state.warehouses.find((w) => w.code === where.code) || null),
    };

    const pfoRepo: any = {
      findOne: jest.fn(async ({ where }: any) => state.pfos.find((p) => Number(p.id) === Number(where?.id)) || null),
      save: jest.fn(async (p: any) => {
        const idx = state.pfos.findIndex((x) => Number(x.id) === Number(p.id));
        if (idx >= 0) state.pfos[idx] = { ...state.pfos[idx], ...p };
        return p;
      }),
    };

    const supplierRepo: any = {
      findOne: jest.fn(async ({ where }: any) => state.suppliers.find((s) => Number(s.id) === Number(where?.id)) || null),
      save: jest.fn(async (s: any) => {
        const idx = state.suppliers.findIndex((x) => Number(x.id) === Number(s.id));
        if (idx >= 0) state.suppliers[idx] = { ...state.suppliers[idx], ...s };
        return s;
      }),
    };

    const manager: any = {
      findOne: jest.fn(async (entity: any, opts: any) => {
        const name = entity?.name || entity;
        if (name === 'ProductionFulfillmentOrder') return pfoRepo.findOne(opts);
        if (name === 'SalesOrder') return { id: opts?.where?.id, status: 'CONFIRMED' };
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
        if (name === 'ProductionOrder') return prodRepo;
        if (name === 'ProductionFulfillmentOrder') return pfoRepo;
        if (name === 'WorkOrder') return { find: jest.fn(async () => []), findOne: jest.fn(async () => null) };
        if (name === 'Product') return productRepo;
        if (['ProductRouting', 'ProductLogistics', 'ProductComponent'].includes(name)) return { find: async () => [] };
        if (name === 'Material') return materialRepo;
        if (name === 'Warehouse') return warehouseRepo;
        if (name === 'InventoryStock') return stockRepo;
        if (name === 'StockHistory') return historyRepo;
        if (name === 'GoodsIssue') return giRepo;
        if (name === 'GoodsIssueItem') return giItemRepo;
        if (name === 'ProductionOrderIssueAllocation') return issueAllocRepo;
        if (name === 'GoodsReceipt') return receiptRepo;
        if (name === 'GoodsReceiptItem') return receiptItemRepo;
        if (name === 'ProductionOrderReceiptAllocation') return receiptAllocRepo;
        if (name === 'PurchaseOrder') return poRepo;
        if (name === 'PurchaseOrderItem') return poItemRepo;
        if (name === 'PurchaseReturnItem') return { find: jest.fn(async () => []) };
        if (name === 'Supplier') return supplierRepo;
        if (name === 'SupplierStock') return supplierStockRepo;
        if (name === 'SupplierTransaction') return supplierTxRepo;
        if (name === 'ProductionConsumption') return consRepo;
        if (name === 'ProductionConsumptionItem') return consItemRepo;
        if (name === 'SalesOrder') return { findOne: jest.fn(async ({ where }: any) => ({ id: where.id })) };
        if (name === 'SalesOrderItem') return { find: jest.fn(async () => []) };
        if (name === 'PfoMaterialRequirement') {
          return {
            find: jest.fn(async ({ where }: any) =>
              state.pfoRequirements.filter((r) => matchCondition(r.pfo_id, where?.pfo_id))),
          };
        }
        throw new Error(`Unexpected repo ${name}`);
      }),
    };

    prodRepo.manager = { getRepository: manager.getRepository, transaction: jest.fn(async (cb: any) => cb(manager)) };
    giRepo.manager = { getRepository: manager.getRepository, transaction: jest.fn(async (cb: any) => cb(manager)) };
    receiptRepo.manager = { getRepository: manager.getRepository, transaction: jest.fn(async (cb: any) => cb(manager)) };

    const financeService: any = {
      resolveAccountingDate: jest.fn(async (d: string) => ({ date: d })),
      getTransactionsByRefCodes: jest.fn(async (codes: string[]) =>
        state.transactions.filter((tx) => codes.includes(tx.reference_code)),
      ),
      createTransaction: jest.fn(async (dto: any) => {
        const tx = { id: state.nextTxId++, status: dto.status || 'COMPLETED', ...dto };
        state.transactions.push(tx);
        return tx;
      }),
    };

    const productsService: any = {
      getRoutings: jest.fn(async () => []),
      getProductBOM: jest.fn(async (sku: string) => bomsBySku[sku] || []),
      calculateCostPrice: jest.fn(async () => ({ breakdowns: { boms: 0, routings: 0, logistics: 0, btp: 0 } })),
    };

    const planningService: any = {
      findOne: jest.fn(async (id: number) => state.pfos.find((p) => Number(p.id) === Number(id)) || null),
    };

    const invService = new InventoryService(
      historyRepo,
      stockRepo,
      productRepo,
      materialRepo,
      receiptRepo,
      receiptItemRepo,
      {} as any,
      supplierRepo,
      poRepo,
      poItemRepo,
      {} as any,
      giRepo,
      giItemRepo,
      supplierStockRepo,
      supplierTxRepo,
      productsService,
      financeService,
      planningService,
    );

    const prodService = new ProductionService(
      prodRepo,
      {} as any,
      {} as any,
      {} as any,
      invService,
      productsService,
      consRepo,
      consItemRepo,
    );

    const controller = new ProductionController(prodService);

    return {
      state,
      setBoms: (next: typeof bomsBySku) => {
        bomsBySku = structuredClone(next);
      },
      invService,
      prodService,
      controller,
      financeService,
      manager,
    };
  }

  it('freezes order BOM and release prices even after a change and a second start attempt', async () => {
    const h = createHarness({
      initialBomsBySku: { 'SP-10': [{ material_id: 50, quantity: 2, waste_percent: 10 }] },
      initialMaterialStock: 100, materialCostPrice: 20,
    });
    const order = await h.prodService.createOrder({ code: 'LSX-DEMO-01', product_id: 10, pfo_id: 5, quantity: 10 });
    h.setBoms({ 'SP-10': [{ material_id: 50, quantity: 8 }] });
    await h.prodService.startProduction(order.id);
    const saved = h.state.orders.find(o => o.id === order.id);
    const original = structuredClone(saved.standard_cost_snapshot);
    expect(original).toMatchObject({
      plan: { pfo_id: 5 }, production_quantity: 10,
      components: [{ type: 'MATERIAL', ref_id: 50, quantity: 22, unit_price: 20, amount: 440 }],
    });
    h.state.materials[0].cost_price = 40;
    h.setBoms({});
    await expect(h.prodService.startProduction(order.id)).rejects.toThrow();
    expect(h.state.orders.find(o => o.id === order.id).standard_cost_snapshot).toEqual(original);
  });

  describe('33-01: Cancel internal production order & return unconsumed NPL', () => {
    it('cancels internal order, returns full issued NPL at export cost, reverses finance, and is idempotent on retry', async () => {
      const perms = Reflect.getMetadata(RBAC_KEY, ProductionController.prototype.cancelOrder);
      expect(perms).toEqual({ tier: 'PERM', any: [{ module: 'PRODUCTION', action: 'update' }] });

      const h = createHarness({
        initialBomsBySku: {
          'SP-10': [
            {
              material_id: 50,
              quantity: 2,
              waste_percent: 0,
              material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
            },
          ],
        },
        initialMaterialStock: 100,
        materialCostPrice: 20000,
      });

      const order = await h.prodService.createOrder({
        code: 'LSX-CANCEL-FULL',
        product_id: 10,
        pfo_id: 5,
        quantity: 30, // needs 60
      });
      await h.prodService.startProduction(order.id, { id: 1, name: 'Planner Demo' });

      expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(40);
      expect(h.state.transactions).toHaveLength(1);
      expect(h.state.transactions[0]).toMatchObject({
        type: 'EXPENSE',
        reference_type: 'GOODS_ISSUE_NPL',
        amount: 1200000,
      });

      // Simulate material market cost price changing while stock is out (remaining 40 @ 25000)
      // Returning 60 @ original export cost 20000 => weighted avg = (40*25000 + 60*20000)/100 = 22000
      h.state.materials[0].cost_price = 25000;

      const cancelled = await h.controller.cancelOrder(
        order.id,
        { reason: 'Khách hàng hủy đơn', return_materials: true },
        { user: { id: 9, full_name: 'Quản lý Demo' } },
      );

      expect(cancelled.status).toBe('CANCELLED');
      expect(cancelled.cancellation_reason).toBe('Khách hàng hủy đơn');
      expect(cancelled.cancelled_by).toBe('Quản lý Demo');
      expect(cancelled.cancelled_by_id).toBe(9);
      expect(cancelled.cancelled_at).toBeInstanceOf(Date);

      expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(100);
      expect(h.state.materials[0].cost_price).toBe(22000);

      const returnHistory = h.state.histories.find(
        (row) => row.type === 'IMPORT' && row.item_type === 'MATERIAL' && row.reference_code === 'LSX-CANCEL-FULL',
      );
      expect(returnHistory).toMatchObject({
        quantity: 60,
        warehouse: 'KHO_NPL',
        unit_cost: 20000,
        cost_before: 25000,
        cost_after: 22000,
      });

      const reversalTx = h.state.transactions.find((tx) => tx.reference_type === 'GOODS_RETURN_NPL');
      expect(reversalTx).toMatchObject({
        type: 'INCOME',
        status: 'COMPLETED',
        amount: 1200000,
      });

      // Retry must be idempotent and NOT return stock or reverse finance a second time
      const retry = await h.controller.cancelOrder(
        order.id,
        { reason: 'Khách hàng hủy đơn', return_materials: true },
        { user: { id: 9, full_name: 'Quản lý Demo' } },
      );
      expect((retry as any).idempotent).toBe(true);
      expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(100);
      expect(h.state.histories.filter((row) => row.type === 'IMPORT')).toHaveLength(1);
      expect(h.state.transactions.filter((tx) => tx.reference_type === 'GOODS_RETURN_NPL')).toHaveLength(1);
    });

    it('returns only unconsumed NPL (issued minus recorded consumption)', async () => {
      const h = createHarness({
        initialBomsBySku: {
          'SP-10': [
            {
              material_id: 50,
              quantity: 2,
              waste_percent: 0,
              material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
            },
          ],
        },
        initialMaterialStock: 100,
        materialCostPrice: 20000,
      });

      const order = await h.prodService.createOrder({
        code: 'LSX-CANCEL-PARTCONS',
        product_id: 10,
        pfo_id: 5,
        quantity: 30, // issues 60
      });
      await h.prodService.startProduction(order.id, { id: 1, name: 'Planner Demo' });

      await h.prodService.recordConsumption(order.id, {
        items: [{ goods_issue_item_id: h.state.issueItems[0].id, quantity: 25 }],
      });

      const resolve = h.financeService.resolveAccountingDate.mockClear();
      const pfo = h.manager.getRepository('ProductionFulfillmentOrder').findOne.mockClear();
      const prod = h.manager.getRepository('ProductionOrder').findOne.mockClear();
      const period = { date: '2027-01-01' };
      resolve.mockResolvedValueOnce(period);
      await h.prodService.cancelProduction(
        order.id,
        { reason: 'Dừng sản xuất giữa chừng', return_materials: true },
        { id: 2, name: 'Quản lý Demo' },
      );

      // 100 - 60 + (60 - 25) = 75
      expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(75);
      const reversalTx = h.state.transactions.find((tx) => tx.reference_type === 'GOODS_RETURN_NPL');
      expect(reversalTx?.amount).toBe(700000);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(reversalTx?._resolvedPeriod).toBe(period);
      expect(resolve).toHaveBeenCalledWith(reversalTx?.business_date, h.manager);
      const lockTime = (fn: jest.Mock) => fn.mock.invocationCallOrder[fn.mock.calls.findIndex(([opts]) => opts.lock)];
      expect(resolve.mock.invocationCallOrder[0]).toBeLessThan(lockTime(pfo));
      expect(lockTime(pfo)).toBeLessThan(lockTime(prod));
    });

    it('blocks cancellation when finished goods were already partially received (400 with received qty)', async () => {
      const h = createHarness({ initialMaterialStock: 100 });
      const order = await h.prodService.createOrder({
        code: 'LSX-PARTIAL-TP',
        product_id: 10,
        pfo_id: 5,
        quantity: 10,
      });
      await h.prodService.startProduction(order.id, { id: 1, name: 'Planner Demo' });

      // Simulate a completed partial finished-goods receipt linked to this order
      h.state.receipts.push({
        id: 801,
        code: 'PNK-TP-01',
        status: GoodsReceiptStatus.COMPLETED,
        production_order_id: order.id,
        pfo_id: 5,
      });
      h.state.receiptItems.push({
        id: 8001,
        receipt_id: 801,
        product_id: 10,
        production_order_id: order.id,
        quantity: 4,
      });

      await expect(
        h.prodService.cancelProduction(
          order.id,
          { reason: 'Muốn hủy sau khi nhập', return_materials: true },
          { id: 1, name: 'Planner Demo' },
        ),
      ).rejects.toThrow(/4/);

      const unchanged = h.state.orders.find((o) => o.id === order.id);
      expect(unchanged.status).toBe('IN_PROGRESS');
      expect(h.state.histories.filter((row) => row.type === 'IMPORT')).toHaveLength(0);
    });

    it('rejects invalid cancel payload, outsourcing order, and blocks subsequent issue/receipt on cancelled order', async () => {
      const h = createHarness({ initialMaterialStock: 100 });
      const internal = await h.prodService.createOrder({
        code: 'LSX-GUARD-1',
        product_id: 10,
        pfo_id: 5,
        quantity: 10,
      });
      await expect(
        h.prodService.cancelProduction(internal.id, { reason: '   ', return_materials: true }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.prodService.cancelProduction(internal.id, { reason: 'Hủy', return_materials: false }),
      ).rejects.toThrow(BadRequestException);

      h.financeService.resolveAccountingDate.mockRejectedValueOnce(new BadRequestException('Kỳ đóng'));
      await h.prodService.cancelProduction(internal.id, { reason: 'Không làm nữa', return_materials: true });

      h.state.issues.push({
        id: 901,
        code: 'PXK-LATE',
        type: GoodsIssueType.PRODUCTION,
        delivery_mode: GoodsIssueDeliveryMode.PER_ORDER,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 5,
        production_order_id: internal.id,
      });
      h.state.issueItems.push({ id: 9001, issue_id: 901, material_id: 50, quantity: 5 });
      await expect(h.invService.confirmGoodsIssue(901, 'Kho')).rejects.toThrow(BadRequestException);

      h.state.receipts.push({
        id: 902,
        code: 'PNK-LATE',
        status: GoodsReceiptStatus.DRAFT,
        pfo_id: 5,
        production_order_id: internal.id,
      });
      h.state.receiptItems.push({ id: 9002, receipt_id: 902, product_id: 10, production_order_id: internal.id, quantity: 2 });
      await expect(h.invService.confirmReceipt(902, undefined, 'KHO_TP', 'Kho')).rejects.toThrow(BadRequestException);

      const outsourcing = await h.prodService.createOrder({
        code: 'LSX-GC-1',
        product_id: 10,
        pfo_id: 5,
        assigned_supplier_id: 15,
        quantity: 10,
      });
      await expect(
        h.prodService.cancelProduction(outsourcing.id, { reason: 'Hủy GC', return_materials: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('33-05: BOM snapshot on order & waste_percent in planned consumption & outsourcing deduction', () => {
    it('snapshots BOM with waste_percent at order creation/start and ignores subsequent BOM edits', async () => {
      const h = createHarness({
        initialBomsBySku: {
          'SP-10': [
            {
              material_id: 50,
              quantity: 2,
              waste_percent: 10,
              material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
            },
          ],
        },
        initialMaterialStock: 200,
      });

      const order = await h.prodService.createOrder({
        code: 'LSX-BOM-SNAP',
        product_id: 10,
        pfo_id: 5,
        quantity: 10, // 10 * 2 * (1 + 10/100) = 22
      });

      expect(order.bom_snapshot).toEqual([
        expect.objectContaining({
          material_id: 50,
          quantity: 2,
          waste_percent: 10,
        }),
      ]);

      // Change master BOM AFTER order creation, BEFORE startProduction and consumption
      h.setBoms({
        'SP-10': [
          {
            material_id: 50,
            quantity: 5,
            waste_percent: 25,
            material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
          },
        ],
      });

      await h.prodService.startProduction(order.id, { id: 1, name: 'Planner Demo' });

      // Must issue 22 (from snapshot + 10% waste), NOT 62.5 (from updated BOM)
      expect(h.state.stocks.find((s) => s.item_id === 50).quantity).toBe(178);
      expect(h.state.issueItems[0].quantity).toBe(22);

      const summary = await h.prodService.getOrderConsumptions(order.id);
      expect(summary.bom_summary[0]).toMatchObject({
        material_id: 50,
        bom_per_unit: 2,
        waste_percent: 10,
        bom_planned_quantity: 22,
        issued_quantity: 22,
      });

      const recorded = await h.prodService.recordConsumption(order.id, {
        items: [{ goods_issue_item_id: h.state.issueItems[0].id, quantity: 20 }],
      });
      expect(recorded.items[0].bom_quantity).toBe(22);
    });

    it('uses order BOM snapshot (with waste_percent) for outsourcing receipt supplier stock deduction', async () => {
      const h = createHarness({
        initialBomsBySku: {
          'SP-10': [
            {
              material_id: 50,
              quantity: 2,
              waste_percent: 10,
              material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
            },
          ],
        },
        initialMaterialStock: 100,
      });

      const order = await h.prodService.createOrder({
        code: 'LSX-GC-SNAP',
        product_id: 10,
        pfo_id: 5,
        assigned_supplier_id: 15,
        quantity: 10,
      });

      h.state.supplierStocks.push({
        id: 1,
        supplier_id: 15,
        material_id: 50,
        quantity: 30,
      });

      // Update master BOM AFTER order creation
      h.setBoms({
        'SP-10': [
          {
            material_id: 50,
            quantity: 5,
            waste_percent: 0,
            material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
          },
        ],
      });

      h.state.pos.push({
        id: 601,
        code: 'PO-GC-601',
        type: POType.OUTSOURCING,
        status: POStatus.CONFIRMED,
        supplier_id: 15,
        pfo_id: 5,
        vat_rate: 0,
      });
      h.state.poItems.push({
        id: 6001,
        po_id: 601,
        product_id: 10,
        quantity: 10,
        unit_price: 50000,
      });
      h.state.receipts.push({
        id: 810,
        code: 'PNK-GC-810',
        po_id: 601,
        pfo_id: 5,
        production_order_id: order.id,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
      });
      h.state.receiptItems.push({
        id: 8101,
        receipt_id: 810,
        po_item_id: 6001,
        product_id: 10,
        production_order_id: order.id,
        quantity: 4, // 4 * 2 * (1 + 10/100) = 8.8
      });

      await h.invService.confirmReceipt(810, undefined, 'KHO_TP', 'Thủ kho Demo');

      expect(h.state.supplierStocks[0].quantity).toBe(21.2);
      expect(h.state.supplierTxs).toContainEqual(
        expect.objectContaining({
          supplier_id: 15,
          material_id: 50,
          type: 'CONSUME_NPL',
          quantity: -8.8,
        }),
      );
    });

    it('falls back to current BOM (including waste_percent) for legacy orders without bom_snapshot', async () => {
      const h = createHarness({
        initialBomsBySku: {
          'SP-10': [
            {
              material_id: 50,
              quantity: 1.5,
              waste_percent: 20,
              material: { id: 50, code: 'NPL-50', name: 'Vải chính', unit: 'Mét' },
            },
          ],
        },
      });
      h.state.orders.push({
        id: 99,
        code: 'LSX-LEGACY',
        product_id: 10,
        pfo_id: 5,
        assigned_supplier_id: null,
        quantity: 10,
        status: 'IN_PROGRESS',
        bom_snapshot: null,
      });

      const summary = await h.prodService.getOrderConsumptions(99);
      // 10 * 1.5 * (1 + 20/100) = 18
      expect(summary.bom_summary[0]).toMatchObject({
        material_id: 50,
        waste_percent: 20,
        bom_planned_quantity: 18,
      });
    });
  });

  describe('GOLIVE-FIX6-REVIEW: khấu trừ NPL tại NCC & hoàn NPL khi huỷ lệnh', () => {
    async function setupSupplierReceipt(h: ReturnType<typeof createHarness>, poType: POType) {
      const order = await h.prodService.createOrder({
        code: 'LSX-GC-REVIEW',
        product_id: 10,
        pfo_id: 5,
        assigned_supplier_id: 15,
        quantity: 10,
      });
      h.state.supplierStocks.push({ id: 1, supplier_id: 15, material_id: 50, quantity: 30 });
      h.state.pos.push({
        id: 701, code: 'PO-REVIEW-701', type: poType, status: POStatus.CONFIRMED,
        supplier_id: 15, pfo_id: 5, vat_rate: 0,
      });
      h.state.poItems.push({ id: 7001, po_id: 701, product_id: 10, quantity: 10, unit_price: 50000 });
      h.state.receipts.push({
        id: 910, code: 'PNK-REVIEW-910', po_id: 701, pfo_id: 5, production_order_id: order.id,
        status: GoodsReceiptStatus.DRAFT, shipping_fee: 0,
      });
      h.state.receiptItems.push({
        id: 9101, receipt_id: 910, po_item_id: 7001, product_id: 10, production_order_id: order.id, quantity: 4,
      });
      return order;
    }

    it('trừ NPL công ty cấp cho PO gia công (OUTSOURCING)', async () => {
      const h = createHarness();
      await setupSupplierReceipt(h, POType.OUTSOURCING);
      h.state.pfoRequirements.push({ pfo_id: 5, material_id: 50, supply_method: 'COMPANY_SUPPLIED' });

      await h.invService.confirmReceipt(910, undefined, 'KHO_TP', 'Thủ kho Demo');

      // 4 × 2 × 1.1 = 8.8
      expect(h.state.supplierStocks[0].quantity).toBe(21.2);
      expect(h.state.supplierTxs.filter((tx) => tx.type === 'CONSUME_NPL')).toHaveLength(1);
    });

    it('bỏ qua NPL do NCC tự cấp (VENDOR_SUPPLIED)', async () => {
      const h = createHarness();
      await setupSupplierReceipt(h, POType.OUTSOURCING);
      h.state.pfoRequirements.push({ pfo_id: 5, material_id: 50, supply_method: 'VENDOR_SUPPLIED' });

      await h.invService.confirmReceipt(910, undefined, 'KHO_TP', 'Thủ kho Demo');

      expect(h.state.supplierStocks[0].quantity).toBe(30);
      expect(h.state.supplierTxs.filter((tx) => tx.type === 'CONSUME_NPL')).toHaveLength(0);
    });

    it('không trừ NPL tại NCC khi PO là PO mua hàng (MATERIAL)', async () => {
      const h = createHarness();
      await setupSupplierReceipt(h, POType.MATERIAL);

      await h.invService.confirmReceipt(910, undefined, 'KHO_TP', 'Thủ kho Demo');

      expect(h.state.supplierStocks[0].quantity).toBe(30);
      expect(h.state.supplierTxs.filter((tx) => tx.type === 'CONSUME_NPL')).toHaveLength(0);
    });

    it('huỷ lệnh hoàn NPL về kho thì giảm issued_quantity trên nhu cầu NPL của KHSX', async () => {
      const h = createHarness({ initialMaterialStock: 100, materialCostPrice: 20000 });
      const pfoExecutionService = {
        adjustIssuedQuantityOnMaterialReturn: jest.fn(async () => ({ updated: true, pfoClosed: false })),
      };
      (h.invService as any).pfoExecutionService = pfoExecutionService;

      const order = await h.prodService.createOrder({
        code: 'LSX-CANCEL-REVIEW', product_id: 10, pfo_id: 5, quantity: 30,
      });
      await h.prodService.startProduction(order.id, { id: 1, name: 'Planner Demo' });
      await h.controller.cancelOrder(
        order.id,
        { reason: 'Đơn hàng test bị huỷ', return_materials: true },
        { user: { id: 9, full_name: 'Quản lý Demo' } },
      );

      // Hoàn 66 (30 × 2 × 1.1) → issued_quantity giảm 66 (số dương = chiều hoàn NPL).
      expect(pfoExecutionService.adjustIssuedQuantityOnMaterialReturn).toHaveBeenCalledTimes(1);
      expect(pfoExecutionService.adjustIssuedQuantityOnMaterialReturn).toHaveBeenCalledWith(
        5, 50, 66, h.manager,
      );
    });
  });
});
