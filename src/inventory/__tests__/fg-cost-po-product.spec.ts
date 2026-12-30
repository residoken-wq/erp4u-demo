jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { PurchaseOrder, POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { COST_FORMULA_TEMPLATES } from '../cost-formula/cost-formula.catalog';

const WAC_AST = COST_FORMULA_TEMPLATES.find((t) => t.code === 'WAC_EXCL_VAT')!.ast;

interface Opts {
  poType?: POType;
  childType?: POType; // loại PO con khi poType = POOLED
  vatRate?: number;
  vatMode?: 'INCLUDE' | 'EXCLUDE';
  stock?: number;
  cost?: number | null;
  withFormula?: boolean;
  lines?: number[]; // đơn giá từng dòng (cùng sản phẩm 30)
}

describe('InventoryService.confirmReceipt - giá vốn thành phẩm mua bằng PO thường (FG-COST)', () => {
  function createHarness(o: Opts = {}) {
    const products: any[] = [{ id: 30, sku: 'SP-DEMO-01', name: 'SP Demo 01', cost_price: o.cost === undefined ? 100 : o.cost }];
    const warehouses = [
      { code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] },
      { code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT'] },
    ];
    const materials: any[] = [];
    const stocks: any[] = [
      { id: 1, item_type: 'PRODUCT', item_id: 30, warehouse_code: 'KHO_TP', quantity: o.stock ?? 10 },
    ];
    const histories: any[] = [];
    const suppliers = [{ id: 1, name: 'NCC Demo 01', debt: 0 }];
    const prices = o.lines ?? [200];
    const pos: any[] = [
      { id: 50, code: 'PO-DEMO-01', type: o.poType ?? POType.MATERIAL, status: POStatus.CONFIRMED, supplier_id: 1, vat_rate: o.vatRate ?? 0, total_amount: 0 },
    ];
    const poItems = prices.map((price, i) => ({ id: 500 + i, po_id: 50, product_id: 30, quantity: 10, unit_price: price }));
    const receipts: any[] = [
      {
        id: 90, code: 'PN-DEMO-01', po_id: 50, status: GoodsReceiptStatus.DRAFT, actual_receive_date: null, shipping_fee: 0,
        purchase_order: { ...pos[0], items: poItems },
        items: poItems.map((pi, i) => ({ id: 900 + i, po_item_id: pi.id, product_id: 30, quantity: 10 })),
      },
    ];

    const warehouseRepo: any = {
      findOne: jest.fn(async ({ where }: any) => warehouses.find((w) => w.code === where?.code) ?? null),
    };
    const materialRepo: any = {
      findOne: jest.fn(async ({ where }: any) => materials.find((m) => m.id === where?.id) ?? null),
      find: jest.fn(async () => materials),
      update: jest.fn(async (id: number, patch: any) => {
        const m = materials.find((x) => x.id === id);
        if (m) Object.assign(m, patch);
        return { affected: 1 };
      }),
    };
    const stockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        stocks.find(
          (s) =>
            s.item_type === where.item_type &&
            s.item_id === where.item_id &&
            s.warehouse_code === where.warehouse_code,
        ) ?? null,
      ),
      find: jest.fn(async ({ where }: any) =>
        stocks.filter((s) => s.item_type === where.item_type && s.item_id === where.item_id),
      ),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (rec: any) => {
        const existing = stocks.find(
          (s) =>
            s.item_type === rec.item_type &&
            s.item_id === rec.item_id &&
            s.warehouse_code === rec.warehouse_code,
        );
        if (existing) {
          Object.assign(existing, rec);
          return existing;
        }
        const created = { id: stocks.length + 10, ...rec };
        stocks.push(created);
        return created;
      }),
    };
    const historyRepo: any = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        const saved = { id: histories.length + 1, ...data };
        histories.push(saved);
        return saved;
      }),
    };
    const supplierRepo: any = {
      findOne: jest.fn(async ({ where }: any) => suppliers.find((s) => s.id === where.id) ?? null),
      save: jest.fn(async (s: any) => s),
    };
    const poRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const po = pos.find((p) => p.id === where?.id);
        if (!po) return null;
        return { ...po, items: poItems };
      }),
      find: jest.fn(async () => []),
      save: jest.fn(async (po: any) => po),
    };
    const poItemRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const row = poItems.find((i) => i.id === where?.id);
        return row ? { ...row, purchase_order: { type: o.childType ?? o.poType } } : null;
      }),
    };
    const receiptRepo: any = {
      findOne: jest.fn(async ({ where }: any) => receipts.find((r) => r.id === where?.id) ?? null),
      find: jest.fn(async () => receipts),
      save: jest.fn(async (r: any) => {
        const idx = receipts.findIndex((x) => x.id === r.id);
        if (idx >= 0) receipts[idx] = { ...receipts[idx], ...r };
        return r;
      }),
    };
    const receiptItemRepo: any = {
      save: jest.fn(async (it: any) => it),
    };
    const returnItemRepo: any = {
      find: jest.fn(async () => []),
    };
    const productRepo: any = {
      findOne: jest.fn(async ({ where }: any) => products.find((p) => p.id === where?.id) ?? null),
      find: jest.fn(async () => products),
      update: jest.fn(async (id: number, patch: any) => {
        const p = products.find((x) => x.id === id);
        if (p) Object.assign(p, patch);
        return { affected: 1 };
      }),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Warehouse) return warehouseRepo;
        if (entity === Product) return productRepo;
        if (entity === Material) return materialRepo;
        if (entity === InventoryStock) return stockRepo;
        if (entity === StockHistory) return historyRepo;
        if (entity === Supplier) return supplierRepo;
        if (entity === PurchaseOrder) return poRepo;
        if (entity === PurchaseOrderItem) return poItemRepo;
        if (entity === GoodsReceipt) return receiptRepo;
        if (entity === GoodsReceiptItem) return receiptItemRepo;
        if (entity === PurchaseReturnItem) return returnItemRepo;
        throw new Error(`Unexpected entity ${entity?.name}`);
      }),
    };
    receiptRepo.manager = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };

    const resolveEffectiveVersion = jest.fn(async (scope: string) =>
      o.withFormula === false || scope !== 'MATERIAL_PURCHASE'
        ? null
        : { id: 7, ast_json: WAC_AST, rounding_mode: 'NONE' },
    );
    const costFormulasService: any = {
      resolveCategoryIdForItem: jest.fn(async () => null),
      resolveEffectiveVersion,
    };
    const systemService: any = { getValue: jest.fn(async () => o.vatMode ?? 'EXCLUDE') };

    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo, materialRepo, productRepo, historyRepo, supplierRepo, poRepo, poItemRepo,
      receiptRepo, receiptItemRepo, purchaseReturnItemRepo: returnItemRepo,
      costFormulasService, systemService,
      productsService: { getProductBOM: jest.fn(async () => []), calculateCostPrice: jest.fn(async () => ({ breakdowns: {} })) },
      financeService: { assertPeriodOpenForDate: jest.fn() },
    });
    return { service, products, stocks, histories, resolveEffectiveVersion };
  }

  const run = (service: InventoryService) => service.confirmReceipt(90, {}, 'KHO_NPL', 'tester');

  it('tồn 10 giá 100, nhập 10 giá 200 -> 150 và ghi lịch sử giá vốn', async () => {
    const h = createHarness();
    await run(h.service);
    expect(h.products[0].cost_price).toBe(150);
    expect(h.stocks[0].quantity).toBe(20);
    expect(JSON.stringify(h.histories)).toContain('150');
  });

  it('VAT INCLUDE 10%: (10x100 + 10x220) / 20 = 160', async () => {
    const h = createHarness({ vatRate: 10, vatMode: 'INCLUDE' });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(160);
  });

  it('VAT EXCLUDE: bỏ qua VAT -> 150', async () => {
    const h = createHarness({ vatRate: 10, vatMode: 'EXCLUDE' });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(150);
  });

  it('không có công thức bật: giữ nguyên giá vốn, vẫn cộng tồn', async () => {
    const h = createHarness({ withFormula: false });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(100);
    expect(h.stocks[0].quantity).toBe(20);
  });

  it('tồn 0: giá vốn = giá nhập', async () => {
    const h = createHarness({ stock: 0 });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(200);
  });

  it('giá vốn null được coi như 0 khi tồn > 0 (không lỗi)', async () => {
    const h = createHarness({ cost: null });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(100);
  });

  it('hai dòng cùng sản phẩm tính tuần tự: 150 rồi (20x150 + 10x300)/30 = 200', async () => {
    const h = createHarness({ lines: [200, 300] });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(200);
    expect(h.stocks[0].quantity).toBe(30);
  });

  it('PO gia công: không dùng công thức MATERIAL_PURCHASE, giá vốn không đổi', async () => {
    const h = createHarness({ poType: POType.OUTSOURCING });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(100);
    expect(h.resolveEffectiveVersion.mock.calls.map((c: any[]) => c[0])).not.toContain('MATERIAL_PURCHASE');
  });

  it.each([
    [POType.MATERIAL, 150],
    [POType.OUTSOURCING, 100],
  ])('PO gộp từ PO con %s: giá vốn %i', async (childType, expected) => {
    const h = createHarness({ poType: POType.POOLED, childType });
    await run(h.service);
    expect(h.products[0].cost_price).toBe(expected);
  });
});
