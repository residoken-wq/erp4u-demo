jest.mock('sanitize-html', () => jest.fn((html: string) => html));
jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);

import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../../inventory/entities/goods-receipt-item.entity';
import { InventoryService } from '../../inventory/inventory.service';
import { PurchaseReturnsService } from '../../inventory/purchase-returns.service';
import { PurchaseReturn } from '../../inventory/entities/purchase-return.entity';
import { PurchaseReturnItem } from '../../inventory/entities/purchase-return-item.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { StockHistory } from '../../inventory/stock-history.entity';
import { Warehouse } from '../../inventory/entities/warehouse.entity';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { Transaction } from '../../finance/transaction.entity';
import {
  PURCHASE_VAT_BASIS_CONFIG_KEY,
  calculatePurchaseAmountByVatBasis,
  getPurchaseVatBasis,
  normalizePurchaseVatBasis,
  parseStoredPurchaseVatBasis,
  pickPurchaseVatBasis,
  resolvePurchaseVatBasis,
} from '../purchase-vat-basis.util';

describe('Purchase VAT Basis (PURCHASE_VAT_BASIS: POST_VAT | PRE_VAT)', () => {
  describe('getPurchaseVatBasis & normalizePurchaseVatBasis', () => {
    it('defaults to POST_VAT when unset, empty, invalid, or systemService unavailable', async () => {
      expect(normalizePurchaseVatBasis(undefined)).toBe('POST_VAT');
      expect(normalizePurchaseVatBasis(null)).toBe('POST_VAT');
      expect(normalizePurchaseVatBasis('')).toBe('POST_VAT');
      expect(normalizePurchaseVatBasis('INVALID')).toBe('POST_VAT');
      expect(normalizePurchaseVatBasis('pre_vat')).toBe('PRE_VAT');
      expect(normalizePurchaseVatBasis(' POST_VAT ')).toBe('POST_VAT');

      expect(await getPurchaseVatBasis(undefined)).toBe('POST_VAT');
      expect(await getPurchaseVatBasis({ getValue: jest.fn().mockResolvedValue(null) })).toBe('POST_VAT');
      expect(await getPurchaseVatBasis({ getValue: jest.fn().mockResolvedValue('UNKNOWN') })).toBe('POST_VAT');
      expect(await getPurchaseVatBasis({ getValue: jest.fn().mockRejectedValue(new Error('db')) })).toBe('POST_VAT');
      expect(await getPurchaseVatBasis({ getValue: jest.fn().mockResolvedValue('PRE_VAT') })).toBe('PRE_VAT');
    });

    it('resolves new document VAT basis from its source or the current setting', async () => {
      expect(parseStoredPurchaseVatBasis(null)).toBeNull();
      expect(parseStoredPurchaseVatBasis('')).toBeNull();
      expect(parseStoredPurchaseVatBasis('XYZ')).toBeNull();
      expect(parseStoredPurchaseVatBasis('pre_vat')).toBe('PRE_VAT');

      expect(pickPurchaseVatBasis([null, 'PRE_VAT'], 'POST_VAT')).toBe('PRE_VAT');
      expect(pickPurchaseVatBasis(['POST_VAT', 'PRE_VAT'], 'PRE_VAT')).toBe('POST_VAT');
      expect(pickPurchaseVatBasis([null, undefined], 'PRE_VAT')).toBe('PRE_VAT');

      const settingPre = { getValue: jest.fn().mockResolvedValue('PRE_VAT') };
      expect(await resolvePurchaseVatBasis(['POST_VAT'], settingPre)).toBe('POST_VAT');
      expect(settingPre.getValue).not.toHaveBeenCalled();
      expect(await resolvePurchaseVatBasis([null], settingPre)).toBe('PRE_VAT');
    });

    it('rounds amounts to integer VND under POST_VAT and PRE_VAT', () => {
      expect(
        calculatePurchaseAmountByVatBasis({
          preVatGoodsAmount: 12340,
          vatRate: 8,
          shippingFee: 1000.4,
          vatBasis: 'POST_VAT',
        }),
      ).toEqual({
        preVatAmount: 12340,
        vatAmount: 987,
        shippingFee: 1000,
        totalAmount: 14327,
      });

      expect(
        calculatePurchaseAmountByVatBasis({
          preVatGoodsAmount: 12340,
          vatRate: 8,
          shippingFee: 1000.4,
          vatBasis: 'PRE_VAT',
        }),
      ).toEqual({
        preVatAmount: 12340,
        vatAmount: 0,
        shippingFee: 1000,
        totalAmount: 13340,
      });
    });
  });

  function createIntegratedHarness(configuredBasis: string | null) {
    const store = {
      pos: [] as any[],
      poItems: [] as any[],
      receipts: [] as any[],
      receiptItems: [] as any[],
      returns: [] as any[],
      returnItems: [] as any[],
      suppliers: [{ id: 1, name: 'NCC Demo 01', debt: 0, credit_balance: 0 }] as any[],
      materials: [{ id: 10, code: 'VAI-01', name: 'Vải Demo 01', quantity_in_stock: 0 }] as any[],
      stocks: [{ id: 1, item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 0 }] as any[],
      histories: [] as any[],
      warehouses: [{ id: 1, code: 'KHO_NPL', name: 'Kho NPL', is_active: true }] as any[],
      transactions: [] as any[],
    };
    let nextId = 100;

    const matchWhere = (row: any, where: any): boolean => {
      if (!where) return true;
      if (Array.isArray(where)) return where.some((w) => matchWhere(row, w));
      for (const [k, v] of Object.entries(where)) {
        if (v && typeof v === 'object' && '_value' in v) {
          if (!(v as any)._value.includes(row[k])) return false;
        } else if (row[k] !== v) {
          return false;
        }
      }
      return true;
    };

    const makeRepo = (list: any[]) => ({
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (entity: any) => {
        const items = Array.isArray(entity) ? entity : [entity];
        for (const it of items) {
          if (!it.id) {
            it.id = ++nextId;
            list.push(it);
          } else {
            const idx = list.findIndex((x) => x.id === it.id);
            if (idx >= 0) list[idx] = { ...list[idx], ...it };
            else list.push(it);
          }
        }
        return Array.isArray(entity) ? items : items[0];
      }),
      find: jest.fn(async (opts?: any) => {
        let rows = list.filter((r) => matchWhere(r, opts?.where));
        if (list === store.receipts) {
          rows = rows.map((r) => ({
            ...r,
            items: store.receiptItems.filter((ri) => ri.receipt_id === r.id),
          }));
        }
        if (list === store.returns) {
          rows = rows.map((r) => ({
            ...r,
            items: store.returnItems.filter((ri) => ri.return_id === r.id),
          }));
        }
        if (list === store.returnItems && opts?.relations?.includes('purchase_return')) {
          rows = rows.map((item) => ({
            ...item,
            purchase_return: store.returns.find((ret) => ret.id === item.return_id),
          }));
        }
        return rows;
      }),
      findOne: jest.fn(async (opts?: any) => {
        const row = list.find((r) => matchWhere(r, opts?.where));
        if (!row) return null;
        if (list === store.pos) {
          return {
            ...row,
            items: store.poItems.filter((i) => i.po_id === row.id),
            supplier: store.suppliers.find((s) => s.id === row.supplier_id) || null,
            child_pos: store.pos.filter((c) => c.parent_po_id === row.id).map((child) => ({
              ...child,
              items: store.poItems.filter((i) => i.po_id === child.id),
            })),
          };
        }
        if (list === store.receipts) {
          const po = store.pos.find((p) => p.id === row.po_id) || null;
          return {
            ...row,
            items: store.receiptItems.filter((ri) => ri.receipt_id === row.id),
            purchase_order: po
              ? { ...po, items: store.poItems.filter((i) => i.po_id === po.id) }
              : null,
          };
        }
        if (list === store.returns) {
          return {
            ...row,
            items: store.returnItems.filter((ri) => ri.return_id === row.id),
            supplier: store.suppliers.find((s) => s.id === row.supplier_id) || null,
            purchase_order: store.pos.find((p) => p.id === row.po_id) || null,
          };
        }
        return row;
      }),
      delete: jest.fn(async () => ({ affected: 1 })),
      update: jest.fn(async () => ({ affected: 1 })),
    });

    const poRepo: any = makeRepo(store.pos);
    const poItemRepo: any = makeRepo(store.poItems);
    const receiptRepo: any = makeRepo(store.receipts);
    const receiptItemRepo: any = makeRepo(store.receiptItems);
    const returnRepo: any = makeRepo(store.returns);
    const returnItemRepo: any = makeRepo(store.returnItems);
    const supplierRepo: any = makeRepo(store.suppliers);
    const materialRepo: any = makeRepo(store.materials);
    const productRepo: any = makeRepo([]);
    const stockRepo: any = makeRepo(store.stocks);
    const historyRepo: any = makeRepo(store.histories);
    const warehouseRepo: any = makeRepo(store.warehouses);
    const txRepo: any = makeRepo(store.transactions);

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return poRepo;
        if (entity === PurchaseOrderItem) return poItemRepo;
        if (entity === GoodsReceipt) return receiptRepo;
        if (entity === GoodsReceiptItem) return receiptItemRepo;
        if (entity === PurchaseReturn) return returnRepo;
        if (entity === PurchaseReturnItem) return returnItemRepo;
        if (entity === Supplier) return supplierRepo;
        if (entity === Material) return materialRepo;
        if (entity === Product) return productRepo;
        if (entity === InventoryStock) return stockRepo;
        if (entity === StockHistory) return historyRepo;
        if (entity === Warehouse) return warehouseRepo;
        if (entity === Transaction) return txRepo;
        return makeRepo([]);
      }),
    };
    poRepo.manager = { ...manager, transaction: jest.fn(async (cb: any) => cb(manager)) };
    receiptRepo.manager = poRepo.manager;
    returnRepo.manager = poRepo.manager;

    const systemService = {
      getValue: jest.fn(async (key: string) =>
        key === PURCHASE_VAT_BASIS_CONFIG_KEY ? configuredBasis : null,
      ),
    } as any;

    const financeService = {
      createTransaction: jest.fn(async (dto: any) => {
        const tx = { id: ++nextId, ...dto };
        store.transactions.push(tx);
        return tx;
      }),
    } as any;

    const purchasingService = new PurchasingService(
      poRepo,
      poItemRepo,
      receiptRepo,
      {} as any,
      { findOneBySku: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      { syncPoPrices: jest.fn(), checkAndUpdatePfoStatus: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() } as any,
      systemService,
      undefined,
    );

    const inventoryService = new InventoryService(
      historyRepo,
      stockRepo,
      productRepo,
      materialRepo,
      receiptRepo,
      receiptItemRepo,
      {} as any,
      supplierRepo,
      poRepo,
      poItemRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { getProductBOM: jest.fn().mockResolvedValue([]) } as any,
      financeService,
      { checkAndUpdatePfoStatus: jest.fn() } as any,
      undefined,
      returnItemRepo,
      systemService,
      undefined,
    );

    const purchaseReturnsService = new PurchaseReturnsService(
      returnRepo,
      returnItemRepo,
      poRepo,
      poItemRepo,
      receiptRepo,
      receiptItemRepo,
      makeRepo([]) as any,
      makeRepo([]) as any,
      makeRepo([]) as any,
      stockRepo,
      historyRepo,
      materialRepo,
      productRepo,
      supplierRepo,
      inventoryService,
      undefined,
      systemService,
      poRepo.manager,
      financeService,
      undefined,
    );
    Object.assign(purchasingService, { purchaseReturnsService });

    return {
      store,
      purchasingService,
      inventoryService,
      purchaseReturnsService,
      setBasis: (value: string | null) => {
        configuredBasis = value;
      },
    };
  }

  it.each([
    { label: 'default (unset -> POST_VAT)', basisConfig: null, expectedPoTotal: 1100000, expectedDebtAfterReceipt: 1100000, expectedReturnTotal: 460000, expectedDebtAfterReturn: 640000, expectedOverpaidRefund: 550000 },
    { label: 'explicit POST_VAT', basisConfig: 'POST_VAT', expectedPoTotal: 1100000, expectedDebtAfterReceipt: 1100000, expectedReturnTotal: 460000, expectedDebtAfterReturn: 640000, expectedOverpaidRefund: 550000 },
    { label: 'explicit PRE_VAT', basisConfig: 'PRE_VAT', expectedPoTotal: 1000000, expectedDebtAfterReceipt: 1000000, expectedReturnTotal: 420000, expectedDebtAfterReturn: 580000, expectedOverpaidRefund: 500000 },
  ])(
    'keeps PO total, confirmReceipt supplier.debt, and PurchaseReturn DEBT_OFFSET/CASH_REFUND consistent under $label',
    async ({
      basisConfig,
      expectedPoTotal,
      expectedDebtAfterReceipt,
      expectedReturnTotal,
      expectedDebtAfterReturn,
      expectedOverpaidRefund,
    }) => {
      const {
        store,
        purchasingService,
        inventoryService,
        purchaseReturnsService,
      } = createIntegratedHarness(basisConfig);

      // 1. Create PO (10 x 100,000, VAT 10%) -> status ORDERED
      const po = await purchasingService.createPO({
        po_code: 'PO-VAT-TEST',
        supplier_id: 1,
        vat_rate: 10,
        items: [{ material_id: 10, quantity: 10, unit_price: 100000 }],
      });
      store.poItems.push({ id: 201, po_id: po.id, material_id: 10, quantity: 10, unit_price: 100000, subtotal: 1000000 });
      store.pos[0].status = POStatus.ORDERED;
      expect(Number(po.total_amount)).toBe(expectedPoTotal);

      // updatePO changing only vat_rate recalculates total_amount consistently
      const updatedPo = await purchasingService.updatePO(po.id, { vat_rate: 10 });
      expect(Number(updatedPo.total_amount)).toBe(expectedPoTotal);

      // 2. Confirm receipt for all 10 items + shipping_fee 50,000
      const receipt = {
        id: 301,
        code: 'PNK-301',
        po_id: po.id,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
      };
      store.receipts.push(receipt);
      store.receiptItems.push({
        id: 401,
        receipt_id: 301,
        po_item_id: 201,
        material_id: 10,
        quantity: 10,
      });

      await inventoryService.confirmReceipt(
        301,
        { shipping_fee: 50000 },
        'KHO_NPL',
        'kho.demo',
      );
      expect(store.suppliers[0].debt).toBe(expectedDebtAfterReceipt);
      expect(Number(store.pos[0].total_amount)).toBe(expectedDebtAfterReceipt);

      // 3. Return 4 items with shipping_fee_refund 20,000 -> DEBT_OFFSET
      const ret1 = await purchaseReturnsService.createDraft({
        client_request_id: 'golive-createDraft-1',
        return_type: 'VENDOR_RETURN',
        po_id: po.id,
        goods_receipt_id: 301,
        submit: true,
        items: [{ goods_receipt_item_id: 401, quantity: 4 }],
      });
      await purchaseReturnsService.confirmStock(ret1.id, {}, { username: 'kho.demo' });

      const settledOffset = await purchaseReturnsService.settleReturn(
        ret1.id,
        { settlement_method: 'DEBT_OFFSET', shipping_fee_refund: 20000 },
        { username: 'kt.demo' },
      );
      expect(Number(settledOffset.total_amount)).toBe(expectedReturnTotal);
      expect(Number(settledOffset.debt_reduced_amount)).toBe(expectedReturnTotal);
      expect(store.suppliers[0].debt).toBe(expectedDebtAfterReturn);

      // 4. Suppose PO was paid in full (expectedDebtAfterReceipt), return 5 more items -> CASH_REFUND
      store.pos[0].paid_amount = expectedDebtAfterReceipt;
      const ret2 = await purchaseReturnsService.createDraft({
        client_request_id: 'golive-createDraft-2',
        return_type: 'VENDOR_RETURN',
        po_id: po.id,
        goods_receipt_id: 301,
        submit: true,
        items: [{ goods_receipt_item_id: 401, quantity: 5 }],
      });
      await purchaseReturnsService.confirmStock(ret2.id, {}, { username: 'kho.demo' });

      const plan2 = await purchaseReturnsService.getSettlementSummary(ret2.id);
      expect(plan2.total_overpaid_amount).toBe(expectedOverpaidRefund);

      const settledRefund = await purchaseReturnsService.settleReturn(
        ret2.id,
        { settlement_method: 'CASH_REFUND' },
        { username: 'kt.demo' },
      );
      expect(Number(settledRefund.total_amount)).toBe(expectedOverpaidRefund);
      expect(Number(settledRefund.refund_amount)).toBe(expectedOverpaidRefund);
      expect(Number(settledRefund.debt_reduced_amount)).toBe(0);
    },
  );

  it('keeps the VAT basis snapshotted on PO/return when the setting changes mid-period', async () => {
    const { store, purchasingService, inventoryService, purchaseReturnsService, setBasis } =
      createIntegratedHarness('POST_VAT');

    const po = await purchasingService.createPO({
      po_code: 'PO-VAT-SNAP',
      supplier_id: 1,
      vat_rate: 10,
      items: [{ material_id: 10, quantity: 10, unit_price: 100000 }],
    });
    expect(store.pos[0].vat_basis).toBe('POST_VAT');
    store.poItems.push({ id: 201, po_id: po.id, material_id: 10, quantity: 10, unit_price: 100000, subtotal: 1000000 });
    store.pos[0].status = POStatus.ORDERED;

    store.receipts.push({ id: 301, code: 'PNK-301', po_id: po.id, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0 });
    store.receiptItems.push({ id: 401, receipt_id: 301, po_item_id: 201, material_id: 10, quantity: 10 });
    await inventoryService.confirmReceipt(301, { shipping_fee: 50000 }, 'KHO_NPL', 'kho.demo');
    expect(store.suppliers[0].debt).toBe(1100000);
    expect(store.receipts[0]).toMatchObject({ vat_basis: 'POST_VAT', payable_amount: 1100000, shipping_fee: 50000 });
    setBasis('PRE_VAT');

    // Sửa PO vẫn tính theo POST_VAT đã chốt (không cộng phí ship phiếu nhập; PRE_VAT sẽ ra 1.000.000)
    const updated = await purchasingService.updatePO(po.id, { vat_rate: 10 });
    expect(Number(updated.total_amount)).toBe(1100000);

    // Phiếu trả mới của PO cũ dùng cơ sở của PO (POST_VAT), không theo cài đặt mới
    const ret = await purchaseReturnsService.createDraft({
      client_request_id: 'golive-createDraft-3',
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: 301,
      submit: true,
      items: [{ goods_receipt_item_id: 401, quantity: 4 }],
    });
    expect(store.returns.find((r) => r.id === ret.id)?.vat_basis).toBe('POST_VAT');
    store.pos[0].vat_basis = null;
    expect((await purchaseReturnsService.getPurchaseReversalBalance(po.id)).received_payable_amount).toBe(1100000);
    await purchaseReturnsService.confirmStock(ret.id, {}, { username: 'kho.demo' });
    expect(store.returns[0].total_goods_amount).toBe(440000);
    store.returns[0].vat_basis = null;
    const settled = await purchaseReturnsService.settleReturn(
      ret.id,
      { settlement_method: 'DEBT_OFFSET', shipping_fee_refund: 20000 },
      { username: 'kt.demo' },
    );
    expect(Number(settled.total_amount)).toBe(460000);
    expect(store.returns[0].vat_basis).toBe('POST_VAT');
    store.returns[0].vat_basis = null;
    expect((await purchaseReturnsService.getPurchaseReversalBalance(po.id)).returned_payable_amount).toBe(460000);
    expect(store.suppliers[0].debt).toBe(640000);
  });

  it('recovers the legacy PO basis from the recorded total on recompute', async () => {
    const { store, purchasingService, setBasis } = createIntegratedHarness('POST_VAT');
    const po = await purchasingService.createPO({
      po_code: 'PO-VAT-LEGACY',
      supplier_id: 1,
      vat_rate: 10,
      items: [{ material_id: 10, quantity: 10, unit_price: 100000 }],
    });
    store.poItems.push({ id: 201, po_id: po.id, material_id: 10, quantity: 10, unit_price: 100000, subtotal: 1000000 });
    // Giả lập PO cũ tạo trước khi có cột vat_basis
    store.pos[0].vat_basis = null;

    setBasis('PRE_VAT');
    const updated = await purchasingService.updatePO(po.id, { vat_rate: 10 });
    expect(Number(updated.total_amount)).toBe(1100000);
    expect(store.pos[0].vat_basis).toBe('POST_VAT');
  });

  it('excludes receipt shipping_fee from PO child payable and scopes pooled receipt and return quantities', async () => {
    const { store, inventoryService, purchasingService, purchaseReturnsService } =
      createIntegratedHarness('POST_VAT');
    const pool = {
      id: 1, po_code: 'PO-DEMO-GOP', supplier_id: 1, status: POStatus.ORDERED,
      type: POType.POOLED, vat_rate: 0, total_amount: 2000000, paid_amount: 0,
    };
    const child = (id: number) => ({
      ...pool, id, po_code: `PO-DEMO-${id}`, type: POType.MATERIAL, parent_po_id: pool.id, total_amount: 1000000,
    });
    const [first, second] = [child(2), child(3)];
    store.pos.push(pool, first, second);
    for (const po of [first, second]) {
      store.poItems.push({ id: po.id, po_id: po.id, material_id: 10, quantity: 1, unit_price: 1000000 });
      store.receiptItems.push({ id: 100 + po.id, receipt_id: 101, po_item_id: po.id, material_id: 10, quantity: 1 });
    }
    store.receipts.push({ id: 101, code: 'PNK-DEMO-GOP', po_id: pool.id, status: GoodsReceiptStatus.DRAFT });

    await inventoryService.confirmReceipt(101, { shipping_fee: 100000 }, 'KHO_NPL', 'kho.demo');

    expect(store.suppliers[0].debt).toBe(2000000);
    expect(store.receipts[0].payable_amount).toBe(2000000);
    expect(store.receipts[0].shipping_fee).toBe(100000);
    expect(store.pos.find(po => po.id === first.id).total_amount).toBe(1000000);
    await expect(purchasingService.getPoNetPayable(first as any)).resolves.toBe(1000000);
    await expect(purchasingService.getPoNetPayable(second as any)).resolves.toBe(1000000);
    await expect(purchasingService.getPoNetPayable(pool as any)).resolves.toBe(2000000);

    // VAT của PO con có thể khác, công nợ vẫn lấy giá trị của phiếu nhập gộp (không gồm ship PNK).
    store.pos.find(po => po.id === first.id).vat_rate = 10;
    store.returns.push(
      { id: 201, po_id: pool.id, status: 'COMPLETED', return_type: 'VENDOR_RETURN', total_amount: 500000 },
      { id: 202, po_id: pool.id, status: 'PENDING_STOCK', return_type: 'VENDOR_RETURN' },
      { id: 203, po_id: pool.id, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN' },
    );
    store.returnItems.push(
      { id: 1, return_id: 201, po_item_id: first.id, child_po_id: pool.id, quantity: 0.25, subtotal: 250000 },
      { id: 2, return_id: 201, po_item_id: second.id, child_po_id: second.id, quantity: 0.25, subtotal: 250000 },
      { id: 3, return_id: 202, po_item_id: second.id, child_po_id: second.id, quantity: 0.25 },
      { id: 4, return_id: 203, po_item_id: first.id, child_po_id: first.id, quantity: 0.25,
        unit_price: 1000000, source_vat_rate: 0, subtotal: 250000 },
    );
    await expect(purchaseReturnsService.getPurchaseReversalBalance(first.id, undefined, true)).resolves.toMatchObject({
      total_received_quantity: 1,
      total_returned_goods_quantity: 0.25,
      pending_returns_count: 1,
      received_payable_amount: 1000000,
      returned_payable_amount: 250000,
      pooled_receipt_shipping_amount: 0,
    });
    await expect(purchasingService.getPoNetPayable(first as any)).resolves.toBe(750000);
    store.pos.find(po => po.id === first.id).paid_amount = 750000;
    await expect(purchaseReturnsService.getSettlementSummary(203)).resolves.toMatchObject({
      total_overpaid_amount: 250000,
      total_unpaid_offset_amount: 0,
    });
  });

  it('requires separate returns for pooled receipt lines with different VAT bases', async () => {
    const { store, purchaseReturnsService, setBasis } = createIntegratedHarness('POST_VAT');
    store.pos.push(
      { id: 1, po_code: 'PO-DEMO-GOP', supplier_id: 1, status: POStatus.ORDERED, type: POType.POOLED },
      { id: 2, parent_po_id: 1, supplier_id: 1, vat_rate: 10, vat_basis: 'POST_VAT', total_amount: 1100000 },
      { id: 3, parent_po_id: 1, supplier_id: 1, vat_rate: 10, vat_basis: 'PRE_VAT', total_amount: 1000000 },
    );
    for (const id of [2, 3]) {
      store.poItems.push({ id, po_id: id, material_id: 10, quantity: 1 });
      store.receipts.push({ id, po_id: id, status: GoodsReceiptStatus.COMPLETED, vat_basis: store.pos[id - 1].vat_basis });
      store.receiptItems.push({
        id, receipt_id: id, po_item_id: id, material_id: 10, quantity: 1,
        return_snapshot: { unit_price: 1000000, vat_rate: 10 },
      });
    }

    store.stocks[0].quantity = 2;
    store.suppliers[0].debt = 2100000;
    const draft = {
      client_request_id: 'golive-createDraft-mixed-vat',
      return_type: 'VENDOR_RETURN' as const,
      po_id: 1,
      items: [2, 3].map((id) => ({ goods_receipt_item_id: id, quantity: 1 })),
    };
    await expect(purchaseReturnsService.createDraft(draft)).rejects.toThrow('tách phiếu trả');
    const ret = await purchaseReturnsService.createDraft({ client_request_id: 'golive-createDraft-4', ...draft, items: draft.items.slice(0, 1) });
    expect(ret).toMatchObject({ vat_basis: 'POST_VAT', total_goods_amount: 1100000 });
    setBasis('PRE_VAT');
    await purchaseReturnsService.submitReturn(ret.id, { username: 'kho.demo' });
    await purchaseReturnsService.confirmStock(ret.id, {}, { username: 'kho.demo' });
    expect(store.returns[0].total_goods_amount).toBe(1100000);
    await purchaseReturnsService.settleReturn(ret.id, { settlement_method: 'DEBT_OFFSET' }, { username: 'kt.demo' });
    for (const id of [1, 2]) {
      expect((await purchaseReturnsService.getPurchaseReversalBalance(id)).returned_payable_amount).toBe(1100000);
    }
    expect((await purchaseReturnsService.getPurchaseReversalBalance(1)).received_payable_amount).toBe(2100000);
  });
});
