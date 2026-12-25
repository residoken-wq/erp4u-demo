jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException, ConflictException } from '@nestjs/common';
import { In, QueryRunner } from 'typeorm';
import { InvReview2ConstraintsAndLinks1795318650000 } from '../../database/migrations/1795318650000-InvReview2ConstraintsAndLinks';
import { InventoryService } from '../inventory.service';
import { InventoryVouchersService } from '../inventory-vouchers.service';
import { WarehousesService } from '../warehouses.service';
import { ProductionService } from '../../production/production.service';
import { SalesService } from '../../sales/sales.service';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { ProductionOrderReceiptAllocation } from '../entities/production-order-receipt-allocation.entity';
import { ProductionOrderIssueAllocation } from '../entities/production-order-issue-allocation.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { SupplierTransaction } from '../entities/supplier-transaction.entity';
import { PurchaseOrder, POStatus } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { SalesOrder } from '../../sales/sales-order.entity';
import { SalesOrderItem, BookingStatus } from '../../sales/sales-order-item.entity';
import { InventoryVoucher, InventoryVoucherStatus, InventoryVoucherType } from '../entities/inventory-voucher.entity';
import { InventoryVoucherItem } from '../entities/inventory-voucher-item.entity';
import { Category } from '../../categories/category.entity';
import { ProductionOrder } from '../../production/entities/production-order.entity';
import { ProductionFulfillmentOrder, PfoStatus } from '../../planning/pfo.entity';
import { WorkOrder } from '../../production/work-order.entity';
import { PfoQcRecord } from '../../planning/pfo-qc-record.entity';

function matchesIn(val: any, filterVal: any): boolean {
  if (filterVal && typeof filterVal === 'object' && Array.isArray(filterVal._value)) {
    return filterVal._value.includes(val);
  }
  return val === filterVal;
}

