jest.mock('../inventory-lock.helper', () =>
  require('./mock-warehouse-locks').mockWarehouseLockQueries(),
);

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { BadRequestException } from '@nestjs/common';
import { aggregateBuilder } from '../../finance/__tests__/finance-aggregate.mock';
import { Material } from '../../materials/material.entity';
import { PfoStatus, ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { PfoQcRecord } from '../../planning/pfo-qc-record.entity';
import { Product } from '../../products/product.entity';
import { ProductionOrder } from '../../production/entities/production-order.entity';
import { ProductionService } from '../../production/production.service';
import { WorkOrder } from '../../production/work-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PURCHASE_VAT_BASIS_CONFIG_KEY } from '../../purchasing/purchase-vat-basis.util';
import { Supplier } from '../../suppliers/supplier.entity';
import { COST_FORMULA_VAT_MODE } from '../cost-formula/cost-formula-apply.helper';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsIssue } from '../entities/goods-issue.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { ProductionOrderReceiptAllocation } from '../entities/production-order-receipt-allocation.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { SupplierTransaction, SupplierTransactionType } from '../entities/supplier-transaction.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { InventoryService } from '../inventory.service';
import { StockHistory } from '../stock-history.entity';

function createGuardsHarness(options?: {
  bomsBySku?: Record<string, Array<{ material_id: number; quantity: number; waste_percent?: number }>>;
}) {
  let nextId = 2000;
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
    supplierTxs: [] as any[],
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
    orders: [] as any[],
    pfos: [] as any[],
    allocations: [] as any[],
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
        if (!obj.id) {
          obj.id = nextId++;
          obj.created_at = obj.created_at || new Date();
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
  const supplierTxRepo = makeRepo('SupplierTransaction', () => store.supplierTxs);
  const stockRepo = makeRepo('InventoryStock', () => store.stocks);
  const historyRepo = makeRepo('StockHistory', () => store.histories);
  const warehouseRepo = makeRepo('Warehouse', () => store.warehouses);
  const materialRepo = makeRepo('Material', () => store.materials);
  const productRepo = makeRepo('Product', () => store.products);
  const supplierRepo = makeRepo('Supplier', () => store.suppliers);
  const transRepo = makeRepo('Transaction', () => store.transactions);
  const prodRepo = makeRepo('ProductionOrder', () => store.orders);
  const pfoRepo = makeRepo('ProductionFulfillmentOrder', () => store.pfos);
  const allocRepo = makeRepo('ProductionOrderReceiptAllocation', () => store.allocations);
  const woRepo: any = { find: jest.fn(async () => []), save: jest.fn(async (w: any) => w) };
  const qcRepo: any = { findOne: jest.fn(async () => null), find: jest.fn(async () => []) };

  (transRepo as any).createQueryBuilder = aggregateBuilder(store.transactions);

  (receiptRepo as any).createQueryBuilder = jest.fn(() => {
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
        return store.receipts
          .filter((r) => [GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED].includes(r.status))
          .map((r) => ({
            ...r,
            items: store.receiptItems.filter((it) => it.receipt_id === r.id).map((it) => ({ ...it })),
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
              r.po_id == null &&
              r.pfo_id == null &&
              r.production_order_id == null &&
              r.items.some((it: any) => it.production_order_id == null) &&
              new RegExp(params.legacyOrderCodePattern, 'i').test(r.note || '');
            return hasOrderItemMatch || hasOrderHeaderMatch || hasPfoMatch || hasPoMatch || hasNoteMatch;
          });
      }),
    };
    return qb;
  });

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
    [SupplierTransaction, supplierTxRepo],
    [InventoryStock, stockRepo],
    [StockHistory, historyRepo],
    [Warehouse, warehouseRepo],
    [Material, materialRepo],
    [Product, productRepo],
    [Supplier, supplierRepo],
    [ProductionOrder, prodRepo],
    [ProductionFulfillmentOrder, pfoRepo],
    [ProductionOrderReceiptAllocation, allocRepo],
    [WorkOrder, woRepo],
    [PfoQcRecord, qcRepo],
    ['Transaction', transRepo],
    ['ProductionOrder', prodRepo],
    ['ProductionFulfillmentOrder', pfoRepo],
  ]);

  const manager: any = {
    getRepository: (entity: any) => {
      if (typeof entity === 'string') return repoMap.get(entity) ?? null;
      if (entity?.name && repoMap.has(entity.name)) return repoMap.get(entity.name);
      return repoMap.get(entity) ?? null;
    },
    transaction: jest.fn(async (work: any) => work(manager)),
  };
  (poRepo as any).manager = manager;
  (receiptRepo as any).manager = manager;
  (transRepo as any).manager = manager;
  (prodRepo as any).manager = manager;

  const systemService: any = {
    getValue: jest.fn(async (key: string) => {
      if (key === PURCHASE_VAT_BASIS_CONFIG_KEY) return 'POST_VAT';
      if (key === COST_FORMULA_VAT_MODE) return 'EXCLUDE';
      return null;
    }),
  };

  const productsService: any = {
    getProductBOM: jest.fn(async (sku: string) => options?.bomsBySku?.[sku] ?? []),
  };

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
    supplierTxRepo as any,
    productsService,
    undefined as any,
    { checkAndUpdatePfoStatus: jest.fn() } as any,
    undefined,
    returnItemRepo as any,
    systemService,
  );

  const productionService = new ProductionService(
    prodRepo as any,
    woRepo as any,
    pfoRepo as any,
    qcRepo as any,
    inventoryService,
    productsService,
  );

  return { store, manager, inventoryService, productionService };
}

