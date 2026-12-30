jest.mock('../inventory-lock.helper', () =>
  require('./mock-warehouse-locks').mockWarehouseLockQueries(),
);

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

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
import { COST_FORMULA_TEMPLATES } from '../cost-formula/cost-formula.catalog';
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

const WAC_AST = COST_FORMULA_TEMPLATES.find((t) => t.code === 'WAC_EXCL_VAT')!.ast;

interface HarnessOptions {
  vatBasisConfig?: 'POST_VAT' | 'PRE_VAT';
  costVatMode?: 'INCLUDE' | 'EXCLUDE';
  withCostFormula?: boolean;
}

function createHarness(opts: HarnessOptions = {}) {
  let nextId = 1000;
  const vatBasisConfig = opts.vatBasisConfig ?? 'POST_VAT';
  const costVatMode = opts.costVatMode ?? 'EXCLUDE';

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
      copy.items = store.poItems.filter((i) => i.po_id === copy.id).map((i) => ({ ...i }));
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
      copy.purchase_order = po ? { ...po, items: store.poItems.filter((i) => i.po_id === po.id).map((i) => ({ ...i })) } : null;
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
    find: jest.fn(async (opts?: any) =>
      filterByWhere([...getter()], opts?.where).map((r) => hydrate(name, r, opts?.relations)),
    ),
    findOne: jest.fn(async (opts?: any) => {
      const rows = filterByWhere(getter(), opts?.where);
      return rows[0] ? hydrate(name, rows[0], opts?.relations) : null;
    }),
    count: jest.fn(async (opts?: any) => filterByWhere(getter(), opts?.where).length),
    create: jest.fn((data: any) =>
      Array.isArray(data) ? data.map((d) => ({ ...d })) : { ...data },
    ),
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
      if (key === PURCHASE_VAT_BASIS_CONFIG_KEY) return vatBasisConfig;
      if (key === COST_FORMULA_VAT_MODE) return costVatMode;
      return null;
    }),
  };

  const costFormulasService = opts.withCostFormula
    ? ({
        resolveCategoryIdForItem: jest.fn(async () => null),
        resolveEffectiveVersion: jest.fn(async (scope: string) =>
          scope === 'MATERIAL_PURCHASE'
            ? { id: 7, ast_json: WAC_AST, rounding_mode: 'NONE' }
            : null,
        ),
      } as any)
    : undefined;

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
    undefined,
    undefined,
    costFormulasService,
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
    poItemRepo,
    inventoryService,
    purchasingService,
    purchaseReturnsService,
  };
}

