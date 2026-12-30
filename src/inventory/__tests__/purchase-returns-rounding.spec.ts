jest.mock('../inventory-lock.helper', () =>
  require('./mock-warehouse-locks').mockWarehouseLockQueries(),
);

import { aggregateBuilder } from '../../finance/__tests__/finance-aggregate.mock';
import { FinanceService } from '../../finance/finance.service';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { ProductsService } from '../../products/products.service';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { Supplier } from '../../suppliers/supplier.entity';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsIssue } from '../entities/goods-issue.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { InventoryService } from '../inventory.service';
import { PurchaseReturnsService } from '../purchase-returns.service';
import { StockHistory } from '../stock-history.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { PURCHASE_VAT_BASIS_CONFIG_KEY } from '../../purchasing/purchase-vat-basis.util';

function createHarness(vatBasisConfig: string | null = 'POST_VAT') {
  let nextId = 1000;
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
    warehouses: [{ id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true }] as any[],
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

  function hydrate(repoName: string, row: any): any {
    const copy = { ...row };
    if (repoName === 'PurchaseOrder') {
      copy.supplier = store.suppliers.find((s) => s.id === copy.supplier_id) || null;
      copy.items = store.poItems.filter((i) => i.po_id === copy.id).map((i) => ({ ...i }));
      copy.child_pos = store.pos
        .filter((p) => p.parent_po_id === copy.id)
        .map((p) => hydrate('PurchaseOrder', p));
    } else if (repoName === 'GoodsReceipt') {
      copy.purchase_order = store.pos.find((p) => p.id === copy.po_id) || null;
      copy.items = store.receiptItems
        .filter((i) => i.receipt_id === copy.id)
        .map((i) => ({
          ...i,
          po_item: store.poItems.find((pi) => pi.id === i.po_item_id) || null,
          material: store.materials.find((m) => m.id === i.material_id) || null,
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
    }
    return copy;
  }

  const makeRepo = (name: string, getter: () => any[]) => ({
    find: jest.fn(async (opts?: any) =>
      filterByWhere([...getter()], opts?.where).map((r) => hydrate(name, r)),
    ),
    findOne: jest.fn(async (opts?: any) => {
      const rows = filterByWhere(getter(), opts?.where);
      return rows[0] ? hydrate(name, rows[0]) : null;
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
  (transRepo as any).manager = manager;

  const systemService: any = {
    getValue: jest.fn(async (key: string) =>
      key === PURCHASE_VAT_BASIS_CONFIG_KEY ? vatBasisConfig : null,
    ),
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
    warehouseRepo as any,
    supplierRepo as any,
    poRepo as any,
    poItemRepo as any,
    {} as any,
    { getProductBOM: jest.fn().mockResolvedValue([]) } as any,
    undefined,
    { checkAndUpdatePfoStatus: jest.fn() } as any,
    undefined,
    returnItemRepo as any,
    systemService,
    undefined,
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

  return { store, purchasingService, inventoryService, purchaseReturnsService };
}

describe('PurchaseReturns rounding (Mục 3 — Phương án A)', () => {
  it('document example (DEBT_OFFSET & CASH_REFUND): 1 × 10.005 đ, VAT 10% (11.006 đ) closes PO debt to 0 and allows COMPLETED', async () => {
    const { store, purchasingService, inventoryService, purchaseReturnsService } =
      createHarness('POST_VAT');

    store.materials.push({ id: 10, code: 'NPL-DEMO-01', name: 'Vải Demo 01', quantity_in_stock: 0 });
    store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 0 });

    const po = await purchasingService.createPO({
      po_code: 'PO-DEMO-10005',
      supplier_id: 1,
      vat_rate: 10,
      items: [{ material_id: 10, quantity: 1, unit_price: 10005 }],
    });
    expect(Number(po.total_amount)).toBe(11006);
    store.poItems.push({ id: 101, po_id: po.id, material_id: 10, quantity: 1, unit_price: 10005, subtotal: 10005 });
    store.pos[0].status = POStatus.ORDERED;

    store.receipts.push({ id: 201, code: 'PNK-DEMO-1', po_id: po.id, status: GoodsReceiptStatus.DRAFT });
    store.receiptItems.push({ id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 1 });
    await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');

    expect(store.suppliers[0].debt).toBe(11006);
    store.pos[0].status = POStatus.DELIVERED;

    const ret = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-doc-1',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 1 }],
    });
    expect(Number(ret.total_goods_amount)).toBe(11006);

    await purchaseReturnsService.confirmStock(ret.id, {}, { username: 'kho.demo' });
    const summary = await purchaseReturnsService.getSettlementSummary(ret.id);
    expect(summary.total_goods_amount).toBe(11006);
    expect(summary.vat_amount).toBe(1001);

    const settled = await purchaseReturnsService.settleReturn(
      ret.id,
      { settlement_method: 'DEBT_OFFSET', request_key: 'settle-doc-1' },
      { username: 'kt.demo' },
    );
    expect(Number(settled.total_amount)).toBe(11006);
    expect(Number(settled.debt_reduced_amount)).toBe(11006);
    expect(store.suppliers[0].debt).toBe(0);
    await expect(purchasingService.getPoNetPayable(store.pos[0])).resolves.toBe(0);

    const closedPo = await purchasingService.closeShortPO(po.id, 'NCC không giao bù, đóng PO');
    expect(closedPo.status).toBe(POStatus.COMPLETED);
    expect(closedPo.remaining_amount).toBe(0);

    // Also verify transitionPO(COMPLETED) succeeds when PO is DELIVERED (not blocked by 0.50 đ)
    store.pos[0].status = POStatus.DELIVERED;
    const completedPo = await purchasingService.transitionPO(po.id, POStatus.COMPLETED);
    expect(completedPo.status).toBe(POStatus.COMPLETED);

    // Also verify CASH_REFUND when PO was already paid in full (11.006 đ)
    const h2 = createHarness('POST_VAT');
    h2.store.materials.push({ id: 10, code: 'NPL-DEMO-01', name: 'Vải Demo 01', quantity_in_stock: 1 });
    h2.store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 1 });
    h2.store.pos.push({
      id: 2,
      po_code: 'PO-DEMO-CASH',
      type: POType.MATERIAL,
      status: POStatus.DELIVERED,
      supplier_id: 1,
      vat_rate: 10,
      vat_basis: 'POST_VAT',
      total_amount: 11006,
      paid_amount: 11006,
    });
    h2.store.poItems.push({ id: 102, po_id: 2, material_id: 10, quantity: 1, unit_price: 10005 });
    h2.store.receipts.push({
      id: 202,
      code: 'PNK-DEMO-2',
      po_id: 2,
      status: GoodsReceiptStatus.COMPLETED,
      vat_basis: 'POST_VAT',
      payable_amount: 11006,
    });
    h2.store.receiptItems.push({
      id: 302,
      receipt_id: 202,
      po_item_id: 102,
      material_id: 10,
      quantity: 1,
      return_snapshot: { unit_price: 10005, vat_rate: 10, product_id: null },
    });
    const retCash = await h2.purchaseReturnsService.createDraft({
      client_request_id: 'pr-doc-cash',
      return_type: 'VENDOR_RETURN',
      po_id: 2,
      goods_receipt_id: 202,
      submit: true,
      items: [{ goods_receipt_item_id: 302, quantity: 1 }],
    });
    await h2.purchaseReturnsService.confirmStock(retCash.id, {}, { username: 'kho.demo' });
    const settledCash = await h2.purchaseReturnsService.settleReturn(
      retCash.id,
      { settlement_method: 'CASH_REFUND', request_key: 'settle-doc-cash' },
      { username: 'kt.demo' },
    );
    expect(Number(settledCash.refund_amount)).toBe(11006);
  });

  it('odd case: multi-round return + cancel after confirmStock + shipping_fee_refund closes PO to 0', async () => {
    const { store, purchasingService, inventoryService, purchaseReturnsService } =
      createHarness('POST_VAT');

    store.materials.push({ id: 10, code: 'NPL-DEMO-02', name: 'Vải Demo 02', quantity_in_stock: 0 });
    store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 0 });

    const po = await purchasingService.createPO({
      po_code: 'PO-DEMO-MULTI',
      supplier_id: 1,
      vat_rate: 10,
      items: [{ material_id: 10, quantity: 3, unit_price: 10005 }],
    });
    // 30.015 + Math.round(3.001,5)=3.002 = 33.017
    expect(Number(po.total_amount)).toBe(33017);
    store.poItems.push({ id: 101, po_id: po.id, material_id: 10, quantity: 3, unit_price: 10005, subtotal: 30015 });
    store.pos[0].status = POStatus.ORDERED;

    store.receipts.push({ id: 201, code: 'PNK-MULTI', po_id: po.id, status: GoodsReceiptStatus.DRAFT });
    store.receiptItems.push({ id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 3 });
    await inventoryService.confirmReceipt(201, { shipping_fee: 20000 }, 'KHO_NPL', 'kho.demo');
    expect(store.suppliers[0].debt).toBe(33017);
    store.pos[0].status = POStatus.DELIVERED;

    // Round 1 (partial 1 of 3) + shipping_fee_refund 20.000
    const r1 = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-multi-1',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 1 }],
    });
    expect(Number(r1.total_goods_amount)).toBe(11005.5);
    await purchaseReturnsService.confirmStock(r1.id, {}, { username: 'kho.demo' });
    const s1 = await purchaseReturnsService.settleReturn(
      r1.id,
      { settlement_method: 'DEBT_OFFSET', shipping_fee_refund: 20000, request_key: 'sk-pr-1' },
      { username: 'kt.demo' },
    );
    expect(Number(s1.total_goods_amount)).toBe(11005.5);
    expect(Number(s1.total_amount)).toBe(31005.5);
    expect(store.suppliers[0].debt).toBe(2011.5); // 33.017 - 31.005,50

    // Round 2: confirmStock then CANCEL — must restore stock and not disturb final round
    const rCancelled = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-multi-cancel',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 2 }],
    });
    await purchaseReturnsService.confirmStock(rCancelled.id, {}, { username: 'kho.demo' });
    await purchaseReturnsService.cancelReturn(rCancelled.id, { cancel_reason: 'Huỷ trả nhầm' }, { username: 'kho.demo' });

    // Round 3 (final 2 of 3): goods must take remaining 33.017 - 11.005,50 = 22.011,50 (ignoring shipping_fee_refund!)
    const r3 = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-multi-3',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 2 }],
    });
    expect(Number(r3.total_goods_amount)).toBe(22011.5);
    await purchaseReturnsService.confirmStock(r3.id, {}, { username: 'kho.demo' });
    const s3 = await purchaseReturnsService.settleReturn(
      r3.id,
      { settlement_method: 'DEBT_OFFSET', request_key: 'sk-pr-3' },
      { username: 'kt.demo' },
    );
    expect(Number(s3.total_goods_amount)).toBe(22011.5);
    expect(store.suppliers[0].debt).toBe(0);
    await expect(purchasingService.getPoNetPayable(store.pos[0])).resolves.toBe(0);

    const closedPo = await purchasingService.closeShortPO(po.id, 'Hoàn tất sau trả nhiều đợt');
    expect(closedPo.status).toBe(POStatus.COMPLETED);
    expect(closedPo.remaining_amount).toBe(0);
  });

  it('odd case with PRE_VAT fractional qty (1.5 × 10.005 = 15.007,5 -> 15.008 đ) closes PO debt to 0', async () => {
    const { store, purchasingService, inventoryService, purchaseReturnsService } =
      createHarness('PRE_VAT');

    store.materials.push({ id: 10, code: 'NPL-PRE-01', name: 'Vải PRE', quantity_in_stock: 0 });
    store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 0 });

    const po = await purchasingService.createPO({
      po_code: 'PO-PRE-ODD',
      supplier_id: 1,
      vat_rate: 10,
      items: [{ material_id: 10, quantity: 1.5, unit_price: 10005 }],
    });
    expect(Number(po.total_amount)).toBe(15008);
    store.poItems.push({ id: 101, po_id: po.id, material_id: 10, quantity: 1.5, unit_price: 10005 });
    store.pos[0].status = POStatus.ORDERED;

    store.receipts.push({ id: 201, code: 'PNK-PRE-1', po_id: po.id, status: GoodsReceiptStatus.DRAFT });
    store.receiptItems.push({ id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 1.5 });
    await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');
    expect(store.suppliers[0].debt).toBe(15008);

    const ret = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-pre-1',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 1.5 }],
    });
    expect(Number(ret.total_goods_amount)).toBe(15008);
    await purchaseReturnsService.confirmStock(ret.id, {}, { username: 'kho.demo' });
    await purchaseReturnsService.settleReturn(
      ret.id,
      { settlement_method: 'DEBT_OFFSET', request_key: 'sk-pre-1' },
      { username: 'kt.demo' },
    );
    expect(store.suppliers[0].debt).toBe(0);
    await expect(purchasingService.getPoNetPayable(store.pos[0])).resolves.toBe(0);
  });

  it('even-number case stays unchanged (10 × 100.000 đ, VAT 10% -> 440.000 + 660.000 = 1.100.000 đ)', async () => {
    const { store, purchasingService, inventoryService, purchaseReturnsService } =
      createHarness('POST_VAT');

    store.materials.push({ id: 10, code: 'NPL-EVEN', name: 'Vải Chẵn', quantity_in_stock: 0 });
    store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 0 });

    const po = await purchasingService.createPO({
      po_code: 'PO-EVEN',
      supplier_id: 1,
      vat_rate: 10,
      items: [{ material_id: 10, quantity: 10, unit_price: 100000 }],
    });
    store.poItems.push({ id: 101, po_id: po.id, material_id: 10, quantity: 10, unit_price: 100000 });
    store.pos[0].status = POStatus.ORDERED;

    store.receipts.push({ id: 201, code: 'PNK-EVEN', po_id: po.id, status: GoodsReceiptStatus.DRAFT });
    store.receiptItems.push({ id: 301, receipt_id: 201, po_item_id: 101, material_id: 10, quantity: 10 });
    await inventoryService.confirmReceipt(201, {}, 'KHO_NPL', 'kho.demo');

    const r1 = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-even-1',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 4 }],
    });
    expect(Number(r1.total_goods_amount)).toBe(440000);
    await purchaseReturnsService.confirmStock(r1.id, {}, { username: 'kho.demo' });
    await purchaseReturnsService.settleReturn(r1.id, { settlement_method: 'DEBT_OFFSET', request_key: 'sk-even-1' }, { username: 'kt.demo' });

    const r2 = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-even-2',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 201,
      submit: true,
      items: [{ goods_receipt_item_id: 301, quantity: 6 }],
    });
    expect(Number(r2.total_goods_amount)).toBe(660000);
    await purchaseReturnsService.confirmStock(r2.id, {}, { username: 'kho.demo' });
    await purchaseReturnsService.settleReturn(r2.id, { settlement_method: 'DEBT_OFFSET', request_key: 'sk-even-2' }, { username: 'kt.demo' });
    expect(store.suppliers[0].debt).toBe(0);
    await expect(purchasingService.getPoNetPayable(store.pos[0])).resolves.toBe(0);
  });

  it('return, replacement delivery, then return again: the last return keeps its full goods value', async () => {
    const { store, purchaseReturnsService } = createHarness('POST_VAT');
    store.materials.push({ id: 10, code: 'NPL-DEMO-09', name: 'Vải Demo 09', quantity_in_stock: 1 });
    store.stocks.push({ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 1 });
    store.suppliers[0].debt = 11006;
    store.pos.push({
      id: 9, po_code: 'PO-DEMO-BU', type: POType.MATERIAL, status: POStatus.DELIVERED, supplier_id: 1,
      vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 11006, paid_amount: 0,
    });
    store.poItems.push({ id: 109, po_id: 9, material_id: 10, quantity: 1, unit_price: 10005 });
    for (const id of [209, 210]) {
      store.receipts.push({
        id, code: `PNK-DEMO-${id}`, po_id: 9, status: GoodsReceiptStatus.COMPLETED, vat_basis: 'POST_VAT', payable_amount: 11006,
      });
      store.receiptItems.push({
        id: id + 100, receipt_id: id, po_item_id: 109, material_id: 10, quantity: 1,
        return_snapshot: { unit_price: 10005, vat_rate: 10, product_id: null },
      });
    }
    store.returns.push({
      id: 900, return_code: 'TR-DEMO-900', return_type: 'VENDOR_RETURN', status: 'COMPLETED', po_id: 9, supplier_id: 1,
      goods_receipt_id: 209, vat_basis: 'POST_VAT', total_goods_amount: 11006, total_amount: 11006, shipping_fee_refund: 0,
    });
    store.returnItems.push({
      id: 901, return_id: 900, po_item_id: 109, goods_receipt_item_id: 309, material_id: 10, quantity: 1,
      unit_price: 10005, subtotal: 10005, source_vat_rate: 10,
    });

    const ret = await purchaseReturnsService.createDraft({
      client_request_id: 'pr-bu-1', return_type: 'VENDOR_RETURN', po_id: 9, goods_receipt_id: 210, submit: true,
      items: [{ goods_receipt_item_id: 310, quantity: 1 }],
    });
    expect(Number(ret.total_goods_amount)).toBe(11005.5);
  });

  it('legacy completed PurchaseReturn keeps stored total_amount unchanged', async () => {
    const { store, purchasingService, purchaseReturnsService } = createHarness('POST_VAT');
    store.pos.push({
      id: 1,
      po_code: 'PO-LEGACY',
      type: POType.MATERIAL,
      status: POStatus.DELIVERED,
      supplier_id: 1,
      vat_rate: 10,
      vat_basis: 'POST_VAT',
      total_amount: 11006,
      paid_amount: 0,
    });
    store.poItems.push({ id: 101, po_id: 1, material_id: 10, quantity: 1, unit_price: 10005 });
    store.receipts.push({
      id: 201,
      code: 'PNK-LEG',
      po_id: 1,
      status: GoodsReceiptStatus.COMPLETED,
      vat_basis: 'POST_VAT',
      payable_amount: 11006,
    });
    store.receiptItems.push({
      id: 301,
      receipt_id: 201,
      po_item_id: 101,
      material_id: 10,
      quantity: 1,
      return_snapshot: { unit_price: 10005, vat_rate: 10 },
    });
    store.returns.push({
      id: 500,
      code: 'THNCC-LEGACY',
      return_type: 'VENDOR_RETURN',
      status: 'COMPLETED',
      po_id: 1,
      supplier_id: 1,
      vat_basis: null,
      total_goods_amount: 11005.5,
      shipping_fee_refund: 0,
      total_amount: 11005.5,
    });
    store.returnItems.push({
      id: 501,
      return_id: 500,
      child_po_id: 1,
      po_item_id: 101,
      goods_receipt_item_id: 301,
      material_id: 10,
      quantity: 1,
      unit_price: 10005,
      source_vat_rate: 10,
      subtotal: 10005,
    });

    const balance = await purchaseReturnsService.getPurchaseReversalBalance(1);
    expect(balance.returned_payable_amount).toBe(11005.5);
    await expect(purchasingService.getPoNetPayable(store.pos[0])).resolves.toBe(0.5);
    // Xem lại phiếu cũ vẫn đúng số đã chốt
    const summary = await purchaseReturnsService.getSettlementSummary(500);
    expect(summary.total_goods_amount).toBe(11005.5);
    expect(summary.vat_amount).toBe(1000.5);
  });

  it('a completed pooled return reads back the settled amount of each child PO', () => {
    const { purchaseReturnsService } = createHarness('POST_VAT');
    const breakdown = (total_amount: number) => (purchaseReturnsService as any).getSettledReturnBreakdownByPo({
      po_id: 1, vat_basis: 'POST_VAT', total_goods_amount: total_amount, total_amount, shipping_fee_refund: 0,
      items: [
        { child_po_id: 11, quantity: 1, unit_price: 10005, subtotal: 10005, source_vat_rate: 10 },
        { child_po_id: 12, quantity: 1, unit_price: 10000, subtotal: 10000, source_vat_rate: 10 },
      ],
    }).goodsByPo;
    expect([...breakdown(22006)]).toEqual([[11, 11006], [12, 11000]]);
    expect([...breakdown(22005.5)]).toEqual([[11, 11005.5], [12, 11000]]);
  });
});
