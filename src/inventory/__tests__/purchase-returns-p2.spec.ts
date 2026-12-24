jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { RbacAccessLogService } from '../../auth/rbac-access-log.service';
import { RbacModeService } from '../../auth/rbac-mode.service';
import { RbacGuard } from '../../auth/rbac.guard';
import { aggregateBuilder } from '../../finance/__tests__/finance-aggregate.mock';
import { FinanceService } from '../../finance/finance.service';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { ProductsService } from '../../products/products.service';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { Supplier } from '../../suppliers/supplier.entity';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { SupplierTransactionType } from '../entities/supplier-transaction.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { PurchaseReturnsController } from '../purchase-returns.controller';
import { PurchaseReturnsService } from '../purchase-returns.service';
import { StockHistory } from '../stock-history.entity';

describe('PurchaseReturns P2 — Finance, Supplier Debt, NPL Cost, S2 & R2', () => {
  let service: PurchaseReturnsService;
  let financeService: FinanceService;
  let saveReturn: jest.Mock;
  let suppliersService: SuppliersService;
  let purchasingService: PurchasingService;
  let store: {
    returns: any[];
    returnItems: any[];
    pos: any[];
    poItems: any[];
    receipts: any[];
    receiptItems: any[];
    issues: any[];
    issueItems: any[];
    supplierStocks: any[];
    stocks: any[];
    histories: any[];
    materials: any[];
    products: any[];
    suppliers: any[];
    transactions: any[];
    salesOrders: any[];
  };
  let configValues: Record<string, string | null>;
  let getConfigValue: jest.Mock;
  let nextId: number;

  function matchesValue(rowVal: any, cond: any): boolean {
    if (cond && typeof cond === 'object' && cond._type === 'in' && Array.isArray(cond.value)) {
      return cond.value.includes(rowVal);
    }
    if (cond && typeof cond === 'object' && '_value' in cond && Array.isArray(cond._value)) {
      return cond._value.includes(rowVal);
    }
    if (cond && typeof cond === 'object' && typeof cond.type === 'string' && cond.type === 'in') {
      return Array.isArray(cond.value) && cond.value.includes(rowVal);
    }
    if (cond && typeof cond === 'object' && cond._type === 'not') {
      return !matchesValue(rowVal, cond._value);
    }
    return rowVal === cond;
  }

  function matchesSingleWhere(row: any, where: any): boolean {
    if (!where) return true;
    return Object.entries(where).every(([k, v]) => matchesValue(row[k], v));
  }

  function filterByWhere(rows: any[], where: any): any[] {
    if (!where) return rows;
    if (Array.isArray(where)) {
      return rows.filter((r) => where.some((w) => matchesSingleWhere(r, w)));
    }
    return rows.filter((r) => matchesSingleWhere(r, where));
  }

  function hydrateRelations(repoName: string, row: any): any {
    const copy = { ...row };
    if (repoName === 'PurchaseOrder') {
      copy.supplier = store.suppliers.find((s) => s.id === copy.supplier_id) || null;
      copy.items = store.poItems
        .filter((i) => i.po_id === copy.id)
        .map((i) => hydrateRelations('PurchaseOrderItem', i));
      copy.child_pos = store.pos
        .filter((p) => p.parent_po_id === copy.id)
        .map((p) => hydrateRelations('PurchaseOrder', p));
      copy.parent_po = copy.parent_po_id
        ? store.pos.find((p) => p.id === copy.parent_po_id) || null
        : null;
    } else if (repoName === 'PurchaseOrderItem') {
      copy.material = store.materials.find((m) => m.id === copy.material_id) || null;
      copy.product = store.products.find((p) => p.id === copy.product_id) || null;
    } else if (repoName === 'GoodsReceipt') {
      copy.purchase_order = store.pos.find((p) => p.id === copy.po_id) || null;
      copy.items = store.receiptItems
        .filter((i) => i.receipt_id === copy.id)
        .map((i) => hydrateRelations('GoodsReceiptItem', i));
    } else if (repoName === 'GoodsReceiptItem') {
      copy.material = store.materials.find((m) => m.id === copy.material_id) || null;
      copy.product = store.products.find((p) => p.id === copy.product_id) || null;
      copy.po_item = store.poItems.find((p) => p.id === copy.po_item_id) || null;
    } else if (repoName === 'GoodsIssue') {
      copy.supplier = store.suppliers.find((s) => s.id === copy.supplier_id) || null;
      copy.purchase_order = store.pos.find((p) => p.id === copy.po_id) || null;
      copy.items = store.issueItems
        .filter((i) => i.issue_id === copy.id)
        .map((i) => hydrateRelations('GoodsIssueItem', i));
    } else if (repoName === 'GoodsIssueItem') {
      copy.material = store.materials.find((m) => m.id === copy.material_id) || null;
    } else if (repoName === 'PurchaseReturn') {
      copy.supplier = store.suppliers.find((s) => s.id === copy.supplier_id) || null;
      copy.purchase_order = store.pos.find((p) => p.id === copy.po_id) || null;
      copy.goods_receipt = store.receipts.find((r) => r.id === copy.goods_receipt_id) || null;
      copy.goods_issue = store.issues.find((g) => g.id === copy.goods_issue_id) || null;
      copy.items = store.returnItems
        .filter((i) => i.return_id === copy.id)
        .map((i) => hydrateRelations('PurchaseReturnItem', i));
    } else if (repoName === 'PurchaseReturnItem') {
      copy.purchase_return = store.returns.find((r) => r.id === copy.return_id) || null;
      copy.material = store.materials.find((m) => m.id === copy.material_id) || null;
      copy.product = store.products.find((p) => p.id === copy.product_id) || null;
      copy.child_po = store.pos.find((p) => p.id === copy.child_po_id) || null;
      copy.po_item = store.poItems.find((p) => p.id === copy.po_item_id) || null;
      copy.goods_receipt_item = store.receiptItems.find((ri) => ri.id === copy.goods_receipt_item_id) || null;
      copy.goods_issue_item = store.issueItems.find((ii) => ii.id === copy.goods_issue_item_id) || null;
    } else if (repoName === 'Product') {
      copy.components = [];
    } else if (repoName === 'SalesOrder') {
      copy.customer = copy.customer || null;
      copy.items = copy.items || [];
    }
    return copy;
  }

  const makeRepo = (name: string, getter: () => any[]) => ({
    find: jest.fn(async (opts?: any) => {
      let rows = [...getter()];
      if (opts?.where) {
        rows = filterByWhere(rows, opts.where);
      }
      return rows.map((r) => hydrateRelations(name, r));
    }),
    findOne: jest.fn(async (opts?: any) => {
      const rows = filterByWhere(getter(), opts?.where);
      return rows[0] ? hydrateRelations(name, rows[0]) : null;
    }),
    findBy: jest.fn(async (where: any) => {
      return filterByWhere(getter(), where).map((r) => hydrateRelations(name, r));
    }),
    count: jest.fn(async (opts?: any) => {
      return filterByWhere(getter(), opts?.where).length;
    }),
    create: jest.fn((data: any) => {
      if (Array.isArray(data)) return data.map((d) => ({ ...d }));
      return { ...data };
    }),
    save: jest.fn(async (entity: any) => {
      const list = getter();
      const saveOne = (obj: any) => {
        if (!obj.id) {
          obj.id = nextId++;
          obj.created_at = obj.created_at || new Date();
          if (name === 'Transaction' && !obj.status) obj.status = 'COMPLETED';
          list.push(obj);
        } else {
          const idx = list.findIndex((x) => x.id === obj.id);
          if (idx >= 0) list[idx] = { ...list[idx], ...obj };
          else list.push(obj);
        }
        return obj;
      };
      if (Array.isArray(entity)) return entity.map(saveOne);
      return saveOne(entity);
    }),
    update: jest.fn(async (criteria: any, partial: any) => {
      const list = getter();
      const matched =
        typeof criteria === 'number'
          ? list.filter((x) => x.id === criteria)
          : filterByWhere(list, criteria);
      for (const row of matched) {
        Object.assign(row, partial);
      }
      return { affected: matched.length };
    }),
    delete: jest.fn(async (criteria: any) => {
      const list = getter();
      const before = list.length;
      const remaining = list.filter((row) => {
        if (typeof criteria === 'number') return row.id !== criteria;
        return !matchesSingleWhere(row, criteria);
      });
      list.length = 0;
      list.push(...remaining);
      return { affected: before - list.length };
    }),
  });

  beforeEach(() => {
    nextId = 1000;
    configValues = {};
    store = {
      returns: [],
      returnItems: [],
      pos: [],
      poItems: [],
      receipts: [],
      receiptItems: [],
      issues: [],
      issueItems: [],
      supplierStocks: [],
      stocks: [],
      histories: [],
      materials: [],
      products: [],
      suppliers: [{ id: 1, name: 'NCC Demo 01', debt: 0 }],
      transactions: [],
      salesOrders: [],
    };

    const returnRepo = makeRepo('PurchaseReturn', () => store.returns);
    saveReturn = returnRepo.save;
    const returnItemRepo = makeRepo('PurchaseReturnItem', () => store.returnItems);
    const poRepo = makeRepo('PurchaseOrder', () => store.pos);
    const poItemRepo = makeRepo('PurchaseOrderItem', () => store.poItems);
    const receiptRepo = makeRepo('GoodsReceipt', () => store.receipts);
    const receiptItemRepo = makeRepo('GoodsReceiptItem', () => store.receiptItems);
    const issueRepo = makeRepo('GoodsIssue', () => store.issues);
    const issueItemRepo = makeRepo('GoodsIssueItem', () => store.issueItems);
    const supplierStockRepo = makeRepo('SupplierStock', () => store.supplierStocks);
    const stockRepo = makeRepo('InventoryStock', () => store.stocks);
    const historyRepo = makeRepo('StockHistory', () => store.histories);
    const materialRepo = makeRepo('Material', () => store.materials);
    const productRepo = makeRepo('Product', () => store.products);
    const supplierRepo = makeRepo('Supplier', () => store.suppliers);
    const transRepo = makeRepo('Transaction', () => store.transactions);
    const salesOrderRepo = makeRepo('SalesOrder', () => store.salesOrders);

    const repoMap = new Map<any, any>([
      [PurchaseReturn, returnRepo],
      [PurchaseReturnItem, returnItemRepo],
      [PurchaseOrder, poRepo],
      [PurchaseOrderItem, poItemRepo],
      [GoodsReceipt, receiptRepo],
      [GoodsReceiptItem, receiptItemRepo],
      [GoodsIssue, issueRepo],
      [GoodsIssueItem, issueItemRepo],
      [SupplierStock, supplierStockRepo],
      [InventoryStock, stockRepo],
      [StockHistory, historyRepo],
      [Material, materialRepo],
      [Product, productRepo],
      [Supplier, supplierRepo],
      ['Transaction', transRepo],
    ]);

    const manager: any = {
      getRepository: (entity: any) => {
        if (entity?.name === 'Transaction') return transRepo;
        return repoMap.get(entity);
      },
      transaction: jest.fn(async (work: any) => work(manager)),
    };
    (poRepo as any).manager = manager;
    (transRepo as any).manager = manager;

    const mockDataSource: any = {
      transaction: jest.fn(async (work: any) => work(manager)),
    };

    const mockInventoryService: any = {
      adjustStock: jest.fn(async (type, itemType, itemId, qty, refCode, note, wh) => ({
        id: nextId++,
        type,
        item_type: itemType,
        item_id: itemId,
        quantity: qty,
        reference_code: refCode,
        note,
        warehouse: wh,
      })),
      adjustSupplierStock: jest.fn(async (supplierId, materialId, delta) => {
        const ss = store.supplierStocks.find(
          (x) => x.supplier_id === supplierId && x.material_id === materialId,
        );
        if (ss) ss.quantity = Number(ss.quantity) + Number(delta);
        return ss;
      }),
      updatePODeliveryStatus: jest.fn(async () => {}),
    };

    const mockPfoExecutionService: any = {
      adjustIssuedQuantityOnMaterialReturn: jest.fn(async () => ({
        updated: true,
        pfoClosed: false,
      })),
    };

    getConfigValue = jest.fn(async (key: string) => configValues[key] ?? null);
    const mockSystemService: any = { getValue: getConfigValue };

    const mockProductsService: any = {
      getCostBreakdowns: jest.fn(async () => ({})),
    };

    const mockPlanningService: any = {
      syncPoPrices: jest.fn(async () => {}),
      checkAndUpdatePfoStatus: jest.fn(async () => {}),
      findOne: jest.fn(async () => null),
    };

    suppliersService = new SuppliersService(
      supplierRepo as any,
      {} as any,
      {} as any,
      materialRepo as any,
      poRepo as any,
    );

    purchasingService = new PurchasingService(
      poRepo as any,
      poItemRepo as any,
      receiptRepo as any,
      mockInventoryService,
      mockProductsService as ProductsService,
      suppliersService,
      mockPlanningService,
      {} as any,
      mockSystemService,
    );

    financeService = new FinanceService(
      transRepo as any,
      {} as any,
      salesOrderRepo as any,
      {} as any,
      purchasingService,
      suppliersService,
      mockProductsService as ProductsService,
    );

    service = new PurchaseReturnsService(
      returnRepo as any,
      returnItemRepo as any,
      poRepo as any,
      poItemRepo as any,
      receiptRepo as any,
      receiptItemRepo as any,
      issueRepo as any,
      issueItemRepo as any,
      supplierStockRepo as any,
      stockRepo as any,
      historyRepo as any,
      materialRepo as any,
      productRepo as any,
      supplierRepo as any,
      mockInventoryService,
      mockPfoExecutionService,
      mockSystemService,
      mockDataSource,
      financeService,
      mockPlanningService,
    );

    (purchasingService as any).purchaseReturnsService = service;
  });

  describe('1. VAT valuation, manual shipping_fee_refund, DEBT_OFFSET & CASH_REFUND', () => {
    beforeEach(() => {
      store.materials.push({ id: 10, code: 'VAI-01', name: 'Vải Cotton', cost_price: 100000 });
      store.suppliers[0].debt = 1100000;
      store.pos.push({
        id: 1,
        po_code: 'PO-VAT-01',
        uuid: 'uuid-po-1',
        type: POType.MATERIAL,
        status: POStatus.COMPLETED,
        supplier_id: 1,
        vat_rate: 10,
        total_amount: 1100000, // 10m * 100,000 + 10% VAT
        paid_amount: 0,
      });
      store.poItems.push({
        id: 11,
        po_id: 1,
        material_id: 10,
        quantity: 10,
        unit_price: 100000,
        subtotal: 1000000,
      });
      store.receipts.push({
        id: 21,
        code: 'PNK-01',
        po_id: 1,
        status: GoodsReceiptStatus.COMPLETED,
        shipping_fee: 80000, // Owner Q5: không tự hoàn cước!
      });
      store.receiptItems.push({
        id: 31,
        receipt_id: 21, return_snapshot: { unit_price: 100000, vat_rate: 10, product_id: null },
        po_item_id: 11,
        material_id: 10,
        quantity: 10,
      });
      store.stocks.push({
        id: 41,
        item_type: 'MATERIAL',
        item_id: 10,
        warehouse_code: 'KHO_NPL',
        quantity: 10,
      });
    });

    it('requires invoice reconciliation when a historical receipt has no snapshot', async () => {
      delete store.receiptItems[0].return_snapshot;
      store.poItems[0].unit_price = 999999;
      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-1',
        return_type: 'VENDOR_RETURN', po_id: 1, goods_receipt_id: 21, submit: true,
        items: [{ goods_receipt_item_id: 31, quantity: 2 }],
      });
      await service.confirmStock(ret.id, {}, { username: 'kho01' });
      const summary = await service.getSettlementSummary(ret.id);
      expect(summary.reconciliation_items).toEqual([expect.objectContaining({ id: ret.items[0].id })]);
      await expect(service.settleReturn(ret.id)).rejects.toThrow(BadRequestException);
      const settled = await service.settleReturn(ret.id, {
        document_prices: [{ item_id: ret.items[0].id, unit_price: 100000, vat_rate: 10, document: 'DEMO-01' }],
      }, { username: 'kt01' });
      expect(Number(settled.total_goods_amount)).toBe(220000);
      expect(Number(settled.debt_reduced_amount)).toBe(220000);
      expect(settled.items[0].valuation_document).toBe('DEMO-01');
    });

    it('keeps the amount exceeding existing supplier debt as supplier credit', async () => {
      store.suppliers[0].debt = 100000;
      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-2',
        return_type: 'VENDOR_RETURN', po_id: 1, goods_receipt_id: 21, submit: true,
        items: [{ goods_receipt_item_id: 31, quantity: 4 }],
      });
      await service.confirmStock(ret.id, {}, { username: 'kho01' });
      const settled = await service.settleReturn(ret.id, { settlement_method: 'DEBT_OFFSET' }, { username: 'kt01' });
      expect(store.suppliers[0]).toMatchObject({ debt: 0, credit_balance: 340000 });
      const offset = store.transactions.find(tx => tx.id === settled.finance_transaction_id);
      expect(offset.allocations[0]).toMatchObject({ supplierCredit: 340000 });
      expect(Number(settled.debt_reduced_amount)).toBe(100000);
      const key = { request_key: 'debt-demo', document: 'DEMO-ADJ', amount: 50000 };
      const adjustment = await financeService.postSupplierBalanceEntry(1, key, { id: 10 });
      await expect(financeService.postSupplierBalanceEntry(1, key, { id: 10 }))
        .resolves.toMatchObject({ id: adjustment.id });
      expect(adjustment.allocations[0]).toMatchObject({ actor: { id: 10 }, debtBefore: 0, debtAfter: 50000 });
      expect(store.suppliers[0].debt).toBe(50000);
      const credit = { request_key: 'credit-demo', document: 'DEMO-OFFSET', amount: 25000, po_id: 1 };
      const applied = await financeService.postSupplierBalanceEntry(1, credit, { id: 10 }, true);
      await expect(financeService.postSupplierBalanceEntry(1, credit, { id: 10 }, true))
        .resolves.toMatchObject({ id: applied.id });
      expect(store.suppliers[0]).toMatchObject({ debt: 25000, credit_balance: 315000 });
      expect(Number(store.pos[0].paid_amount)).toBe(25000);

    });

    it('includes PO VAT in return value, does NOT auto-refund shipping_fee, and settles DEBT_OFFSET reducing Supplier.debt', async () => {
      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-3',
        return_type: 'VENDOR_RETURN',
        po_id: 1,
        goods_receipt_id: 21,
        submit: true,
        items: [{ goods_receipt_item_id: 31, quantity: 4 }],
      });
      // 4 * 100,000 = 400,000 + 10% VAT = 440,000; shipping_fee_refund defaults to 0
      expect(Number(ret.total_goods_amount)).toBe(440000);
      expect(Number(ret.shipping_fee_refund)).toBe(0);
      expect(Number(ret.total_amount)).toBe(440000);

      await service.confirmStock(ret.id, {}, { username: 'kho01' });

      // Không có paid_amount vượt net_po_total -> chặn CASH_REFUND
      await expect(
        service.settleReturn(ret.id, { settlement_method: 'CASH_REFUND' }, { username: 'kt01' }),
      ).rejects.toThrow(BadRequestException);

      // Không cho nhập shipping_fee_refund âm
      await expect(
        service.settleReturn(
          ret.id,
          { settlement_method: 'DEBT_OFFSET', shipping_fee_refund: -5000 },
          { username: 'kt01' },
        ),
      ).rejects.toThrow(BadRequestException);

      // Kế toán chốt DEBT_OFFSET kèm cước nhập tay 20,000 khi NCC đồng ý
      const settled = await service.settleReturn(
        ret.id,
        {
          settlement_method: 'DEBT_OFFSET',
          shipping_fee_refund: 20000,
          supplier_vat_adjust_code: 'VAT-ADJ-001',
          request_key: 'settle-req-1',
        },
        { full_name: 'Kế toán A' },
      );

      expect(settled.status).toBe('COMPLETED');
      expect(settled.completed_by).toBe('Kế toán A');
      expect(Number(settled.shipping_fee_refund)).toBe(20000);
      expect(Number(settled.total_amount)).toBe(460000);
      expect(Number(settled.debt_reduced_amount)).toBe(460000);
      expect(Number(settled.refund_amount)).toBe(0);
      expect(store.suppliers[0].debt).toBe(1100000 - 460000);

      const offsetTx = store.transactions.find(
        (t) => t.id === settled.finance_transaction_id,
      );
      expect(offsetTx).toBeDefined();
      expect(offsetTx.reference_type).toBe('PURCHASE_RETURN_DEBT_OFFSET');
      expect(offsetTx.status).toBe('COMPLETED');
      expect(offsetTx.supplier_id).toBe(1);
      expect(offsetTx.vat_invoice_code).toBe('VAT-ADJ-001');

      // Idempotent retry với cùng request_key (gửi lại đúng nội dung)
      const retried = await service.settleReturn(
        ret.id,
        {
          settlement_method: 'DEBT_OFFSET',
          shipping_fee_refund: 20000,
          supplier_vat_adjust_code: 'VAT-ADJ-001',
          request_key: 'settle-req-1',
        },
        { full_name: 'Kế toán A' },
      );
      expect(retried.finance_transaction_id).toBe(settled.finance_transaction_id);
      expect(settled.settle_request_fingerprint).toMatch(/^[0-9a-f]{64}$/);

      // PUR-REVIEW-FIX 3: cùng request_key nhưng nội dung khác -> 409, không tất toán lại
      await expect(
        service.settleReturn(
          ret.id,
          {
            settlement_method: 'DEBT_OFFSET',
            shipping_fee_refund: 30000,
            supplier_vat_adjust_code: 'VAT-ADJ-001',
            request_key: 'settle-req-1',
          },
          { full_name: 'Kế toán A' },
        ),
      ).rejects.toThrow(ConflictException);

      // Dữ liệu cũ chưa có fingerprint: chấp nhận replay
      const stored = store.returns.find((r: any) => r.id === ret.id);
      stored.settle_request_fingerprint = null;
      const legacyReplay = await service.settleReturn(
        ret.id,
        { settlement_method: 'CASH_REFUND', request_key: 'settle-req-1' },
        { full_name: 'Kế toán A' },
      );
      expect(legacyReplay.finance_transaction_id).toBe(settled.finance_transaction_id);
      expect(store.suppliers[0].debt).toBe(1100000 - 460000);
    });

    it('creates DRAFT INCOME receipt on CASH_REFUND and reduces PO.paid_amount when accountant approves it', async () => {
      // Đã thanh toán toàn bộ 1,100,000đ cho PO-VAT-01
      store.pos[0].paid_amount = 1100000;
      store.suppliers[0].debt = 0;
      store.transactions.push({
        id: 500,
        date: '2026-12-01',
        type: 'EXPENSE',
        status: 'COMPLETED',
        amount: 1100000,
        reference_code: 'PO-VAT-01',
        reference_type: 'PURCHASE',
        supplier_id: 1,
        is_accounting: true,
      });

      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-4',
        return_type: 'VENDOR_RETURN',
        po_id: 1,
        goods_receipt_id: 21,
        submit: true,
        items: [{ goods_receipt_item_id: 31, quantity: 5 }],
      });
      await service.confirmStock(ret.id, {}, { username: 'kho01' });

      const summary = await service.getSettlementSummary(ret.id);
      expect(summary.total_goods_amount).toBe(550000);
      expect(summary.total_overpaid_amount).toBe(550000);
      expect(summary.eligible_methods).toEqual(['DEBT_OFFSET', 'CASH_REFUND']);

      const settled = await service.settleReturn(
        ret.id,
        { settlement_method: 'CASH_REFUND', payment_method: 'BANK_TRANSFER' },
        { username: 'kt01' },
      );
      expect(settled.status).toBe('COMPLETED');
      expect(Number(settled.refund_amount)).toBe(550000);
      expect(Number(settled.debt_reduced_amount)).toBe(0);

      // Phiếu thu ở trạng thái DRAFT -> PO.paid_amount chưa giảm trước khi duyệt
      const draftRefundTx = store.transactions.find(
        (t) => t.id === settled.finance_transaction_id,
      );
      expect(draftRefundTx.type).toBe('INCOME');
      expect(draftRefundTx.status).toBe('DRAFT');
      expect(draftRefundTx.reference_type).toBe('PURCHASE_RETURN_REFUND');
      expect(store.pos[0].paid_amount).toBe(1100000);

      // Kế toán duyệt phiếu thu hoàn tiền (dù PO đã COMPLETED!) -> đồng bộ giảm PO.paid_amount
      const approved = await financeService.approveTransaction(draftRefundTx.id, {
        paymentMethod: 'BANK_TRANSFER',
      });
      expect(approved.success).toBe(true);
      expect(approved.transaction.status).toBe('COMPLETED');
      expect(store.pos[0].paid_amount).toBe(550000);
      const retried = await financeService.approveTransaction(draftRefundTx.id, {});
      expect(retried.success).toBe(true);
      expect(retried.transaction.id).toBe(draftRefundTx.id);
      expect(store.pos[0].paid_amount).toBe(550000);
    });
  });

  describe('2. POOLED PO settlement & child/parent PO.paid_amount sync', () => {
    beforeEach(() => {
      store.materials.push({ id: 20, code: 'CHI-01', name: 'Chỉ may', cost_price: 100000 });
      store.suppliers[0].debt = 0;
      store.pos.push(
        {
          id: 100,
          po_code: 'POOLED-100',
          type: POType.POOLED,
          status: POStatus.DELIVERED,
          supplier_id: 1,
          total_amount: 1000000,
          paid_amount: 1000000,
        },
        {
          id: 101,
          po_code: 'PO-CON-101',
          type: POType.MATERIAL,
          status: POStatus.DELIVERED,
          supplier_id: 1,
          parent_po_id: 100,
          vat_rate: 10,
          total_amount: 550000, // 5 * 100,000 + 10% VAT
          paid_amount: 550000,
        },
        {
          id: 102,
          po_code: 'PO-CON-102',
          type: POType.MATERIAL,
          status: POStatus.DELIVERED,
          supplier_id: 1,
          parent_po_id: 100,
          vat_rate: 0,
          total_amount: 450000, // 4.5 * 100,000
          paid_amount: 450000,
        },
      );
      store.poItems.push(
        { id: 111, po_id: 101, material_id: 20, quantity: 5, unit_price: 100000, subtotal: 500000 },
        { id: 112, po_id: 102, material_id: 20, quantity: 4.5, unit_price: 100000, subtotal: 450000 },
      );
      store.receipts.push(
        { id: 201, code: 'PNK-101', po_id: 101, status: GoodsReceiptStatus.COMPLETED },
        { id: 202, code: 'PNK-102', po_id: 102, status: GoodsReceiptStatus.COMPLETED },
      );
      store.receiptItems.push(
        { id: 301, receipt_id: 201, return_snapshot: { unit_price: 100000, vat_rate: 10, product_id: null }, po_item_id: 111, material_id: 20, quantity: 5 },
        { id: 302, receipt_id: 202, return_snapshot: { unit_price: 100000, vat_rate: 0, product_id: null }, po_item_id: 112, material_id: 20, quantity: 4.5 },
      );
      store.stocks.push({
        id: 401,
        item_type: 'MATERIAL',
        item_id: 20,
        warehouse_code: 'KHO_NPL',
        quantity: 20,
      });
    });

    it('allocates CASH_REFUND across child POs and syncs both child and parent PO.paid_amount on approval', async () => {
      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-5',
        return_type: 'VENDOR_RETURN',
        po_id: 100,
        submit: true,
        items: [
          { child_po_id: 101, po_item_id: 111, quantity: 2 }, // 220,000 (with 10% VAT)
          { child_po_id: 102, po_item_id: 112, quantity: 1.5 }, // 150,000
        ],
      });
      await service.confirmStock(ret.id, {}, { username: 'kho01' });

      const settled = await service.settleReturn(
        ret.id,
        { settlement_method: 'CASH_REFUND' },
        { username: 'kt01' },
      );
      expect(Number(settled.refund_amount)).toBe(370000);

      const refundTx = store.transactions.find((t) => t.id === settled.finance_transaction_id);
      expect(refundTx.status).toBe('DRAFT');
      expect(refundTx.allocations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ po_id: 101, amount: 220000 }),
          expect.objectContaining({ po_id: 102, amount: 150000 }),
        ]),
      );

      await financeService.approveTransaction(refundTx.id, {});
      expect(store.pos.find((p) => p.id === 101).paid_amount).toBe(330000);
      expect(store.pos.find((p) => p.id === 102).paid_amount).toBe(300000);
      expect(store.pos.find((p) => p.id === 100).paid_amount).toBe(630000);
    });
  });

  describe('3. OUTSOURCING_MATERIAL_RETURN -> GOODS_RETURN_NPL & SO Profit', () => {
    it('reverses the original booked NPL cost when the current material price has changed', async () => {
      store.materials.push({ id: 70, code: 'NPL-01', name: 'Vải Kaki', cost_price: 150000 });
      store.salesOrders.push(
        { id: 1, order_code: 'SO-A', total_amount: 5000000, status: 'IN_PRODUCTION', items: [] },
        { id: 2, order_code: 'SO-B', total_amount: 5000000, status: 'IN_PRODUCTION', items: [] },
      );
      store.issues.push({
        id: 71,
        code: 'PXK-NPL-71',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.DELIVERED,
        supplier_id: 1,
        po_id: 75,
        pfo_id: 76,
      });
      store.issueItems.push({
        id: 72,
        issue_id: 71,
        material_id: 70,
        supplier_id: 1,
        quantity: 10,
      });
      store.supplierStocks.push({ id: 73, supplier_id: 1, material_id: 70, quantity: 10 });
      // Giao dịch xuất NPL gốc chia 60% SO-A, 40% SO-B (tổng 1,000,000)
      store.transactions.push({
        id: 800,
        date: '2026-12-01',
        type: 'EXPENSE',
        status: 'COMPLETED',
        amount: 1000000,
        reference_code: 'PXK-NPL-71',
        reference_type: 'GOODS_ISSUE_NPL',
        allocations: [
          { refCode: 'SO-A', amount: 600000 },
          { refCode: 'SO-B', amount: 400000 },
        ],
        is_accounting: true,
      });

      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-6',
        return_type: 'OUTSOURCING_MATERIAL_RETURN',
        goods_issue_id: 71,
        submit: true,
        items: [{ goods_issue_item_id: 72, quantity: 3 }], // 300,000
      });
      await service.confirmStock(ret.id, {}, { username: 'kho01' });

      const settled = await service.settleReturn(ret.id, {}, { username: 'kt01' });
      expect(settled.status).toBe('COMPLETED');
      expect(settled.settlement_method).toBe('NPL_RETURN_ONLY');

      // Giao dịch gốc bất biến
      const origTx = store.transactions.find((t) => t.id === 800);
      expect(origTx.amount).toBe(1000000);

      // Tạo giao dịch GOODS_RETURN_NPL đối ứng tỷ lệ 60/40
      const returnTx = store.transactions.find(
        (t) => t.id === settled.finance_transaction_id,
      );
      expect(returnTx.reference_type).toBe('GOODS_RETURN_NPL');
      expect(returnTx.amount).toBe(300000);
      expect(returnTx.allocations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ refCode: 'SO-A', amount: 180000 }),
          expect.objectContaining({ refCode: 'SO-B', amount: 120000 }),
        ]),
      );

      // Kiểm tra getSOProfitList trừ đúng chi phí NPL hoàn
      (financeService as any).transRepo.createQueryBuilder = aggregateBuilder(store.transactions);
      const profitList = await financeService.getSOProfitList();
      const soA = profitList.find((x) => x.order_code === 'SO-A');
      const soB = profitList.find((x) => x.order_code === 'SO-B');
      expect(soA.real_expense).toBe(420000); // 600,000 - 180,000
      expect(soB.real_expense).toBe(280000); // 400,000 - 120,000
    });
  });

  describe('4. S2 Immutability & createBulkPoPayment Supplier.debt fix', () => {
    it('rolls back refund approval when posting the PO payment delta fails', async () => {
      store.pos.push({ id: 50, po_code: 'PO-50', status: POStatus.COMPLETED, paid_amount: 100 });
      store.transactions.push({
        id: 950, type: 'INCOME', reference_type: 'PURCHASE_RETURN_REFUND', status: 'DRAFT',
        reference_code: 'PO-50', amount: 20, allocations: [{ po_id: 50, amount: 20 }],
      });
      const repo = (purchasingService as any).poRepo;
      const postingError = new Error('PO payment update failed');
      repo.save.mockRejectedValueOnce(postingError);
      repo.manager.transaction.mockImplementationOnce(async (work: any) => {
        const transactions = store.transactions.map(tx => ({ ...tx }));
        try {
          return await work(repo.manager);
        } catch (error) {
          store.transactions = transactions;
          throw error;
        }
      });
      await expect(financeService.approveTransaction(950, {})).rejects.toBe(postingError);
      expect(store.transactions[0].status).toBe('DRAFT');
      expect(store.pos[0].paid_amount).toBe(100);
      await financeService.approveTransaction(950, {});
      expect(store.transactions[0].status).toBe('COMPLETED');
      expect(store.pos[0].paid_amount).toBe(80);
    });

    it('blocks non-metadata mutation/deletion of is_accounting and purchase-return transactions', async () => {
      store.transactions.push(
        {
          id: 901,
          type: 'INCOME',
          status: 'COMPLETED',
          amount: 200000,
          reference_code: 'PTN-01',
          reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
          is_accounting: false,
        },
        {
          id: 902,
          type: 'INCOME',
          status: 'COMPLETED',
          amount: 300000,
          reference_code: 'PHN-01',
          reference_type: 'GOODS_RETURN_NPL',
          is_accounting: false,
        },
        {
          id: 903,
          type: 'INCOME',
          status: 'COMPLETED',
          amount: 400000,
          reference_code: 'PO-01',
          reference_type: 'PURCHASE_RETURN_REFUND',
          is_accounting: true,
        },
      );

      await expect(financeService.updateTransaction(901, { amount: 100 })).rejects.toThrow(BadRequestException);
      await expect(financeService.deleteTransaction(901)).rejects.toThrow(BadRequestException);
      await expect(financeService.deleteTransaction(902)).rejects.toThrow(BadRequestException);
      await expect(financeService.updateTransaction(903, { amount: 100 })).rejects.toThrow(BadRequestException);

      // Metadata-only note update vẫn được phép
      await expect(
        financeService.updateTransaction(901, { accounting_note: 'Đối chiếu biên bản' }),
      ).resolves.toBeDefined();
    });

    it('decrements Supplier.debt in createBulkPoPayment and restores it on deleting writable PURCHASE payment', async () => {
      store.suppliers[0].debt = 1000000;
      store.pos.push({
        id: 50,
        po_code: 'PO-BULK-50',
        type: POType.MATERIAL,
        status: POStatus.ORDERED,
        supplier_id: 1,
        total_amount: 1000000,
        paid_amount: 0,
      });

      store.receipts.push({ id: 500, po_id: 50, status: GoodsReceiptStatus.COMPLETED, payable_amount: 1000000 });
      const tx = await financeService.createBulkPoPayment({
        client_request_id: 'golive-createBulkPoPayment-9',
        supplier_id: 1,
        partnerName: 'NCC Demo 01',
        amount: 600000,
        allocations: [{ po_id: 50, poCode: 'PO-BULK-50', amount: 600000 }],
      });

      expect(store.pos[0].paid_amount).toBe(600000);
      expect(store.suppliers[0].debt).toBe(400000);

      await financeService.deleteTransaction(tx.id);
      expect(store.pos[0].paid_amount).toBe(0);
      expect(store.suppliers[0].debt).toBe(1000000);
    });

    it('posts a draft supplier payment only once upon approval', async () => {
      store.suppliers[0].debt = 100;
      store.pos.push({ id: 50, po_code: 'PO-50', status: POStatus.ORDERED, supplier_id: 1, total_amount: 100, paid_amount: 0 });
      store.receipts.push({ id: 500, po_id: 50, status: GoodsReceiptStatus.COMPLETED, payable_amount: 100 });
      const draft = await financeService.createBulkPoPayment({ client_request_id: 'golive-createBulkPoPayment-10', po_ids: [50], amount: 30, status: 'DRAFT' });
      expect(store.pos[0].paid_amount).toBe(0);
      expect(store.suppliers[0].debt).toBe(100);
      await financeService.approveTransaction(draft.id, {});
      await financeService.approveTransaction(draft.id, {});
      expect(store.pos[0].paid_amount).toBe(30);
      expect(store.suppliers[0].debt).toBe(70);
    });

    it('blocks amount edits and reverses on delete for a completed single-PO voucher without supplied allocations', async () => {
      store.suppliers[0].debt = 100;
      store.pos.push({ id: 50, po_code: 'PO-50', status: POStatus.ORDERED, supplier_id: 1, total_amount: 100, paid_amount: 0 });
      store.receipts.push({ id: 500, po_id: 50, status: GoodsReceiptStatus.COMPLETED, payable_amount: 100 });
      const payment = await financeService.createBulkPoPayment({ client_request_id: 'golive-createBulkPoPayment-11', po_ids: [50], amount: 30 });
      // Phiếu chi đơn mua đã ghi công nợ: không sửa số tiền, phải xoá và lập phiếu mới
      await expect(financeService.updateTransaction(payment.id, { amount: 20 })).rejects.toThrow('không thể sửa số tiền');
      expect(store.pos[0].paid_amount).toBe(30);
      expect(store.suppliers[0].debt).toBe(70);
      await financeService.deleteTransaction(payment.id);
      expect(store.pos[0].paid_amount).toBe(0);
      expect(store.suppliers[0].debt).toBe(100);
    });

    it('rolls back child PO links when a foreign key blocks deletion of a pooled PO', async () => {
      store.pos.push({ id: 50, type: POType.POOLED }, { id: 51, parent_po_id: 50 });
      const repo = (purchasingService as any).poRepo;
      const fkError = Object.assign(new Error('foreign key violation'), { code: '23503' });
      repo.delete.mockImplementationOnce(async () => {
        expect(store.pos[1].parent_po_id).toBeNull();
        throw fkError;
      });
      repo.manager.transaction.mockImplementationOnce(async (work: any) => {
        const snapshot = store.pos.map(po => ({ ...po }));
        try {
          return await work(repo.manager);
        } catch (error) {
          store.pos = snapshot;
          throw error;
        }
      });
      await expect(purchasingService.remove(50)).rejects.toBe(fkError);
      expect(store.pos[1].parent_po_id).toBe(50);
    });
  });

  describe('5. Nền R2 — getPurchaseReversalBalance & PO_CANCEL_REQUIRE_REVERSAL flag', () => {
    beforeEach(() => {
      store.materials.push({ id: 30, code: 'VAI-R2', name: 'Vải R2', cost_price: 100000 });
      store.pos.push({
        id: 200,
        po_code: 'PO-R2-200',
        uuid: 'uuid-r2-200',
        type: POType.OUTSOURCING,
        status: POStatus.CONFIRMED,
        supplier_id: 1,
        total_amount: 500000,
        paid_amount: 500000,
      });
      store.poItems.push({
        id: 201,
        po_id: 200,
        material_id: 30,
        quantity: 5,
        unit_price: 100000,
        subtotal: 500000,
      });
      store.receipts.push({
        id: 202,
        code: 'PNK-R2',
        po_id: 200,
        status: GoodsReceiptStatus.COMPLETED,
      });
      store.receiptItems.push({
        id: 203,
        receipt_id: 202, return_snapshot: { unit_price: 100000, vat_rate: 0, product_id: null },
        po_item_id: 201,
        material_id: 30,
        quantity: 5,
      });
      store.issues.push({
        id: 204,
        code: 'PXK-R2',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.CONFIRMED,
        supplier_id: 1,
        po_id: 200,
      });
      store.issueItems.push({
        id: 205,
        issue_id: 204,
        material_id: 30,
        supplier_id: 1,
        quantity: 4,
      });
      store.supplierStocks.push({ id: 206, supplier_id: 1, material_id: 30, quantity: 4 });
      store.stocks.push({
        id: 207,
        item_type: 'MATERIAL',
        item_id: 30,
        warehouse_code: 'KHO_NPL',
        quantity: 10,
      });
      store.transactions.push({
        id: 208,
        date: '2026-12-01',
        type: 'EXPENSE',
        status: 'COMPLETED',
        amount: 500000,
        reference_code: 'PO-R2-200',
        reference_type: 'PURCHASE',
        supplier_id: 1,
      });
    });

    it.each([null, 'invalid', new Error('Configuration unavailable')])(
      'blocks cancellation with purchase postings for configuration %s',
      async (config) => {
        if (config instanceof Error) getConfigValue.mockRejectedValueOnce(config);
        else getConfigValue.mockResolvedValueOnce(config);
        const balance = await purchasingService.getPurchaseReversalBalance(200);
        await expect(purchasingService.transitionPO(200, POStatus.CANCELLED)).rejects.toMatchObject({
          response: {
            code: 'PO_CANCEL_REVERSAL_REQUIRED',
            blocking_reasons: balance.blocking_reasons,
          },
        });
      },
    );

    it.each([null, 'false', ' 0 ', 'OFF', 'invalid', new Error('Configuration unavailable')])(
      'allows cancellation without purchase postings for configuration %s',
      async (config) => {
        if (config instanceof Error) getConfigValue.mockRejectedValueOnce(config);
        else getConfigValue.mockResolvedValueOnce(config);
        store.pos.push({
          id: 211, po_code: 'PO-R2-211', type: POType.MATERIAL, status: POStatus.DRAFT, supplier_id: 1,
        });
        await expect(purchasingService.transitionPO(211, POStatus.CANCELLED)).resolves.toMatchObject({
          status: POStatus.CANCELLED,
        });
      },
    );

    it.each(['false', ' 0 ', 'OFF'])('allows cancellation with purchase postings when configured %s', async (config) => {
      configValues['PO_CANCEL_REQUIRE_REVERSAL'] = config;
      const bal = await purchasingService.getPurchaseReversalBalance(200);
      expect(bal.unreturned_goods_quantity).toBe(5);
      expect(bal.unreturned_npl_quantity).toBe(4);
      expect(bal.net_paid_amount).toBe(500000);
      expect(bal.can_cancel_after_reversal).toBe(false);

      const cancelled = await purchasingService.transitionPO(200, POStatus.CANCELLED);
      expect(cancelled.status).toBe(POStatus.CANCELLED);
    });

    it('blocks PO cancel/remove/reject when PO_CANCEL_REQUIRE_REVERSAL=true until goods, NPL, and cash are reversed', async () => {
      configValues['PO_CANCEL_REQUIRE_REVERSAL'] = 'true';

      await expect(
        purchasingService.transitionPO(200, POStatus.CANCELLED),
      ).rejects.toThrow(/chưa đảo hết chứng từ/);
      await expect(purchasingService.remove(200)).rejects.toThrow(/chưa đảo hết chứng từ/);

      // Supplier REJECT trên PO ở trạng thái SENT nhưng đã đặt cọc 100,000 -> bị guard R2 chặn
      store.pos.push({
        id: 210,
        po_code: 'PO-SENT-210',
        uuid: 'uuid-sent-210',
        type: POType.MATERIAL,
        status: POStatus.SENT,
        supplier_id: 1,
        total_amount: 500000,
        paid_amount: 100000,
      });
      await expect(
        purchasingService.supplierAction('uuid-sent-210', { action: 'REJECT', reason: 'Test' } as any),
      ).rejects.toThrow(/chưa đảo hết chứng từ/);

      // 1. Trả hết 5 hàng & chọn CASH_REFUND (tạo DRAFT)
      const retGoods = await service.createDraft({
        client_request_id: 'golive-createDraft-7',
        return_type: 'VENDOR_RETURN',
        po_id: 200,
        goods_receipt_id: 202,
        submit: true,
        items: [{ goods_receipt_item_id: 203, quantity: 5 }],
      });
      await service.confirmStock(retGoods.id, {}, { username: 'kho01' });
      const settledGoods = await service.settleReturn(
        retGoods.id,
        { settlement_method: 'CASH_REFUND' },
        { username: 'kt01' },
      );

      // 2. Hoàn hết 4 NPL gia công
      const retNpl = await service.createDraft({
        client_request_id: 'golive-createDraft-8',
        return_type: 'OUTSOURCING_MATERIAL_RETURN',
        goods_issue_id: 204,
        submit: true,
        items: [{ goods_issue_item_id: 205, quantity: 4 }],
      });
      await service.confirmStock(retNpl.id, {}, { username: 'kho01' });
      await service.settleReturn(retNpl.id, {}, { username: 'kt01' });

      // Khi phiếu thu hoàn tiền còn DRAFT -> vẫn chặn huỷ PO
      const balMid = await purchasingService.getPurchaseReversalBalance(200);
      expect(balMid.unreturned_goods_quantity).toBe(0);
      expect(balMid.unreturned_npl_quantity).toBe(0);
      expect(balMid.pending_refund_amount).toBe(500000);
      expect(balMid.can_cancel_after_reversal).toBe(false);

      // 3. Kế toán duyệt phiếu thu hoàn tiền -> net_paid = 0 -> cho phép huỷ PO!
      await financeService.approveTransaction(settledGoods.finance_transaction_id!, {});
      const balDone = await purchasingService.getPurchaseReversalBalance(200);
      expect(balDone.net_paid_amount).toBe(0);
      expect(balDone.pending_refund_amount).toBe(0);
      expect(balDone.can_cancel_after_reversal).toBe(true);
      expect(balDone.blocking_reasons).toEqual([]);

      const cancelled = await purchasingService.transitionPO(200, POStatus.CANCELLED);
      expect(cancelled.status).toBe(POStatus.CANCELLED);
    });
  });

  describe('6. RBAC on P2 routes', () => {
    const reflector = new Reflector();

    function buildGuards(groupPermissions: any[]) {
      const permRepo = {
        find: jest.fn().mockResolvedValue(groupPermissions),
        findOne: jest.fn().mockImplementation(async ({ where }: any) =>
          groupPermissions.find(
            (p) => p.group_id === where.group_id && p.module_code === where.module_code,
          ) || null,
        ),
      } as any;
      const permCache = new PermissionCacheService(permRepo);
      const rbacGuard = new RbacGuard(
        reflector,
        {
          verify: jest.fn().mockReturnValue({ sub: 10, username: 'tester', group_id: 2 }),
        } as unknown as JwtService,
        { get: jest.fn().mockResolvedValue('ENFORCE') } as unknown as RbacModeService,
        { record: jest.fn().mockResolvedValue(undefined) } as unknown as RbacAccessLogService,
        permCache,
        {
          validate: async (payload: any) => ({
            id: payload.sub,
            userId: payload.sub,
            username: payload.username,
            groupId: payload.group_id,
          }),
        } as any,
      );
      const permissionsGuard = new PermissionsGuard(reflector, permRepo, {} as any);
      return { rbacGuard, permissionsGuard };
    }

    function createContext(ctrlClass: any, handlerName: string, method = 'POST'): ExecutionContext {
      const req: any = {
        headers: { authorization: 'Bearer test.jwt.token' },
        method,
        originalUrl: '/api/inventory/purchase-returns/1/settle',
        baseUrl: '',
        route: { path: '/api/inventory/purchase-returns/:id/settle' },
        ip: '127.0.0.1',
        user: { id: 10, userId: 10, username: 'tester', groupId: 2 },
      };
      return {
        getClass: () => ctrlClass,
        getHandler: () => ctrlClass.prototype[handlerName],
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: jest.fn(),
          getNext: jest.fn(),
        }),
      } as any;
    }

    it('restricts settleReturn strictly to FINANCE:create|update and allows PURCHASE:view on reversal-balance', async () => {
      const khoGuards = buildGuards([
        { group_id: 2, module_code: 'INVENTORY', can_view: true, can_create: true, can_update: true, can_delete: true },
        { group_id: 2, module_code: 'PURCHASE', can_view: true, can_create: true, can_update: true, can_delete: true },
      ]);
      await expect(
        khoGuards.rbacGuard.canActivate(createContext(PurchaseReturnsController, 'settleReturn')),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        khoGuards.rbacGuard.canActivate(createContext(PurchasingController, 'getReversalBalance', 'GET')),
      ).resolves.toBe(true);

      const keToanGuards = buildGuards([
        { group_id: 2, module_code: 'FINANCE', can_view: true, can_create: true, can_update: true, can_delete: false },
      ]);
      await expect(
        keToanGuards.rbacGuard.canActivate(createContext(PurchaseReturnsController, 'settleReturn')),
      ).resolves.toBe(true);
      await expect(
        keToanGuards.permissionsGuard.canActivate(createContext(PurchaseReturnsController, 'settleReturn')),
      ).resolves.toBe(true);
    });
  });

  describe('10. computeSettlementPlan includes priorReturns matched via child_po_id (RET-FIX2b)', () => {
    it('subtracts prior COMPLETED return on unlinked child PO from net_po_total_after_return', async () => {
      store.suppliers.push({ id: 90, code: 'NCC-CH', name: 'NCC Child', debt: 20, credit_balance: 0 });
      store.materials.push({ id: 901, code: 'VAI-CH', name: 'Vải CH', cost_price: 1 });
      store.pos.push(
        {
          id: 99,
          po_code: 'PO-POOL-99',
          type: POType.POOLED,
          status: POStatus.COMPLETED,
          supplier_id: 90,
          total_amount: 100,
          paid_amount: 100,
          vat_rate: 0,
        },
        {
          id: 10,
          po_code: 'PO-CHILD-10',
          type: POType.MATERIAL,
          status: POStatus.COMPLETED,
          supplier_id: 90,
          parent_po_id: null,
          total_amount: 100,
          paid_amount: 100,
          vat_rate: 0,
        },
      );
      store.poItems.push({
        id: 910,
        po_id: 10,
        material_id: 901,
        quantity: 100,
        unit_price: 1,
        subtotal: 100,
      });
      store.receipts.push({
        id: 920,
        code: 'PNK-CH-10',
        po_id: 10,
        status: GoodsReceiptStatus.COMPLETED,
        actual_receive_date: new Date().toISOString().split('T')[0],
      });
      store.receiptItems.push({
        id: 921,
        receipt_id: 920,
        po_item_id: 910,
        material_id: 901,
        quantity: 100,
        return_snapshot: { unit_price: 1, vat_rate: 0, product_id: null },
      });

      // Phiếu trả 1 (COMPLETED) lập trên đầu PO gộp #99 có item child_po_id = 10 trị giá 40
      store.returns.push({
        id: 930,
        code: 'RET-POOL-1',
        return_type: 'VENDOR_RETURN',
        status: 'COMPLETED',
        po_id: 99,
        supplier_id: 90,
        goods_receipt_id: 920,
        warehouse_code: 'KHO_NPL',
        settlement_method: 'REFUND',
        total_goods_amount: 40,
        shipping_fee_refund: 0,
        total_amount: 40,
      });
      store.returnItems.push({
        id: 931,
        return_id: 930,
        child_po_id: 10,
        po_item_id: 910,
        goods_receipt_item_id: 921,
        material_id: 901,
        quantity: 40,
        unit_price: 1,
        subtotal: 40,
        source_vat_rate: 0,
      });

      // Sau khi gỡ PO #10 khỏi nhóm, lập phiếu trả 2 trực tiếp trên PO #10 trị giá 40
      store.returns.push({
        id: 940,
        code: 'RET-DIRECT-2',
        return_type: 'VENDOR_RETURN',
        status: 'STOCK_CONFIRMED',
        po_id: 10,
        supplier_id: 90,
        goods_receipt_id: 920,
        warehouse_code: 'KHO_NPL',
        settlement_method: 'REFUND',
        total_goods_amount: 40,
        shipping_fee_refund: 0,
        total_amount: 40,
      });
      store.returnItems.push({
        id: 941,
        return_id: 940,
        child_po_id: 10,
        po_item_id: 910,
        goods_receipt_item_id: 921,
        material_id: 901,
        quantity: 40,
        unit_price: 1,
        subtotal: 40,
        source_vat_rate: 0,
      });

      const summary = await service.getSettlementSummary(940);
      expect(summary.po_breakdown).toHaveLength(1);
      expect(summary.po_breakdown[0].prior_returned_amount).toBe(40);
      expect(summary.po_breakdown[0].net_po_total_after_return).toBe(20);
      expect(summary.po_breakdown[0].overpaid_amount).toBe(40);
    });
  });

  describe('GOLIVE-FIX9: 42-04 & 42-05', () => {
    it('42-04: confirmStock saves resolved goods_receipt_item_id, unit_price, source_vat_rate, subtotal, and warehouse_code', async () => {
      store.suppliers.push({ id: 1, name: 'NCC Demo 01', debt: 500000, credit_balance: 0 });
      store.materials.push({ id: 10, code: 'NPL-10', name: 'Vai Demo 01', quantity_in_stock: 20 });
      store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_LOI', quantity: 20 });
      store.pos.push({
        id: 100,
        po_code: 'PO-4204',
        type: POType.MATERIAL,
        status: POStatus.DELIVERED,
        supplier_id: 1,
        vat_rate: 10,
        vat_basis: 'POST_VAT',
      });
      store.poItems.push({ id: 101, po_id: 100, material_id: 10, quantity: 10, unit_price: 50000 });
      store.receipts.push({
        id: 200,
        code: 'PNK-4204',
        po_id: 100,
        status: GoodsReceiptStatus.COMPLETED,
        vat_basis: 'POST_VAT',
      });
      store.receiptItems.push({
        id: 201,
        receipt_id: 200,
        po_item_id: 101,
        material_id: 10,
        quantity: 10,
        return_snapshot: { unit_price: 50000, vat_rate: 10 },
      });

      // Simulate a PENDING_STOCK return whose DB item still had stale/unlinked price & batch fields
      store.returns.push({
        id: 300,
        code: 'PTN-4204',
        return_type: 'VENDOR_RETURN',
        status: 'PENDING_STOCK',
        po_id: 100,
        goods_receipt_id: 200,
        supplier_id: 1,
        warehouse_code: 'KHO_NPL',
        settlement_method: 'DEBT_OFFSET',
        vat_basis: 'POST_VAT',
        total_goods_amount: 0,
        total_amount: 0,
      });
      store.returnItems.push({
        id: 301,
        return_id: 300,
        child_po_id: 100,
        po_item_id: 101,
        goods_receipt_item_id: null,
        material_id: 10,
        warehouse_code: 'KHO_NPL',
        quantity: 3,
        unit_price: 0,
        source_vat_rate: null,
        subtotal: 0,
      });

      const confirmed = await service.confirmStock(
        300,
        { warehouse_code: 'KHO_LOI', confirm_request_key: 'ck-4204' },
        { username: 'kho.demo' },
      );

      expect(confirmed.status).toBe('STOCK_CONFIRMED');
      const adjustCalls = (service as any).inventoryService.adjustStock.mock.calls;
      expect(adjustCalls[adjustCalls.length - 1]).toEqual([
        'EXPORT',
        'MATERIAL',
        10,
        3,
        'PTN-4204',
        expect.any(String),
        'KHO_LOI',
        'kho.demo',
        expect.anything(),
      ]);
      const savedItem = store.returnItems[0];
      expect(savedItem.goods_receipt_item_id).toBe(201);
      expect(Number(savedItem.unit_price)).toBe(50000);
      expect(Number(savedItem.source_vat_rate)).toBe(10);
      expect(Number(savedItem.subtotal)).toBe(150000);
      expect(savedItem.warehouse_code).toBe('KHO_LOI');
    });

    it.each([0, 200000])('42-05: replay without PO records a return worth %i only once', async amount => {
      store.suppliers.push({ id: 2, name: 'Xuong Demo 02', debt: 0, credit_balance: 0 });
      store.materials.push({ id: 20, code: 'NPL-20', name: 'Chi Demo 02', quantity_in_stock: 50 });
      store.issues.push({
        id: 400,
        code: 'PXK-4205',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.CONFIRMED,
        po_id: null,
        pfo_id: null,
        supplier_id: 2,
      });
      store.issueItems.push({ id: 401, issue_id: 400, material_id: 20, quantity: 10 });
      if (amount) {
        store.transactions.push({
          id: 800, date: '2026-12-01', type: 'EXPENSE', status: 'COMPLETED',
          reference_code: 'PXK-4205', reference_type: 'GOODS_ISSUE_NPL',
          amount: 1000000, allocations: [{ refCode: 'SO-A', amount: 1000000 }],
          is_accounting: true,
        });
      }
      store.returns.push({
        id: 500,
        code: 'PHN-4205',
        return_type: 'OUTSOURCING_MATERIAL_RETURN',
        status: 'STOCK_CONFIRMED',
        po_id: null,
        goods_issue_id: 400,
        supplier_id: 2,
        warehouse_code: 'KHO_NPL',
        settlement_method: 'NPL_RETURN_ONLY',
        total_goods_amount: amount,
        total_amount: amount,
        finance_transaction_id: null,
      });
      store.returnItems.push({
        id: 501,
        return_id: 500,
        goods_issue_item_id: 401,
        material_id: 20,
        warehouse_code: 'KHO_NPL',
        quantity: 2,
        unit_price: amount / 2,
        subtotal: amount,
      });

      const first = await service.settleReturn(
        500,
        { settlement_method: 'NPL_RETURN_ONLY', request_key: 'settle-no-po-1' },
        { full_name: 'Kế toán Demo' },
      );
      expect(first.status).toBe('COMPLETED');
      expect(first.settle_request_key).toBe('settle-no-po-1');
      expect(first.po_id).toBeNull();
      expect(saveReturn).toHaveBeenCalledTimes(1);
      const transactionId = first.finance_transaction_id;
      if (amount) {
        expect(store.transactions).toContainEqual(expect.objectContaining({
          id: transactionId, reference_type: 'GOODS_RETURN_NPL', amount,
        }));
      } else {
        expect(transactionId).toBeNull();
      }
      const createTransaction = jest.spyOn(financeService, 'createTransaction');

      // Replay must reuse the first result even when there is no financial transaction.
      const replay = await service.settleReturn(
        500,
        { settlement_method: 'NPL_RETURN_ONLY', request_key: 'settle-no-po-1' },
        { full_name: 'Kế toán Demo' },
      );
      expect(replay.id).toBe(500);
      expect(replay.status).toBe('COMPLETED');
      expect(replay.finance_transaction_id).toBe(transactionId);
      expect(createTransaction).not.toHaveBeenCalled();
      expect(store.transactions).toHaveLength(amount ? 2 : 0);
      expect(saveReturn).toHaveBeenCalledTimes(1);

      // Replay with a different key is rejected
      await expect(
        service.settleReturn(500, { settlement_method: 'NPL_RETURN_ONLY', request_key: 'settle-other-key' }),
      ).rejects.toThrow(BadRequestException);

      // Reusing the same key on a different return is rejected as ConflictException
      store.returns.push({
        id: 502,
        code: 'PHN-4205-B',
        return_type: 'OUTSOURCING_MATERIAL_RETURN',
        status: 'STOCK_CONFIRMED',
        po_id: null,
        goods_issue_id: 400,
        supplier_id: 2,
        warehouse_code: 'KHO_NPL',
        settlement_method: 'NPL_RETURN_ONLY',
      });
      await expect(
        service.settleReturn(502, { settlement_method: 'NPL_RETURN_ONLY', request_key: 'settle-no-po-1' }),
      ).rejects.toThrow('request_key đã được sử dụng cho phiếu trả hàng khác');
    });
  });
});