describe('PO gộp (POOLED) - VAT từng PO con khi nhập kho', () => {
  it('(a) 2 PO con cùng VAT 8% nhập đủ -> nợ NCC và payable_amount đúng bằng tổng PO gộp, chỉ nạp PO item 1 lần', async () => {
    const { store, poItemRepo, inventoryService, purchasingService, purchaseReturnsService } =
      createHarness();
    store.materials.push(
      { id: 10, code: 'NPL-DEMO-01', name: 'Vải Demo 01' },
      { id: 11, code: 'NPL-DEMO-02', name: 'Chỉ Demo 02' },
    );

    const po1 = {
      id: 11, po_code: 'PO-CON-01', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 108000, paid_amount: 0, parent_po_id: 10,
    };
    const po2 = {
      id: 12, po_code: 'PO-CON-02', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 216000, paid_amount: 0, parent_po_id: 10,
    };
    const pool = {
      id: 10, po_code: 'POOLED-DEMO-01', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 0, total_amount: 324000, paid_amount: 0,
    };
    store.pos.push(pool, po1, po2);
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 10, unit_price: 10000, subtotal: 100000 },
      { id: 102, po_id: 12, material_id: 11, quantity: 20, unit_price: 10000, subtotal: 200000 },
    );
    store.receipts.push({ id: 201, code: 'PNK-POOL-01', po_id: 10, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 });
    store.receiptItems.push(
      { id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 10 },
      { id: 302, receipt_id: 201, po_item_id: 102, material_id: 11, quantity: 20 },
    );

    const res = await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');

    expect(res.receipt.payable_amount).toBe(324000);
    expect(store.suppliers[0].debt).toBe(324000);
    expect(store.receiptItems.find((i) => i.id === 301).return_snapshot).toEqual({
      child_payable_amount: 108000,
      unit_price: 10000,
      vat_rate: 8,
      product_id: null,
    });
    expect(store.receiptItems.find((i) => i.id === 302).return_snapshot).toEqual({
      child_payable_amount: 216000,
      unit_price: 10000,
      vat_rate: 8,
      product_id: null,
    });
    expect(poItemRepo.findOne).not.toHaveBeenCalled();
    await expect(purchasingService.getPoNetPayable(pool as any)).resolves.toBe(324000);
    await expect(purchaseReturnsService.getPurchaseReversalBalance(10)).resolves.toMatchObject({
      received_payable_amount: 324000,
    });
  });

  it('(b) 2 PO con VAT 0% và 10%, nhập 2 lần -> từng lần đúng và cộng lại đúng tổng PO gộp (kể cả khử lệch làm tròn)', async () => {
    const { store, inventoryService, purchasingService, purchaseReturnsService } = createHarness();
    store.materials.push(
      { id: 10, code: 'NPL-DEMO-01', name: 'NPL 0%' },
      { id: 11, code: 'NPL-DEMO-02', name: 'NPL 10%' },
    );

    // PO1: 2 x 10005 VAT 0% = 20010
    // PO2: 2 x 10005 VAT 10% = 22011 (mỗi lần nhập 1 x 10005 @ 10% = 11006, lần 2 khử lệch còn 11005)
    const po1 = {
      id: 11, po_code: 'PO-CON-0', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 20010, paid_amount: 0, parent_po_id: 10,
    };
    const po2 = {
      id: 12, po_code: 'PO-CON-10', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 22011, paid_amount: 0, parent_po_id: 10,
    };
    const pool = {
      id: 10, po_code: 'POOLED-DEMO-02', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 0, total_amount: 42021, paid_amount: 0,
    };
    store.pos.push(pool, po1, po2);
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 2, unit_price: 10005, subtotal: 20010 },
      { id: 102, po_id: 12, material_id: 11, quantity: 2, unit_price: 10005, subtotal: 20010 },
    );
    store.receipts.push(
      { id: 201, code: 'PNK-L1', po_id: 10, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 },
      { id: 202, code: 'PNK-L2', po_id: 10, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 },
    );
    store.receiptItems.push(
      { id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 1 },
      { id: 302, receipt_id: 201, po_item_id: 102, material_id: 11, quantity: 1 },
      { id: 303, receipt_id: 202, po_item_id: 101, material_id: 10, quantity: 1 },
      { id: 304, receipt_id: 202, po_item_id: 102, material_id: 11, quantity: 1 },
    );

    const r1 = await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');
    // Lần 1: 10005 (0%) + 11006 (10%) = 21011
    expect(r1.receipt.payable_amount).toBe(21011);
    expect(store.suppliers[0].debt).toBe(21011);

    const r2 = await inventoryService.confirmReceipt(202, {}, 'KHO_NPL', 'kho.demo');
    // Lần 2: khử lệch làm tròn còn 42021 - 21011 = 21010
    expect(r2.receipt.payable_amount).toBe(21010);
    expect(store.suppliers[0].debt).toBe(42021);

    await expect(purchasingService.getPoNetPayable(po1 as any)).resolves.toBe(20010);
    await expect(purchasingService.getPoNetPayable(po2 as any)).resolves.toBe(22011);
    await expect(purchasingService.getPoNetPayable(pool as any)).resolves.toBe(42021);
    await expect(purchaseReturnsService.getPurchaseReversalBalance(11, undefined, true)).resolves.toMatchObject({
      received_payable_amount: 20010,
    });
    await expect(purchaseReturnsService.getPurchaseReversalBalance(12, undefined, true)).resolves.toMatchObject({
      received_payable_amount: 22011,
    });
  });

  it('(c) nhập rồi trả hết hàng cho PO gộp có 2 VAT khác nhau -> nợ NCC về 0 và có thể hủy PO', async () => {
    const { store, inventoryService, purchasingService, purchaseReturnsService } = createHarness();
    store.materials.push(
      { id: 10, code: 'NPL-DEMO-01', name: 'NPL 8%' },
      { id: 11, code: 'NPL-DEMO-02', name: 'NPL 10%' },
    );

    const po1 = {
      id: 11, po_code: 'PO-CON-8', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 32416, paid_amount: 0, parent_po_id: 10,
    };
    const po2 = {
      id: 12, po_code: 'PO-CON-10', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 11006, paid_amount: 0, parent_po_id: 10,
    };
    const pool = {
      id: 10, po_code: 'POOLED-DEMO-03', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 0, total_amount: 43422, paid_amount: 0,
    };
    store.pos.push(pool, po1, po2);
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 3, unit_price: 10005, subtotal: 30015 },
      { id: 102, po_id: 12, material_id: 11, quantity: 1, unit_price: 10005, subtotal: 10005 },
    );
    store.receipts.push({ id: 201, code: 'PNK-POOL-03', po_id: 10, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 });
    store.receiptItems.push(
      { id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 3 },
      { id: 302, receipt_id: 201, po_item_id: 102, material_id: 11, quantity: 1 },
    );

    await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');
    expect(store.suppliers[0].debt).toBe(43422);

    const ret = await purchaseReturnsService.createDraft({
      client_request_id: 'pool-ret-full-1',
      return_type: 'VENDOR_RETURN',
      po_id: 10,
      goods_receipt_id: 201,
      submit: true,
      items: [
        { goods_receipt_item_id: 301, quantity: 3 },
        { goods_receipt_item_id: 302, quantity: 1 },
      ],
    });
    expect(Number(ret.total_goods_amount)).toBe(43422);

    await purchaseReturnsService.confirmStock(ret.id, {}, { username: 'kho.demo' });
    await purchaseReturnsService.settleReturn(ret.id, { settlement_method: 'DEBT_OFFSET' }, { username: 'kt.demo' });

    expect(store.suppliers[0].debt).toBe(0);
    await expect(purchasingService.getPoNetPayable(po1 as any)).resolves.toBe(0);
    await expect(purchasingService.getPoNetPayable(po2 as any)).resolves.toBe(0);
    await expect(purchasingService.getPoNetPayable(pool as any)).resolves.toBe(0);
    await expect(purchaseReturnsService.getPurchaseReversalBalance(10)).resolves.toMatchObject({
      received_payable_amount: 43422,
      returned_payable_amount: 43422,
      can_cancel_after_reversal: true,
    });
  });

  it('(d) giá vốn NPL và thành phẩm khi VAT tính vào (INCLUDE) dùng đúng VAT và type của từng PO con', async () => {
    const { store, inventoryService } = createHarness({
      costVatMode: 'INCLUDE',
      withCostFormula: true,
    });
    store.materials.push({ id: 10, code: 'NPL-DEMO-01', name: 'NPL Demo', cost_price: 100 });
    store.products.push(
      { id: 30, sku: 'SP-MUA-01', name: 'Thành phẩm mua', cost_price: 100 },
      { id: 31, sku: 'SP-GC-01', name: 'Thành phẩm gia công', cost_price: 100 },
    );
    store.stocks.push(
      { id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 10 },
      { id: 2, item_type: 'PRODUCT', item_id: 30, warehouse_code: 'KHO_TP', quantity: 10 },
      { id: 3, item_type: 'PRODUCT', item_id: 31, warehouse_code: 'KHO_TP', quantity: 10 },
    );

    const poMat = {
      id: 11, po_code: 'PO-NPL-10', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 2200, paid_amount: 0, parent_po_id: 10,
    };
    const poFg = {
      id: 12, po_code: 'PO-TP-8', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 2160, paid_amount: 0, parent_po_id: 10,
    };
    const poOut = {
      id: 13, po_code: 'PO-GC-5', supplier_id: 1, type: POType.OUTSOURCING,
      status: POStatus.ORDERED, vat_rate: 5, vat_basis: 'POST_VAT', total_amount: 2100, paid_amount: 0, parent_po_id: 10,
    };
    const pool = {
      id: 10, po_code: 'POOLED-DEMO-COST', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 0, total_amount: 6460, paid_amount: 0,
    };
    store.pos.push(pool, poMat, poFg, poOut);
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 10, unit_price: 200, subtotal: 2000 },
      { id: 102, po_id: 12, product_id: 30, quantity: 10, unit_price: 200, subtotal: 2000 },
      { id: 103, po_id: 13, product_id: 31, quantity: 10, unit_price: 200, subtotal: 2000 },
    );
    store.receipts.push({ id: 201, code: 'PNK-COST-01', po_id: 10, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 });
    store.receiptItems.push(
      { id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 10 },
      { id: 302, receipt_id: 201, po_item_id: 102, product_id: 30, quantity: 10 },
      { id: 303, receipt_id: 201, po_item_id: 103, product_id: 31, quantity: 10 },
    );

    const res = await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');

    // NPL (VAT 10%): (10 * 100 + 10 * 220) / 20 = 160
    expect(store.materials.find((m) => m.id === 10).cost_price).toBe(160);
    // Thành phẩm mua PO MATERIAL (VAT 8%): (10 * 100 + 10 * 216) / 20 = 158
    expect(store.products.find((p) => p.id === 30).cost_price).toBe(158);
    expect(res.receipt.items.find((i: any) => i.id === 302).receipt_cost_snapshot).toEqual({
      unit_price: 216,
      shipping_fee: 0,
    });
    // Thành phẩm PO OUTSOURCING: không áp công thức MATERIAL_PURCHASE -> giữ 100, nhưng snapshot giá có VAT 5% = 210
    expect(store.products.find((p) => p.id === 31).cost_price).toBe(100);
    expect(res.receipt.items.find((i: any) => i.id === 303).receipt_cost_snapshot).toEqual({
      unit_price: 210,
      shipping_fee: 0,
    });
    expect(res.receipt.payable_amount).toBe(6460);
  });

  it('(e) PO thường và phiếu nhập không gắn PO giữ nguyên từng đồng', async () => {
    const { store, inventoryService } = createHarness();
    store.materials.push({ id: 10, code: 'NPL-DEMO-01', name: 'NPL Demo' });

    const normalPo = {
      id: 21, po_code: 'PO-THUONG-01', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 108054, paid_amount: 0,
    };
    store.pos.push(normalPo);
    store.poItems.push({ id: 201, po_id: 21, material_id: 10, quantity: 10, unit_price: 10005, subtotal: 100050 });
    store.receipts.push(
      { id: 301, code: 'PNK-THUONG', po_id: 21, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 },
      { id: 302, code: 'PNK-KOPO', po_id: null, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 },
    );
    store.receiptItems.push(
      { id: 401, receipt_id: 301, po_item_id: 201, material_id: 10, quantity: 10 },
      { id: 402, receipt_id: 302, po_item_id: null, material_id: 10, quantity: 5 },
    );

    const rNormal = await inventoryService.confirmReceipt(301, {}, 'KHO_NPL', 'kho.demo');
    expect(rNormal.receipt.payable_amount).toBe(108054);
    expect(store.suppliers[0].debt).toBe(108054);
    expect(rNormal.receipt.items[0].return_snapshot).toEqual({
      unit_price: 10005,
      vat_rate: 8,
      product_id: null,
    });

    const rNoPo = await inventoryService.confirmReceipt(302, {}, 'KHO_NPL', 'kho.demo');
    expect(rNoPo.receipt.payable_amount).toBe(0);
    expect(store.suppliers[0].debt).toBe(108054);
  });

  it('PO con PRE_VAT (và hỗn hợp PRE_VAT + POST_VAT): không cộng VAT cho PO con PRE_VAT và trả hàng giữ đúng basis', async () => {
    const { store, inventoryService, purchaseReturnsService } = createHarness({ vatBasisConfig: 'POST_VAT' });
    store.materials.push(
      { id: 10, code: 'NPL-PRE', name: 'NPL PRE_VAT' },
      { id: 11, code: 'NPL-POST', name: 'NPL POST_VAT' },
    );

    const poPre = {
      id: 11, po_code: 'PO-PRE', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'PRE_VAT', total_amount: 100000, paid_amount: 0, parent_po_id: 10,
    };
    const poPost = {
      id: 12, po_code: 'PO-POST', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 110000, paid_amount: 0, parent_po_id: 10,
    };
    const pool = {
      id: 10, po_code: 'POOLED-MIXED-BASIS', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 0, total_amount: 210000, paid_amount: 0,
    };
    store.pos.push(pool, poPre, poPost);
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 1, unit_price: 100000, subtotal: 100000 },
      { id: 102, po_id: 12, material_id: 11, quantity: 1, unit_price: 100000, subtotal: 100000 },
    );
    // Mô phỏng receipt.vat_basis từng được gán 'POST_VAT' theo cài đặt hệ thống khi tạo nháp
    store.receipts.push({
      id: 201, code: 'PNK-MIXED', po_id: 10, status: GoodsReceiptStatus.DRAFT,
      vat_basis: 'POST_VAT', shipping_fee: 0,
    });
    store.receiptItems.push(
      { id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 1 },
      { id: 302, receipt_id: 201, po_item_id: 102, material_id: 11, quantity: 1 },
    );

    const res = await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');
    expect(res.receipt.payable_amount).toBe(210000);
    expect(store.suppliers[0].debt).toBe(210000);
    expect(res.receipt.vat_basis).toBeNull();

    // Không cho gộp PRE_VAT và POST_VAT trong cùng 1 phiếu trả
    await expect(
      purchaseReturnsService.createDraft({
        client_request_id: 'pool-mixed-basis-err',
        return_type: 'VENDOR_RETURN',
        po_id: 10,
        goods_receipt_id: 201,
        items: [
          { goods_receipt_item_id: 301, quantity: 1 },
          { goods_receipt_item_id: 302, quantity: 1 },
        ],
      }),
    ).rejects.toThrow(/cơ sở VAT khác nhau/);

    // Trả riêng PO con PRE_VAT không được cộng thêm VAT 10%
    const retPre = await purchaseReturnsService.createDraft({
      client_request_id: 'pool-pre-vat-ret',
      return_type: 'VENDOR_RETURN',
      po_id: 10,
      goods_receipt_id: 201,
      items: [{ goods_receipt_item_id: 301, quantity: 1 }],
    });
    expect(retPre.vat_basis).toBe('PRE_VAT');
    expect(Number(retPre.total_goods_amount)).toBe(100000);

    await expect(purchaseReturnsService.getPurchaseReversalBalance(10)).resolves.toMatchObject({
      received_payable_amount: 210000,
    });
  });

  it('phiếu nhập CŨ (payable_amount = null, return_snapshot.vat_rate = 0) giữ nguyên kết quả y như trước', async () => {
    const { store, purchasingService, purchaseReturnsService } = createHarness();
    const po1 = {
      id: 11, po_code: 'PO-OLD-1', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 8, vat_basis: 'POST_VAT', total_amount: 108000, paid_amount: 0, parent_po_id: 10,
    };
    const po2 = {
      id: 12, po_code: 'PO-OLD-2', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 110000, paid_amount: 0, parent_po_id: 10,
    };
    const pool = {
      id: 10, po_code: 'POOLED-OLD', supplier_id: 1, type: POType.POOLED,
      status: POStatus.ORDERED, vat_rate: 0, total_amount: 218000, paid_amount: 0,
    };
    store.pos.push(pool, po1, po2);
    store.poItems.push(
      { id: 101, po_id: 11, material_id: 10, quantity: 1, unit_price: 100000, subtotal: 100000 },
      { id: 102, po_id: 12, material_id: 11, quantity: 1, unit_price: 100000, subtotal: 100000 },
    );
    store.receipts.push({
      id: 201, code: 'PNK-OLD', po_id: 10, status: GoodsReceiptStatus.COMPLETED,
      vat_basis: 'POST_VAT', payable_amount: null, shipping_fee: 0,
    });
    store.receiptItems.push(
      { id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 1, return_snapshot: { unit_price: 100000, vat_rate: 0 } },
      { id: 302, receipt_id: 201, po_item_id: 102, material_id: 11, quantity: 1, return_snapshot: { unit_price: 100000, vat_rate: 0 } },
    );

    await expect(purchaseReturnsService.getPurchaseReversalBalance(10)).resolves.toMatchObject({
      received_payable_amount: 200000,
    });
    await expect(purchasingService.getPoNetPayable(po1 as any)).resolves.toBe(100000);
    await expect(purchasingService.getPoNetPayable(po2 as any)).resolves.toBe(100000);
  });
});