describe('POOL-FIX-A: Chốt chặn nhập kho từ PO gộp', () => {
  it('1. PO gộp MATERIAL có sản phẩm mang BOM không trừ NPL tại kho NCC; chỉ dòng có PO con OUTSOURCING mới trừ NPL', async () => {
    const { store, inventoryService } = createGuardsHarness({
      bomsBySku: {
        'SP-MUA-BOM': [{ material_id: 50, quantity: 3 }],
        'SP-GC-BOM': [{ material_id: 51, quantity: 2 }],
      },
    });
    store.materials.push(
      { id: 50, code: 'NPL-50', name: 'NPL Mua', unit: 'm' },
      { id: 51, code: 'NPL-51', name: 'NPL Gia cong', unit: 'm' },
    );
    store.products.push(
      { id: 70, sku: 'SP-MUA-BOM', name: 'SP Mua Có BOM', quantity_in_stock: 0 },
      { id: 71, sku: 'SP-GC-BOM', name: 'SP Gia Công Có BOM', quantity_in_stock: 0 },
    );
    store.supplierStocks.push(
      { id: 1, supplier_id: 1, material_id: 50, quantity: 20 },
      { id: 2, supplier_id: 1, material_id: 51, quantity: 20 },
    );
    store.pos.push(
      {
        id: 1, po_code: 'PO-MAT-01', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.CONFIRMED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 200000, parent_po_id: 10,
      },
      {
        id: 2, po_code: 'PO-GC-02', supplier_id: 1, type: POType.OUTSOURCING,
        status: POStatus.CONFIRMED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 100000, parent_po_id: 10,
      },
      {
        id: 10, po_code: 'POOLED-MIX', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 300000,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, product_id: 70, quantity: 2, unit_price: 100000, subtotal: 200000 },
      { id: 102, po_id: 2, product_id: 71, quantity: 3, unit_price: 30000, subtotal: 90000 },
    );

    const draft = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [
        { po_item_id: 101, product_id: 70, quantity: 2 },
        { po_item_id: 102, product_id: 71, quantity: 3 },
      ],
    });
    await inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo');

    // PO con MATERIAL không được trừ NPL 50 tại kho NCC (vẫn 20)
    expect(store.supplierStocks.find((s) => s.material_id === 50).quantity).toBe(20);
    // PO con OUTSOURCING vẫn trừ NPL 51: 20 - (3 * 2) = 14
    expect(store.supplierStocks.find((s) => s.material_id === 51).quantity).toBe(14);
    expect(
      store.supplierTxs.filter(
        (tx) => tx.material_id === 50 && tx.type === SupplierTransactionType.CONSUME_NPL,
      ),
    ).toHaveLength(0);
  });

  it('2. Nháp lập trên PO gộp, sau đó một PO con bị huỷ -> xác nhận trả 400 tiếng Việt nêu mã PO con, không ghi tồn hay nợ', async () => {
    const { store, inventoryService } = createGuardsHarness();
    store.materials.push(
      { id: 10, code: 'NPL-01', name: 'NPL 1' },
      { id: 11, code: 'NPL-02', name: 'NPL 2' },
    );
    store.pos.push(
      {
        id: 1, po_code: 'PO-CON-ACTIVE', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.CONFIRMED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 50000, parent_po_id: 10,
      },
      {
        id: 2, po_code: 'PO-CON-HUY-99', supplier_id: 1, type: POType.MATERIAL,
        status: POStatus.CONFIRMED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 80000, parent_po_id: 10,
      },
      {
        id: 10, po_code: 'POOLED-02', supplier_id: 1, type: POType.POOLED,
        status: POStatus.ORDERED, vat_rate: 0, total_amount: 130000,
      },
    );
    store.poItems.push(
      { id: 101, po_id: 1, material_id: 10, quantity: 5, unit_price: 10000, subtotal: 50000 },
      { id: 102, po_id: 2, material_id: 11, quantity: 8, unit_price: 10000, subtotal: 80000 },
    );

    const draft = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [
        { po_item_id: 101, material_id: 10, quantity: 5 },
        { po_item_id: 102, material_id: 11, quantity: 8 },
      ],
    });

    // Huỷ PO con 2 sau khi đã lập nháp trên PO gộp
    store.pos.find((p) => p.id === 2).status = POStatus.CANCELLED;

    await expect(inventoryService.confirmReceipt(draft.id, {}, 'KHO_NPL', 'kho.demo')).rejects.toThrow(
      /PO-CON-HUY-99.*lập lại phiếu/i,
    );
    expect(store.stocks).toHaveLength(0);
    expect(store.histories).toHaveLength(0);
    expect(store.suppliers[0].debt).toBe(0);
    expect(store.receipts.find((r) => r.id === draft.id).status).toBe(GoodsReceiptStatus.DRAFT);
  });

  it('3. confirmReceipt với items có id dạng chuỗi: áp dụng đúng số lượng mới cho kiểm hạn mức, ghi tồn và tính nợ; id lạ/trùng/âm -> 400', async () => {
    const { store, inventoryService } = createGuardsHarness();
    store.materials.push({ id: 10, code: 'NPL-01', name: 'NPL 1' });

    // PO thường: nháp 10, xác nhận với id chuỗi '501' và quantity 6 -> chỉ nhập 6 và nợ 60000
    store.pos.push({
      id: 1, po_code: 'PO-SINGLE-03', supplier_id: 1, type: POType.MATERIAL,
      status: POStatus.ORDERED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 100000,
    });
    store.poItems.push({ id: 101, po_id: 1, material_id: 10, quantity: 10, unit_price: 10000, subtotal: 100000 });
    store.receipts.push({ id: 50, code: 'PNK-50', po_id: 1, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 });
    store.receiptItems.push({ id: 501, receipt_id: 50, po_item_id: 101, material_id: 10, quantity: 10 });

    // Id không khớp dòng nào -> 400
    await expect(
      inventoryService.confirmReceipt(50, { items: [{ id: '9999', quantity: 6 }] }, 'KHO_NPL', 'kho.demo'),
    ).rejects.toThrow(BadRequestException);

    // Id trùng (cả số và chuỗi) -> 400
    await expect(
      inventoryService.confirmReceipt(
        50,
        { items: [{ id: 501, quantity: 3 }, { id: '501', quantity: 6 }] },
        'KHO_NPL',
        'kho.demo',
      ),
    ).rejects.toThrow(BadRequestException);

    // Số lượng không hữu hạn / âm -> 400
    await expect(
      inventoryService.confirmReceipt(50, { items: [{ id: '501', quantity: -2 }] }, 'KHO_NPL', 'kho.demo'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      inventoryService.confirmReceipt(50, { items: [{ id: '501', quantity: Infinity }] }, 'KHO_NPL', 'kho.demo'),
    ).rejects.toThrow(BadRequestException);

    expect(store.stocks).toHaveLength(0);
    expect(store.suppliers[0].debt).toBe(0);

    // Xác nhận hợp lệ với id dạng chuỗi '501' và quantity 6
    const confirmed = await inventoryService.confirmReceipt(
      50,
      { items: [{ id: '501', quantity: 6 }] },
      'KHO_NPL',
      'kho.demo',
    );
    expect(confirmed.receipt.payable_amount).toBe(60000);
    expect(store.receiptItems.find((i) => i.id === 501).quantity).toBe(6);
    expect(store.stocks.find((s) => s.item_id === 10).quantity).toBe(6);
    expect(store.suppliers[0].debt).toBe(60000);
  });

  it('4. Hai PFO cùng SKU có PO con chung PO gộp: phiếu nhập của PFO B không chặn và không phân bổ cho PFO A', async () => {
    const { store, manager, inventoryService, productionService } = createGuardsHarness();
    store.products.push({ id: 100, sku: 'TP-CHUNG', name: 'TP Chung SKU', quantity_in_stock: 0 });
    store.pfos.push(
      { id: 10, code: 'PFO-A', status: PfoStatus.IN_PRODUCTION },
      { id: 20, code: 'PFO-B', status: PfoStatus.IN_PRODUCTION },
    );
    store.orders.push(
      { id: 1, code: 'LSX-A', product_id: 100, pfo_id: 10, quantity: 10, status: 'IN_PROGRESS' },
      { id: 2, code: 'LSX-B', product_id: 100, pfo_id: 20, quantity: 10, status: 'IN_PROGRESS' },
    );
    store.pos.push(
      {
        id: 101, po_code: 'PO-CON-A', supplier_id: 1, type: POType.OUTSOURCING,
        pfo_id: 10, parent_po_id: 100, status: POStatus.ORDERED,
      },
      {
        id: 102, po_code: 'PO-CON-B', supplier_id: 1, type: POType.OUTSOURCING,
        pfo_id: 20, parent_po_id: 100, status: POStatus.ORDERED,
      },
      {
        id: 100, po_code: 'POOLED-AB', supplier_id: 1, type: POType.POOLED,
        pfo_id: null, status: POStatus.ORDERED,
      },
    );
    store.poItems.push(
      { id: 1001, po_id: 101, pfo_id: 10, product_id: 100, quantity: 10, unit_price: 50000 },
      { id: 1002, po_id: 102, pfo_id: 20, product_id: 100, quantity: 10, unit_price: 50000 },
    );

    // Phiếu nháp trên PO gộp chỉ nhập dòng po_item_id=1002 (thuộc PFO B)
    store.receipts.push({
      id: 300, code: 'PNK-DRAFT-B', po_id: 100, pfo_id: null, production_order_id: null,
      status: GoodsReceiptStatus.DRAFT,
    });
    store.receiptItems.push({
      id: 3001, receipt_id: 300, po_item_id: 1002, product_id: 100, production_order_id: null,
      quantity: 5, allocated_quantity: 0,
    });

    const lookupDraftA = await inventoryService.findReceiptsAndImportsForProductionOrder(
      { productionOrderId: 1, productionOrderCode: 'LSX-A', productId: 100, pfoId: 10 },
      manager,
    );
    expect(lookupDraftA.draftReceipts).toHaveLength(0);
    const previewA = await productionService.getCompletionPreview(1);
    expect(previewA.draft_goods_receipts).toHaveLength(0);
    expect(previewA.can_complete).toBe(true);

    // Chuyển phiếu B sang COMPLETED: vẫn không thuộc PFO A và không được phép claim cho LSX-A
    store.receipts[0].status = GoodsReceiptStatus.COMPLETED;
    const lookupCompletedA = await inventoryService.findReceiptsAndImportsForProductionOrder(
      { productionOrderId: 1, productionOrderCode: 'LSX-A', productId: 100, pfoId: 10 },
      manager,
    );
    expect(lookupCompletedA.completedReceipts).toHaveLength(0);

    await expect(
      inventoryService.claimReceiptForProductionOrder(
        {
          receiptId: 300,
          productionOrderId: 1,
          productionOrderCode: 'LSX-A',
          productId: 100,
          pfoId: 10,
          orderQuantity: 10,
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);

    // Phiếu chung có 1 dòng của PFO A (4) và 1 dòng của PFO B (5): LSX-A chỉ thấy và nhận tối đa 4
    store.receipts.push({
      id: 301, code: 'PNK-MIX-AB', po_id: 100, pfo_id: null, production_order_id: null,
      status: GoodsReceiptStatus.COMPLETED,
    });
    store.receiptItems.push(
      { id: 3011, receipt_id: 301, po_item_id: 1001, product_id: 100, production_order_id: null, quantity: 4, allocated_quantity: 0 },
      { id: 3012, receipt_id: 301, po_item_id: 1002, product_id: 100, production_order_id: null, quantity: 5, allocated_quantity: 0 },
    );

    const lookupMixedA = await inventoryService.findReceiptsAndImportsForProductionOrder(
      { productionOrderId: 1, productionOrderCode: 'LSX-A', productId: 100, pfoId: 10 },
      manager,
    );
    expect(lookupMixedA.completedReceipts).toEqual([
      expect.objectContaining({ id: 301, product_quantity: 4 }),
    ]);

    const completedA = await productionService.finishProduction(1, { reconcile_only: true });
    expect(completedA.actual_received_quantity).toBe(4);
    expect(store.allocations).toEqual([
      expect.objectContaining({ production_order_id: 1, goods_receipt_item_id: 3011, allocated_quantity: 4 }),
    ]);
    // Dòng của PFO B (3012) vẫn còn nguyên cho LSX-B
    expect(store.receiptItems.find((i) => i.id === 3012).allocated_quantity).toBe(0);
  });

  it('4b. Phiếu PO gộp cũ chưa gắn dòng PO con vẫn đối chiếu được cho lệnh sản xuất', async () => {
    const { store, manager, inventoryService } = createGuardsHarness();
    store.products.push({ id: 100, sku: 'TP-CU', name: 'TP Cũ', quantity_in_stock: 0 });
    store.pfos.push({ id: 10, code: 'PFO-A', status: PfoStatus.IN_PRODUCTION });
    store.orders.push({ id: 1, code: 'LSX-A', product_id: 100, pfo_id: 10, quantity: 10, status: 'IN_PROGRESS' });
    store.pos.push(
      { id: 101, po_code: 'PO-CON-A', supplier_id: 1, type: POType.OUTSOURCING, pfo_id: 10, parent_po_id: 100, status: POStatus.ORDERED },
      { id: 100, po_code: 'POOLED-A', supplier_id: 1, type: POType.POOLED, pfo_id: null, status: POStatus.ORDERED },
    );
    store.poItems.push({ id: 1001, po_id: 101, pfo_id: 10, product_id: 100, quantity: 10, unit_price: 50000 });
    store.receipts.push({
      id: 300, code: 'PNK-CU', po_id: 100, pfo_id: null, production_order_id: null, status: GoodsReceiptStatus.COMPLETED,
    });
    store.receiptItems.push({
      id: 3001, receipt_id: 300, po_item_id: null, product_id: 100, production_order_id: null, quantity: 5, allocated_quantity: 0,
    });
    const target = { productionOrderId: 1, productionOrderCode: 'LSX-A', productId: 100, pfoId: 10 };
    const found = await inventoryService.findReceiptsAndImportsForProductionOrder(target, manager);
    expect(found.completedReceipts).toEqual([expect.objectContaining({ id: 300, product_quantity: 5 })]);
    await inventoryService.claimReceiptForProductionOrder({ ...target, receiptId: 300, orderQuantity: 10 }, manager);
    expect(store.receiptItems[0].allocated_quantity).toBe(5);
  });

  it('5. PO con gia công có semi_finished_products: nhập dòng đặt qua PO gộp chưa đánh dấu DELIVERED trước khi BTP về, và chặn nhập nhầm dòng đặt khi không chỉ định po_item_id', async () => {
    const { store, inventoryService } = createGuardsHarness();
    store.products.push(
      { id: 71, sku: 'BTP-71', name: 'BTP Đầu Ra', quantity_in_stock: 0 },
      { id: 80, sku: 'DV-GC-80', name: 'Dịch Vụ Gia Công', quantity_in_stock: 0 },
    );
    store.pos.push(
      {
        id: 2, po_code: 'PO-GC-BTP-02', supplier_id: 1, type: POType.OUTSOURCING,
        status: POStatus.CONFIRMED, vat_rate: 0, vat_basis: 'POST_VAT', total_amount: 80000, parent_po_id: 10,
        semi_finished_products: [{ product_id: 71, output_quantity: 5 }],
      },
      {
        id: 10, po_code: 'POOLED-GC-05', supplier_id: 1, type: POType.POOLED,
        status: POStatus.CONFIRMED, vat_rate: 0, total_amount: 80000,
      },
    );
    store.poItems.push(
      { id: 201, po_id: 2, product_id: 71, quantity: 5, unit_price: 0, subtotal: 0 },
      { id: 202, po_id: 2, product_id: 80, quantity: 4, unit_price: 20000, subtotal: 80000 },
    );

    // Chặn nhập nhầm vào dòng đặt po_item 201 khi gửi { product_id: 71 } (không po_item_id) trên PO gộp
    await expect(
      inventoryService.createPurchaseReceiptDraft(10, {
        items: [{ product_id: 71, quantity: 5 }],
      }),
    ).rejects.toThrow('PO gộp gia công có thành phẩm cấu hình riêng: hãy nhập kho theo từng PO con');

    // Nhập dòng đặt po_item 202 qua PO gộp khi BTP 71 chưa về -> PO con 2 KHÔNG được đánh dấu DELIVERED
    const lineDraft = await inventoryService.createPurchaseReceiptDraft(10, {
      items: [{ po_item_id: 202, product_id: 80, quantity: 4 }],
    });
    await inventoryService.confirmReceipt(lineDraft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.pos.find((p) => p.id === 2).status).not.toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).not.toBe(POStatus.DELIVERED);

    // Sau đó nhập đầu ra BTP 71 trực tiếp trên PO con 2 vẫn hợp lệ và mới chuyển trạng thái DELIVERED
    const btpDraft = await inventoryService.createPurchaseReceiptDraft(2, {
      items: [{ product_id: 71, quantity: 5 }],
    });
    await inventoryService.confirmReceipt(btpDraft.id, {}, 'KHO_NPL', 'kho.demo');
    expect(store.pos.find((p) => p.id === 2).status).toBe(POStatus.DELIVERED);
    expect(store.pos.find((p) => p.id === 10).status).toBe(POStatus.DELIVERED);
  });
});