describe('P0-INV-FIX2: Regression suite for C1–C10, T1–T3, L1', () => {
  // ---------------------------------------------------------------------------
  // C1, C2, C10: Non-PO receipts, concurrent claim blocking, multi-SKU lines
  // ---------------------------------------------------------------------------
  describe('C1, C2, C10: Receipt linking & per-line/per-SKU allocation', () => {
    function createReceiptHarness() {
      const state = {
        receipts: [] as any[],
        receiptItems: [] as any[],
        allocations: [] as any[],
        orders: [] as any[],
        pos: [] as any[],
        pfos: [] as any[],
        histories: [] as any[],
        nextAllocId: 1,
      };

      const receiptRepo: any = {
        create: jest.fn((d: any) => ({ id: state.receipts.length + 1, ...d })),
        save: jest.fn(async (d: any) => {
          const idx = state.receipts.findIndex((r) => r.id === d.id);
          if (idx >= 0) state.receipts[idx] = { ...state.receipts[idx], ...d };
          else state.receipts.push({ ...d });
          return d;
        }),
        findOne: jest.fn(async ({ where }: any) => state.receipts.find((r) => r.id === where.id) || null),
        createQueryBuilder: jest.fn(() => {
          let params: any = {};
          let sql = '';
          const qb: any = {
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn((s: string, p: any) => {
              sql = s;
              params = p || {};
              return qb;
            }),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn(async () => {
              return state.receipts
                .filter((r) => [GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED].includes(r.status))
                .map((r) => ({
                  ...r,
                  items: state.receiptItems.filter((it) => it.receipt_id === r.id),
                }))
                .filter((r) => {
                  const hasOrderItemMatch =
                    params.productionOrderId != null &&
                    r.items.some((it: any) => Number(it.production_order_id) === Number(params.productionOrderId));
                  const hasOrderHeaderMatch =
                    params.productionOrderId != null &&
                    Number(r.production_order_id) === Number(params.productionOrderId);
                  const hasPfoMatch =
                    params.pfoId != null &&
                    Number(r.pfo_id) === Number(params.pfoId) &&
                    r.production_order_id == null;
                  const hasPoMatch =
                    Array.isArray(params.poIds) &&
                    params.poIds.includes(r.po_id) &&
                    r.production_order_id == null;
                  const hasNoteMatch =
                    sql.includes('r.note ~* :legacyOrderCodePattern') &&
                    r.po_id == null && r.pfo_id == null && r.production_order_id == null &&
                    r.items.some((it: any) => it.production_order_id == null) &&
                    new RegExp(params.legacyOrderCodePattern, 'i').test(r.note || '');
                  return hasOrderItemMatch || hasOrderHeaderMatch || hasPfoMatch || hasPoMatch || hasNoteMatch;
                });
            }),
          };
          qb._getSql = () => sql;
          return qb;
        }),
      };

      const receiptItemRepo: any = {
        create: jest.fn((d: any) => ({ id: state.receiptItems.length + 1, allocated_quantity: 0, ...d })),
        save: jest.fn(async (d: any) => {
          const idx = state.receiptItems.findIndex((i) => i.id === d.id);
          if (idx >= 0) state.receiptItems[idx] = { ...state.receiptItems[idx], ...d };
          else state.receiptItems.push({ ...d });
          return d;
        }),
        find: jest.fn(async ({ where }: any) =>
          state.receiptItems
            .filter((it) => Number(it.receipt_id) === Number(where.receipt_id))
            .sort((a, b) => a.id - b.id),
        ),
      };

      const allocRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        find: jest.fn(async ({ where }: any) =>
          state.allocations.filter((a) => matchesIn(a.goods_receipt_item_id, where.goods_receipt_item_id)),
        ),
        save: jest.fn(async (rows: any) => {
          const list = Array.isArray(rows) ? rows : [rows];
          for (const row of list) {
            const dup = state.allocations.find(
              (a) =>
                Number(a.production_order_id) === Number(row.production_order_id) &&
                Number(a.goods_receipt_item_id) === Number(row.goods_receipt_item_id),
            );
            if (dup) throw new Error('UQ_prod_order_receipt_alloc');
            state.allocations.push({ id: state.nextAllocId++, ...row });
          }
          return rows;
        }),
      };

      const poRepo: any = {
        find: jest.fn(async ({ where }: any) => state.pos.filter((p) => Number(p.pfo_id) === Number(where.pfo_id))),
      };
      const prodRepo: any = {
        find: jest.fn(async ({ where }: any) => {
          if (where?.completion_receipt_id != null) {
            return state.orders.filter((o) => Number(o.completion_receipt_id) === Number(where.completion_receipt_id));
          }
          if (where?.pfo_id != null) {
            return state.orders.filter((o) => Number(o.pfo_id) === Number(where.pfo_id));
          }
          return state.orders;
        }),
        findOne: jest.fn(async ({ where }: any) => {
          if (where?.id != null) return state.orders.find((o) => Number(o.id) === Number(where.id)) || null;
          if (where?.completion_receipt_id != null) {
            return state.orders.find((o) => Number(o.completion_receipt_id) === Number(where.completion_receipt_id)) || null;
          }
          return null;
        }),
        save: jest.fn(async (o: any) => {
          const idx = state.orders.findIndex((x) => Number(x.id) === Number(o.id));
          if (idx >= 0) state.orders[idx] = { ...state.orders[idx], ...o };
          else state.orders.push(o);
          return o;
        }),
      };
      const pfoRepo: any = {
        findOne: jest.fn(async ({ where }: any) => state.pfos.find((p) => Number(p.id) === Number(where.id)) || null),
        save: jest.fn(async (p: any) => p),
      };
      const historyRepo: any = {
        find: jest.fn(async () => state.histories),
        findOne: jest.fn(async ({ where }) => state.histories.find((row) =>
          row.client_request_id === where.client_request_id &&
          row.type === where.type && row.item_type === where.item_type,
        ) ?? null),
      };
      const woRepo: any = { find: jest.fn(async () => []), save: jest.fn(async (w: any) => w) };
      const qcRepo: any = { findOne: jest.fn(async () => null), find: jest.fn(async () => []) };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'GoodsReceipt') return receiptRepo;
          if (name === 'GoodsReceiptItem') return receiptItemRepo;
          if (name === 'ProductionOrderReceiptAllocation') return allocRepo;
          if (name === 'PurchaseOrder') return poRepo;
          if (name === 'ProductionOrder') return prodRepo;
          if (name === 'ProductionFulfillmentOrder') return pfoRepo;
          if (name === 'StockHistory') return historyRepo;
          if (name === 'WorkOrder') return woRepo;
          if (name === 'PfoQcRecord') return qcRepo;
          if (name === 'GoodsIssue') return { find: jest.fn(async () => []) };
          return null;
        }),
      };

      (receiptRepo as any).manager = manager;
      (prodRepo as any).manager = {
        getRepository: manager.getRepository,
        transaction: jest.fn(async (cb: any) => cb(manager)),
      };

      const invService = new InventoryService(
        historyRepo, {} as any, {} as any, {} as any, receiptRepo, receiptItemRepo,
        {} as any, {} as any, poRepo, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, { getProductBOM: jest.fn(async () => []) } as any,
        {} as any, {} as any,
      );

      const prodService = new ProductionService(
        prodRepo, woRepo, {} as any, {} as any, invService, { getProductBOM: jest.fn(async () => []) } as any,
      );

      return { state, invService, prodService, manager, receiptRepo, receiptItemRepo };
    }

    it('C1: discovers and reconciles non-PO receipt linked by production_order_id without calling adjustStock', async () => {
      const { state, invService, prodService } = createReceiptHarness();
      state.orders.push({ id: 10, code: 'LSX-A', product_id: 100, pfo_id: null, quantity: 10, status: 'IN_PROGRESS' });
      state.receipts.push({
        id: 50,
        code: 'PNK-DEMO',
        po_id: null,
        pfo_id: null,
        production_order_id: null,
        status: GoodsReceiptStatus.COMPLETED,
        note: 'Nhap TP cho LSX-A',
      });
      state.receiptItems.push({
        id: 501,
        receipt_id: 50,
        product_id: 100,
        production_order_id: 10,
        quantity: 10,
        allocated_quantity: 0,
      });

      const adjustSpy = jest.spyOn(invService, 'adjustStock');
      const lookup = await invService.findReceiptsAndImportsForProductionOrder({
        productionOrderId: 10,
        productionOrderCode: 'LSX-A',
        productId: 100,
        pfoId: null,
      });
      expect(lookup.completedReceipts.map((r) => r.id)).toEqual([50]);

      // Completing without receipt_id is blocked to prevent duplicate stock import
      await expect(prodService.finishProduction(10, { received_quantity: 10 })).rejects.toThrow(ConflictException);
      expect(adjustSpy).not.toHaveBeenCalled();

      // Reconciling with receipt_id succeeds and claims the line
      const completed = await prodService.finishProduction(10, { receipt_id: 50, received_quantity: 10 });
      expect(completed.status).toBe('COMPLETED');
      expect(completed.completion_receipt_id).toBe(50);
      expect(state.allocations).toHaveLength(1);
      expect(adjustSpy).not.toHaveBeenCalled();
    });

    it('C1 legacy note confirmation: allows exact order code token match on unlinked non-PO receipt, rejects substring mismatch', async () => {
      const { state, invService, manager } = createReceiptHarness();
      state.receipts.push({
        id: 51,
        code: 'PNK-LEGACY',
        po_id: null,
        pfo_id: null,
        production_order_id: null,
        status: GoodsReceiptStatus.COMPLETED,
        note: 'Nhap cho lenh LSX-010',
      });
      state.receiptItems.push({
        id: 511,
        receipt_id: 51,
        product_id: 100,
        production_order_id: null,
        quantity: 10,
        allocated_quantity: 0,
      });

      // Substring LSX-01 must NOT match LSX-010
      await expect(
        invService.claimReceiptForProductionOrder(
          { receiptId: 51, productionOrderId: 1, productionOrderCode: 'LSX-01', productId: 100, orderQuantity: 10 },
          manager,
        ),
      ).rejects.toThrow(BadRequestException);

      // Exact code LSX-010 matches
      const ok = await invService.claimReceiptForProductionOrder(
        { receiptId: 51, productionOrderId: 2, productionOrderCode: 'LSX-010', productId: 100, orderQuantity: 10 },
        manager,
      );
      expect(ok.allocatedQuantity).toBe(10);
    });

    it('caps a claim at maxQuantity and rejects a zero budget (multi-receipt sibling budget)', async () => {
      const { state, invService, manager } = createReceiptHarness();
      state.orders.push({ id: 2, code: 'LSX-010', product_id: 100, quantity: 10, status: 'IN_PROGRESS' });
      state.receipts.push({
        id: 51, code: 'PNK-51', po_id: null, pfo_id: null, production_order_id: null,
        status: GoodsReceiptStatus.COMPLETED, note: 'Nhap cho lenh LSX-010',
      });
      state.receiptItems.push({ id: 511, receipt_id: 51, product_id: 100, production_order_id: null, quantity: 10, allocated_quantity: 0 });

      await expect(
        invService.claimReceiptForProductionOrder(
          { receiptId: 51, productionOrderId: 2, productionOrderCode: 'LSX-010', productId: 100, orderQuantity: 10, maxQuantity: 0 },
          manager,
        ),
      ).rejects.toThrow(BadRequestException);

      const capped = await invService.claimReceiptForProductionOrder(
        { receiptId: 51, productionOrderId: 2, productionOrderCode: 'LSX-010', productId: 100, orderQuantity: 10, maxQuantity: 4 },
        manager,
      );
      expect(capped.allocatedQuantity).toBe(4);
      expect(state.receiptItems.find((it: any) => it.id === 511).allocated_quantity).toBe(4);
    });

    it('N1 and N6: finds a note-only receipt and rejects completion one cent above its available quantity', async () => {
      const { state, prodService, invService, manager } = createReceiptHarness();
      state.orders.push({ id: 1, code: 'LSX-01', product_id: 100, quantity: 10, status: 'IN_PROGRESS' });
      state.receipts.push(
        { id: 51, code: 'PNK-51', note: 'Finished (LSX-01)', status: GoodsReceiptStatus.COMPLETED },
        { id: 52, code: 'PNK-52', note: 'Finished (LSX-010)', status: GoodsReceiptStatus.COMPLETED },
      );
      state.receiptItems.push(
        { id: 511, receipt_id: 51, product_id: 100, quantity: 10, allocated_quantity: 0 },
        { id: 521, receipt_id: 52, product_id: 100, quantity: 10, allocated_quantity: 0 },
      );
      const lookup = await invService.findReceiptsAndImportsForProductionOrder(
        { productionOrderId: 1, productionOrderCode: 'LSX-01', productId: 100 },
        manager,
      );
      expect(lookup.completedReceipts.map(({ id }) => id)).toEqual([51]);
      const adjustStock = jest.spyOn(invService, 'adjustStock');
      await expect(prodService.finishProduction(1, {})).rejects.toThrow(ConflictException);
      await expect(prodService.finishProduction(1, {
        receipt_id: 51,
        actual_received_quantity: 10.01,
      })).rejects.toThrow(BadRequestException);
      expect(state.allocations).toEqual([]);
      expect(state.orders[0].status).toBe('IN_PROGRESS');
      expect(adjustStock).not.toHaveBeenCalled();
    });

    it('N3: gates every backfill claim by receipt/SKU capacity before inserting allocations', async () => {
      const query = jest.fn().mockResolvedValue(undefined);
      await new InvReview2ConstraintsAndLinks1795318650000().up({ query } as unknown as QueryRunner);

      const statements = query.mock.calls.map(([sql]) => sql as string);
      const insert = statements.find((sql) => sql.includes('INSERT INTO production_order_receipt_allocations'));
      expect(insert).toContain('actual_received_quantity AS qty');
      expect(insert).toContain('GROUP BY receipt_id, product_id');
      expect(insert).toContain('HAVING BOOL_AND(COALESCE(qty > 0, false))');
      expect(insert).toContain('WHERE claim_totals.qty <= capacity.qty');
      expect(insert).toContain('LEAST(ranges.qty_end, lines.qty_end)');
      expect(insert).toContain('GREATEST(ranges.qty_end - ranges.qty, lines.qty_end - lines.quantity)');
      expect(insert).toContain('WHERE p.qty > 0 AND NOT EXISTS');
      const recount = statements.find((sql) => sql.includes('SUM(allocated_quantity) AS total_alloc'));
      expect(recount).toContain('SET "allocated_quantity" = sub.total_alloc');
    });

    it('C2: blocks two orders of same PFO/SKU from both claiming the same receipt quantity', async () => {
      const { state, prodService } = createReceiptHarness();
      state.pfos.push({ id: 5, code: 'PFO-5', status: PfoStatus.IN_PRODUCTION });
      state.pos.push({ id: 9, pfo_id: 5 });
      state.orders.push(
        { id: 1, code: 'LSX-1', product_id: 100, pfo_id: 5, quantity: 10, status: 'IN_PROGRESS' },
        { id: 2, code: 'LSX-2', product_id: 100, pfo_id: 5, quantity: 10, status: 'IN_PROGRESS' },
      );
      state.receipts.push({
        id: 42,
        code: 'PNK-42',
        po_id: 9,
        status: GoodsReceiptStatus.COMPLETED,
      });
      state.receiptItems.push({
        id: 421,
        receipt_id: 42,
        product_id: 100,
        quantity: 10,
        allocated_quantity: 0,
      });

      const res1 = await prodService.finishProduction(1, { receipt_id: 42, idempotency_key: 'k1' });
      expect(res1.status).toBe('COMPLETED');

      await expect(
        prodService.finishProduction(2, { receipt_id: 42, idempotency_key: 'k2' }),
      ).rejects.toThrow(ConflictException);
      expect(state.orders[1].status).toBe('IN_PROGRESS');
    });

    it('C10: multi-SKU receipt remains available for SKU B after SKU A is reconciled', async () => {
      const { state, invService, prodService } = createReceiptHarness();
      state.pfos.push({ id: 7, code: 'PFO-7', status: PfoStatus.IN_PRODUCTION });
      state.pos.push({ id: 12, pfo_id: 7 });
      state.orders.push(
        { id: 1, code: 'LSX-A', product_id: 101, pfo_id: 7, quantity: 10, status: 'IN_PROGRESS' },
        { id: 2, code: 'LSX-B', product_id: 102, pfo_id: 7, quantity: 10, status: 'IN_PROGRESS' },
      );
      state.receipts.push({
        id: 42,
        code: 'PNK-MULTI',
        po_id: 12,
        status: GoodsReceiptStatus.COMPLETED,
      });
      state.receiptItems.push(
        { id: 421, receipt_id: 42, product_id: 101, quantity: 10, allocated_quantity: 0 },
        { id: 422, receipt_id: 42, product_id: 102, quantity: 10, allocated_quantity: 0 },
      );

      // Complete order A with receipt 42
      const compA = await prodService.finishProduction(1, { receipt_id: 42 });
      expect(compA.completion_receipt_id).toBe(42);

      // Order B MUST still see receipt 42 with 10 units of SKU B!
      const lookupB = await invService.findReceiptsAndImportsForProductionOrder({
        productionOrderId: 2,
        productionOrderCode: 'LSX-B',
        productId: 102,
        pfoId: 7,
      });
      expect(lookupB.completedReceipts).toHaveLength(1);
      expect(lookupB.completedReceipts[0].id).toBe(42);
      expect(lookupB.completedReceipts[0].product_quantity).toBe(10);

      // Complete order B with receipt 42
      const compB = await prodService.finishProduction(2, { receipt_id: 42 });
      expect(compB.status).toBe('COMPLETED');
      expect(compB.actual_received_quantity).toBe(10);
    });
  });

  // ---------------------------------------------------------------------------
  // C3 & C4: Shared NPL pool allocation & outsourcing supplier matching
  // ---------------------------------------------------------------------------
  describe('C3 & C4: Shared NPL pool lock/allocation & supplier/type filtering', () => {
    function createIssuePoolHarness() {
      const state = {
        issues: [] as any[],
        issueItems: [] as any[],
        allocations: [] as any[],
        orders: [] as any[],
        pfos: [] as any[],
        pos: [] as any[],
        products: [{ id: 10, sku: 'SP-10', name: 'SP 10' }],
        createdIssues: [] as any[],
        nextAllocId: 1,
      };

      const giRepo: any = {
        find: jest.fn(async ({ where }: any) => {
          const clauses = Array.isArray(where) ? where : [where];
          return state.issues
            .filter((gi) =>
              clauses.some((c: any) => {
                if (c.production_order_id != null && Number(gi.production_order_id) !== Number(c.production_order_id)) return false;
                if (c.pfo_id != null && Number(gi.pfo_id) !== Number(c.pfo_id)) return false;
                if (c.po_id != null && !matchesIn(gi.po_id, c.po_id)) return false;
                if (c.status != null && !matchesIn(gi.status, c.status)) return false;
                return true;
              }),
            )
            .map((gi) => ({
              ...gi,
              items: state.issueItems.filter((it) => Number(it.issue_id) === Number(gi.id)),
            }));
        }),
        findOne: jest.fn(async ({ where }: any) => state.issues.find((g) => Number(g.id) === Number(where.id)) || null),
      };
      const giItemRepo: any = {
        findOne: jest.fn(async ({ where }: any) => state.issueItems.find((it) => Number(it.id) === Number(where.id)) || null),
        save: jest.fn(async (it: any) => {
          const idx = state.issueItems.findIndex((x) => x.id === it.id);
          if (idx >= 0) state.issueItems[idx] = { ...state.issueItems[idx], ...it };
          return it;
        }),
      };
      const allocRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        find: jest.fn(async ({ where }: any) =>
          state.allocations.filter((a) => matchesIn(a.goods_issue_item_id, where.goods_issue_item_id)),
        ),
        save: jest.fn(async (rows: any) => {
          const list = Array.isArray(rows) ? rows : [rows];
          for (const r of list) {
            state.allocations.push({ id: state.nextAllocId++, ...r });
          }
          return rows;
        }),
      };
      const poRepo: any = {
        find: jest.fn(async ({ where }: any) => state.pos.filter((p) => Number(p.pfo_id) === Number(where.pfo_id))),
      };
      const prodRepo: any = {
        findOne: jest.fn(async ({ where }: any) => state.orders.find((o) => Number(o.id) === Number(where.id)) || null),
        find: jest.fn(async ({ where }: any) => state.orders.filter((o) => Number(o.pfo_id) === Number(where.pfo_id))),
        save: jest.fn(async (o: any) => {
          const idx = state.orders.findIndex((x) => Number(x.id) === Number(o.id));
          if (idx >= 0) state.orders[idx] = { ...state.orders[idx], ...o };
          return o;
        }),
      };
      const pfoRepo: any = {
        findOne: jest.fn(async ({ where }: any) => state.pfos.find((p) => Number(p.id) === Number(where.id)) || null),
        save: jest.fn(async (p: any) => p),
      };
      const productRepo: any = {
        findOne: jest.fn(async ({ where }: any) => state.products.find((p) => Number(p.id) === Number(where.id)) || null),
      };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'BOM') return { find: async () => [{ material_id: 50, quantity: 1 }] };
          if (['Material', 'ProductRouting', 'ProductLogistics', 'ProductComponent'].includes(name)) return { find: async () => [] };
          if (name === 'GoodsIssue') return giRepo;
          if (name === 'GoodsIssueItem') return giItemRepo;
          if (name === 'ProductionOrderIssueAllocation') return allocRepo;
          if (name === 'PurchaseOrder') return poRepo;
          if (name === 'ProductionOrder') return prodRepo;
          if (name === 'ProductionFulfillmentOrder') return pfoRepo;
          if (name === 'Product') return productRepo;
          return null;
        }),
      };
      (prodRepo as any).manager = {
        getRepository: manager.getRepository,
        transaction: jest.fn(async (cb: any) => cb(manager)),
      };

      const invService = new InventoryService(
        {} as any, {} as any, productRepo, {} as any, {} as any, {} as any,
        {} as any, {} as any, poRepo, {} as any, {} as any, giRepo, giItemRepo,
        {} as any, {} as any, { getProductBOM: jest.fn(async () => []) } as any,
        {} as any, {} as any,
      );
      jest.spyOn(invService, 'createConfirmedProductionIssue').mockImplementation(async (params: any) => {
        state.createdIssues.push(params);
        return { id: 900 + state.createdIssues.length, ...params } as any;
      });

      const prodService = new ProductionService(
        prodRepo, {} as any, {} as any, {} as any, invService,
        { getProductBOM: jest.fn(async () => [{ material_id: 50, quantity: 1 }]) } as any,
      );

      return { state, invService, prodService };
    }

    it('N4: exposes only this order’s allocated quantity on a locked shared line', async () => {
      const line = { id: 31, issue_id: 3, quantity: 10 };
      const issue = { id: 3, pfo_id: 5, status: GoodsIssueStatus.CONFIRMED };
      const findAllocations = jest.fn().mockResolvedValue([
        { production_order_id: 1, goods_issue_item_id: 31, allocated_quantity: '5.00' },
      ]);
      const manager: any = {
        getRepository(entity: any) {
          if (entity === GoodsIssueItem) return { find: async () => [line] };
          if (entity === GoodsIssue) return { find: async () => [issue] };
          if (entity === PurchaseOrder) return { find: async () => [] };
          if (entity === ProductionOrderIssueAllocation) return { find: findAllocations };
          return {};
        },
      };
      const service = Object.create(InventoryService.prototype) as InventoryService;
      const sources = await service.lockAndFetchConfirmedIssueItemsForOrder(
        [31], { productionOrderId: 1, pfoId: 5 }, manager,
      );
      expect(findAllocations).toHaveBeenCalledWith({
        where: { production_order_id: 1, goods_issue_item_id: In([31]) },
      });
      expect(sources.get(31)).toMatchObject({ item: { quantity: 5 }, lineQuantity: 10 });
      expect(line.quantity).toBe(10);

      findAllocations.mockResolvedValueOnce([]);
      const unallocated = await service.lockAndFetchConfirmedIssueItemsForOrder(
        [31], { productionOrderId: 2, pfoId: 5 }, manager,
      );
      expect(unallocated.size).toBe(0);
    });

    it('C3: two PLANNED orders sharing 10kg PFO PXK cannot both consume the same 10kg', async () => {
      const { state } = createIssuePoolHarness();
      const { prodService } = (() => {
        const h = createIssuePoolHarness();
        h.state.pfos.push({ id: 5, code: 'PFO-5', status: PfoStatus.MATERIAL_PREP });
        h.state.orders.push(
          { id: 1, code: 'LSX-1', product_id: 10, pfo_id: 5, assigned_supplier_id: null, quantity: 10, status: 'PLANNED' },
          { id: 2, code: 'LSX-2', product_id: 10, pfo_id: 5, assigned_supplier_id: null, quantity: 10, status: 'PLANNED' },
        );
        h.state.issues.push({
          id: 200,
          code: 'PXK-SHARED',
          type: GoodsIssueType.PRODUCTION,
          status: GoodsIssueStatus.CONFIRMED,
          pfo_id: 5,
          production_order_id: null,
          supplier_id: null,
        });
        h.state.issueItems.push({
          id: 2001,
          issue_id: 200,
          material_id: 50,
          quantity: 10,
          allocated_quantity: 0,
        });
        Object.assign(state, h.state);
        return h;
      })();

      // Start order 1 -> consumes the 10kg shared PXK, no extra issue
      const o1 = await prodService.startProduction(1, { name: 'Planner' });
      expect(o1.status).toBe('IN_PROGRESS');
      expect(state.createdIssues).toHaveLength(0);
      expect(state.issueItems[0].allocated_quantity).toBe(10);

      // Start order 2 -> 0kg left in shared PXK, MUST issue 10kg new!
      const o2 = await prodService.startProduction(2, { name: 'Planner' });
      expect(o2.status).toBe('IN_PROGRESS');
      expect(state.createdIssues).toHaveLength(1);
      expect(state.createdIssues[0].items).toEqual([
        expect.objectContaining({ material_id: 50, quantity: 10 }),
      ]);
    });

    it('C4: ignores PXK issued to supplier A when starting outsourcing order for supplier B, and reconciles partial direct PXK', async () => {
      const h = createIssuePoolHarness();
      h.state.pfos.push({ id: 6, code: 'PFO-6', status: PfoStatus.MATERIAL_PREP });
      h.state.orders.push(
        { id: 1, code: 'LSX-NCC-B', product_id: 10, pfo_id: 6, assigned_supplier_id: 2, quantity: 10, status: 'PLANNED' },
        { id: 2, code: 'LSX-PARTIAL', product_id: 10, pfo_id: 6, assigned_supplier_id: 2, quantity: 10, status: 'PLANNED' },
      );
      // PXK 10kg to Supplier A (supplier_id = 1)
      h.state.issues.push({
        id: 300,
        code: 'PXK-NCC-A',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: 6,
        production_order_id: null,
        supplier_id: 1,
      });
      h.state.issueItems.push({
        id: 3001,
        issue_id: 300,
        material_id: 50,
        quantity: 10,
        allocated_quantity: 0,
      });
      // Direct PXK attached to order 2 for NCC B with only 4kg out of 10kg needed
      h.state.issues.push({
        id: 301,
        code: 'PXK-PARTIAL-B',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: 6,
        production_order_id: 2,
        supplier_id: 2,
      });
      h.state.issueItems.push({
        id: 3011,
        issue_id: 301,
        material_id: 50,
        quantity: 4,
        allocated_quantity: 0,
      });

      // Order 1 (NCC B) must NOT reuse NCC A's 10kg -> issues full 10kg to NCC B
      await h.prodService.startProduction(1, { name: 'Planner' });
      expect(h.state.createdIssues[0]).toMatchObject({
        productionOrderId: 1,
        supplierId: 2,
        type: GoodsIssueType.OUTSOURCING,
        items: [expect.objectContaining({ material_id: 50, quantity: 10 })],
      });
      expect(h.state.issueItems[0].allocated_quantity).toBe(0);

      // Order 2 (NCC B) has direct partial PXK of 4kg -> issues remaining 6kg!
      await h.prodService.startProduction(2, { name: 'Planner' });
      expect(h.state.createdIssues[1]).toMatchObject({
        productionOrderId: 2,
        supplierId: 2,
        items: [expect.objectContaining({ material_id: 50, quantity: 6 })],
      });
      expect(h.state.issueItems[1].allocated_quantity).toBe(4);
    });
  });

  // ---------------------------------------------------------------------------
  // C5, C6, C7, T2: adjustStock transaction, confirmStockExport lock order & warehouse type, start/delete lock order
  // ---------------------------------------------------------------------------
  describe('C5, C6, C7, T2: Transactions, canonical lock ordering, and delivery warehouse check', () => {
    it('C5: adjustStock opens a transaction and locks Warehouse -> Master -> InventoryStock when manager is omitted', async () => {
      const events: string[] = [];
      const txWhRepo: any = {
        findOne: jest.fn(async ({ where }: any) => {
          events.push(`WH:${where.code}`);
          return { code: where.code, name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] };
        }),
      };
      const txProdRepo: any = {
        findOne: jest.fn(async ({ where }: any) => {
          events.push(`MASTER:PRODUCT:${where.id}`);
          return { id: where.id, sku: 'SP-1', quantity_in_stock: 10 };
        }),
        update: jest.fn(async () => ({ affected: 1 })),
      };
      const txStockRepo: any = {
        findOne: jest.fn(async ({ where }: any) => {
          events.push(`STOCK:${where.warehouse_code}:${where.item_id}`);
          return { item_type: 'PRODUCT', item_id: where.item_id, warehouse_code: where.warehouse_code, quantity: 10 };
        }),
        save: jest.fn(async (s: any) => s),
        find: jest.fn(async () => [{ warehouse_code: 'KHO_TP', quantity: 12 }]),
      };
      const txHistRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => ({ id: 1, ...d })),
      };
      const txManager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'Warehouse') return txWhRepo;
          if (name === 'Product') return txProdRepo;
          if (name === 'InventoryStock') return txStockRepo;
          if (name === 'StockHistory') return txHistRepo;
          return null;
        }),
      };
      const rootStockRepo: any = {
        manager: {
          transaction: jest.fn(async (cb: any) => {
            events.push('TX_BEGIN');
            return cb(txManager);
          }),
        },
      };

      const service = new InventoryService(
        {} as any, rootStockRepo, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, {} as any, {} as any, {} as any,
      );

      await service.adjustStock('IMPORT', 'PRODUCT', 1, 2, 'ADJ-1', 'Test C5', '  KHO_TP  ', 'Tester');
      expect(events).toEqual(['TX_BEGIN', 'WH:KHO_TP', 'MASTER:PRODUCT:1', 'STOCK:KHO_TP:1']);
      expect(txStockRepo.save).toHaveBeenCalledWith(expect.objectContaining({ warehouse_code: 'KHO_TP' }));
      expect(txHistRepo.save).toHaveBeenCalledWith(expect.objectContaining({ warehouse: 'KHO_TP' }));
    });

    it('C6 & T2: confirmStockExport validates PRODUCT-allowed warehouse and locks all Products (id ASC) before adjustStock', async () => {
      const lockEvents: string[] = [];
      const order = { id: 1, order_code: 'SO-1', status: 'PLANNED' };
      const delivery = {
        id: 1,
        code: 'DO-1',
        order_id: 1,
        status: 'PENDING_EXPORT',
        sales_order: order,
        items: [
          { sku: 'SP-02', quantity: 1 },
          { sku: 'SP-01', quantity: 1 },
        ],
      };

      const warehouseRepo = {
        findOne: jest.fn(async ({ where }: any) => {
          lockEvents.push(`WH:${where.code}`);
          if (where.code === 'KHO_NPL') {
            return { code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] };
          }
          return { code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] };
        }),
      };
      const deliveries = {
        findOne: jest.fn(async () => delivery),
        findOneOrFail: jest.fn(async () => delivery),
        update: jest.fn(async () => ({ affected: 1 })),
        find: jest.fn(async () => [delivery]),
      };
      const orders = {
        findOne: jest.fn(async () => order),
        save: jest.fn(async (o: any) => o),
      };
      const bookingBuilder = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => ({ affected: 1 })),
      };
      const products = {
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (where?.sku === 'SP-02') return { id: 2, sku: 'SP-02', cost_price: 10, components: [] };
          if (where?.sku === 'SP-01') return { id: 1, sku: 'SP-01', cost_price: 10, components: [] };
          if (where?.id != null && lock) {
            lockEvents.push(`MASTER:PRODUCT:${where.id}`);
            return { id: where.id, sku: `SP-0${where.id}`, cost_price: 10 };
          }
          return null;
        }),
        createQueryBuilder: jest.fn(() => bookingBuilder),
      };
      const stockRepo = {
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (lock) lockEvents.push(`STOCK:${where.warehouse_code}:PRODUCT:${where.item_id}`);
          return { item_type: 'PRODUCT', item_id: where.item_id, warehouse_code: where.warehouse_code, quantity: 10 };
        }),
      };
      const soItems = { find: jest.fn(async () => [{ sku: 'SP-01', quantity: 1 }, { sku: 'SP-02', quantity: 1 }]) };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'SalesDelivery') return deliveries;
          if (name === 'SalesOrder') return orders;
          if (name === 'SalesOrderItem') return soItems;
          if (name === 'Product') return products;
          if (name === 'Warehouse') return warehouseRepo;
          if (name === 'InventoryStock') return stockRepo;
          return null;
        }),
      };
      const repo: any = { ...deliveries, manager: { transaction: async (cb: any) => cb(manager) } };
      const service = new InventoryService(
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, {} as any, {} as any, repo, {} as any, {} as any,
        {} as any, {} as any, {} as any, { createTransaction: jest.fn() } as any, {} as any,
      );
      const adjustSpy = jest.spyOn(service, 'adjustStock').mockImplementation(async (_t, _it, id) => {
        lockEvents.push(`ADJUST:${id}`);
        return { id: 1 } as any;
      });

      // T2: Rejects KHO_NPL before touching adjustStock
      await expect(service.confirmStockExport(1, 'KHO_NPL')).rejects.toThrow(BadRequestException);
      expect(adjustSpy).not.toHaveBeenCalled();

      // C6: Delivery with items [SP-02, SP-01] locks [PRODUCT:1, PRODUCT:2] -> [STOCK:1, STOCK:2] before any ADJUST
      lockEvents.length = 0;
      await service.confirmStockExport(1, ' KHO_TP ');
      expect(adjustSpy.mock.calls.map((args) => args[6])).toEqual(['KHO_TP', 'KHO_TP']);
      expect(lockEvents).toEqual([
        'WH:KHO_TP',
        'MASTER:PRODUCT:1',
        'MASTER:PRODUCT:2',
        'STOCK:KHO_TP:PRODUCT:1',
        'STOCK:KHO_TP:PRODUCT:2',
        'ADJUST:2',
        'ADJUST:1',
      ]);
    });

    it('N2 and C7: startProduction locks orders and warehouse in canonical order, and deleteDelivery locks PFO first', async () => {
      const startLocks: string[] = [];
      const pfo = { id: 5, code: 'PFO-5', status: PfoStatus.MATERIAL_PREP, sales_order_id: 50 };
      const order = { id: 1, code: 'LSX-1', pfo_id: 5, product_id: 10, quantity: 10, status: 'PLANNED' };
      const prodTxManager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'BOM') return { find: async () => [{ material_id: 50, quantity: 1 }] };
          if (['ProductRouting', 'ProductLogistics', 'ProductComponent'].includes(name)) return { find: async () => [] };
          if (name === 'ProductionOrder') {
            return {
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) startLocks.push('ProductionOrder');
                return order;
              }),
              find: jest.fn(async () => [order]),
              save: jest.fn(async (o: any) => o),
            };
          }
          if (name === 'ProductionFulfillmentOrder') {
            return {
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) startLocks.push('PFO');
                return pfo;
              }),
              save: jest.fn(async (p: any) => p),
            };
          }
          if (name === 'SalesOrder') {
            return {
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) startLocks.push('SalesOrder');
                return { id: 50 };
              }),
            };
          }
          if (name === 'SalesOrderItem') {
            return {
              find: jest.fn(async ({ lock }: any) => {
                if (lock) startLocks.push('SalesOrderItem');
                return [{ id: 100 }];
              }),
            };
          }
          if (name === 'Product') return { findOne: jest.fn(async () => ({ id: 10, sku: 'SP-10' })) };
          if (name === 'Warehouse' || name === 'InventoryStock') {
            return {
              findOne: jest.fn(async ({ where, lock }: any) => {
                if (lock) startLocks.push(name + ':' + (where.code ?? where.warehouse_code));
                return null;
              }),
            };
          }
          if (name === 'Material') {
            return {
              find: async () => [{ id: 50 }],
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) startLocks.push('Material');
                return { id: 50, code: 'NPL-50' };
              }),
            };
          }
          return null;
        }),
      };
      const prodService = new ProductionService(
        { manager: { transaction: async (cb: any) => cb(prodTxManager) } } as any,
        {} as any, {} as any, {} as any,
        {
          allocateProductionOrderIssuePool: jest.fn(async () => ({ itemsToIssue: [{ material_id: 50, quantity: 10 }], allocatedFromExisting: [] })),
          createConfirmedProductionIssue: jest.fn(async () => ({ id: 1 })),
        } as any,
        { getProductBOM: jest.fn(async () => [{ material_id: 50, quantity: 1 }]) } as any,
      );
      await prodService.startProduction(1, { name: 'Planner' });
      expect(startLocks).toEqual([
        'PFO', 'ProductionOrder', 'SalesOrder', 'SalesOrderItem', 'Warehouse:KHO_NPL', 'Material', 'InventoryStock:KHO_NPL',
      ]);

      // Now verify deleteDelivery follows the exact same prefix: PFO -> SalesOrder -> SalesOrderItem -> SalesDelivery -> Product
      const deleteLocks: string[] = [];
      const soItem = { id: 11, sku: 'SP-10', booked_quantity: 2, booking_status: BookingStatus.CONFIRMED };
      const delivery = {
        id: 99,
        order_id: 50,
        status: 'PENDING_EXPORT',
        items: [{ sku: 'SP-10', quantity: 2 }],
        sales_order: { id: 50, status: 'PLANNED', items: [soItem], pfos: [{ id: 5 }] },
      };
      const salesMgr: any = {
        delete: jest.fn(async () => ({ affected: 1 })),
        update: jest.fn(async () => ({ affected: 1 })),
        save: jest.fn(async (_e: any, x: any) => x),
        createQueryBuilder: jest.fn(() => ({ update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), execute: jest.fn() })),
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'SalesDelivery') {
            return {
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) deleteLocks.push('SalesDelivery');
                return delivery;
              }),
              delete: jest.fn(async () => ({ affected: 1 })),
            };
          }
          if (name === 'ProductionFulfillmentOrder') {
            return {
              find: jest.fn(async () => [{ id: 5 }]),
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) deleteLocks.push('PFO');
                return pfo;
              }),
            };
          }
          if (name === 'SalesOrder') {
            return {
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) deleteLocks.push('SalesOrder');
                return delivery.sales_order;
              }),
            };
          }
          if (name === 'SalesOrderItem') {
            return {
              find: jest.fn(async ({ lock }: any) => {
                if (lock) deleteLocks.push('SalesOrderItem');
                return [soItem];
              }),
            };
          }
          if (name === 'Product') {
            return {
              findOne: jest.fn(async ({ lock }: any) => {
                if (lock) deleteLocks.push('Product');
                return { id: 10, sku: 'SP-10' };
              }),
            };
          }
          return null;
        }),
      };
      const salesService = new SalesService(
        {} as any, {} as any, {} as any, { manager: { transaction: async (cb: any) => cb(salesMgr) } } as any,
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        { findOneBySku: jest.fn(async () => ({ id: 10, sku: 'SP-10', product_type: 'STANDARD' })) } as any,
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        undefined, undefined, undefined, undefined,
        {} as any, // dataSource truthy
      );
      await salesService.deleteDelivery(99);
      expect(deleteLocks).toEqual(['PFO', 'SalesOrder', 'SalesOrderItem', 'SalesDelivery', 'Product']);
    });
  });

  // ---------------------------------------------------------------------------
  // C8 & C9: Idempotent confirmReceipt & confirmGoodsIssue under pessimistic lock
  // ---------------------------------------------------------------------------
  describe('C8 & C9: Transactional locking & idempotent confirmation', () => {
    it('locks receipt product masters and stock by ascending id before writing', async () => {
      const events: string[] = [];
      const receipt = {
        id: 10,
        status: GoodsReceiptStatus.DRAFT,
        items: [{ id: 1, product_id: 20, quantity: 1 }, { id: 2, product_id: 10, quantity: 1 }],
      };
      const repos: Record<string, unknown> = {
        GoodsReceipt: { findOne: jest.fn().mockResolvedValue(receipt), save: jest.fn() },
        GoodsReceiptItem: { save: jest.fn(async () => { events.push('saveItem'); }) },
        Product: { findOne: jest.fn(async ({ where: { id }, lock }) => {
          if (lock) events.push(`product:${id}`);
          return { id };
        }) },
        InventoryStock: { findOne: jest.fn(async ({ where, lock }) => {
          if (lock) events.push(`stock:${where.item_id}`);
          return null;
        }) },
      };
      const manager = { getRepository: entity => repos[entity.name] } as any;
      const service: InventoryService = Object.create(InventoryService.prototype);
      service.adjustStock = jest.fn(async (_kind, _type, id) => {
        events.push(`import:${id}`);
      }) as any;

      await service.confirmReceipt(10, { items: [{ id: 1, quantity: 2 }] }, 'KHO_NPL', 'Demo', manager);

      expect(events).toEqual(['product:10', 'product:20', 'stock:10', 'stock:20', 'saveItem', 'import:10', 'saveItem', 'import:20', 'saveItem']);
    });

    it('C8: second confirmReceipt sees COMPLETED after locking header and aborts without double stock/debt', async () => {
      const state = {
        receipt: {
          id: 10,
          code: 'PNK-10',
          po_id: 20,
          status: GoodsReceiptStatus.DRAFT,
          shipping_fee: 0,
          items: [{ id: 101, material_id: 50, product_id: null, po_item_id: 301, quantity: 10 }],
          purchase_order: { id: 20, status: POStatus.CONFIRMED, supplier_id: 5, total_amount: 0, items: [{ id: 301, material_id: 50, quantity: 10, unit_price: 1000 }] },
        },
        supplier: { id: 5, debt: 0 },
        stockCount: 0,
      };
      const receiptRepo: any = {
        findOne: jest.fn(async () => ({ ...state.receipt })),
        find: jest.fn(async () => [state.receipt]),
        save: jest.fn(async (r: any) => {
          state.receipt.status = r.status;
          return r;
        }),
      };
      const poRepo: any = {
        findOne: jest.fn(async () => state.receipt.purchase_order),
        save: jest.fn(async (p: any) => p),
      };
      const supplierRepo: any = {
        findOne: jest.fn(async () => state.supplier),
        save: jest.fn(async (s: any) => s),
      };
      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'GoodsReceipt') return receiptRepo;
          if (name === 'GoodsReceiptItem') return { save: jest.fn(async (x: any) => x) };
          if (name === 'PurchaseOrder') return poRepo;
          if (name === 'PurchaseOrderItem') return { findOne: jest.fn(async () => ({ id: 301, unit_price: 1000 })) };
          if (name === 'Supplier') return supplierRepo;
          if (name === 'Material') return { findOne: jest.fn(async () => ({ id: 50, code: 'NPL-50' })), update: jest.fn() };
          if (name === 'InventoryStock') return { findOne: jest.fn(async () => ({ item_type: 'MATERIAL', item_id: 50, warehouse_code: 'KHO_NPL', quantity: 0 })), save: jest.fn(async (s: any) => { state.stockCount = s.quantity; return s; }), find: jest.fn(async () => [{ warehouse_code: 'KHO_NPL', quantity: 10 }]) };
          if (name === 'StockHistory') return { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) };
          return null;
        }),
      };
      receiptRepo.manager = { transaction: async (cb: any) => cb(manager) };

      const service = new InventoryService(
        {} as any, {} as any, {} as any, {} as any, receiptRepo, {} as any,
        {} as any, supplierRepo, poRepo, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, { getProductBOM: jest.fn(async () => []) } as any,
        {} as any, {} as any,
      );

      await service.confirmReceipt(10, {}, 'KHO_NPL', 'User A');
      expect(state.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      expect(state.supplier.debt).toBe(10000);

      // Second confirm must be blocked before touching stock or supplier debt
      await expect(service.confirmReceipt(10, {}, 'KHO_NPL', 'User B')).rejects.toThrow('Phiếu đã xử lý');
      expect(state.supplier.debt).toBe(10000);
    });

    it('N5: retries confirm in a new transaction when a draft issue is relinked', async () => {
      const issue = { id: 25, status: GoodsIssueStatus.DRAFT, pfo_id: 2, po_id: null };
      const pfoLocks: number[] = [];
      let transactions = 0;
      const issueRepo = {
        findOne: jest.fn(async ({ select }: any) => ({
          ...issue,
          pfo_id: select && transactions === 1 ? 1 : issue.pfo_id,
        })),
        manager: { transaction: async (work: any) => {
          transactions++;
          return work(manager);
        } },
      };
      const manager = {
        getRepository: (entity: any) => {
          if (entity === GoodsIssue) return issueRepo;
          if (entity === 'ProductionFulfillmentOrder') {
            return { findOne: async ({ where }: any) => {
              pfoLocks.push(where.id);
              return { id: where.id };
            } };
          }
          return {};
        },
      };
      const service = Object.create(InventoryService.prototype) as InventoryService;
      Object.assign(service, { goodsIssueRepo: issueRepo });
      const validate = jest.spyOn(service as any, 'validateGoodsIssueParents').mockResolvedValue(undefined);
      const apply = jest.spyOn(service as any, 'applyGoodsIssueConfirmationEffects').mockResolvedValue(issue);

      await service.confirmGoodsIssue(25);
      expect(transactions).toBe(2);
      expect(pfoLocks).toEqual([1, 2]);
      expect(validate).toHaveBeenCalledTimes(1);
      expect(validate).toHaveBeenCalledWith(2, null, manager);
      expect(apply).toHaveBeenCalledTimes(1);
    });

    it('C9: second confirmGoodsIssue sees CONFIRMED after locking header and aborts without double issue', async () => {
      const state = {
        gi: {
          id: 25,
          code: 'PXK-25',
          type: GoodsIssueType.OUTSOURCING,
          status: GoodsIssueStatus.DRAFT,
          pfo_id: null,
          po_id: null,
          supplier_id: 5,
          items: [{ id: 251, material_id: 50, quantity: 10, material: { id: 50, cost_price: 500 } }],
        },
        stockQty: 100,
        supplierQty: 0,
      };
      const giRepo: any = {
        findOne: jest.fn(async () => ({ ...state.gi })),
        save: jest.fn(async (g: any) => {
          state.gi.status = g.status;
          return g;
        }),
      };
      const manager: any = {
        findOne: jest.fn(async () => null),
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'GoodsIssue') return giRepo;
          if (name === 'GoodsIssueItem') return { save: jest.fn(async (x: any) => x) };
          if (name === 'PurchaseOrder') return { findOne: jest.fn(async () => null) };
          if (name === 'Material') return { findOne: jest.fn(async () => ({ id: 50, code: 'NPL-50', cost_price: 500 })), update: jest.fn() };
          if (name === 'InventoryStock') return { findOne: jest.fn(async () => ({ item_type: 'MATERIAL', item_id: 50, warehouse_code: 'KHO_NPL', quantity: state.stockQty })), save: jest.fn(async (s: any) => { state.stockQty = s.quantity; return s; }), find: jest.fn(async () => [{ warehouse_code: 'KHO_NPL', quantity: state.stockQty }]) };
          if (name === 'StockHistory') return { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) };
          if (name === 'SupplierStock') return { findOne: jest.fn(async () => ({ supplier_id: 5, material_id: 50, quantity: state.supplierQty })), save: jest.fn(async (s: any) => { state.supplierQty = s.quantity; return s; }) };
          if (name === 'SupplierTransaction') return { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) };
          return null;
        }),
      };
      giRepo.manager = { transaction: async (cb: any) => cb(manager) };

      const service = new InventoryService(
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, {} as any, {} as any, {} as any, giRepo, {} as any,
        {} as any, {} as any, {} as any, { createTransaction: jest.fn() } as any, {} as any,
      );

      await service.confirmGoodsIssue(25, 'User A');
      expect(state.gi.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(state.stockQty).toBe(90);
      expect(state.supplierQty).toBe(10);

      await expect(service.confirmGoodsIssue(25, 'User B')).rejects.toThrow('Phiếu đã xử lý');
      expect(state.stockQty).toBe(90);
      expect(state.supplierQty).toBe(10);
    });
  });

  // ---------------------------------------------------------------------------
  // T1, T3, L1: Warehouse lock on voucher create, OPENING cost preservation, CATEGORY ID lookup
  // ---------------------------------------------------------------------------
  describe('T1, T3, L1: Voucher warehouse locking, OPENING cost preservation, Category ID filter', () => {
    it('T1: create voucher locks Warehouse inside transaction (via assertActiveWarehouse with manager)', async () => {
      const lockEvents: string[] = [];
      const whRow = { id: 88, code: 'WH-B', name: 'Kho B', is_active: true, is_system: false, allowed_types: ['PRODUCT', 'MATERIAL'] };
      const warehouseQuery = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        setLock: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => {
          lockEvents.push('WH_LOCK:WH-B');
          return [whRow];
        }),
      };
      const txWhRepo: any = {
        createQueryBuilder: jest.fn().mockReturnValue(warehouseQuery),
        findOne: jest.fn().mockResolvedValue(whRow),
      };
      const warehousesService = new WarehousesService(txWhRepo, {} as any, {} as any, {} as any);

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'Warehouse') return txWhRepo;
          if (name === 'Product') return { find: jest.fn(async () => [{ id: 1, sku: 'SP-1', name: 'SP 1', unit: 'cái', cost_price: 50 }]) };
          if (name === 'Material') return { find: jest.fn(async () => []) };
          if (name === 'InventoryVoucher') {
            return {
              create: jest.fn((d: any) => ({ id: 1, ...d })),
              save: jest.fn(async (d: any) => ({ id: 1, ...d })),
              findOneOrFail: jest.fn(async () => ({ id: 1, code: 'TDK-1', warehouse_code: 'WH-B', items: [] })),
            };
          }
          if (name === 'InventoryVoucherItem') {
            return { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) };
          }
          return null;
        }),
      };

      const voucherRepo: any = {
        findOne: jest.fn(async () => null),
        manager: {
          transaction: jest.fn(async (cb: any) => {
            lockEvents.push('TX_BEGIN');
            return cb(manager);
          }),
        },
      };

      const vouchersService = new InventoryVouchersService(
        voucherRepo, {} as any, {} as any, {} as any, txWhRepo, {} as any, {} as any, {} as any, warehousesService,
      );

      const sharedLock = jest.spyOn(jest.requireMock('../inventory-lock.helper'), 'lockWarehousesShared')
        .mockImplementationOnce(jest.requireActual('../inventory-lock.helper').lockWarehousesShared);
      try {
        await vouchersService.create({
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'WH-B',
          items: [{ item_type: 'PRODUCT', item_id: 1, quantity: 5, unit_cost: 50 }],
        });
      } finally {
        sharedLock.mockRestore();
      }

      expect(lockEvents).toEqual(['TX_BEGIN', 'WH_LOCK:WH-B']);
      expect(warehouseQuery.where).toHaveBeenCalledWith('warehouse.code = ANY(:codes)', { codes: ['WH-B'] });
      expect(warehouseQuery.setLock).toHaveBeenCalledWith('pessimistic_read');
    });

    it('T3: updating OPENING voucher without unit_cost preserves existing line unit_cost (120)', async () => {
      const savedVoucher: any = {
        id: 10,
        code: 'TDK-10',
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
        effective_date: '2026-12-03',
      };
      let currentItems: any[] = [
        {
          id: 101,
          voucher_id: 10,
          warehouse_code: 'KHO_TP',
          item_type: 'PRODUCT',
          item_id: 1,
          quantity: 10,
          unit_cost: 120,
          total_value: 1200,
          line_no: 1,
        },
      ];

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'InventoryVoucher') {
            return {
              findOne: jest.fn(async () => savedVoucher),
              save: jest.fn(async (v: any) => v),
              findOneOrFail: jest.fn(async () => ({ ...savedVoucher, items: currentItems })),
            };
          }
          if (name === 'InventoryVoucherItem') {
            return {
              find: jest.fn(async () => currentItems),
              delete: jest.fn(async () => ({ affected: 1 })),
              create: jest.fn((d: any) => d),
              save: jest.fn(async (items: any[]) => {
                currentItems = items;
                return items;
              }),
            };
          }
          if (name === 'Product') {
            return { find: jest.fn(async () => [{ id: 1, sku: 'SP-1', name: 'SP 1', unit: 'cái', cost_price: 999 }]) };
          }
          if (name === 'Material') return { find: jest.fn(async () => []) };
          return null;
        }),
      };

      const voucherRepo: any = {
        manager: { transaction: async (cb: any) => cb(manager) },
      };
      const warehousesService: any = {
        assertActiveWarehouse: jest.fn(async (code: string) => ({ code, name: code, is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] })),
      };

      const service = new InventoryVouchersService(
        voucherRepo, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, warehousesService,
      );

      // Warehouse staff without view_cost_price updates quantity to 15 and omits unit_cost
      const updated = await service.update(
        10,
        { items: [{ item_type: 'PRODUCT', item_id: 1, quantity: 15 }] },
        { id: 8, name: 'Thủ kho' },
      );

      expect(updated.items).toHaveLength(1);
      expect(updated.items[0].quantity).toBe(15);
      expect(updated.items[0].unit_cost).toBe(120);
      expect(updated.items[0].total_value).toBe(1800);
    });

    it('L1: COUNT voucher with scope_category=20 matches products with category_id=20 (category=null) and legacy text', async () => {
      const state = { items: [] as any[] };
      const manager: any = {
        query: jest.fn(async () => [{ now: new Date('2026-12-03T10:00:00Z') }]),
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'Category') {
            return {
              findOne: jest.fn(async ({ where }: any) => (where.id === 20 ? { id: 20, name: 'Nhóm A' } : null)),
              find: jest.fn(async () => [{ id: 20, name: 'Nhóm A' }]),
            };
          }
          if (name === 'Product') {
            return {
              find: jest.fn(async () => [
                { id: 1, sku: 'SP-FK', name: 'SP FK', unit: 'cái', category: null, category_id: 20, cost_price: 50, is_active: true },
                { id: 2, sku: 'SP-TXT', name: 'SP Text', unit: 'cái', category: 'Nhóm A', category_id: null, cost_price: 60, is_active: true },
                { id: 3, sku: 'SP-OTHER', name: 'SP Other', unit: 'cái', category: 'Nhóm B', category_id: 21, cost_price: 70, is_active: true },
              ]),
            };
          }
          if (name === 'Material') return { find: jest.fn(async () => []) };
          if (name === 'InventoryStock') {
            return {
              find: jest.fn(async () => [
                { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 5 },
                { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, quantity: 3 },
              ]),
            };
          }
          if (name === 'StockHistory') return { find: jest.fn(async () => []) };
          if (name === 'InventoryVoucher') {
            return {
              create: jest.fn((d: any) => ({ id: 1, ...d })),
              save: jest.fn(async (d: any) => ({ id: 1, ...d })),
              findOneOrFail: jest.fn(async () => ({ id: 1, code: 'KK-1', items: state.items })),
            };
          }
          if (name === 'InventoryVoucherItem') {
            return {
              create: jest.fn((d: any) => d),
              save: jest.fn(async (items: any[]) => {
                state.items = items;
                return items;
              }),
            };
          }
          return null;
        }),
      };

      const voucherRepo: any = {
        findOne: jest.fn(async () => null),
        manager: { transaction: async (cb: any) => cb(manager) },
      };
      const warehousesService: any = {
        assertActiveWarehouse: jest.fn(async (code: string) => ({ code, name: code, is_active: true, allowed_types: ['PRODUCT'] })),
      };

      const service = new InventoryVouchersService(
        voucherRepo, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, warehousesService,
      );

      const created = await service.create({
        voucher_type: InventoryVoucherType.COUNT,
        warehouse_code: 'KHO_TP',
        scope_type: 'CATEGORY',
        scope_category: '20',
      });

      expect(created.items.map((i) => i.item_id)).toEqual([1, 2]);
    });
  });
});
