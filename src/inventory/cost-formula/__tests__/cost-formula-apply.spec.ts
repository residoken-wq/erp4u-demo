jest.mock('../../inventory-lock.helper', () => require('../../__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import { receiptCharges } from '../../production-cost';
import { BadRequestException } from '@nestjs/common';
import { GoodsReceipt, GoodsReceiptStatus } from '../../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../../entities/goods-receipt-item.entity';
import { Warehouse } from '../../entities/warehouse.entity';
import { InventoryStock } from '../../inventory-stock.entity';
import { InventoryService } from '../../inventory.service';
import { StockHistory } from '../../stock-history.entity';
import { PurchaseOrder, POStatus, POType } from '../../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../../purchasing/entities/purchase-order-item.entity';
import { Material } from '../../../materials/material.entity';
import { Product } from '../../../products/product.entity';
import { Supplier } from '../../../suppliers/supplier.entity';
import { SupplierMaterial } from '../../../suppliers/supplier-material.entity';
import { SuppliersService } from '../../../suppliers/suppliers.service';
import { ProductionService } from '../../../production/production.service';
import { ProductionOrder } from '../../../production/entities/production-order.entity';
import { WorkOrder } from '../../../production/work-order.entity';
import { ProductionFulfillmentOrder } from '../../../planning/pfo.entity';
import { PfoQcRecord } from '../../../planning/pfo-qc-record.entity';
import { CostFormulasService } from '../cost-formulas.service';
import { getTemplateByCode, LEGACY_WAC_TEMPLATES } from '../cost-formula.catalog';
import { CostFormulaAstNode, CostFormulaScope } from '../cost-formula.types';
import { CostFormulaVersion } from '../entities/cost-formula-version.entity';
import { allocateShippingFee, COST_FORMULA_VAT_MODE, CostFormulaVatMode } from '../cost-formula-apply.helper';

describe('COSTFORMULA-3: Apply cost formulas on receipt, production, and supplier price', () => {
  const wacExclVat = getTemplateByCode('WAC_EXCL_VAT')!;
  const standardBom = getTemplateByCode('STANDARD_BOM_COST')!;

  function makeVersion(
    overrides: Partial<CostFormulaVersion> & { scope?: CostFormulaScope; code?: string },
  ): CostFormulaVersion {
    return {
      id: overrides.id ?? 101,
      formula_id: overrides.formula_id ?? 11,
      version_no: overrides.version_no ?? 1,
      ast_json: overrides.ast_json ?? wacExclVat.ast,
      expression_text: overrides.expression_text ?? 'round(...)',
      rounding_mode: overrides.rounding_mode ?? 'ROUND_VND',
      zero_div_policy: overrides.zero_div_policy ?? 'FALLBACK_CURRENT',
      effective_from: overrides.effective_from ?? new Date('2026-12-01T00:00:00Z'),
      status: overrides.status ?? 'ACTIVE',
      created_by: 'admin',
      created_at: new Date('2026-12-01T00:00:00Z'),
      formula: {
        id: overrides.formula_id ?? 11,
        code: overrides.code ?? 'TEST_FORMULA',
        name: 'Công thức kiểm thử',
        target_scope: overrides.scope ?? 'MATERIAL_PURCHASE',
        category_id: null,
        current_version_id: overrides.id ?? 101,
        is_active: true,
      } as any,
    } as CostFormulaVersion;
  }

  function createInventoryHarness(options?: {
    materials?: any[];
    products?: any[];
    stocks?: any[];
    pos?: any[];
    poItems?: any[];
    receipts?: any[];
    suppliers?: any[];
    supplierMaterials?: any[];
    activeVersions?: Partial<Record<CostFormulaScope, CostFormulaVersion | null>>;
    vatMode?: CostFormulaVatMode;
    costBreakdownsBySku?: Record<string, { boms: number; routings: number; logistics: number; btp: number }>;
  }) {
    const materials = (options?.materials ?? []).map((m) => ({ ...m }));
    const products = (options?.products ?? []).map((p) => ({ ...p }));
    const stocks = (options?.stocks ?? []).map((s, idx) => ({ id: s.id ?? idx + 1, ...s }));
    const histories: any[] = [];
    const pos = (options?.pos ?? []).map((p) => ({ ...p }));
    const poItems = (options?.poItems ?? []).map((i) => ({ ...i }));
    const receipts = (options?.receipts ?? []).map((r) => ({ ...r }));
    const suppliers = (options?.suppliers ?? [{ id: 1, name: 'NCC Demo 01', debt: 0 }]).map((s) => ({ ...s }));
    const supplierMaterials = (options?.supplierMaterials ?? []).map((sm) => ({ ...sm }));
    const warehouses = [
      { code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL', 'PRODUCT'] },
      { code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_LOI', name: 'Kho Lỗi', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_MAU', name: 'Kho Mẫu', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
    ];

    const warehouseRepo: any = {
      findOne: jest.fn(async ({ where }: any) => warehouses.find((w) => w.code === where?.code) ?? null),
    };
    const materialRepo: any = {
      findOne: jest.fn(async ({ where }: any) => materials.find((m) => m.id === where?.id) ?? null),
      find: jest.fn(async () => materials),
      update: jest.fn(async (id: number, patch: any) => {
        const target = materials.find((m) => m.id === id);
        if (target) Object.assign(target, patch);
      }),
    };
    const productRepo: any = {
      findOne: jest.fn(async ({ where }: any) => products.find((p) => p.id === where?.id) ?? null),
      find: jest.fn(async () => products),
      update: jest.fn(async (id: number, patch: any) => {
        const target = products.find((p) => p.id === id);
        if (target) Object.assign(target, patch);
      }),
    };
    const stockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        stocks.find(
          (s) =>
            s.item_type === where?.item_type &&
            s.item_id === where?.item_id &&
            s.warehouse_code === where?.warehouse_code,
        ) ?? null,
      ),
      find: jest.fn(async ({ where }: any = {}) =>
        stocks.filter((s) => (!where?.item_type || s.item_type === where.item_type) && (!where?.item_id || s.item_id === where.item_id)),
      ),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (s: any) => {
        const existing = stocks.find(
          (x) =>
            x.item_type === s.item_type &&
            x.item_id === s.item_id &&
            x.warehouse_code === s.warehouse_code,
        );
        if (existing) {
          Object.assign(existing, s);
          return existing;
        }
        const created = { id: stocks.length + 1, ...s };
        stocks.push(created);
        return created;
      }),
    };
    const historyRepo: any = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        if (data.id) {
          const existing = histories.find((h) => h.id === data.id);
          if (existing) {
            Object.assign(existing, data);
            return existing;
          }
        }
        const saved = { id: histories.length + 1, ...data };
        histories.push(saved);
        return saved;
      }),
    };
    const supplierRepo: any = {
      findOne: jest.fn(async ({ where }: any) => suppliers.find((s) => s.id === where?.id) ?? null),
      save: jest.fn(async (s: any) => s),
    };
    const supplierMaterialRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        supplierMaterials.find(
          (sm) => sm.material_id === where?.material_id && sm.is_preferred === where?.is_preferred,
        ) ?? null,
      ),
    };
    const poRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const po = pos.find((p) => p.id === where?.id);
        if (!po) return null;
        return { ...po, items: poItems.filter((i) => i.po_id === po.id) };
      }),
      save: jest.fn(async (po: any) => {
        const idx = pos.findIndex((p) => p.id === po.id);
        if (idx >= 0) pos[idx] = { ...pos[idx], ...po };
        return po;
      }),
    };
    const poItemRepo: any = {
      findOne: jest.fn(async ({ where }: any) => poItems.find((i) => i.id === where?.id) ?? null),
    };
    const receiptRepo: any = {
      findOne: jest.fn(async ({ where }: any) => receipts.find((r) => r.id === where?.id) ?? null),
      find: jest.fn(async ({ where }: any = {}) =>
        receipts.filter((r) => (!where?.po_id || r.po_id === where.po_id) && (!where?.status || r.status === where.status)),
      ),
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

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Warehouse) return warehouseRepo;
        if (entity === Product) return productRepo;
        if (entity === Material) return materialRepo;
        if (entity === InventoryStock) return stockRepo;
        if (entity === StockHistory) return historyRepo;
        if (entity === Supplier) return supplierRepo;
        if (entity === SupplierMaterial) return supplierMaterialRepo;
        if (entity === PurchaseOrder) return poRepo;
        if (entity === PurchaseOrderItem) return poItemRepo;
        if (entity === GoodsReceipt) return receiptRepo;
        if (entity === GoodsReceiptItem) return receiptItemRepo;
        if (entity === PurchaseReturnItemMock) return returnItemRepo;
        return returnItemRepo;
      }),
    };

    stockRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };
    receiptRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };

    const productsService: any = {
      getProductBOM: jest.fn(async () => []),
      calculateCostPrice: jest.fn(async (sku: string) => {
        const b = options?.costBreakdownsBySku?.[sku] ?? { boms: 0, routings: 0, logistics: 0, btp: 0 };
        return { sku, breakdowns: b };
      }),
    };

    const costFormulasService: any = {
      resolveCategoryIdForItem: jest.fn(async (item: any) => item?.category_id ?? null),
      resolveEffectiveVersion: jest.fn(async (scope: CostFormulaScope) => {
        return options?.activeVersions?.[scope] ?? null;
      }),
    };

    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
      productRepo,
      materialRepo,
      historyRepo,
      supplierRepo,
      poRepo,
      poItemRepo,
      receiptRepo,
      receiptItemRepo,
      purchaseReturnItemRepo: returnItemRepo,
      productsService,
      costFormulasService,
      systemService: {
        getValue: jest.fn(async (key: string) => key === COST_FORMULA_VAT_MODE ? options?.vatMode ?? null : null),
      },
    });

    return { service, materials, products, stocks, histories, receipts, pos, manager };
  }

  // Sentinel placeholder to keep getRepository fallback tidy
  const PurchaseReturnItemMock = Symbol('PurchaseReturnItemMock');

  it('keeps Material.cost_price and StockHistory cost columns unchanged when no ACTIVE formula exists', async () => {
    const po = { id: 1, po_code: 'PO-1', type: POType.MATERIAL, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 10 };
    const poItem = { id: 11, po_id: 1, material_id: 10, quantity: 100, unit_price: 50000 };
    const receipt = {
      id: 21,
      code: 'PNK-NO-FORMULA',
      po_id: 1,
      status: GoodsReceiptStatus.DRAFT,
      shipping_fee: 200000,
      purchase_order: po,
      items: [{ id: 31, receipt_id: 21, material_id: 10, po_item_id: 11, quantity: 100 }],
    };

    const h = createInventoryHarness({
      materials: [{ id: 10, code: 'NPL-01', name: 'Vải Demo', cost_price: 45000, conversion_factor: 1 }],
      stocks: [{ item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 50 }],
      pos: [po],
      poItems: [poItem],
      receipts: [receipt],
      activeVersions: { MATERIAL_PURCHASE: null },
    });

    await h.service.confirmReceipt(21, {}, 'KHO_NPL', 'kho.demo');

    expect(h.materials[0].cost_price).toBe(45000);
    expect(h.histories).toHaveLength(1);
    expect(h.histories[0].unit_cost).toBeUndefined();
    expect(h.histories[0].cost_before).toBeUndefined();
    expect(h.histories[0].cost_after).toBeUndefined();
    expect(h.histories[0].formula_version_id).toBeUndefined();
    expect(h.histories[0].cost_inputs_snapshot).toBeUndefined();
  });

  it('computes WAC across 2 consecutive receipts accurately and excludes KHO_LOI and KHO_MAU from stock_before', async () => {
    const wacVersion = makeVersion({
      id: 201,
      version_no: 2,
      code: 'WAC_NPL',
      scope: 'MATERIAL_PURCHASE',
      ast_json: wacExclVat.ast,
    });
    const po = { id: 2, po_code: 'PO-2', type: POType.MATERIAL, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 10 };
    const poItems = [
      { id: 12, po_id: 2, material_id: 10, quantity: 100, unit_price: 50000 },
      { id: 13, po_id: 2, material_id: 10, quantity: 50, unit_price: 60000 },
    ];
    const receipts = [
      {
        id: 22,
        code: 'PNK-WAC-1',
        po_id: 2,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 200000,
        purchase_order: po,
        items: [{ id: 32, receipt_id: 22, material_id: 10, po_item_id: 12, quantity: 100 }],
      },
      {
        id: 23,
        code: 'PNK-WAC-2',
        po_id: 2,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        purchase_order: po,
        items: [{ id: 33, receipt_id: 23, material_id: 10, po_item_id: 13, quantity: 50 }],
      },
    ];

    const h = createInventoryHarness({
      materials: [{ id: 10, code: 'NPL-WAC', name: 'Vải WAC', cost_price: 45000, conversion_factor: 1 }],
      stocks: [
        { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 50 },
        { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_LOI', quantity: 99 },
        { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 88 },
      ],
      pos: [po],
      poItems,
      receipts,
      activeVersions: { MATERIAL_PURCHASE: wacVersion },
    });

    // Receipt 1: (50 * 45000 + 100 * 50000 + 200000) / (50 + 100) = 7450000 / 150 = 49666.666... -> 49667
    await h.service.confirmReceipt(22, {}, 'KHO_NPL', 'kho.demo');
    expect(h.materials[0].cost_price).toBe(49667);
    expect(h.histories[0]).toMatchObject({
      unit_cost: 52000,
      cost_before: 45000,
      cost_after: 49667,
      formula_version_id: 201,
    });
    expect(h.histories[0].cost_inputs_snapshot).toMatchObject({
      stock_before: 50,
      current_cost: 45000,
      receipt_qty: 100,
      unit_price: 50000,
      shipping_fee_allocated: 200000,
      vat_rate: 10,
      conversion_factor: 1,
    });

    // Receipt 2: (150 * 49667 + 50 * 60000 + 0) / (150 + 50) = 10450050 / 200 = 52250.25 -> 52250
    await h.service.confirmReceipt(23, {}, 'KHO_NPL', 'kho.demo');
    expect(h.materials[0].cost_price).toBe(52250);
    expect(h.histories[1]).toMatchObject({
      unit_cost: 60000,
      cost_before: 49667,
      cost_after: 52250,
      formula_version_id: 201,
    });
    expect(h.histories[1].cost_inputs_snapshot).toMatchObject({
      stock_before: 150,
      current_cost: 49667,
      receipt_qty: 50,
      unit_price: 60000,
      shipping_fee_allocated: 0,
    });
  });

  it('allocates shipping_fee across multiple receipt lines by line value (and falls back to quantity when value is 0)', async () => {
    const wacVersion = makeVersion({
      id: 202,
      code: 'WAC_MULTI',
      scope: 'MATERIAL_PURCHASE',
      ast_json: wacExclVat.ast,
    });
    const po = { id: 3, po_code: 'PO-3', type: POType.MATERIAL, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 0 };
    const poItems = [
      { id: 14, po_id: 3, material_id: 10, quantity: 10, unit_price: 100000 }, // 1,000,000 (25%)
      { id: 15, po_id: 3, material_id: 20, quantity: 30, unit_price: 100000 }, // 3,000,000 (75%)
    ];
    const receipt = {
      id: 24,
      code: 'PNK-MULTI',
      po_id: 3,
      status: GoodsReceiptStatus.DRAFT,
      shipping_fee: 400000,
      purchase_order: po,
      items: [
        { id: 34, receipt_id: 24, material_id: 10, po_item_id: 14, quantity: 10 },
        { id: 35, receipt_id: 24, material_id: 20, po_item_id: 15, quantity: 30 },
      ],
    };

    const h = createInventoryHarness({
      materials: [
        { id: 10, code: 'NPL-A', name: 'NPL A', cost_price: 0, conversion_factor: 1 },
        { id: 20, code: 'NPL-B', name: 'NPL B', cost_price: 0, conversion_factor: 1 },
      ],
      pos: [po],
      poItems,
      receipts: [receipt],
      activeVersions: { MATERIAL_PURCHASE: wacVersion },
    });

    await h.service.confirmReceipt(24, {}, 'KHO_NPL', 'kho.demo');

    // Line 1: (0 + 10*100000 + 100000) / 10 = 110000
    // Line 2: (0 + 30*100000 + 300000) / 30 = 110000
    expect(h.materials[0].cost_price).toBe(110000);
    expect(h.materials[1].cost_price).toBe(110000);
    expect(h.histories[0].cost_inputs_snapshot.shipping_fee_allocated).toBe(100000);
    expect(h.histories[1].cost_inputs_snapshot.shipping_fee_allocated).toBe(300000);

    // Fallback to quantity when total value = 0
    expect(
      allocateShippingFee(30000, [
        { value: 0, quantity: 1 },
        { value: 0, quantity: 2 },
      ]),
    ).toEqual([10000, 20000]);
  });

  it.each([
    { stock: -5, vatMode: 'EXCLUDE', explicitVat: false, unitPrice: 50000, cost: 50000, variance: 50000 },
    { stock: -5, vatMode: 'INCLUDE', explicitVat: false, unitPrice: 55000, cost: 55000, variance: 75000 },
    { stock: -5, vatMode: 'INCLUDE', explicitVat: true, unitPrice: 50000, cost: 55000, variance: 75000 },
    { stock: -5, vatMode: 'EXCLUDE', explicitVat: true, unitPrice: 50000, cost: 55000, variance: 75000 },
    { stock: -10, vatMode: 'EXCLUDE', explicitVat: false, unitPrice: 50000, cost: 40000, variance: 100000 },
    { stock: 10, vatMode: 'EXCLUDE', explicitVat: false, unitPrice: 50000, cost: 45000, variance: undefined },
    { stock: 10, vatMode: 'INCLUDE', explicitVat: false, unitPrice: 55000, cost: 47500, variance: undefined },
    { stock: -20, vatMode: 'INCLUDE', explicitVat: false, unitPrice: 55000, cost: 40000, variance: 150000 },
    { stock: -9, vatMode: 'EXCLUDE', explicitVat: false, unitPrice: 40000, cost: 50000, variance: -90000, shipping: 100000, currentCost: 60000, preVatPrice: 40000 },
    { stock: -10, vatMode: 'EXCLUDE', explicitVat: false, unitPrice: 80, cost: 80, variance: -200, currentCost: 100, preVatPrice: 80, quantity: 11 },
    { stock: -10, vatMode: 'EXCLUDE', explicitVat: false, unitPrice: 120, cost: 120, variance: 200, currentCost: 100, preVatPrice: 120, quantity: 11 },
  ] as const)('calculates receipt cost with stock $stock, VAT mode $vatMode and explicit VAT $explicitVat', async (scenario) => {
    const { stock, vatMode, explicitVat, unitPrice, cost, variance } = scenario;
    const quantity = 'quantity' in scenario ? scenario.quantity : 10;
    const shipping = 'shipping' in scenario ? scenario.shipping : 0;
    const currentCost = 'currentCost' in scenario ? scenario.currentCost : 40000;
    const preVatPrice = 'preVatPrice' in scenario ? scenario.preVatPrice : 50000;
    const version = makeVersion({
      id: 203,
      scope: 'MATERIAL_PURCHASE',
      ast_json: LEGACY_WAC_TEMPLATES[explicitVat ? 1 : 0].ast,
      zero_div_policy: 'ERROR',
    });
    const po = { id: 4, po_code: 'PO-4', type: POType.MATERIAL, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 10 };
    const poItem = { id: 16, po_id: 4, material_id: 10, quantity, unit_price: preVatPrice };
    const receipt = {
      id: 25,
      code: 'PNK-NEG',
      po_id: 4,
      status: GoodsReceiptStatus.DRAFT,
      shipping_fee: shipping,
      purchase_order: po,
      items: [{ id: 36, receipt_id: 25, material_id: 10, po_item_id: 16, quantity }],
    };

    const h = createInventoryHarness({
      materials: [{ id: 10, code: 'NPL-NEG', name: 'Vải âm tồn', cost_price: currentCost, conversion_factor: 1 }],
      stocks: [{ item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: stock }],
      pos: [po],
      poItems: [poItem],
      receipts: [receipt],
      activeVersions: { MATERIAL_PURCHASE: version },
      vatMode,
    });

    const previewService = Object.assign(Object.create(CostFormulasService.prototype), {
      systemService: { getValue: jest.fn().mockResolvedValue(vatMode) },
    }) as CostFormulasService;
    const preview = await previewService.preview({
      target_scope: 'MATERIAL_PURCHASE',
      ast_json: version.ast_json,
      zero_div_policy: version.zero_div_policy,
      variables: {
        stock_before: stock,
        receipt_qty: quantity,
        current_cost: currentCost,
        unit_price: preVatPrice,
        vat_rate: 10,
        conversion_factor: 1,
        shipping_fee_allocated: shipping,
      },
    });

    await h.service.confirmReceipt(25, {}, 'KHO_NPL', 'kho.demo');

    expect(h.materials[0].cost_price).toBe(cost);
    expect(h.histories[0]).toMatchObject({
      reference_code: receipt.code,
      balance_after: stock + quantity,
      cost_before: currentCost,
      cost_after: preview.result,
      unit_cost: preVatPrice + (vatMode === 'INCLUDE' ? preVatPrice / 10 : 0) + shipping / quantity,
    });
    const snapshot = h.histories[0].cost_inputs_snapshot;
    expect(snapshot).toMatchObject({
      stock_before: stock,
      unit_price_pre_vat: preVatPrice,
      unit_price_ast: unitPrice,
      unit_cost_vat_basis: vatMode,
      unit_price: unitPrice,
      vat_rate: 10,
      vat_mode: vatMode,
    });
    expect(snapshot.stock_before_raw).toBe(stock < 0 ? stock : undefined);
    expect(snapshot.fallback_reason).toBeUndefined();
    const adjustment = variance === undefined ? undefined : {
      covered_quantity: Math.min(-stock, quantity),
      remaining_quantity: Math.max(0, stock + quantity),
      receipt_unit_cost: (vatMode === 'INCLUDE' || explicitVat ? preVatPrice + preVatPrice / 10 : preVatPrice) + shipping / quantity,
      amount: variance,
    };
    expect(snapshot.negative_stock_adjustment).toEqual(adjustment);
    expect(preview.negative_stock_adjustment).toEqual(adjustment);
  });

  it.each(['ERROR', 'FALLBACK_CURRENT'] as const)(
    'preserves current cost when stock across good warehouses nets to zero under %s',
    async (zero_div_policy) => {
      const po = { id: 4, type: POType.MATERIAL, status: POStatus.ORDERED };
      const h = createInventoryHarness({
        materials: [{ id: 10, code: 'NPL-NEG', cost_price: 100.25, conversion_factor: 1 }],
        stocks: [
          { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: '-0.30' },
          { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL_2', quantity: '-0.60' },
        ],
        pos: [po],
        poItems: [{ id: 16, po_id: 4, material_id: 10, quantity: 0.90, unit_price: 120 }],
        receipts: [{
          id: 25,
          code: 'PNK-DECIMAL',
          po_id: 4,
          status: GoodsReceiptStatus.DRAFT,
          purchase_order: po,
          items: [{ id: 36, receipt_id: 25, material_id: 10, po_item_id: 16, quantity: 0.90 }],
        }],
        activeVersions: { MATERIAL_PURCHASE: makeVersion({ zero_div_policy }) },
      });

      await h.service.confirmReceipt(25, {}, 'KHO_NPL', 'kho.demo');

      expect(h.histories[0]).toMatchObject({ cost_before: 100.25, cost_after: 100.25 });
      expect(h.histories[0].cost_inputs_snapshot.negative_stock_adjustment).toEqual({
        covered_quantity: 0.9,
        remaining_quantity: 0,
        receipt_unit_cost: 120,
        amount: 17.775,
      });
    },
  );

  it('blocks confirmReceipt with Vietnamese BadRequestException naming item code and formula version on calculation error', async () => {
    const divZeroAst: CostFormulaAstNode = {
      type: 'binary',
      op: '/',
      left: { type: 'var', code: 'unit_price' },
      right: { type: 'literal', value: 0 },
    };
    const errorVersion = makeVersion({
      id: 204,
      version_no: 3,
      code: 'ERR_DIV_ZERO',
      scope: 'MATERIAL_PURCHASE',
      ast_json: divZeroAst,
      zero_div_policy: 'ERROR',
    });

    const po = { id: 5, po_code: 'PO-5', type: POType.MATERIAL, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 0 };
    const poItem = { id: 17, po_id: 5, material_id: 10, quantity: 10, unit_price: 50000 };
    const receipt = {
      id: 26,
      code: 'PNK-ERR',
      po_id: 5,
      status: GoodsReceiptStatus.DRAFT,
      shipping_fee: 0,
      purchase_order: po,
      items: [{ id: 37, receipt_id: 26, material_id: 10, po_item_id: 17, quantity: 10 }],
    };

    const h = createInventoryHarness({
      materials: [{ id: 10, code: 'NPL-ERR-01', name: 'NPL lỗi', cost_price: 45000, conversion_factor: 1 }],
      pos: [po],
      poItems: [poItem],
      receipts: [receipt],
      activeVersions: { MATERIAL_PURCHASE: errorVersion },
    });

    await expect(h.service.confirmReceipt(26, {}, 'KHO_NPL', 'kho.demo')).rejects.toThrow(
      BadRequestException,
    );
    await expect(h.service.confirmReceipt(26, {}, 'KHO_NPL', 'kho.demo')).rejects.toThrow(
      /NPL-ERR-01.*ERR_DIV_ZERO.*v3/,
    );
    expect(h.histories).toHaveLength(0);
    expect(h.materials[0].cost_price).toBe(45000);
    expect(h.receipts[0].status).toBe(GoodsReceiptStatus.DRAFT);
  });

  it.each(['INCLUDE', 'EXCLUDE'] as const)('settles saved %s prices and rounding after VAT mode changes', async vatMode => {
    const po = { id: 6, po_code: 'PO-Demo', type: POType.OUTSOURCING, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 10 };
    const items = [12, 11].map(id => ({ id, receipt_id: 27, product_id: 50, po_item_id: id, quantity: 10 }));
    const receipt = { id: 27, code: 'PNK-Demo', po_id: 6, status: GoodsReceiptStatus.DRAFT,
      shipping_fee: 1, purchase_order: po, items };
    const options = {
      vatMode, pos: [po], receipts: [receipt],
      poItems: items.map(({ id }) => ({ id, po_id: 6, product_id: 50, quantity: 10, unit_price: 100 })),
      products: [{ id: 50, sku: 'SP-Demo', cost_price: 0, category_id: 7 }],
      stocks: [{ item_type: 'PRODUCT', item_id: 50, warehouse_code: 'KHO_TP', quantity: 5 }],
      activeVersions: { PRODUCT_OUTSOURCING: makeVersion({
        id: 205, code: 'OUTSOURCING_COST', scope: 'PRODUCT_OUTSOURCING', ast_json: { type: 'var', code: 'unit_price' },
      }) },
    };
    const h = createInventoryHarness(options);
    await h.service.confirmReceipt(27, {}, 'KHO_NPL', 'kho.demo');
    const price = vatMode === 'INCLUDE' ? 110 : 100;
    expect(h.histories.map(row => Number(row.unit_cost))).toEqual([price + 0.1, price]);
    options.vatMode = vatMode === 'INCLUDE' ? 'EXCLUDE' : 'INCLUDE';
    const reloaded = { ...h.receipts[0], items: [...h.receipts[0].items].reverse() };
    for (const id of [11, 12]) {
      const charges = receiptCharges({ receipt: reloaded, goods_receipt_id: 27,
        goods_receipt_item_id: id, allocated_quantity: 10 } as any, 0);
      expect(charges).toMatchObject([
        { kind: 'OUTSOURCING', amount: price * 10 },
        { kind: 'LOGISTICS', amount: id === 12 ? 1 : 0 },
      ]);
    }
  });

  it('applies PRODUCT_OUTSOURCING formula on confirmReceipt for OUTSOURCING PO', async () => {
    const outVersion = makeVersion({
      id: 205,
      code: 'OUTSOURCING_COST',
      scope: 'PRODUCT_OUTSOURCING',
      ast_json: {
        type: 'call',
        fn: 'round',
        args: [
          {
            type: 'binary',
            op: '+',
            left: { type: 'var', code: 'bom_cost' },
            right: { type: 'var', code: 'unit_price' },
          },
        ],
      },
    });
    const po = { id: 6, po_code: 'PO-GC-6', type: POType.OUTSOURCING, status: POStatus.ORDERED, supplier_id: 1, vat_rate: 0 };
    const poItem = { id: 18, po_id: 6, product_id: 50, quantity: 10, unit_price: 25000 };
    const receipt = {
      id: 27,
      code: 'PNK-GC',
      po_id: 6,
      status: GoodsReceiptStatus.DRAFT,
      shipping_fee: 0,
      purchase_order: po,
      items: [{ id: 38, receipt_id: 27, product_id: 50, po_item_id: 18, quantity: 10 }],
    };

    const h = createInventoryHarness({
      products: [{ id: 50, sku: 'SP-GC-01', name: 'Áo GC', cost_price: 40000, category_id: 7 }],
      stocks: [{ item_type: 'PRODUCT', item_id: 50, warehouse_code: 'KHO_TP', quantity: 5 }],
      pos: [po],
      poItems: [poItem],
      receipts: [receipt],
      activeVersions: { PRODUCT_OUTSOURCING: outVersion },
      costBreakdownsBySku: { 'SP-GC-01': { boms: 30000, routings: 5000, logistics: 2000, btp: 0 } },
    });

    await h.service.confirmReceipt(27, {}, 'KHO_NPL', 'kho.demo');

    expect(h.products[0].cost_price).toBe(55000);
    expect(h.histories[0]).toMatchObject({
      cost_before: 40000,
      cost_after: 55000,
      formula_version_id: 205,
    });
  });

  it('applies PRODUCT_PRODUCTION formula on ProductionService.finishProduction and blocks on formula error', async () => {
    const bomVersion = makeVersion({
      id: 301,
      version_no: 1,
      code: 'PROD_BOM',
      scope: 'PRODUCT_PRODUCTION',
      ast_json: standardBom.ast,
    });

    function createProductionHarness(activeVersion: CostFormulaVersion | null) {
      const orders: any[] = [
        { id: 1, code: 'LSX-261209-0001', product_id: 55, quantity: 20, status: 'IN_PROGRESS', pfo_id: null },
      ];
      const products: any[] = [
        { id: 55, sku: 'SP-SX-55', name: 'Áo SX', cost_price: 40000, category_id: 3 },
      ];
      const stocks: any[] = [
        { item_type: 'PRODUCT', item_id: 55, warehouse_code: 'KHO_TP', quantity: 10 },
        { item_type: 'PRODUCT', item_id: 55, warehouse_code: 'KHO_LOI', quantity: 5 },
      ];
      const histories: any[] = [];

      const prodRepo: any = {
        findOne: jest.fn(async ({ where }: any) => orders.find((o) => o.id === where?.id) ?? null),
        save: jest.fn(async (o: any) => {
          Object.assign(orders[0], o);
          return orders[0];
        }),
      };
      const productRepo: any = {
        findOne: jest.fn(async ({ where }: any) => products.find((p) => p.id === where?.id) ?? null),
        update: jest.fn(async (id: number, patch: any) => {
          const target = products.find((p) => p.id === id);
          if (target) Object.assign(target, patch);
        }),
      };
      const stockRepo: any = {
        find: jest.fn(async () => stocks),
      };
      const historyRepo: any = {
        save: jest.fn(async (h: any) => {
          const idx = histories.findIndex((x) => x.id === h.id);
          if (idx >= 0) histories[idx] = { ...histories[idx], ...h };
          else histories.push(h);
          return h;
        }),
      };
      const woRepo: any = { find: jest.fn(async () => []), save: jest.fn() };
      const stepRepo: any = { find: jest.fn(async () => []) };
      const assignRepo: any = { find: jest.fn(async () => []) };
      const pfoRepo: any = { findOne: jest.fn(async () => null) };
      const emptyRepo: any = { find: jest.fn(async () => []), findOne: jest.fn(async () => null) };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === ProductionOrder) return prodRepo;
          if (entity === WorkOrder) return woRepo;
          if (entity === ProductionFulfillmentOrder) return pfoRepo;
          if (entity === Product) return productRepo;
          if (entity === InventoryStock || entity === 'InventoryStock') return stockRepo;
          if (entity === StockHistory || entity === 'StockHistory') return historyRepo;
          if (entity === PfoQcRecord || entity === GoodsReceipt) return emptyRepo;
          return emptyRepo;
        }),
      };
      prodRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };

      const inventoryService: any = {
        adjustStock: jest.fn(async () => {
          const h = { id: 901, type: 'IMPORT', item_type: 'PRODUCT', item_id: 55, quantity: 20 };
          histories.push(h);
          return h;
        }),
      };
      const productsService: any = {
        calculateCostPrice: jest.fn(async () => ({
          sku: 'SP-SX-55',
          breakdowns: { boms: 30000, routings: 12000, logistics: 3000, btp: 5000 },
        })),
      };
      const costFormulasService: any = {
        resolveCategoryIdForItem: jest.fn(async (p: any) => p?.category_id ?? null),
        resolveEffectiveVersion: jest.fn(async () => activeVersion),
      };

      const service = new ProductionService(
        prodRepo,
        woRepo,
        stepRepo,
        assignRepo,
        inventoryService,
        productsService,
        undefined,
        undefined,
        undefined,
        costFormulasService,
      );
      jest.spyOn(service as any, 'evaluateCompletionPreconditions').mockResolvedValue({
        incompleteSteps: [],
        draftIssues: [],
        qcRejected: false,
        draftReceipts: [],
        completedReceipts: [],
        existingStockImports: [],
        workOrders: [],
      });

      return { service, products, histories, inventoryService };
    }

    // 1. With active STANDARD_BOM_COST -> cost_price = 30000 + 12000 + 3000 + 5000 = 50000
    const activeH = createProductionHarness(bomVersion);
    await activeH.service.finishProduction(1, { received_quantity: 20 }, { id: 1, name: 'SX Demo' });
    expect(activeH.products[0].cost_price).toBe(50000);
    expect(activeH.histories[0]).toMatchObject({
      unit_cost: 50000,
      cost_before: 40000,
      cost_after: 50000,
      formula_version_id: 301,
    });
    expect(activeH.histories[0].cost_inputs_snapshot).toMatchObject({
      stock_before: 10,
      receipt_qty: 20,
      bom_cost: 30000,
      routing_cost: 12000,
      logistics_cost: 3000,
      btp_cost: 5000,
    });

    // 2. Without active formula -> product cost_price unchanged
    const inactiveH = createProductionHarness(null);
    await inactiveH.service.finishProduction(1, { received_quantity: 20 }, { id: 1, name: 'SX Demo' });
    expect(inactiveH.products[0].cost_price).toBe(40000);
    expect(inactiveH.histories[0].cost_after).toBeUndefined();

    // 3. With formula producing negative value -> throws BadRequestException before adjustStock
    const negVersion = makeVersion({
      id: 302,
      version_no: 4,
      code: 'PROD_NEG',
      scope: 'PRODUCT_PRODUCTION',
      ast_json: { type: 'binary', op: '-', left: { type: 'literal', value: 0 }, right: { type: 'var', code: 'bom_cost' } },
    });
    const errH = createProductionHarness(negVersion);
    await expect(
      errH.service.finishProduction(1, { received_quantity: 20 }, { id: 1, name: 'SX Demo' }),
    ).rejects.toThrow(/SP-SX-55.*PROD_NEG.*v4/);
    expect(errH.inventoryService.adjustStock).not.toHaveBeenCalled();
  });

  it('SuppliersService.addMaterialPrice skips cost_price overwrite when MATERIAL_PURCHASE formula is ACTIVE (unless cost_price == 0)', async () => {
    const activeVersion = makeVersion({ id: 401, code: 'WAC_MAT', scope: 'MATERIAL_PURCHASE' });

    function buildSuppliersHarness(currentCostPrice: number, activeFormula: CostFormulaVersion | null) {
      const supplierMaterialRepo: any = {
        findOne: jest.fn(async () => null),
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => ({ id: 1, ...d })),
      };
      const materialRepo: any = {
        findOne: jest.fn(async () => ({ id: 10, code: 'NPL-SUP', cost_price: currentCostPrice, category: 'Vải' })),
        update: jest.fn(async () => ({ affected: 1 })),
      };
      const costFormulasService: any = {
        resolveCategoryIdForItem: jest.fn(async () => null),
        resolveEffectiveVersion: jest.fn(async () => activeFormula),
      };
      const service = new SuppliersService(
        {} as any,
        supplierMaterialRepo,
        {} as any,
        materialRepo,
        {} as any,
        costFormulasService,
      );
      return { service, materialRepo };
    }

    // Active formula + cost_price > 0 -> do NOT overwrite
    const h1 = buildSuppliersHarness(45000, activeVersion);
    await h1.service.addMaterialPrice(1, { material_id: 10, price: 99000, is_preferred: true });
    expect(h1.materialRepo.update).not.toHaveBeenCalled();

    // Active formula + cost_price == 0 -> allow fallback update
    const h2 = buildSuppliersHarness(0, activeVersion);
    await h2.service.addMaterialPrice(1, { material_id: 10, price: 99000, is_preferred: true });
    expect(h2.materialRepo.update).toHaveBeenCalledWith(10, { cost_price: 99000 });

    // No active formula + cost_price > 0 -> keep legacy overwrite
    const h3 = buildSuppliersHarness(45000, null);
    await h3.service.addMaterialPrice(1, { material_id: 10, price: 99000, is_preferred: true });
    expect(h3.materialRepo.update).toHaveBeenCalledWith(10, { cost_price: 99000 });
  });
});
