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

function createPoolLastHarness() {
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
    return Object.entries(where).every(([k, v]) => {
      if (k === 'purchase_order' && v && typeof v === 'object' && 'id' in v) {
        return matchesValue(row.po_id, (v as any).id);
      }
      return matchesValue(row[k], v);
    });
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
      copy.purchase_order = po ? hydrate('PurchaseOrder', po, relations) : null;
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
      if (name === 'PurchaseOrder' && opts?.lock?.mode === 'pessimistic_write') {
        for (const r of rows) poLockLog.push(r.id);
      }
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
    create: jest.fn((data: any) =>
      Array.isArray(data) ? data.map((d) => ({ ...d })) : { ...data },
    ),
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
        typeof criteria === 'number'
          ? list.filter((x) => x.id === criteria)
          : filterByWhere(list, criteria);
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

  return {
    store,
    poLockLog,
    poRepo,
    receiptRepo,
    inventoryService,
    purchasingService,
    purchaseReturnsService,
  };
}

function assertAscendingLockOrder(ids: number[], expectedAll: number[]) {
  expect(ids.length).toBeGreaterThanOrEqual(expectedAll.length);
  for (const expectedId of expectedAll) {
    expect(ids).toContain(expectedId);
  }
  const uniqueOrder: number[] = [];
  for (const id of ids) {
    if (!uniqueOrder.includes(id)) uniqueOrder.push(id);
  }
  expect(uniqueOrder).toEqual([...uniqueOrder].sort((a, b) => a - b));
}

