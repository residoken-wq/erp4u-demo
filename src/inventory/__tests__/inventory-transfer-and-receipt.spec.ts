jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { PurchaseOrder, POStatus } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { SupplierTransaction } from '../entities/supplier-transaction.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';

describe('InventoryService — Transfer, AdjustStock (KHO_MAU) & ConfirmReceipt Cost/BOM (TEST-COV4)', () => {
  function createHarness(overrides?: {
    warehouses?: any[];
    products?: any[];
    materials?: any[];
    stocks?: any[];
    suppliers?: any[];
    supplierStocks?: any[];
    pos?: any[];
    poItems?: any[];
    receipts?: any[];
    bomsBySku?: Record<string, Array<{ material_id: number; quantity: number }>>;
    noTx?: boolean;
  }) {
    const warehouses = (overrides?.warehouses ?? [
      { code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_MAU', name: 'Kho Hàng Mẫu', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
    ]).map((w) => ({ ...w }));
    const products = (overrides?.products ?? [
      { id: 10, sku: 'SP-01', name: 'Áo sơ mi Demo', quantity_in_stock: 15 },
    ]).map((p) => ({ ...p }));
    const materials = (overrides?.materials ?? [
      { id: 20, code: 'NPL-01', name: 'Vải Cotton Demo', quantity_in_stock: 50 },
    ]).map((m) => ({ ...m }));
    const stocks = (overrides?.stocks ?? []).map((s) => ({ ...s }));
    const histories: any[] = [];
    const suppliers = (overrides?.suppliers ?? [
      { id: 1, name: 'NCC Demo 01', debt: 100000 },
    ]).map((s) => ({ ...s }));
    const supplierStocks = (overrides?.supplierStocks ?? [
      { id: 1, supplier_id: 1, material_id: 20, quantity: 30 },
    ]).map((s) => ({ ...s }));
    const supplierTxs: any[] = [];
    const pos = (overrides?.pos ?? []).map((p) => ({ ...p }));
    const poItems = (overrides?.poItems ?? []).map((i) => ({ ...i }));
    const receipts = (overrides?.receipts ?? []).map((r) => ({
      ...r,
      items: (r.items ?? []).map((it: any) => ({ ...it })),
    }));

    const warehouseRepo: any = {
      findOne: jest.fn(async ({ where }: any) => warehouses.find((w) => w.code === where?.code) ?? null),
    };
    const productRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id) return products.find((p) => p.id === where.id) ?? null;
        if (where?.sku) return products.find((p) => p.sku === where.sku) ?? null;
        return null;
      }),
      find: jest.fn(async ({ where }: any = {}) => {
        const ids = where?.id?._value ?? [];
        return products.filter((p) => ids.includes(p.id));
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const p = products.find((x) => x.id === id);
        if (p) Object.assign(p, patch);
        return { affected: 1 };
      }),
    };
    const materialRepo: any = {
      findOne: jest.fn(async ({ where }: any) => materials.find((m) => m.id === where?.id) ?? null),
      find: jest.fn(async ({ where }: any = {}) => {
        const ids = where?.id?._value ?? [];
        return materials.filter((m) => ids.includes(m.id));
      }),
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
      save: jest.fn(async (s: any) => {
        const idx = suppliers.findIndex((x) => x.id === s.id);
        if (idx >= 0) suppliers[idx] = { ...suppliers[idx], ...s };
        return s;
      }),
    };
    const supplierStockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        supplierStocks.find(
          (s) => s.supplier_id === where.supplier_id && s.material_id === where.material_id,
        ) ?? null,
      ),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (s: any) => {
        const existing = supplierStocks.find(
          (x) => x.supplier_id === s.supplier_id && x.material_id === s.material_id,
        );
        if (existing) {
          Object.assign(existing, s);
          return existing;
        }
        const created = { id: supplierStocks.length + 1, ...s };
        supplierStocks.push(created);
        return created;
      }),
    };
    const supplierTxRepo: any = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        const saved = { id: supplierTxs.length + 1, ...data };
        supplierTxs.push(saved);
        return saved;
      }),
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
        if (entity === SupplierStock) return supplierStockRepo;
        if (entity === SupplierTransaction) return supplierTxRepo;
        if (entity === PurchaseOrder) return poRepo;
        if (entity === PurchaseOrderItem) return poItemRepo;
        if (entity === GoodsReceipt) return receiptRepo;
        if (entity === GoodsReceiptItem) return receiptItemRepo;
        if (entity === PurchaseReturnItem) return returnItemRepo;
        throw new Error(`Unexpected entity ${entity?.name}`);
      }),
    };

    if (!overrides?.noTx) {
      stockRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };
      receiptRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };
    }

    const productsService: any = {
      getProductBOM: jest.fn(async (sku: string) => overrides?.bomsBySku?.[sku] ?? []),
    };

    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
      productRepo,
      materialRepo,
      historyRepo,
      supplierRepo,
      supplierStockRepo,
      supplierTxRepo,
      poRepo,
      poItemRepo,
      receiptRepo,
      receiptItemRepo,
      purchaseReturnItemRepo: returnItemRepo,
      productsService,
    });

    return {
      service,
      products,
      materials,
      stocks,
      histories,
      supplierStockRepo,
      suppliers,
      supplierStocks,
      supplierTxs,
      pos,
      receipts,
    };
  }

  describe('adjustStock & transferStock', () => {
    it('rejects empty warehouse, missing product/material, and same-warehouse transfer', async () => {
      const { service } = createHarness();
      await expect(
        service.adjustStock('IMPORT', 'PRODUCT', 10, 5, 'REF-1', 'note', '   '),
      ).rejects.toThrow('Chưa chọn kho');
      await expect(
        service.adjustStock('IMPORT', 'PRODUCT', 999, 5, 'REF-2', 'note', 'KHO_TP'),
      ).rejects.toThrow('SP không tồn tại');
      await expect(
        service.adjustStock('IMPORT', 'MATERIAL', 999, 5, 'REF-3', 'note', 'KHO_NPL'),
      ).rejects.toThrow('NPL không tồn tại');

      await expect(
        service.transferStock('PRODUCT', 10, 5, '', 'KHO_TP', 'note'),
      ).rejects.toThrow('Vui lòng chọn đủ 2 kho');
      await expect(
        service.transferStock('PRODUCT', 10, 5, 'KHO_TP', 'KHO_TP', 'note'),
      ).rejects.toThrow('Kho đi và kho đến phải khác nhau');
    });

    it('excludes KHO_MAU from master quantity_in_stock when transferring between KHO_TP and KHO_MAU', async () => {
      const { service, products, stocks, histories } = createHarness({
        stocks: [
          { id: 1, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 15 },
        ],
      });

      const res = await service.transferStock('PRODUCT', 10, 4, 'KHO_TP', 'KHO_MAU', 'Xuất hàng mẫu');
      expect(res).toEqual({ message: 'Chuyển kho thành công' });

      const tpStock = stocks.find((s) => s.warehouse_code === 'KHO_TP');
      const mauStock = stocks.find((s) => s.warehouse_code === 'KHO_MAU');
      expect(tpStock.quantity).toBe(11);
      expect(mauStock.quantity).toBe(4);
      // Master quantity_in_stock excludes KHO_MAU
      expect(products[0].quantity_in_stock).toBe(11);
      expect(histories.map((h) => h.reference_code)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    });

    it('supports non-transactional adjustStock fallback when stockRepo.manager is absent', async () => {
      const { service, materials, stocks } = createHarness({ noTx: true });
      const hist = await service.adjustStock('IMPORT', 'MATERIAL', 20, 12, 'MANUAL-1', 'Nhập lẻ', 'KHO_NPL');
      expect(hist.balance_after).toBe(12);
      expect(stocks[0]).toMatchObject({ warehouse_code: 'KHO_NPL', quantity: 12 });
      expect(materials[0].quantity_in_stock).toBe(12);
    });
  });

  describe('confirmReceipt (debt, shipping fee, return_snapshot, BOM NPL deduction)', () => {
    function splitReceipt(price: number, vat: number, total: number, debt: number, quantity = 2) {
      const item = { id: 501, po_id: 50, product_id: 10, quantity, unit_price: price };
      const po = {
        id: 50, type: 'PURCHASE', status: POStatus.ORDERED, supplier_id: 1, items: [item],
        vat_rate: vat, vat_basis: 'POST_VAT', total_amount: total,
      };
      const receipts = [70, 71, 72].map(id => ({
        id, code: 'PN-DEMO-' + id, po_id: 50, purchase_order: po, shipping_fee: 500,
        status: id === 72 ? GoodsReceiptStatus.CANCELLED : GoodsReceiptStatus.DRAFT,
        payable_amount: id === 72 ? 999 : null,
        items: [{ id: id * 10, receipt_id: id, product_id: 10, po_item_id: 501, quantity: 1 }],
      }));
      return createHarness({ pos: [po], poItems: [item], receipts, suppliers: [{ id: 1, debt }], bomsBySku: {} });
    }

    it.each([
      [10005, 22011, 11006, 11005],
      [10004, 22009, 11004, 11005],
      [10000, 22000, 11000, 11000],
    ])('settles the PO on the final receipt at unit price %i', async (price, total, first, last) => {
      const { service, suppliers } = splitReceipt(price, 10, total, 0);
      expect((await service.confirmReceipt(70)).receipt.payable_amount).toBe(first);
      expect(suppliers[0].debt).toBe(first);
      expect((await service.confirmReceipt(71)).receipt.payable_amount).toBe(last);
      expect(suppliers[0].debt).toBe(total);
    });

    it.each([0.4, 1.79, 100])('preserves opening debt %s on a VAT-free receipt', async debt => {
      const { service, suppliers } = splitReceipt(20000, 0, 20000, debt, 1);
      await service.confirmReceipt(70);
      expect(suppliers[0].debt).toBe(20000 + debt);
      await expect(service.confirmReceipt(71)).rejects.toThrow(/vượt/);
      expect(suppliers[0].debt).toBe(20000 + debt);
    });

    it.each([0, 52011, 19811])('keeps the goods value when the PO total %i differs by more than rounding', async (poTotal) => {
      const { service, suppliers } = splitReceipt(10005, 10, poTotal, 0);
      expect((await service.confirmReceipt(70)).receipt.payable_amount).toBe(11006);
      expect((await service.confirmReceipt(71)).receipt.payable_amount).toBe(11006);
      expect(suppliers[0].debt).toBe(22012);
    });

    it('still charges the replacement delivery after a supplier return', async () => {
      const { service, receipts, suppliers } = splitReceipt(10005, 10, 11006, 0.4, 1);
      receipts[0].status = GoodsReceiptStatus.COMPLETED;
      receipts[0].payable_amount = 11006;
      jest.spyOn(service, 'loadConfirmedReturnedPoItems').mockResolvedValue([
        { po_item_id: 501, quantity: 1, purchase_return: { return_type: 'VENDOR_RETURN', status: 'COMPLETED' } } as any,
      ]);
      expect((await service.confirmReceipt(71)).receipt.payable_amount).toBe(11006);
      expect(suppliers[0].debt).toBe(11006.4);
    });

    it('keeps a supplier prepayment (negative balance)', async () => {
      const { service, suppliers } = splitReceipt(20000, 0, 20000, -50000.5, 1);
      await service.confirmReceipt(70);
      expect(suppliers[0].debt).toBe(-30000.5);
    });

    it('uses the snapshot of a legacy receipt without rewriting it', async () => {
      const { service, receipts } = splitReceipt(10005, 10, 22011, 0);
      receipts[0].status = GoodsReceiptStatus.COMPLETED;
      receipts[0].payable_amount = null;
      receipts[0].items[0].return_snapshot = { unit_price: 10005, vat_rate: 10 };
      expect((await service.confirmReceipt(71)).receipt.payable_amount).toBe(11005);
      expect(receipts[0].payable_amount).toBe(null);
    });

    it('snapshots unit_price + vat_rate, keeps shipping_fee out of supplier debt & PO total, deducts BOM NPL, and routes BTP to KHO_BTP', async () => {
      const po = {
        id: 50,
        po_code: 'PO-GC-50',
        type: 'OUTSOURCING',
        status: POStatus.ORDERED,
        supplier_id: 1,
        vat_rate: 8,
        total_amount: 1000000,
      };
      const poItem = { id: 501, po_id: 50, product_id: 10, quantity: 10, unit_price: 100000 };
      const receipt: any = {
        id: 70,
        code: 'PN-70',
        po_id: 50,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        purchase_order: po,
        items: [
          { id: 701, receipt_id: 70, product_id: 10, po_item_id: 501, quantity: 4 },
          { id: 702, receipt_id: 70, product_id: 10, po_item_id: null, quantity: 2 },
        ],
      };

      const { service, stocks, histories, suppliers, supplierStocks, supplierStockRepo, supplierTxs, pos } = createHarness({
        pos: [po],
        poItems: [poItem],
        receipts: [receipt],
        materials: [{ id: 20, code: 'NPL-01' }, { id: 21, code: 'NPL-02' }],
        supplierStocks: [
          { id: 1, supplier_id: 1, material_id: 20, quantity: 30 },
          { id: 2, supplier_id: 1, material_id: 21, quantity: 30 },
        ],
        bomsBySku: { 'SP-01': [{ material_id: 21, quantity: 1 }, { material_id: 20, quantity: 1.5 }] },
      });

      const result = await service.confirmReceipt(
        70,
        {
          actual_receive_date: '2026-11-10',
          shipping_fee: 50000,
          items: [{ id: 701, quantity: 5 }],
        },
        'KHO_NPL',
        'kho.demo',
      );

      expect(result.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      // Line 701 (po_item_id present) -> KHO_TP; Line 702 (OUTSOURCING without po_item_id) -> KHO_BTP
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(5);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_BTP')?.quantity).toBe(2);

      // Snapshot saved on line 701
      expect(result.receipt.items[0].return_snapshot).toEqual({
        unit_price: 100000,
        vat_rate: 8,
        product_id: 10,
      });

      // Supplier debt += 5 * 100000 + 8% VAT (40000) = 540000 (100000 + 540000 = 640000); shipping_fee is NOT added to debt/PO
      expect(result.receipt.shipping_fee).toBe(50000);
      expect(result.receipt.payable_amount).toBe(540000);
      expect(suppliers[0].debt).toBe(640000);
      expect(pos[0].total_amount).toBe(1000000);

      // Supplier NPL consumed: (5 + 2) * 1.5 = 10.5 from 30 -> 19.5
      expect(supplierStocks[0].quantity).toBe(19.5);
      expect(supplierTxs).toHaveLength(4);
      expect(supplierStockRepo.findOne.mock.calls.map(([options]: any[]) => options)).toEqual(
        [20, 20, 21, 21].map((material_id) => ({
          where: { supplier_id: 1, material_id },
          lock: { mode: 'pessimistic_write' },
        })),
      );
      expect(histories.filter((history) => history.warehouse === 'NCC:1')).toEqual([
        expect.objectContaining({ type: 'EXPORT', item_code: 'NPL-01', quantity: 7.5, balance_after: 22.5, reference_code: 'PN-70', updated_by: 'kho.demo' }),
        expect.objectContaining({ item_code: 'NPL-01', quantity: 3, balance_after: 19.5 }),
        expect.objectContaining({ item_code: 'NPL-02', quantity: 5, balance_after: 25 }),
        expect.objectContaining({ item_code: 'NPL-02', quantity: 2, balance_after: 23 }),
      ]);
      expect(stocks.every((stock) => stock.warehouse_code !== 'NCC:1')).toBe(true);
    });

    it.each([2, 0])('rejects supplier consumption with only %s units available', async (available) => {
      const po = { id: 50, type: 'OUTSOURCING', status: POStatus.ORDERED, supplier_id: 1 };
      const { service, supplierStocks, supplierTxs, histories, receipts } = createHarness({
        pos: [po],
        supplierStocks: available ? [{ id: 1, supplier_id: 1, material_id: 20, quantity: available }] : [],
        receipts: [{
          id: 70, code: 'PN-70', po_id: 50, status: GoodsReceiptStatus.DRAFT, purchase_order: po,
          items: [{ id: 701, receipt_id: 70, product_id: 10, quantity: 2 }],
        }],
        bomsBySku: { 'SP-01': [{ material_id: 20, quantity: 1.5 }] },
      });

      await expect(service.confirmReceipt(70, undefined, 'KHO_TP')).rejects.toMatchObject({
        status: 400,
        message: `Không đủ tồn kho để xuất NPL-01 tại kho NCC:1 (tồn hiện có: ${available}, cần xuất: 3)`,
      });
      expect(receipts[0].status).toBe(GoodsReceiptStatus.DRAFT);
      expect(supplierStocks[0]?.quantity ?? 0).toBe(available);
      expect(supplierTxs).toHaveLength(0);
      expect(histories.some((history) => history.warehouse === 'NCC:1')).toBe(false);
    });

    it('keeps po.total_amount at 2,460,000 and excludes 175,000 receipt shipping_fee from supplier.debt and payable_amount', async () => {
      const po = {
        id: 60,
        po_code: 'PO-GC-PFO1-V1-7084693',
        type: 'OUTSOURCING',
        status: POStatus.ORDERED,
        supplier_id: 1,
        vat_rate: 0,
        vat_basis: 'POST_VAT',
        total_amount: 2460000,
      };
      const poItems = [
        { id: 601, po_id: 60, product_id: 10, quantity: 30, unit_price: 24000 },
        { id: 602, po_id: 60, product_id: 10, quantity: 28, unit_price: 30000 },
        { id: 603, po_id: 60, product_id: 10, quantity: 30, unit_price: 30000 },
      ];
      const receipt: any = {
        id: 80,
        code: 'PN-80',
        po_id: 60,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        purchase_order: po,
        items: [
          { id: 801, receipt_id: 80, product_id: 10, po_item_id: 601, quantity: 30 },
          { id: 802, receipt_id: 80, product_id: 10, po_item_id: 602, quantity: 28 },
          { id: 803, receipt_id: 80, product_id: 10, po_item_id: 603, quantity: 30 },
        ],
      };

      const { service, suppliers, pos } = createHarness({
        pos: [po],
        poItems,
        receipts: [receipt],
        suppliers: [{ id: 1, name: 'NCC Demo 01', debt: 0 }],
        bomsBySku: {},
      });

      const result = await service.confirmReceipt(
        80,
        { actual_receive_date: '2026-12-27', shipping_fee: 175000 },
        'KHO_NPL',
        'kho.demo',
      );

      expect(result.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      expect(result.receipt.shipping_fee).toBe(175000);
      expect(result.receipt.payable_amount).toBe(2460000);
      expect(pos[0].total_amount).toBe(2460000);
      expect(suppliers[0].debt).toBe(2460000);
    });
  });
});
