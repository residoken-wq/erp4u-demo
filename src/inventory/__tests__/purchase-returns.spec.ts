jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { RbacAccessLogService } from '../../auth/rbac-access-log.service';
import { RbacModeService } from '../../auth/rbac-mode.service';
import { RbacGuard } from '../../auth/rbac.guard';
import { Material } from '../../materials/material.entity';
import { PfoExecutionService } from '../../planning/pfo-execution.service';
import { Product } from '../../products/product.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { SupplierTransactionType } from '../entities/supplier-transaction.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { InventoryService } from '../inventory.service';
import { PurchaseReturnsController } from '../purchase-returns.controller';
import { PurchaseReturnsService } from '../purchase-returns.service';
import { StockHistory } from '../stock-history.entity';

describe('PurchaseReturnsService (RETURN-IMPL-P1)', () => {
  let service: PurchaseReturnsService;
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
    components: any[];
    suppliers: any[];
    warehouses: any[];
  };
  let lockCalls: Array<{ repo: string; where: any; lock: any }>;
  let mockInventoryService: any;
  let mockPfoExecutionService: any;
  let mockSystemService: any;
  let nextId: number;
  let transactions: any;

  const makeRepo = (name: string, getter: () => any[]) => {
    const repo: any = {
      find: jest.fn(async (opts?: any) => {
        let rows = [...getter()];
        if (opts?.where) {
          rows = filterByWhere(rows, opts.where);
        }
        return rows.map((r) => hydrateRelations(name, r));
      }),
      findOne: jest.fn(async (opts?: any) => {
        if (opts?.lock) {
          if (opts.relations?.length) {
            throw new Error('Joined relations cannot be locked');
          }
          lockCalls.push({ repo: name, where: opts.where, lock: opts.lock });
        }
        const rows = filterByWhere(getter(), opts?.where);
        return rows[0] ? hydrateRelations(name, rows[0]) : null;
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
      delete: jest.fn(async (criteria: any) => {
        const list = getter();
        const remaining = list.filter((row) => {
          if (typeof criteria === 'number') return row.id !== criteria;
          return !matchesSingleWhere(row, criteria);
        });
        list.length = 0;
        list.push(...remaining);
        return { affected: 1 };
      }),
    };
    return repo;
  };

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
      copy.components = store.components
        .filter((c) => c.parent_product_id === copy.id)
        .map((c) => ({
          ...c,
          child_product: store.products.find((p) => p.id === c.child_product_id) || null,
        }));
    }
    return copy;
  }

  beforeEach(() => {
    nextId = 1000;
    lockCalls = [];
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
      components: [],
      suppliers: [{ id: 1, name: 'NCC Demo 01', debt: 0 }],
      warehouses: [
        { id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true },
        { id: 2, code: 'KHO_TP', name: 'Kho TP', is_active: true },
        { id: 3, code: 'KHO_BTP', name: 'Kho BTP', is_active: true },
      ],
    };

    const returnRepo = makeRepo('PurchaseReturn', () => store.returns);
    transactions = makeRepo('Transaction', () => [
      { id: 71, reference_type: 'PURCHASE_RETURN_REFUND', status: 'DRAFT' },
      { id: 72, reference_type: 'PURCHASE_RETURN_REFUND', status: 'COMPLETED' },
      { id: 73, reference_type: 'OTHER', status: 'DRAFT' },
    ]);
    returnRepo.manager = {
      getRepository: (name: string) => name === 'Transaction' ? transactions : undefined,
    };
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
    const warehouseRepo = makeRepo('Warehouse', () => store.warehouses);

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
      [Warehouse, warehouseRepo],
    ]);

    const mockDataSource: any = {
      transaction: jest.fn(async (work: any) => {
        const manager = {
          getRepository: (entity: any) => repoMap.get(entity),
        };
        return work(manager);
      }),
    };

    mockInventoryService = {
      adjustStock: jest.fn(
        async (
          type: 'IMPORT' | 'EXPORT',
          itemType: 'PRODUCT' | 'MATERIAL',
          itemId: number,
          quantity: number,
          refCode: string,
          note: string,
          warehouse: string,
          updatedBy: string,
        ) => {
          let s = store.stocks.find(
            (x) =>
              x.item_type === itemType &&
              x.item_id === itemId &&
              x.warehouse_code === warehouse,
          );
          if (!s) {
            s = { id: nextId++, item_type: itemType, item_id: itemId, warehouse_code: warehouse, quantity: 0 };
            store.stocks.push(s);
          }
          s.quantity = Number(s.quantity) + (type === 'IMPORT' ? Number(quantity) : -Number(quantity));
          const hist = {
            id: nextId++,
            type,
            item_type: itemType,
            item_id: itemId,
            warehouse,
            quantity,
            balance_after: s.quantity,
            reference_code: refCode,
            note,
            updated_by: updatedBy,
          };
          store.histories.push(hist);
          return hist;
        },
      ),
      adjustSupplierStock: jest.fn(
        async (
          supplierId: number,
          materialId: number,
          quantityChange: number,
          type: SupplierTransactionType,
          referenceCode: string,
          note: string,
        ) => {
          let ss = store.supplierStocks.find(
            (x) => x.supplier_id === supplierId && x.material_id === materialId,
          );
          if (!ss) {
            ss = { id: nextId++, supplier_id: supplierId, material_id: materialId, quantity: 0 };
            store.supplierStocks.push(ss);
          }
          ss.quantity = Number(ss.quantity) + Number(quantityChange);
          return ss;
        },
      ),
      updatePODeliveryStatus: jest.fn(async () => {}),
    };

    mockPfoExecutionService = {
      adjustIssuedQuantityOnMaterialReturn: jest.fn(async () => ({
        updated: true,
        pfoClosed: false,
      })),
    };

    mockSystemService = {
      getValue: jest.fn().mockResolvedValue(null),
    };

    service = new PurchaseReturnsService(
      returnRepo,
      returnItemRepo,
      poRepo,
      poItemRepo,
      receiptRepo,
      receiptItemRepo,
      issueRepo,
      issueItemRepo,
      supplierStockRepo,
      stockRepo,
      historyRepo,
      materialRepo,
      productRepo,
      supplierRepo,
      mockInventoryService,
      mockPfoExecutionService,
      mockSystemService,
      mockDataSource,
    );
  });

  it('loads only linked refund statuses in one query for the whole list', async () => {
    store.returns.push(
      { id: 1, finance_transaction_id: 72 },
      { id: 2, finance_transaction_id: 71 },
      { id: 3, finance_transaction_id: 73 },
      { id: 4, finance_transaction_id: 74 },
      { id: 5 },
    );
    const rows = await service.listAll();
    expect(rows.map(row => row.refund_transaction_status)).toEqual([
      'COMPLETED', 'DRAFT', null, null, null,
    ]);
    expect(transactions.find).toHaveBeenCalledTimes(1);
    expect(transactions.find.mock.calls[0][0].select).toEqual({ id: true, status: true });
  });

  it('skips the lookup for unlinked details and returns the linked draft status', async () => {
    store.returns.push({ id: 1 }, { id: 2, finance_transaction_id: 71 });
    expect((await service.getDetail(1)).refund_transaction_status).toBeNull();
    expect(transactions.find).not.toHaveBeenCalled();
    expect((await service.getDetail(2)).refund_transaction_status).toBe('DRAFT');
  });

  describe('1. Quantity caps & state machine (VENDOR_RETURN)', () => {
    beforeEach(() => {
      store.materials.push({ id: 10, code: 'VAI-01', name: 'Vải Cotton', cost_price: 50000 });
      store.pos.push({
        id: 1,
        po_code: 'PO-001',
        type: POType.MATERIAL,
        status: POStatus.COMPLETED, // Owner decision: cho trả cả khi PO đã COMPLETED
        supplier_id: 1,
      });
      store.poItems.push({
        id: 11,
        po_id: 1,
        material_id: 10,
        quantity: 100,
        unit_price: 55000,
      });
      store.receipts.push({
        id: 21,
        code: 'PNK-001',
        po_id: 1,
        status: GoodsReceiptStatus.COMPLETED,
        actual_receive_date: new Date().toISOString().split('T')[0],
      });
      store.receiptItems.push({
        id: 31,
        receipt_id: 21,
        po_item_id: 11,
        material_id: 10,
        quantity: 60,
      });
      store.stocks.push({
        id: 41,
        item_type: 'MATERIAL',
        item_id: 10,
        warehouse_code: 'KHO_NPL',
        quantity: 60,
      });
    });

    it('replays a purchase return creation and rejects conflicting or missing request IDs', async () => {
      const payload = {
        client_request_id: 'return-demo-replay',
        return_type: 'VENDOR_RETURN' as const,
        po_id: 1,
        goods_receipt_id: 21,
        items: [{ goods_receipt_item_id: 31, quantity: 10 }],
      };
      const first = await service.createDraft(payload);
      await expect(service.createDraft(payload)).resolves.toMatchObject({ id: first.id });
      await expect(service.createDraft({ ...payload, note: 'Nội dung demo khác' })).rejects.toMatchObject({ status: 409 });
      await expect(service.createDraft({ ...payload, client_request_id: undefined })).rejects.toMatchObject({ status: 400 });
      expect(store.returns).toHaveLength(1);
    });

    it('42-01 replays a submitted return even after it reserves the entire receipt', async () => {
      const request = {
        client_request_id: 'demo-return-full',
        return_type: 'VENDOR_RETURN' as const, po_id: 1, goods_receipt_id: 21, submit: true,
        items: [{ goods_receipt_item_id: 31, quantity: 60 }],
      };
      const first = await service.createDraft(request);
      const replay = await service.createDraft({ ...request, items: [{ ...request.items[0] }] });
      expect(replay).toMatchObject({ id: first.id, status: 'PENDING_STOCK', items: [{ id: first.items[0].id }] });
      expect(store.returns).toMatchObject([{ id: first.id, request_key: request.client_request_id }]);
      expect(store.returnItems).toMatchObject([{ return_id: first.id, quantity: 60 }]);
    });

    it('42-04 persists the resolved receipt and valuation on the original stock export line', async () => {
      store.receiptItems[0].return_snapshot = { unit_price: 52000, vat_rate: 10, product_id: null };
      const pending = await service.createDraft({
        client_request_id: 'demo-return-export',
        return_type: 'VENDOR_RETURN', po_id: 1, goods_receipt_id: 21, submit: true,
        items: [{ goods_receipt_item_id: 31, quantity: 2 }],
      });
      // Simulate a legacy line with only a PO item and stale pricing.
      Object.assign(store.returnItems[0], {
        goods_receipt_item_id: null, unit_price: 1, source_vat_rate: null, subtotal: 2,
      });
      await service.confirmStock(pending.id, {}, { username: 'demo' });
      expect(store.histories).toMatchObject([{
        type: 'EXPORT', item_id: 10, warehouse: 'KHO_NPL', quantity: 2, reference_code: pending.code,
      }]);
      expect(store.returnItems).toMatchObject([{
        id: pending.items[0].id, return_id: pending.id, po_item_id: 11, goods_receipt_item_id: 31,
        material_id: 10, warehouse_code: 'KHO_NPL', quantity: 2, unit_price: 52000,
        source_vat_rate: 10, subtotal: 104000, stock_history_id: store.histories[0].id,
      }]);
    });

    it('allows partial returns on COMPLETED PO and enforces cap = received - committed', async () => {
      // Lần 1: tạo nháp và gửi Kho 40
      const first = await service.createDraft(
        {
          client_request_id: 'golive-createDraft-1',
          return_type: 'VENDOR_RETURN',
          po_id: 1,
          goods_receipt_id: 21,
          reason: 'Lỗi dệt',
          submit: true,
          items: [{ goods_receipt_item_id: 31, quantity: 40 }],
        },
        { username: 'muahang01' },
      );

      expect(first.status).toBe('PENDING_STOCK');
      expect(Number(first.total_goods_amount)).toBe(0);
      expect(first.items[0].source_vat_rate).toBeNull();

      // Lần 2: cố tạo 25 (40 + 25 = 65 > 60 đã nhập) -> chặn!
      await expect(
        service.createDraft({
          client_request_id: 'golive-createDraft-2',
          return_type: 'VENDOR_RETURN',
          po_id: 1,
          goods_receipt_id: 21,
          items: [{ goods_receipt_item_id: 31, quantity: 25 }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Lần 2: tạo 20 (đúng phần còn lại) -> thành công; Kho xác nhận lần 1
      const second = await service.createDraft({
        client_request_id: 'golive-createDraft-3',
        return_type: 'VENDOR_RETURN',
        po_id: 1,
        goods_receipt_id: 21,
        items: [{ goods_receipt_item_id: 31, quantity: 20 }],
      });
      expect(second.status).toBe('DRAFT');

      const confirmed = await service.confirmStock(
        first.id,
        { warehouse_code: 'KHO_NPL' },
        { full_name: 'Thủ kho A' },
      );
      expect(confirmed.status).toBe('STOCK_CONFIRMED');
      expect(confirmed.confirmed_by).toBe('Thủ kho A');
      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'MATERIAL',
        10,
        40,
        confirmed.code,
        expect.stringContaining('[TRẢ NCC]'),
        'KHO_NPL',
        'Thủ kho A',
        expect.anything(),
      );
      expect(mockInventoryService.updatePODeliveryStatus).toHaveBeenCalledWith(
        1,
        expect.anything(),
      );

      // Không cho xoá nháp sau khi đã STOCK_CONFIRMED
      await expect(service.deleteDraft(first.id)).rejects.toThrow(BadRequestException);

      // Phiếu nháp thứ 2 có thể gửi Kho và huỷ khi chưa xác nhận kho
      const submittedSecond = await service.submitReturn(second.id, { username: 'muahang01' });
      expect(submittedSecond.status).toBe('PENDING_STOCK');
      const cancelledSecond = await service.cancelReturn(second.id, { cancel_reason: 'NCC đổi hàng' });
      expect(cancelledSecond.status).toBe('CANCELLED');

      // Sau khi huỷ phiếu 2, hạn mức 20 được giải phóng
      const returnable = await service.getReturnableForPo(1);
      expect(returnable.receipt_items[0].returnable_quantity).toBe(20);
    });

    it('aggregates multiple lines referencing the same goods_receipt_item_id against cap', async () => {
      await expect(
        service.createDraft({
          client_request_id: 'golive-createDraft-4',
          return_type: 'VENDOR_RETURN',
          po_id: 1,
          items: [
            { goods_receipt_item_id: 31, warehouse_code: 'KHO_NPL', quantity: 35 },
            { goods_receipt_item_id: 31, warehouse_code: 'KHO_LOI', quantity: 30 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('2. POOLED PO allocation to child_po_id & po_item_id', () => {
    beforeEach(() => {
      store.materials.push({ id: 20, code: 'CHI-01', name: 'Chỉ may', cost_price: 20000 });
      store.pos.push(
        {
          id: 100,
          po_code: 'POOLED-01',
          type: POType.POOLED,
          status: POStatus.DELIVERED,
          supplier_id: 1,
        },
        {
          id: 101,
          po_code: 'PO-CON-1',
          type: POType.MATERIAL,
          status: POStatus.DELIVERED,
          supplier_id: 1,
          parent_po_id: 100,
        },
        {
          id: 102,
          po_code: 'PO-CON-2',
          type: POType.MATERIAL,
          status: POStatus.DELIVERED,
          supplier_id: 1,
          parent_po_id: 100,
        },
      );
      store.poItems.push(
        { id: 111, po_id: 101, material_id: 20, quantity: 30, unit_price: 21000 },
        { id: 112, po_id: 102, material_id: 20, quantity: 50, unit_price: 22000 },
      );
      store.receipts.push(
        { id: 201, code: 'PNK-C1', po_id: 101, status: GoodsReceiptStatus.COMPLETED },
        { id: 202, code: 'PNK-C2', po_id: 102, status: GoodsReceiptStatus.COMPLETED },
      );
      store.receiptItems.push(
        { id: 301, receipt_id: 201, po_item_id: 111, material_id: 20, quantity: 30 },
        { id: 302, receipt_id: 202, po_item_id: 112, material_id: 20, quantity: 50 },
      );
      store.stocks.push({
        id: 401,
        item_type: 'MATERIAL',
        item_id: 20,
        warehouse_code: 'KHO_NPL',
        quantity: 80,
      });
    });

    it('allocates POOLED return items to child_po_id and po_item_id and enforces per-child caps', async () => {
      const returnable = await service.getReturnableForPo(100);
      expect(returnable.is_pooled).toBe(true);
      expect(returnable.child_pos).toHaveLength(2);

      // Tạo trên PO gộp phân bổ về từng PO con
      const created = await service.createDraft({
        client_request_id: 'golive-createDraft-5',
        return_type: 'VENDOR_RETURN',
        po_id: 100,
        submit: true,
        items: [
          { child_po_id: 101, po_item_id: 111, quantity: 10 },
          { goods_receipt_item_id: 302, quantity: 15 },
        ],
      });

      expect(created.items).toHaveLength(2);
      expect(created.items[0].child_po_id).toBe(101);
      expect(created.items[0].po_item_id).toBe(111);
      expect(created.items[1].child_po_id).toBe(102);
      expect(created.items[1].po_item_id).toBe(112);

      // Từ chối nếu cố truyền sai child_po_id không khớp po_item_id
      await expect(
        service.createDraft({
          client_request_id: 'golive-createDraft-6',
          return_type: 'VENDOR_RETURN',
          po_id: 100,
          items: [{ child_po_id: 102, po_item_id: 111, quantity: 5 }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Kho xác nhận -> cập nhật delivery status cho cả 2 PO con
      await service.confirmStock(created.id, {}, { username: 'kho01' });
      expect(mockInventoryService.updatePODeliveryStatus).toHaveBeenCalledWith(101, expect.anything());
      expect(mockInventoryService.updatePODeliveryStatus).toHaveBeenCalledWith(102, expect.anything());
    });

    it('rejects returning more than received qty on a child PO item and supports unlinked pooled receipt assignment with correct unit_price', async () => {
      store.receipts.push({ id: 203, code: 'PNK-POOL-LEGACY', po_id: 100, status: GoodsReceiptStatus.COMPLETED });
      store.receiptItems.push({
        id: 303,
        receipt_id: 203,
        po_item_id: null,
        material_id: 20,
        quantity: 12,
      });

      const returnable = await service.getReturnableForPo(100);
      const po1Item = returnable.po_items.find((i: any) => i.po_item_id === 111);
      const po2Item = returnable.po_items.find((i: any) => i.po_item_id === 112);
      expect(po1Item).toMatchObject({ child_po_id: 101, po_unit_price: 21000, returnable_quantity: 30 });
      expect(po2Item).toMatchObject({ child_po_id: 102, po_unit_price: 22000, returnable_quantity: 50 });

      const unlinkedRow = returnable.receipt_items.find((r: any) => r.goods_receipt_item_id === 303);
      expect(unlinkedRow).toBeDefined();
      expect(unlinkedRow?.child_po_id).toBeNull();
      expect(unlinkedRow?.po_item_id).toBeNull();

      // Vượt quá số đã nhận trên PO con 1 (đã nhận 30, gửi 31) -> BE phải chặn
      await expect(
        service.createDraft({
          client_request_id: 'golive-createDraft-over-child-cap',
          return_type: 'VENDOR_RETURN',
          po_id: 100,
          items: [{ goods_receipt_item_id: 301, child_po_id: 101, po_item_id: 111, quantity: 31 }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Gán dòng nhập gộp chưa gắn po_item_id vào PO con 2 (unit_price = 22000)
      const created = await service.createDraft({
        client_request_id: 'golive-createDraft-pooled-unlinked-2',
        return_type: 'VENDOR_RETURN',
        po_id: 100,
        items: [{ goods_receipt_item_id: 303, child_po_id: 102, po_item_id: 112, quantity: 10 }],
      });
      expect(created.items[0]).toMatchObject({
        child_po_id: 102,
        po_item_id: 112,
        goods_receipt_item_id: 303,
        unit_price: 22000,
        subtotal: 220000,
      });
    });
  });

  describe('3. Combo, Semi-finished (BTP) & approved_booking_stock guard', () => {
    it('supports BTP return from OUTSOURCING receipt without po_item_id using KHO_BTP and requiring price reconciliation', async () => {
      store.products.push({
        id: 501,
        sku: 'BTP-AO-01',
        name: 'Thân áo bán thành phẩm',
        product_type: 'SEMI_FINISHED',
        cost_price: 80000,
        approved_booking_stock: 0,
      });
      store.pos.push({
        id: 50,
        po_code: 'PO-GC-50',
        type: POType.OUTSOURCING,
        status: POStatus.DELIVERED,
        supplier_id: 1,
      });
      store.receipts.push({
        id: 51,
        code: 'PNK-BTP-51',
        po_id: 50,
        status: GoodsReceiptStatus.COMPLETED,
      });
      store.receiptItems.push({
        id: 52,
        receipt_id: 51,
        po_item_id: null, // BTP nhập theo OUTSOURCING không gắn po_item_id
        product_id: 501,
        quantity: 20,
      });
      store.stocks.push({
        id: 53,
        item_type: 'PRODUCT',
        item_id: 501,
        warehouse_code: 'KHO_BTP',
        quantity: 20,
      });

      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-7',
        return_type: 'VENDOR_RETURN',
        po_id: 50,
        goods_receipt_id: 51,
        submit: true,
        items: [{ goods_receipt_item_id: 52, quantity: 5 }],
      });

      expect(ret.warehouse_code).toBe('KHO_BTP');
      expect(Number(ret.items[0].unit_price)).toBe(0);
      expect(ret.items[0].source_vat_rate).toBeNull();

      await service.confirmStock(ret.id, {}, { username: 'kho01' });
      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        501,
        5,
        ret.code,
        expect.any(String),
        'KHO_BTP',
        'kho01',
        expect.anything(),
      );
    });

    it('blocks VENDOR_RETURN when product stock is locked by approved_booking_stock and unpacks COMBO components when stored by component', async () => {
      store.products.push(
        {
          id: 600,
          sku: 'COMBO-SET',
          name: 'Bộ chăn ga',
          product_type: 'COMBO',
          cost_price: 500000,
          approved_booking_stock: 0,
        },
        {
          id: 601,
          sku: 'GA-01',
          name: 'Ga giường',
          product_type: 'STANDARD',
          cost_price: 200000,
          approved_booking_stock: 0,
        },
        {
          id: 602,
          sku: 'GOI-01',
          name: 'Vỏ gối',
          product_type: 'STANDARD',
          cost_price: 150000,
          approved_booking_stock: 0,
        },
      );
      store.components.push(
        { id: 1, parent_product_id: 600, child_product_id: 601, quantity: 1 },
        { id: 2, parent_product_id: 600, child_product_id: 602, quantity: 2 },
      );
      store.pos.push({
        id: 60,
        po_code: 'PO-CB-60',
        type: POType.OUTSOURCING,
        status: POStatus.DELIVERED,
        supplier_id: 1,
      });
      store.poItems.push({ id: 61, po_id: 60, product_id: 600, quantity: 10, unit_price: 450000 });
      store.receipts.push({ id: 62, code: 'PNK-CB-62', po_id: 60, status: GoodsReceiptStatus.COMPLETED });
      store.receiptItems.push({ id: 63, receipt_id: 62, po_item_id: 61, product_id: 600, quantity: 10 });
      // Kho lưu theo thành phần (cha = 0, GA-01 = 10, GOI-01 = 20)
      store.stocks.push(
        { id: 64, item_type: 'PRODUCT', item_id: 601, warehouse_code: 'KHO_TP', quantity: 10 },
        { id: 65, item_type: 'PRODUCT', item_id: 602, warehouse_code: 'KHO_TP', quantity: 20 },
      );

      store.histories.push({ type: 'IMPORT', item_type: 'PRODUCT', item_id: 600, reference_code: 'PNK-CB-62' });
      await expect(service.createDraft({
        client_request_id: 'golive-createDraft-8',
        return_type: 'VENDOR_RETURN', po_id: 60, submit: true,
        items: [{ goods_receipt_item_id: 63, quantity: 2 }],
      })).rejects.toThrow(/Tồn kho KHO_TP không đủ/);
      store.histories.pop();
      store.receiptItems.find(row => row.id === 63).return_snapshot = {
        unit_price: 450000,
        vat_rate: 0,
        product_id: null,
        components: [{ child_product_id: 601, quantity: 1 }, { child_product_id: 602, quantity: 2 }],
      };
      store.components[1].quantity = 5;

      // Chặn nếu GA-01 đã chốt booking hết 9 -> chỉ còn khả dụng 1, trả 2 bộ sẽ bị chặn
      store.products[1].approved_booking_stock = 9;
      await expect(
        service.createDraft({
          client_request_id: 'golive-createDraft-9',
          return_type: 'VENDOR_RETURN',
          po_id: 60,
          submit: true,
          items: [{ goods_receipt_item_id: 63, quantity: 2 }],
        }),
      ).rejects.toThrow(/giữ chỗ đã duyệt/);

      // Giải phóng booking -> trả 2 bộ -> bung xuất 2 GA-01 và 4 GOI-01
      store.products[1].approved_booking_stock = 0;
      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-10',
        return_type: 'VENDOR_RETURN',
        po_id: 60,
        submit: true,
        items: [{ goods_receipt_item_id: 63, quantity: 2 }],
      });
      await service.confirmStock(ret.id, {}, { username: 'kho01' });

      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        601,
        2,
        ret.code,
        expect.stringContaining('Thành phần combo'),
        'KHO_TP',
        'kho01',
        expect.anything(),
      );
      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        602,
        4,
        ret.code,
        expect.stringContaining('Thành phần combo'),
        'KHO_TP',
        'kho01',
        expect.anything(),
      );
    });
  });

  describe('4. OUTSOURCING_MATERIAL_RETURN (Nhập hoàn NPL gia công)', () => {
    beforeEach(() => {
      store.materials.push({ id: 70, code: 'NPL-KAKI', name: 'Vải Kaki', cost_price: 90000 });
      store.issues.push({
        id: 71,
        code: 'PXK-071',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.DELIVERED,
        supplier_id: 1,
        po_id: 75,
        pfo_id: 76,
        issue_date: new Date().toISOString().split('T')[0],
      });
      store.issueItems.push({
        id: 72,
        issue_id: 71,
        material_id: 70,
        supplier_id: 1,
        quantity: 100,
      });
      // NCC đã dùng 60 cho thành phẩm, chỉ còn 40 tại xưởng
      store.supplierStocks.push({
        id: 73,
        supplier_id: 1,
        material_id: 70,
        quantity: 40,
      });
      store.stocks.push({
        id: 74,
        item_type: 'MATERIAL',
        item_id: 70,
        warehouse_code: 'KHO_NPL',
        quantity: 10,
      });
    });

    it('caps returnable NPL by min(issued - committed, SupplierStock), imports stock, reduces SupplierStock with RETURN_NPL, and adjusts PFO', async () => {
      const returnable = await service.getReturnableForGoodsIssue(71);
      expect(returnable.eligible).toBe(true);
      expect(returnable.items[0].returnable_quantity).toBe(40);

      // Vượt tồn tại nhà gia công (45 > 40 dù đã xuất 100) -> chặn!
      await expect(
        service.createDraft({
          client_request_id: 'golive-createDraft-11',
          return_type: 'OUTSOURCING_MATERIAL_RETURN',
          goods_issue_id: 71,
          items: [{ goods_issue_item_id: 72, quantity: 45 }],
        }),
      ).rejects.toThrow(/Tồn kho NPL tại nhà gia công không đủ/);

      // Hoàn 25m -> hợp lệ
      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-12',
        return_type: 'OUTSOURCING_MATERIAL_RETURN',
        goods_issue_id: 71,
        reason: 'NPL dư sau gia công',
        submit: true,
        items: [{ goods_issue_item_id: 72, quantity: 25 }],
      });
      expect(ret.code).toMatch(/^PHN-/);
      expect(ret.warehouse_code).toBe('KHO_NPL');
      expect(ret.pfo_id).toBe(76);

      const confirmed = await service.confirmStock(ret.id, {}, { username: 'kho_npl' });
      expect(confirmed.status).toBe('STOCK_CONFIRMED');
      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'IMPORT',
        'MATERIAL',
        70,
        25,
        ret.code,
        expect.stringContaining('[HOÀN NPL]'),
        'KHO_NPL',
        'kho_npl',
        expect.anything(),
      );
      expect(mockInventoryService.adjustSupplierStock).toHaveBeenCalledWith(
        1,
        70,
        -25,
        SupplierTransactionType.RETURN_NPL,
        ret.code,
        expect.stringContaining('[HOÀN NPL]'),
        expect.anything(),
      );
      expect(mockPfoExecutionService.adjustIssuedQuantityOnMaterialReturn).toHaveBeenCalledWith(
        76,
        70,
        25,
        expect.anything(),
      );
      expect(store.supplierStocks[0].quantity).toBe(15);
    });
  });

  describe('5. Pessimistic locking & concurrency race guard', () => {
    beforeEach(() => {
      store.materials.push({ id: 80, code: 'VAI-LOCK', name: 'Vải Lock', cost_price: 40000 });
      store.pos.push({ id: 81, po_code: 'PO-LOCK', type: POType.MATERIAL, status: POStatus.DELIVERED, supplier_id: 1 });
      store.poItems.push({ id: 82, po_id: 81, material_id: 80, quantity: 50, unit_price: 40000 });
      store.receipts.push({ id: 83, code: 'PNK-LOCK', po_id: 81, status: GoodsReceiptStatus.COMPLETED });
      store.receiptItems.push({ id: 84, receipt_id: 83, po_item_id: 82, material_id: 80, quantity: 50 });
      store.stocks.push({ id: 85, item_type: 'MATERIAL', item_id: 80, warehouse_code: 'KHO_NPL', quantity: 50 });
    });

    it('locks the draft header before reloading its items for an edit', async () => {
      const draft = await service.createDraft({
        client_request_id: 'golive-createDraft-13',
        return_type: 'VENDOR_RETURN',
        po_id: 81,
        goods_receipt_id: 83,
        items: [{ goods_receipt_item_id: 84, quantity: 10 }],
      });

      const updated = await service.updateDraft(draft.id, { note: 'Kiểm lại' });

      expect(updated.items).toHaveLength(1);
      expect(lockCalls).toContainEqual({
        repo: 'PurchaseReturn',
        where: { id: draft.id },
        lock: { mode: 'pessimistic_write' },
      });
    });

    it('checks cancel and delete eligibility under the return header lock', async () => {
      const draft = await service.createDraft({
        client_request_id: 'golive-createDraft-14',
        return_type: 'VENDOR_RETURN',
        po_id: 81,
        goods_receipt_id: 83,
        items: [{ goods_receipt_item_id: 84, quantity: 10 }],
      });
      await service.submitReturn(draft.id);
      const headerLock = {
        repo: 'PurchaseReturn',
        where: { id: draft.id },
        lock: { mode: 'pessimistic_write' },
      };

      lockCalls = [];
      await expect(service.deleteDraft(draft.id)).rejects.toThrow(BadRequestException);
      expect(lockCalls).toContainEqual(headerLock);

      await service.confirmStock(draft.id);
      lockCalls = [];
      const cancelledAfterStock = await service.cancelReturn(draft.id, { cancel_reason: 'Huỷ sau xuất kho' });
      expect(lockCalls).toContainEqual(headerLock);
      expect(cancelledAfterStock.status).toBe('CANCELLED');
    });

    it('acquires pessimistic_write locks on source parents & return header, and prevents 2 drafts racing past the cap', async () => {
      const d1 = await service.createDraft({
        client_request_id: 'golive-createDraft-15',
        return_type: 'VENDOR_RETURN',
        po_id: 81,
        goods_receipt_id: 83,
        items: [{ goods_receipt_item_id: 84, quantity: 30 }],
      });
      const d2 = await service.createDraft({
        client_request_id: 'golive-createDraft-16',
        return_type: 'VENDOR_RETURN',
        po_id: 81,
        goods_receipt_id: 83,
        items: [{ goods_receipt_item_id: 84, quantity: 30 }],
      });

      // Cả 2 tạo nháp được (chưa submit), nhưng khi submit nối tiếp nhau, cái thứ 2 vượt trần (30 + 30 > 50)
      await service.submitReturn(d1.id, { username: 'u1' });
      await expect(service.submitReturn(d2.id, { username: 'u2' })).rejects.toThrow(BadRequestException);

      // Xác nhận kho cũng phải lock pessimistic_write trên PO, GoodsReceipt và PurchaseReturn
      lockCalls = [];
      await service.confirmStock(d1.id, { confirm_request_key: 'req-lock-1' }, { username: 'kho1' });
      expect(lockCalls.some((l) => l.repo === 'PurchaseOrder' && l.where.id === 81)).toBe(true);
      expect(lockCalls.some((l) => l.repo === 'GoodsReceipt' && l.where.id === 83)).toBe(true);
      expect(lockCalls.some((l) => l.repo === 'PurchaseReturn' && l.where.id === d1.id)).toBe(true);

      // Idempotent retry với cùng confirm_request_key không trừ tồn kho lần 2
      const callsBefore = mockInventoryService.adjustStock.mock.calls.length;
      const retried = await service.confirmStock(d1.id, { confirm_request_key: 'req-lock-1' }, { username: 'kho1' });
      expect(retried.status).toBe('STOCK_CONFIRMED');
      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(callsBefore);
    });

    it('resolves po_id (and child_po_id if present) from GoodsReceipt before lockSourceParents when createDraft(submit=true) omits po_id', async () => {
      const lockSpy = jest.spyOn(service as any, 'lockSourceParents');
      lockCalls = [];

      const created = await service.createDraft({
        client_request_id: 'golive-createDraft-17',
        return_type: 'VENDOR_RETURN',
        goods_receipt_id: 83,
        submit: true,
        items: [{ goods_receipt_item_id: 84, quantity: 10 }],
      });

      expect(created.status).toBe('PENDING_STOCK');
      expect(created.po_id).toBe(81);
      expect(lockSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          poId: 81,
          goodsReceiptId: 83,
        }),
        expect.anything(),
      );
      expect(lockCalls.map((l) => [l.repo, l.where])).toEqual([
        // NCC trước PO, cùng thứ tự với xác nhận phiếu nhập, để không khoá chéo nhau.
        ['Supplier', { id: 1 }],
        ['PurchaseOrder', { id: 81 }],
        ['GoodsReceipt', { id: 83 }],
      ]);
      lockSpy.mockRestore();
    });

    it('passes existing dto.po_id to lockSourceParents unchanged when po_id is provided on createDraft(submit=true)', async () => {
      const lockSpy = jest.spyOn(service as any, 'lockSourceParents');
      lockCalls = [];

      const created = await service.createDraft({
        client_request_id: 'golive-createDraft-18',
        return_type: 'VENDOR_RETURN',
        po_id: 81,
        goods_receipt_id: 83,
        submit: true,
        items: [{ goods_receipt_item_id: 84, quantity: 10 }],
      });

      expect(created.status).toBe('PENDING_STOCK');
      expect(created.po_id).toBe(81);
      expect(lockSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          poId: 81,
          goodsReceiptId: 83,
        }),
        expect.anything(),
      );
      expect(lockCalls.map((l) => [l.repo, l.where])).toEqual([
        // NCC trước PO, cùng thứ tự với xác nhận phiếu nhập, để không khoá chéo nhau.
        ['Supplier', { id: 1 }],
        ['PurchaseOrder', { id: 81 }],
        ['GoodsReceipt', { id: 83 }],
      ]);
      lockSpy.mockRestore();
    });
  });

  describe('6. Soft warning > 30 days from receive/issue date', () => {
    it('flags is_overdue = true and overdue_warning when > 30 days, without blocking confirm', async () => {
      const oldDate = new Date(Date.now() - 45 * 86_400_000).toISOString().split('T')[0];
      store.materials.push({ id: 90, code: 'VAI-OLD', name: 'Vải cũ', cost_price: 30000 });
      store.pos.push({ id: 91, po_code: 'PO-OLD', type: POType.MATERIAL, status: POStatus.COMPLETED, supplier_id: 1 });
      store.poItems.push({ id: 92, po_id: 91, material_id: 90, quantity: 20, unit_price: 30000 });
      store.receipts.push({
        id: 93,
        code: 'PNK-OLD',
        po_id: 91,
        status: GoodsReceiptStatus.COMPLETED,
        actual_receive_date: oldDate,
      });
      store.receiptItems.push({ id: 94, receipt_id: 93, po_item_id: 92, material_id: 90, quantity: 20 });
      store.stocks.push({ id: 95, item_type: 'MATERIAL', item_id: 90, warehouse_code: 'KHO_NPL', quantity: 20 });

      const returnable = await service.getReturnableForPo(91);
      expect(returnable.policy.is_overdue).toBe(true);
      expect(returnable.policy.elapsed_days).toBeGreaterThan(30);
      expect(returnable.policy.warning_message).toContain('Cảnh báo mềm');

      const created = await service.createDraft({
        client_request_id: 'golive-createDraft-19',
        return_type: 'VENDOR_RETURN',
        po_id: 91,
        goods_receipt_id: 93,
        submit: true,
        items: [{ goods_receipt_item_id: 94, quantity: 5 }],
      });
      expect(created.is_overdue).toBe(true);
      expect(created.overdue_warning).toContain('30');

      const confirmed = await service.confirmStock(created.id, {}, { username: 'kho01' });
      expect(confirmed.status).toBe('STOCK_CONFIRMED');
      expect(confirmed.is_overdue).toBe(true);
    });
  });

  describe('7. InventoryService.updatePODeliveryStatus & PfoExecutionService integration', () => {
    it('subtracts confirmed VENDOR_RETURN quantities from received qty in updatePODeliveryStatus', async () => {
      const savedPos: any[] = [];
      const invService = new InventoryService(
        { create: jest.fn(), save: jest.fn() } as any,
        { findOne: jest.fn(), create: jest.fn(), save: jest.fn(), find: jest.fn() } as any,
        {} as any,
        {} as any,
        {
          find: jest.fn().mockResolvedValue([
            { id: 1, po_id: 500, status: GoodsReceiptStatus.COMPLETED, items: [{ id: 1, po_item_id: 501, quantity: 100 }] },
          ]),
        } as any,
        {} as any,
        {} as any,
        {} as any,
        {
          findOne: jest.fn().mockResolvedValue({
            id: 500,
            status: POStatus.ORDERED,
            items: [{ id: 501, quantity: 100 }],
          }),
          save: jest.fn(async (po) => {
            savedPos.push({ ...po });
            return po;
          }),
        } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        {
          find: jest.fn().mockResolvedValue([
            {
              po_item_id: 501,
              quantity: 40,
              purchase_return: { return_type: 'VENDOR_RETURN', status: 'STOCK_CONFIRMED' },
            },
          ]),
        } as any,
      );

      await invService.updatePODeliveryStatus(500);
      expect(savedPos).toHaveLength(1);
      // 100 nhận - 40 trả = 60 (< 95% của 100) -> PARTIAL_DELIVERED thay vì DELIVERED
      expect(savedPos[0].status).toBe('PARTIAL_DELIVERED');
    });

    it('PfoExecutionService.adjustIssuedQuantityOnMaterialReturn decrements issued_quantity and increments returned_quantity', async () => {
      const req = { id: 1, pfo_id: 9, material_id: 70, issued_quantity: 50, returned_quantity: 5 };
      const reqRepo = {
        findOne: jest.fn().mockResolvedValue(req),
        save: jest.fn(async (x) => x),
      };
      const pfoRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 9, status: 'IN_PRODUCTION' }),
      };
      const execService = new PfoExecutionService(pfoRepo as any, {} as any, reqRepo as any, {} as any);

      const res = await execService.adjustIssuedQuantityOnMaterialReturn(9, 70, 20);
      expect(res).toEqual({ updated: true, pfoClosed: false });
      expect(req.issued_quantity).toBe(30);
      expect(req.returned_quantity).toBe(25);
    });
  });

  describe('8. RBAC guards on PurchaseReturnsController', () => {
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

    function createContext(handlerName: string, method = 'POST'): ExecutionContext {
      const req: any = {
        headers: { authorization: 'Bearer test.jwt.token' },
        method,
        originalUrl: '/api/inventory/purchase-returns',
        baseUrl: '',
        route: { path: '/api/inventory/purchase-returns' },
        ip: '127.0.0.1',
        user: { id: 10, userId: 10, username: 'tester', groupId: 2 },
      };
      return {
        getClass: () => PurchaseReturnsController,
        getHandler: () => (PurchaseReturnsController.prototype as any)[handlerName],
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: jest.fn(),
          getNext: jest.fn(),
        }),
      } as any;
    }

    it('restricts confirmStock strictly to INVENTORY:create while allowing Mua hàng & Sản xuất to create/submit', async () => {
      const muaHangGuards = buildGuards([
        { group_id: 2, module_code: 'PURCHASE', can_view: true, can_create: true, can_update: true, can_delete: true },
      ]);
      await expect(muaHangGuards.rbacGuard.canActivate(createContext('createDraft'))).resolves.toBe(true);
      await expect(muaHangGuards.rbacGuard.canActivate(createContext('submitReturn'))).resolves.toBe(true);
      await expect(muaHangGuards.rbacGuard.canActivate(createContext('confirmStock'))).rejects.toThrow(ForbiddenException);

      const sanXuatGuards = buildGuards([
        { group_id: 2, module_code: 'PRODUCTION', can_view: true, can_create: true, can_update: true, can_delete: true },
        { group_id: 2, module_code: 'INVENTORY', can_view: true, can_create: false, can_update: false, can_delete: false },
      ]);
      await expect(sanXuatGuards.rbacGuard.canActivate(createContext('createDraft'))).resolves.toBe(true);
      await expect(sanXuatGuards.rbacGuard.canActivate(createContext('submitReturn'))).resolves.toBe(true);
      await expect(sanXuatGuards.rbacGuard.canActivate(createContext('confirmStock'))).rejects.toThrow(ForbiddenException);

      const khoGuards = buildGuards([
        { group_id: 2, module_code: 'INVENTORY', can_view: true, can_create: true, can_update: true, can_delete: true },
      ]);
      await expect(khoGuards.rbacGuard.canActivate(createContext('confirmStock'))).resolves.toBe(true);
      await expect(khoGuards.permissionsGuard.canActivate(createContext('confirmStock'))).resolves.toBe(true);
    });
  });

  describe('9. Canonical pre-lock order in confirmStock (RET-FIX2b)', () => {
    it('locks Warehouse -> Product [10, 20] -> InventoryStock ascending before adjustStock when VENDOR_RETURN input ids are [20, 10]', async () => {
      store.suppliers.push({ id: 2, code: 'NCC-LOCK', name: 'NCC Lock', debt: 0 });
      store.products.push(
        { id: 20, sku: 'SP-20', name: 'SP 20', product_type: 'SINGLE', approved_booking_stock: 0 },
        { id: 10, sku: 'SP-10', name: 'SP 10', product_type: 'SINGLE', approved_booking_stock: 0 },
      );
      store.pos.push({ id: 500, po_code: 'PO-LOCK-V', type: POType.OUTSOURCING, status: POStatus.COMPLETED, supplier_id: 2 });
      store.poItems.push(
        { id: 501, po_id: 500, product_id: 20, quantity: 10, unit_price: 10000 },
        { id: 502, po_id: 500, product_id: 10, quantity: 10, unit_price: 10000 },
      );
      store.receipts.push({
        id: 510,
        code: 'PNK-LOCK-V',
        po_id: 500,
        status: GoodsReceiptStatus.COMPLETED,
        actual_receive_date: new Date().toISOString().split('T')[0],
      });
      store.receiptItems.push(
        { id: 511, receipt_id: 510, po_item_id: 501, product_id: 20, quantity: 10 },
        { id: 512, receipt_id: 510, po_item_id: 502, product_id: 10, quantity: 10 },
      );
      store.stocks.push(
        { id: 521, item_type: 'PRODUCT', item_id: 20, warehouse_code: 'KHO_TP', quantity: 10 },
        { id: 522, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_BTP', quantity: 10 },
      );

      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-20',
        return_type: 'VENDOR_RETURN',
        po_id: 500,
        goods_receipt_id: 510,
        submit: true,
        items: [
          { goods_receipt_item_id: 511, warehouse_code: 'KHO_TP', quantity: 2 },
          { goods_receipt_item_id: 512, warehouse_code: 'KHO_BTP', quantity: 3 },
        ],
      });

      const events: string[] = [];
      const origAdjust = mockInventoryService.adjustStock;
      mockInventoryService.adjustStock = jest.fn(async (...args: any[]) => {
        events.push(`adjustStock:${args[1]}:${args[2]}:${args[6]}`);
        return origAdjust(...args);
      });
      lockCalls = [];

      const confirmed = await service.confirmStock(ret.id, {}, { username: 'kho01' });
      expect(confirmed.status).toBe('STOCK_CONFIRMED');

      const invLocks = lockCalls.filter((l) =>
        ['Warehouse', 'Material', 'Product', 'InventoryStock'].includes(l.repo),
      );
      expect(invLocks.map((l) => [l.repo, l.where])).toEqual([
        ['Warehouse', { code: 'KHO_BTP' }],
        ['Warehouse', { code: 'KHO_TP' }],
        ['Product', { id: 10 }],
        ['Product', { id: 20 }],
        ['InventoryStock', { warehouse_code: 'KHO_BTP', item_type: 'PRODUCT', item_id: 10 }],
        ['InventoryStock', { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 20 }],
      ]);
      expect(events.length).toBe(2);
    });

    it('locks Warehouse -> Material [10, 20] -> InventoryStock -> SupplierStock (supplier_id, material_id ASC) for OUTSOURCING_MATERIAL_RETURN', async () => {
      store.suppliers.push(
        { id: 2, code: 'NCC-2', name: 'NCC 2', debt: 0 },
      );
      store.materials.push(
        { id: 20, code: 'NPL-20', name: 'NPL 20', cost_price: 5000 },
        { id: 10, code: 'NPL-10', name: 'NPL 10', cost_price: 5000 },
      );
      store.issues.push({
        id: 600,
        code: 'PXK-LOCK-NPL',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.CONFIRMED,
        supplier_id: 1,
        issue_date: new Date().toISOString().split('T')[0],
      });
      store.issueItems.push(
        { id: 601, issue_id: 600, material_id: 20, supplier_id: 2, quantity: 10 },
        { id: 602, issue_id: 600, material_id: 10, supplier_id: 1, quantity: 10 },
      );
      store.supplierStocks.push(
        { id: 611, supplier_id: 2, material_id: 20, quantity: 10 },
        { id: 612, supplier_id: 1, material_id: 10, quantity: 10 },
      );

      const ret = await service.createDraft({
        client_request_id: 'golive-createDraft-21',
        return_type: 'OUTSOURCING_MATERIAL_RETURN',
        goods_issue_id: 600,
        supplier_id: 1,
        warehouse_code: 'KHO_NPL',
        submit: true,
        items: [
          { goods_issue_item_id: 601, quantity: 4 },
          { goods_issue_item_id: 602, quantity: 3 },
        ],
      });

      const callOrder: string[] = [];
      const origAdjustStock = mockInventoryService.adjustStock;
      const origAdjustSup = mockInventoryService.adjustSupplierStock;
      mockInventoryService.adjustStock = jest.fn(async (...args: any[]) => {
        callOrder.push(`adjustStock:${args[2]}`);
        return origAdjustStock(...args);
      });
      mockInventoryService.adjustSupplierStock = jest.fn(async (...args: any[]) => {
        callOrder.push(`adjustSupplierStock:${args[0]}:${args[1]}`);
        return origAdjustSup(...args);
      });
      lockCalls = [];

      const confirmed = await service.confirmStock(ret.id, {}, { username: 'kho01' });
      expect(confirmed.status).toBe('STOCK_CONFIRMED');

      const invAndSupLocks = lockCalls.filter((l) =>
        ['Warehouse', 'Material', 'InventoryStock', 'SupplierStock'].includes(l.repo),
      );
      expect(invAndSupLocks.map((l) => [l.repo, l.where])).toEqual([
        ['Warehouse', { code: 'KHO_NPL' }],
        ['Material', { id: 10 }],
        ['Material', { id: 20 }],
        ['InventoryStock', { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10 }],
        ['InventoryStock', { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 20 }],
        ['SupplierStock', { supplier_id: 1, material_id: 10 }],
        ['SupplierStock', { supplier_id: 2, material_id: 20 }],
      ]);
      expect(callOrder).toEqual([
        'adjustStock:20',
        'adjustSupplierStock:2:20',
        'adjustStock:10',
        'adjustSupplierStock:1:10',
      ]);
    });
  });
});