describe('POOL-LAST — Phần còn lại của PO gộp', () => {
  it('1. Khoá PO cha (#30) và PO con (#10, #20) theo id tăng dần ở mọi luồng tạo nháp, xác nhận nhập, trả hàng và huỷ con', async () => {
    const {
      store,
      poLockLog,
      inventoryService,
      purchasingService,
      purchaseReturnsService,
    } = createPoolLastHarness();

    store.materials.push(
      { id: 1, code: 'NPL-1', name: 'Vải A' },
      { id: 2, code: 'NPL-2', name: 'Vải B' },
    );
    store.pos.push(
      {
        id: 10, po_code: 'PO-CON-10', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 1000, paid_amount: 0, parent_po_id: 30,
      },
      {
        id: 20, po_code: 'PO-CON-20', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.DRAFT, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 500, paid_amount: 0, parent_po_id: 30,
      },
      {
        id: 30, po_code: 'POOLED-30', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 1500, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 10, material_id: 1, quantity: 10, unit_price: 100, subtotal: 1000 },
      { id: 102, po_id: 20, material_id: 2, quantity: 5, unit_price: 100, subtotal: 500 },
    );

    // 1a. Tạo nháp trên cha #30 -> khoá [10, 20, 30] tăng dần
    poLockLog.length = 0;
    const draft = await inventoryService.createPurchaseReceiptDraft(30, {
      items: [{ po_item_id: 101, material_id: 1, quantity: 4 }],
    });
    assertAscendingLockOrder(poLockLog, [10, 20, 30]);

    // 1b. Xác nhận nhập trên cha #30 -> khoá [10, 20, 30] tăng dần
    poLockLog.length = 0;
    const confirmed = await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo');
    assertAscendingLockOrder(poLockLog, [10, 20, 30]);

    // 1c. Tạo + submit trả hàng trên cha #30 -> khoá [10, 20, 30] tăng dần
    const gri = confirmed.receipt.items[0];
    poLockLog.length = 0;
    const ret = await purchaseReturnsService.createDraft({
      return_type: 'VENDOR_RETURN',
      po_id: 30,
      goods_receipt_id: confirmed.receipt.id,
      reason: 'Lỗi kỹ thuật demo',
      client_request_id: 'req-1',
      submit: true,
      items: [
        {
          child_po_id: 10,
          po_item_id: 101,
          goods_receipt_item_id: gri.id,
          material_id: 1,
          quantity: 1,
        },
      ],
    });
    assertAscendingLockOrder(poLockLog, [10, 20, 30]);

    // 1d. Xác nhận xuất trả hàng -> khoá [10, 20, 30] tăng dần
    poLockLog.length = 0;
    await purchaseReturnsService.confirmStock(ret.id, { confirm_request_key: 'conf-1' });
    assertAscendingLockOrder(poLockLog, [10, 20, 30]);

    // 1e. Huỷ con #20 -> khoá [10, 20, 30] tăng dần
    poLockLog.length = 0;
    await purchasingService.transitionPO(20, POStatus.CANCELLED);
    assertAscendingLockOrder(poLockLog, [10, 20, 30]);
  });

  it('2a. Làm tròn theo từng PO con: con A (2 x 105 VAT 10% = 231) + con B (1.000 miễn thuế), nhập A, A, B ra 116 + 115 + 1.000', async () => {
    const { store, inventoryService, purchasingService } = createPoolLastHarness();
    store.materials.push(
      { id: 10, code: 'NPL-A', name: 'NPL A' },
      { id: 20, code: 'NPL-B', name: 'NPL B' },
    );
    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-A', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 231, paid_amount: 0, parent_po_id: 100,
      },
      {
        id: 2, po_code: 'PO-CON-B', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 1000, paid_amount: 0, parent_po_id: 100,
      },
      {
        id: 100, po_code: 'POOLED-ROUND', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 1231, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 2, unit_price: 105, subtotal: 210 },
      { id: 102, po_id: 2, material_id: 20, quantity: 1, unit_price: 1000, subtotal: 1000 },
    );

    const d1 = await inventoryService.createPurchaseReceiptDraft(100, {
      items: [{ po_item_id: 101, material_id: 10, quantity: 1 }],
    });
    const r1 = await inventoryService.confirmReceipt(d1.id, {}, 'KHO_NPL', 'kho.demo');

    const d2 = await inventoryService.createPurchaseReceiptDraft(100, {
      items: [{ po_item_id: 101, material_id: 10, quantity: 1 }],
    });
    const r2 = await inventoryService.confirmReceipt(d2.id, {}, 'KHO_NPL', 'kho.demo');

    const d3 = await inventoryService.createPurchaseReceiptDraft(100, {
      items: [{ po_item_id: 102, material_id: 20, quantity: 1 }],
    });
    const r3 = await inventoryService.confirmReceipt(d3.id, {}, 'KHO_NPL', 'kho.demo');

    expect(r1.receipt.payable_amount).toBe(116);
    expect(r2.receipt.payable_amount).toBe(115);
    expect(r3.receipt.payable_amount).toBe(1000);
    expect(store.suppliers[0].debt).toBe(1231);
    expect(await purchasingService.getPoNetPayable(store.pos[0])).toBe(231);
    expect(await purchasingService.getPoNetPayable(store.pos[1])).toBe(1000);
  });

  it('2c. Hai PO con cùng 2 x 105 VAT 10%: nhập B, nhập chung A + B, nhập A ra tổng đúng 462', async () => {
    const { store, inventoryService } = createPoolLastHarness();
    store.materials.push({ id: 10, code: 'NPL-A', name: 'NPL A' }, { id: 20, code: 'NPL-B', name: 'NPL B' });
    const child = (id: number) => ({
      id, po_code: `PO-CON-${id}`, supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 231, paid_amount: 0, parent_po_id: 100,
    });
    store.pos.push(child(1), child(2), {
      id: 100, po_code: 'POOLED-TIE', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 10, total_amount: 462, paid_amount: 0,
    });
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 2, unit_price: 105, subtotal: 210 },
      { id: 102, po_id: 2, material_id: 20, quantity: 2, unit_price: 105, subtotal: 210 },
    );
    const receive = async (...items: any[]) => {
      const draft = await inventoryService.createPurchaseReceiptDraft(100, { items });
      return (await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo')).receipt.payable_amount;
    };
    const lineA = { po_item_id: 101, material_id: 10, quantity: 1 };
    const lineB = { po_item_id: 102, material_id: 20, quantity: 1 };

    expect([await receive(lineB), await receive(lineA, lineB), await receive(lineA)]).toEqual([116, 231, 115]);
    expect(store.suppliers[0].debt).toBe(462);
  });

  it('2b. Phiếu cha cũ thiếu payable_amount (snapshot 105, VAT 10%): lần nhập còn lại của con A phải chốt 115 thay vì 116', async () => {
    const { store, inventoryService } = createPoolLastHarness();
    store.materials.push(
      { id: 10, code: 'NPL-A', name: 'NPL A' },
      { id: 20, code: 'NPL-B', name: 'NPL B' },
    );
    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-A', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.PARTIAL_DELIVERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 231, paid_amount: 0, parent_po_id: 100,
      },
      {
        id: 2, po_code: 'PO-CON-B', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 1000, paid_amount: 0, parent_po_id: 100,
      },
      {
        id: 100, po_code: 'POOLED-OLD', supplier_id: 1, type: POType.POOLED,
        status: POStatus.PARTIAL_DELIVERED, vat_rate: 0, total_amount: 1231, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 2, unit_price: 105, subtotal: 210 },
      { id: 102, po_id: 2, material_id: 20, quantity: 1, unit_price: 1000, subtotal: 1000 },
    );
    store.receipts.push({
      id: 500,
      code: 'PNK-OLD-1',
      po_id: 100,
      status: GoodsReceiptStatus.COMPLETED,
      payable_amount: null,
      vat_basis: 'POST_VAT',
    });
    store.receiptItems.push({
      id: 5001,
      receipt_id: 500,
      po_item_id: 101,
      material_id: 10,
      quantity: 1,
      return_snapshot: { unit_price: 105, vat_rate: 10, product_id: null },
    });

    const d2 = await inventoryService.createPurchaseReceiptDraft(100, {
      items: [{ po_item_id: 101, material_id: 10, quantity: 1 }],
    });
    const r2 = await inventoryService.confirmReceipt(d2.id, {}, 'KHO_NPL', 'kho.demo');
    expect(r2.receipt.payable_amount).toBe(115);
  });

  it('3. Trả hàng từ PO con khi hàng nhập qua PO gộp: lọc đúng dòng con, dùng chung hạn mức với PO gộp và giảm nợ NCC một lần', async () => {
    const { store, inventoryService, purchasingService, purchaseReturnsService } =
      createPoolLastHarness();
    store.materials.push(
      { id: 10, code: 'NPL-A', name: 'Vải A' },
      { id: 20, code: 'NPL-B', name: 'Vải B' },
    );
    store.pos.push(
      {
        id: 11, po_code: 'PO-CON-A', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 1000, paid_amount: 0, parent_po_id: 30,
      },
      {
        id: 12, po_code: 'PO-CON-B', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 500, paid_amount: 0, parent_po_id: 30,
      },
      {
        id: 30, po_code: 'POOLED-30', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 1500, paid_amount: 0,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 10, unit_price: 100, subtotal: 1000 },
      { id: 102, po_id: 12, material_id: 20, quantity: 5, unit_price: 100, subtotal: 500 },
    );

    const draft = await inventoryService.createPurchaseReceiptDraft(30, {
      items: [
        { po_item_id: 101, material_id: 10, quantity: 4 },
        { po_item_id: 102, material_id: 20, quantity: 2 },
      ],
    });
    const confirmed = await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.suppliers[0].debt).toBe(600);

    // Mở trả hàng trên PO con 11 -> phải eligible và chỉ thấy dòng của con 11
    const retInfoChild = await purchaseReturnsService.getReturnableForPo(11);
    expect(retInfoChild.eligible).toBe(true);
    expect(retInfoChild.receipt_items).toHaveLength(1);
    expect(retInfoChild.receipt_items[0].po_item_id).toBe(101);
    expect(retInfoChild.receipt_items[0].returnable_quantity).toBe(4);

    // Trả 1 từ PO con 11 (gắn phiếu nhập cha) -> tất toán giảm nợ NCC 1 lần (600 -> 500)
    const childGriId = retInfoChild.receipt_items[0].goods_receipt_item_id;
    const childRet = await purchaseReturnsService.createDraft({
      return_type: 'VENDOR_RETURN',
      po_id: 11,
      goods_receipt_id: confirmed.receipt.id,
      reason: 'Trả hàng theo PO con',
      client_request_id: 'ret-c1',
      submit: true,
      items: [
        {
          child_po_id: 11,
          po_item_id: 101,
          goods_receipt_item_id: childGriId,
          material_id: 10,
          quantity: 1,
        },
      ],
    });
    await purchaseReturnsService.confirmStock(childRet.id, { confirm_request_key: 'conf-c1' });
    await purchaseReturnsService.settleReturn(
      childRet.id,
      { settlement_method: 'DEBT_OFFSET' },
    );
    expect(store.suppliers[0].debt).toBe(500);

    // Hạn mức trả trên PO gộp 30 phải giảm còn 3 cho dòng 101
    const retInfoParent = await purchaseReturnsService.getReturnableForPo(30);
    const parentLine101 = retInfoParent.receipt_items.find((x: any) => x.po_item_id === 101);
    expect(parentLine101?.returnable_quantity).toBe(3);

    // Không cho trả quá hạn mức chung từ PO con
    await expect(
      purchaseReturnsService.createDraft({
        return_type: 'VENDOR_RETURN',
        po_id: 11,
        reason: 'Vượt hạn mức',
        client_request_id: 'ret-c2',
        submit: true,
        items: [{ child_po_id: 11, po_item_id: 101, goods_receipt_item_id: childGriId, material_id: 10, quantity: 4 }],
      }),
    ).rejects.toThrow(BadRequestException);

    // Dư nợ phải trả PO con 11 = 400 nhận - 100 trả = 300
    expect(await purchasingService.getPoNetPayable(store.pos.find((p) => p.id === 11))).toBe(300);
  });

  it('5. getPendingReceipts nạp đủ quan hệ PO con & khách hàng cho phiếu chờ nhập PO gộp', async () => {
    const { receiptRepo, inventoryService } = createPoolLastHarness();
    receiptRepo.find.mockResolvedValueOnce([]);
    await inventoryService.getPendingReceipts();
    const callArgs = receiptRepo.find.mock.calls[0]?.[0];
    expect(callArgs?.relations).toEqual(
      expect.arrayContaining([
        'items.po_item',
        'items.po_item.purchase_order',
        'items.po_item.purchase_order.pfo',
        'items.po_item.purchase_order.pfo.sales_order',
        'items.po_item.purchase_order.pfo.sales_order.customer',
      ]),
    );
  });
});
