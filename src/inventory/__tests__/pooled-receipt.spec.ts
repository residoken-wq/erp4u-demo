jest.mock('../inventory-lock.helper', () =>
  require('./mock-warehouse-locks').mockWarehouseLockQueries(),
);

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { BadRequestException } from '@nestjs/common';
import { aggregateBuilder } from '../../finance/__tests__/finance-aggregate.mock';
import { FinanceService } from '../../finance/finance.service';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { ProductsService } from '../../products/products.service';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PURCHASE_VAT_BASIS_CONFIG_KEY } from '../../purchasing/purchase-vat-basis.util';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { Supplier } from '../../suppliers/supplier.entity';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { COST_FORMULA_VAT_MODE } from '../cost-formula/cost-formula-apply.helper';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsIssue } from '../entities/goods-issue.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { InventoryService } from '../inventory.service';
import { PurchaseReturnsService } from '../purchase-returns.service';
import { StockHistory } from '../stock-history.entity';

function createPooledHarness() {
  let nextId = 1000;
  const poLockLog: number[] = [];

  const store = {
    returns: [] as any[],
    returnItems: [] as any[],
    pos: [] as any[],
    poItems: [] as any[],
    receipts: [] as any[],
    receiptItems: [] as any[],
    issues: [] as any[],
    issueItems: [] as any[],
    supplierStocks: [] as any[],
    stocks: [] as any[],
    histories: [] as any[],
    warehouses: [
      { id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] },
      { id: 2, code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] },
      { id: 3, code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT'] },
    ] as any[],
    materials: [] as any[],
    products: [] as any[],
    suppliers: [{ id: 1, code: 'NCC-DEMO-01', name: 'NCC Demo 01', debt: 0, credit_balance: 0 }] as any[],
    transactions: [] as any[],
    salesOrders: [] as any[],
  };

  function matchesValue(rowVal: any, cond: any): boolean {
    if (cond && typeof cond === 'object' && '_value' in cond && Array.isArray(cond._value)) {
      return cond._value.includes(rowVal);
    }
    if (cond && typeof cond === 'object' && cond._type === 'not') {
      return !matchesValue(rowVal, cond._value);
    }
    if (cond && typeof cond === 'object' && cond._type === 'isNull') {
      return rowVal == null;
    }
    if (cond && typeof cond === 'object' && 'id' in cond) {
      return rowVal === cond.id;
    }
    return rowVal === cond;
  }

  function matchesSingleWhere(row: any, where: any): boolean {
    if (!where) return true;
    return Object.entries(where).every(([k, v]) => matchesValue(row[k], v));
  }

  function filterByWhere(rows: any[], where: any): any[] {
    if (!where) return rows;
    if (Array.isArray(where)) return rows.filter((r) => where.some((w) => matchesSingleWhere(r, w)));
    return rows.filter((r) => matchesSingleWhere(r, where));
  }

  function hydrate(repoName: string, row: any, relations?: string[]): any {
    const copy = { ...row };
    if (repoName === 'PurchaseOrder') {
      copy.supplier = store.suppliers.find((s) => s.id === copy.supplier_id) || null;
      copy.items = store.poItems
        .filter((i) => i.po_id === copy.id)
        .map((i) => ({
          ...i,
          material: store.materials.find((m) => m.id === i.material_id) || null,
          product: store.products.find((p) => p.id === i.product_id) || null,
        }));
      copy.child_pos = store.pos
        .filter((p) => p.parent_po_id === copy.id)
        .map((p) => hydrate('PurchaseOrder', p, relations));
    } else if (repoName === 'PurchaseOrderItem') {
      if (relations?.includes('purchase_order')) {
        copy.purchase_order = store.pos.find((p) => p.id === copy.po_id) || null;
      }
      if (relations?.includes('material')) {
        copy.material = store.materials.find((m) => m.id === copy.material_id) || null;
      }
      if (relations?.includes('product')) {
        copy.product = store.products.find((p) => p.id === copy.product_id) || null;
      }
    } else if (repoName === 'GoodsReceipt') {
      const po = store.pos.find((p) => p.id === copy.po_id) || null;
      copy.purchase_order = po
        ? { ...po, items: store.poItems.filter((i) => i.po_id === po.id).map((i) => ({ ...i })) }
        : null;
      copy.items = store.receiptItems
        .filter((i) => i.receipt_id === copy.id)
        .map((i) => ({
          ...i,
          po_item: store.poItems.find((pi) => pi.id === i.po_item_id) || null,
          material: store.materials.find((m) => m.id === i.material_id) || null,
          product: store.products.find((p) => p.id === i.product_id) || null,
        }));
    } else if (repoName === 'PurchaseReturn') {
      copy.supplier = store.suppliers.find((s) => s.id === copy.supplier_id) || null;
      copy.purchase_order = store.pos.find((p) => p.id === copy.po_id) || null;
      copy.items = store.returnItems
        .filter((i) => i.return_id === copy.id)
        .map((i) => hydrate('PurchaseReturnItem', i));
    } else if (repoName === 'PurchaseReturnItem') {
      copy.purchase_return = store.returns.find((r) => r.id === copy.return_id) || null;
      copy.material = store.materials.find((m) => m.id === copy.material_id) || null;
      copy.product = store.products.find((p) => p.id === copy.product_id) || null;
    }
    return copy;
  }

  const makeRepo = (name: string, getter: () => any[]) => ({
    find: jest.fn(async (opts?: any) => {
      let rows = filterByWhere([...getter()], opts?.where);
      if (opts?.order?.id === 'ASC') rows.sort((a, b) => a.id - b.id);
      return rows.map((r) => hydrate(name, r, opts?.relations));
    }),
    findOne: jest.fn(async (opts?: any) => {
      const rows = filterByWhere(getter(), opts?.where);
      const found = rows[0];
      if (name === 'PurchaseOrder' && opts?.lock?.mode === 'pessimistic_write' && found) {
        poLockLog.push(found.id);
      }
      return found ? hydrate(name, found, opts?.relations) : null;
    }),
    count: jest.fn(async (opts?: any) => filterByWhere(getter(), opts?.where).length),
    create: jest.fn((data: any) => (Array.isArray(data) ? data.map((d) => ({ ...d })) : { ...data })),
    save: jest.fn(async (entity: any) => {
      const list = getter();
      const saveOne = (obj: any) => {
        if (name === 'GoodsReceiptItem' && obj.receipt?.id && !obj.receipt_id) {
          obj.receipt_id = obj.receipt.id;
        }
        if (name === 'PurchaseReturnItem' && obj.purchase_return?.id && !obj.return_id) {
          obj.return_id = obj.purchase_return.id;
        }
        if (!obj.id) {
          obj.id = nextId++;
          obj.created_at = obj.created_at || new Date();
          if (name === 'Transaction' && !obj.status) obj.status = 'COMPLETED';
          list.push(obj);
        } else {
          const idx = list.findIndex((x) => x.id === obj.id);
          if (idx >= 0) {
            const { items, child_pos, supplier, purchase_order, ...scalar } = obj;
            list[idx] = { ...list[idx], ...scalar };
          } else {
            list.push(obj);
          }
        }
        return obj;
      };
      return Array.isArray(entity) ? entity.map(saveOne) : saveOne(entity);
    }),
    delete: jest.fn(async (criteria: any) => {
      const list = getter();
      const remaining = list.filter((row) => !matchesSingleWhere(row, criteria));
      list.length = 0;
      list.push(...remaining);
      return { affected: 1 };
    }),
    update: jest.fn(async (criteria: any, partial: any) => {
      const list = getter();
      const matched =
        typeof criteria === 'number' ? list.filter((x) => x.id === criteria) : filterByWhere(list, criteria);
      for (const row of matched) Object.assign(row, partial);
      return { affected: matched.length };
    }),
  });

  const returnRepo = makeRepo('PurchaseReturn', () => store.returns);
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
  const warehouseRepo = makeRepo('Warehouse', () => store.warehouses);
  const materialRepo = makeRepo('Material', () => store.materials);
  const productRepo = makeRepo('Product', () => store.products);
  const supplierRepo = makeRepo('Supplier', () => store.suppliers);
  const transRepo = makeRepo('Transaction', () => store.transactions);
  const salesOrderRepo = makeRepo('SalesOrder', () => store.salesOrders);
  (transRepo as any).createQueryBuilder = aggregateBuilder(store.transactions);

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
    [Warehouse, warehouseRepo],
    [Material, materialRepo],
    [Product, productRepo],
    [Supplier, supplierRepo],
    ['Transaction', transRepo],
  ]);

  const manager: any = {
    getRepository: (entity: any) => {
      if (entity === 'Transaction' || entity?.name === 'Transaction') return transRepo;
      if (entity === 'GoodsReceipt' || entity?.name === 'GoodsReceipt') return receiptRepo;
      return repoMap.get(entity);
    },
    transaction: jest.fn(async (work: any) => work(manager)),
  };
  (poRepo as any).manager = manager;
  (receiptRepo as any).manager = manager;
  (transRepo as any).manager = manager;

  const systemService: any = {
    getValue: jest.fn(async (key: string) => {
      if (key === PURCHASE_VAT_BASIS_CONFIG_KEY) return 'POST_VAT';
      if (key === COST_FORMULA_VAT_MODE) return 'EXCLUDE';
      return null;
    }),
  };

  const suppliersService = new SuppliersService(
    supplierRepo as any,
    {} as any,
    {} as any,
    materialRepo as any,
    poRepo as any,
  );

  const inventoryService = new InventoryService(
    historyRepo as any,
    stockRepo as any,
    productRepo as any,
    materialRepo as any,
    receiptRepo as any,
    receiptItemRepo as any,
    {} as any,
    supplierRepo as any,
    poRepo as any,
    poItemRepo as any,
    {} as any,
    issueRepo as any,
    issueItemRepo as any,
    supplierStockRepo as any,
    {} as any,
    { getProductBOM: jest.fn().mockResolvedValue([]) } as any,
    undefined as any,
    { checkAndUpdatePfoStatus: jest.fn() } as any,
    undefined,
    returnItemRepo as any,
    systemService,
  );

  const purchasingService = new PurchasingService(
    poRepo as any,
    poItemRepo as any,
    receiptRepo as any,
    inventoryService,
    { findOneBySku: jest.fn(), getCostBreakdowns: jest.fn(async () => ({})) } as unknown as ProductsService,
    suppliersService,
    { syncPoPrices: jest.fn(), checkAndUpdatePfoStatus: jest.fn(), findOne: jest.fn() } as any,
    {} as any,
    systemService,
  );

  const financeService = new FinanceService(
    transRepo as any,
    {} as any,
    salesOrderRepo as any,
    {} as any,
    purchasingService,
    suppliersService,
    { getCostBreakdowns: jest.fn(async () => ({})) } as unknown as ProductsService,
  );

  const purchaseReturnsService = new PurchaseReturnsService(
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
    inventoryService,
    undefined,
    systemService,
    { transaction: jest.fn(async (work: any) => work(manager)) } as any,
    financeService,
    undefined,
  );
  (purchasingService as any).purchaseReturnsService = purchaseReturnsService;

  return { store, poLockLog, inventoryService, purchasingService, purchaseReturnsService };
}

describe('PO gộp (POOLED) - Tạo phiếu & nhập kho từ PO gộp', () => {
  it('nhập đủ từ PO gộp: tạo nháp gắn po_id = PO gộp & po_item_id PO con, xác nhận cập nhật nợ NCC gồm VAT đúng tổng PO gộp và trạng thái cha/con DELIVERED', async () => {
    const { store, poLockLog, inventoryService, purchasingService } = createPooledHarness();
    store.materials.push(
      { id: 10, code: 'NPL-01', name: 'Vải Demo 01' },
      { id: 11, code: 'NPL-02', name: 'Chỉ Demo 02' },
    );

    // Child IDs < Parent ID (giống thực tế DB) để kiểm tra thứ tự khoá PO cha trước, PO con tăng dần
    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-01', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.DRAFT, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 108000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 2, po_code: 'PO-CON-02', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.DRAFT, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 220000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 10, po_code: 'POOLED-01', supplier_id: 1, type: POType.POOLED,
        status: POStatus.CONFIRMED, vat_rate: 0, total_amount: 328000, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 10, unit_price: 10000, subtotal: 100000 },
      { id: 102, po_id: 2, material_id: 11, quantity: 20, unit_price: 10000, subtotal: 200000 },
    );

    const agg = await purchasingService.getPooledAggregate(10);
    expect(agg.aggregated_items[0].po_details[0]).toMatchObject({ po_item_id: 101, delivered: 0, remaining: 10 });

    const draft = await purchasingService.createGoodsReceiptDraft(10, {
      items: [
        { po_item_id: 101, material_id: 10, quantity: 10 },
        { po_item_id: 102, material_id: 11, quantity: 20 },
      ],
    });
    expect(draft.po_id).toBe(10);
    expect(poLockLog.slice(0, 3)).toEqual([1, 2, 10]);

    poLockLog.length = 0;
    const res = await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(poLockLog.slice(0, 3)).toEqual([1, 2, 10]);
    expect(res.receipt.payable_amount).toBe(328000);
    expect(store.suppliers[0].debt).toBe(328000);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 1).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.DELIVERED);
  });

  it('nhập 2 đợt, vượt số bị chặn, và trả hàng làm trạng thái PO cha/con lùi lại', async () => {
    const { store, inventoryService, purchaseReturnsService } = createPooledHarness();
    store.materials.push(
      { id: 10, code: 'NPL-01', name: 'Vải Demo 01' },
      { id: 11, code: 'NPL-02', name: 'Chỉ Demo 02' },
    );

    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-01', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.DRAFT, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 100000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 2, po_code: 'PO-CON-02', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.DRAFT, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 200000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 10, po_code: 'POOLED-02', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 300000, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 10, unit_price: 10000, subtotal: 100000 },
      { id: 102, po_id: 2, material_id: 11, quantity: 20, unit_price: 10000, subtotal: 200000 },
    );

    // Đợt 1: nhập đủ PO con 1 + nửa PO con 2
    const d1 = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [
        { po_item_id: 101, material_id: 10, quantity: 10 },
        { po_item_id: 102, material_id: 11, quantity: 10 },
      ],
    });
    // Nháp vượt số bị chặn trước khi xác nhận
    await expect(
      inventoryService.createDraftReceipt({
        po_id: 10,
        items: [{ po_item_id: 102, material_id: 11, quantity: 11 }],
      }),
    ).rejects.toThrow(/vượt số lượng còn lại/);

    await inventoryService.confirmReceipt(d1.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.pos.find((p) => p.id === 1).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.PARTIAL_DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.PARTIAL_DELIVERED);

    // Đợt 2: nhập nốt 10 của PO con 2
    const d2 = await inventoryService.createDraftReceipt({
      po_id: 10,
      items: [{ po_item_id: 102, material_id: 11, quantity: 10 }],
    });
    await inventoryService.confirmReceipt(d2.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.DELIVERED);

    // Trả một phần PO con 2 -> PO con 2 & PO gộp lùi về PARTIAL_DELIVERED
    const r2Items = store.receiptItems.filter((i) => i.receipt_id === d2.id);
    const retPartial = await purchaseReturnsService.createDraft({
      client_request_id: 'pool-ret-part',
      return_type: 'VENDOR_RETURN',
      po_id: 10,
      goods_receipt_id: d2.id,
      submit: true,
      items: [{ goods_receipt_item_id: r2Items[0].id, quantity: 4 }],
    });
    await purchaseReturnsService.confirmStock(retPartial.id, {}, { username: 'kho.demo' });
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.PARTIAL_DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.PARTIAL_DELIVERED);

    // Trả hết phần còn lại của cả 2 PO con -> lùi về ORDERED
    const d1Items = store.receiptItems.filter((i) => i.receipt_id === d1.id);
    const retRest = await purchaseReturnsService.createDraft({
      client_request_id: 'pool-ret-all',
      return_type: 'VENDOR_RETURN',
      po_id: 10,
      goods_receipt_id: d1.id,
      submit: true,
      items: [
        { goods_receipt_item_id: d1Items.find((i) => i.po_item_id === 101).id, quantity: 10 },
        { goods_receipt_item_id: d1Items.find((i) => i.po_item_id === 102).id, quantity: 10 },
      ],
    });
    await purchaseReturnsService.confirmStock(retRest.id, {}, { username: 'kho.demo' });
    const retRest2 = await purchaseReturnsService.createDraft({
      client_request_id: 'pool-ret-all-2',
      return_type: 'VENDOR_RETURN',
      po_id: 10,
      goods_receipt_id: d2.id,
      submit: true,
      items: [{ goods_receipt_item_id: r2Items[0].id, quantity: 6 }],
    });
    await purchaseReturnsService.confirmStock(retRest2.id, {}, { username: 'kho.demo' });
    expect(store.pos.find((p) => p.id === 1).status).toBe(POStatus.ORDERED);
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.ORDERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.ORDERED);
  });

  it('tính chung hạn mức và remainingPayable cả hai chiều khi đã nhập một phần theo PO con rồi nhập tiếp theo PO gộp', async () => {
    const { store, poLockLog, inventoryService } = createPooledHarness();
    store.materials.push(
      { id: 10, code: 'NPL-01', name: 'NPL 1' },
      { id: 11, code: 'NPL-02', name: 'NPL 2' },
    );

    // PO1: 2 x 10005 VAT 10% = 22011 (lần 1 trên PO con nhập 1 -> 11006, lần 2 trên PO gộp nhập 1 -> khử lệch còn 11005)
    // PO2: 1 x 10000 VAT 0% = 10000
    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-01', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 22011, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 2, po_code: 'PO-CON-02', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 10000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 10, po_code: 'POOLED-03', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 32011, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 2, unit_price: 10005, subtotal: 20010 },
      { id: 102, po_id: 2, material_id: 11, quantity: 1, unit_price: 10000, subtotal: 10000 },
    );

    // Nhập 1 ở PO con 1
    const childDraft = await inventoryService.createPurchaseReceiptDraft(1, {
      items: [{ po_item_id: 101, material_id: 10, quantity: 1 }],
    });
    expect(poLockLog.slice(0, 3)).toEqual([1, 2, 10]); // Khoá PO theo id tăng dần (con 1, 2 rồi cha 10)
    await inventoryService.confirmReceipt(childDraft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.suppliers[0].debt).toBe(11006);
    expect(store.pos.find((p) => p.id === 1).status).toBe(POStatus.PARTIAL_DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.PARTIAL_DELIVERED);

    // Thử nhập quá 1 ở PO gộp -> phải bị chặn vì PO con đã nhập 1
    await expect(
      inventoryService.createPurchaseReceiptDraft(10, {
        items: [{ po_item_id: 101, material_id: 10, quantity: 2 }],
      }),
    ).rejects.toThrow(/vượt số lượng còn lại/);

    // Nhập phần còn lại ở PO gộp (1 của PO1 + 1 của PO2): remainingPayable = 32011 - 11006 = 21005 (khử lệch 1đ từ 21006 xuống 21005)
    const poolDraft = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [
        { po_item_id: 101, material_id: 10, quantity: 1 },
        { po_item_id: 102, material_id: 11, quantity: 1 },
      ],
    });
    const poolRes = await inventoryService.confirmReceipt(poolDraft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(poolRes.receipt.payable_amount).toBe(21005);
    expect(store.suppliers[0].debt).toBe(32011);
    expect(store.pos.find((p) => p.id === 1).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.DELIVERED);

    // Chiều ngược lại: thử tạo thêm phiếu trên PO con 2 -> bị chặn vì PO gộp đã nhập đủ
    await expect(
      inventoryService.createDraftReceipt({
        po_id: 2,
        items: [{ po_item_id: 102, material_id: 11, quantity: 1 }],
      }),
    ).rejects.toThrow(/vượt số lượng còn lại/);
  });

  it('PO con bị huỷ: không được nhập dòng của PO con đã huỷ và trạng thái PO gộp tính theo PO con chưa huỷ', async () => {
    const { store, inventoryService, purchasingService } = createPooledHarness();
    store.materials.push(
      { id: 10, code: 'NPL-01', name: 'NPL Active' },
      { id: 11, code: 'NPL-02', name: 'NPL Cancelled' },
    );
    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-ACTIVE', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.DRAFT, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 100000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 2, po_code: 'PO-CON-CANCELLED', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.CANCELLED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 200000, paid_amount: 0, parent_po_id: 10,
      },
      {
        id: 10, po_code: 'POOLED-04', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 100000, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 10, unit_price: 10000, subtotal: 100000 },
      { id: 102, po_id: 2, material_id: 11, quantity: 20, unit_price: 10000, subtotal: 200000 },
    );

    const agg = await purchasingService.getPooledAggregate(10);
    expect(agg.aggregated_items).toHaveLength(1);

    await expect(
      inventoryService.createPurchaseReceiptDraft(10, {
        items: [{ po_item_id: 102, material_id: 11, quantity: 5 }],
      }),
    ).rejects.toThrow(new BadRequestException('Dòng hàng phải khớp với một dòng trên đơn mua'));

    const draft = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [{ po_item_id: 101, material_id: 10, quantity: 10 }],
    });
    await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.pos.find((p) => p.id === 1).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.CANCELLED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.DELIVERED);
  });

  it('PO gộp gia công có semi_finished_products ở PO con: gắn được dòng PO con thì cho nhập, không gắn được trả 400 đúng thông báo', async () => {
    const { store, inventoryService } = createPooledHarness();
    store.products.push(
      { id: 70, sku: 'BTP-01', name: 'Bán thành phẩm 01' },
      { id: 80, sku: 'TP-02', name: 'Thành phẩm gia công 02' },
    );

    store.pos.push(
      {
        id: 1, po_code: 'PO-GC-BTP', supplier_id: 1, type: POType.OUTSOURCING,
        status: POStatus.DRAFT, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 50000, paid_amount: 0, parent_po_id: 10,
        semi_finished_products: [{ product_id: 70, output_quantity: 10 }],
      },
      {
        id: 2, po_code: 'PO-GC-LINE', supplier_id: 1, type: POType.OUTSOURCING,
        status: POStatus.DRAFT, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 80000, paid_amount: 0, parent_po_id: 10,
        semi_finished_products: [{ product_id: 71, output_quantity: 5 }],
      },
      {
        id: 10, po_code: 'POOLED-GC', supplier_id: 1, type: POType.POOLED,
        status: POStatus.CONFIRMED, vat_rate: 0, total_amount: 130000, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 202, po_id: 2, product_id: 80, quantity: 4, unit_price: 20000, subtotal: 80000 },
    );

    // Không gắn được dòng PO con (product_id 70 chỉ có trong semi_finished_products) -> trả 400
    await expect(
      inventoryService.createPurchaseReceiptDraft(10, {
        items: [{ product_id: 70, quantity: 5 }],
      }),
    ).rejects.toThrow(
      new BadRequestException('PO gộp gia công có thành phẩm cấu hình riêng: hãy nhập kho theo từng PO con'),
    );

    // Gắn được dòng PO con (po_item_id: 202) -> cho nhập
    const draft = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [{ po_item_id: 202, product_id: 80, quantity: 4 }],
    });
    expect(draft.po_id).toBe(10);
    const res = await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(res.receipt.payable_amount).toBe(80000);
    // PO 2 có cấu hình semi_finished_products nên chưa chuyển DELIVERED khi đầu ra BTP chưa về
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.DRAFT);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.CONFIRMED);
  });
});
