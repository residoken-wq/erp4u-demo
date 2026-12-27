jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { PurchaseReturnDebtAllocation } from '../entities/purchase-return-debt-allocation.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { PurchaseReturnsService, settleRequestFingerprint, toPurchaseReturnTxDate } from '../purchase-returns.service';
import { BadRequestException } from '@nestjs/common';
import { StockHistory } from '../stock-history.entity';

const VN_AFTER_MIDNIGHT_UTC = new Date('2026-03-31T17:30:00Z'); // 2026-04-01 00:30:00 +07:00

function setupHarness(options?: {
  receiptCreatedAt?: Date;
  actualReceiveDate?: string | null;
  poPaidAmount?: number;
  supplierDebt?: number;
}) {
  const store = {
    returns: [] as any[],
    returnItems: [] as any[],
    debtAllocations: [] as any[],
    pos: [
      {
        id: 1,
        po_code: 'PO-DEMO-01',
        type: POType.MATERIAL,
        status: POStatus.DELIVERED,
        supplier_id: 10,
        total_amount: 1000,
        paid_amount: options?.poPaidAmount ?? 0,
        vat_rate: 0,
        vat_basis: 'POST_VAT',
      },
      {
        id: 2,
        po_code: 'PO-GC-02',
        type: POType.OUTSOURCING,
        status: POStatus.CONFIRMED,
        supplier_id: 10,
        total_amount: 1000,
        paid_amount: 0,
        vat_rate: 0,
        vat_basis: 'POST_VAT',
      },
    ] as any[],
    poItems: [
      { id: 101, po_id: 1, material_id: 50, quantity: 10, unit_price: 100, subtotal: 1000 },
    ] as any[],
    receipts: [
      {
        id: 20,
        code: 'PNK-DEMO-20',
        po_id: 1,
        status: GoodsReceiptStatus.COMPLETED,
        actual_receive_date: options?.actualReceiveDate === undefined ? null : options.actualReceiveDate,
        delivery_date: null,
        created_at: options?.receiptCreatedAt ?? VN_AFTER_MIDNIGHT_UTC,
      },
    ] as any[],
    receiptItems: [
      {
        id: 201,
        receipt_id: 20,
        po_item_id: 101,
        material_id: 50,
        quantity: 10,
        return_snapshot: { unit_price: 100, vat_rate: 0, product_id: null },
      },
    ] as any[],
    issues: [
      {
        id: 30,
        code: 'PXK-DEMO-30',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.DELIVERED,
        po_id: 2,
        supplier_id: 10,
        issue_date: '2026-04-01',
        created_at: VN_AFTER_MIDNIGHT_UTC,
      },
    ] as any[],
    issueItems: [
      {
        id: 301,
        issue_id: 30,
        material_id: 50,
        supplier_id: 10,
        quantity: 10,
        unit_price: 100,
      },
    ] as any[],
    supplierStocks: [
      { id: 1, supplier_id: 10, material_id: 50, quantity: 10 },
    ] as any[],
    suppliers: [
      {
        id: 10,
        name: 'Nhà cung cấp Demo 01',
        debt: options?.supplierDebt ?? 500,
        credit_balance: 0,
      },
    ] as any[],
    stocks: [
      { id: 1, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 50, quantity: 10 },
    ] as any[],
    histories: [] as any[],
    transactions: [] as any[],
    materials: [{ id: 50, code: 'NPL-DEMO-50', name: 'Vải Demo 50', quantity_in_stock: 10, unit_price: 100 }],
  };

  const matchesWhere = (row: any, where: any): boolean => {
    if (!where) return true;
    if (Array.isArray(where)) return where.some((w) => matchesWhere(row, w));
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && v._type === 'in' && Array.isArray(v._value)) {
        return v._value.includes(row[k]);
      }
      if (v && typeof v === 'object' && v._type === 'not') {
        return row[k] !== v._value;
      }
      return row[k] === v;
    });
  };

  const hydrate = (arrKey: keyof typeof store, row: any) => {
    const copy = { ...row };
    if (arrKey === 'returns') {
      copy.items = store.returnItems.filter((it) => it.return_id === row.id).map((it) => ({ ...it }));
      copy.supplier = store.suppliers.find((s) => s.id === row.supplier_id) ?? null;
      copy.purchase_order = store.pos.find((p) => p.id === row.po_id) ?? null;
      copy.goods_receipt = store.receipts.find((r) => r.id === row.goods_receipt_id) ?? null;
      copy.goods_issue = store.issues.find((g) => g.id === row.goods_issue_id) ?? null;
    } else if (arrKey === 'receipts') {
      copy.items = store.receiptItems
        .filter((it) => it.receipt_id === row.id)
        .map((it) => ({
          ...it,
          material: store.materials.find((m) => m.id === it.material_id) ?? null,
        }));
    } else if (arrKey === 'issues') {
      copy.items = store.issueItems
        .filter((it) => it.issue_id === row.id)
        .map((it) => ({
          ...it,
          material: store.materials.find((m) => m.id === it.material_id) ?? null,
        }));
      copy.supplier = store.suppliers.find((s) => s.id === row.supplier_id) ?? null;
      copy.purchase_order = store.pos.find((p) => p.id === row.po_id) ?? null;
    } else if (arrKey === 'pos') {
      copy.items = store.poItems
        .filter((it) => it.po_id === row.id)
        .map((it) => ({
          ...it,
          material: store.materials.find((m) => m.id === it.material_id) ?? null,
        }));
      copy.supplier = store.suppliers.find((s) => s.id === row.supplier_id) ?? null;
      copy.child_pos = [];
    }
    return copy;
  };

  const makeRepo = (arrKey: keyof typeof store, idCounterStart = 100) => {
    let nextId = idCounterStart;
    return {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => {
        const arr = store[arrKey] as any[];
        const saveOne = (item: any) => {
          if (!item.id) {
            const row = { ...item, id: nextId++ };
            arr.push(row);
            return { ...row };
          }
          const idx = arr.findIndex((x) => x.id === item.id);
          if (idx >= 0) {
            arr[idx] = { ...arr[idx], ...item };
            return { ...arr[idx] };
          }
          arr.push({ ...item });
          return { ...item };
        };
        return Array.isArray(d) ? d.map(saveOne) : saveOne(d);
      }),
      find: jest.fn(async ({ where }: any = {}) =>
        (store[arrKey] as any[]).filter((r) => matchesWhere(r, where)).map((r) => hydrate(arrKey, r)),
      ),
      findOne: jest.fn(async ({ where }: any) => {
        const found = (store[arrKey] as any[]).find((r) => matchesWhere(r, where));
        return found ? hydrate(arrKey, found) : null;
      }),
      count: jest.fn(async ({ where }: any = {}) =>
        (store[arrKey] as any[]).filter((r) => matchesWhere(r, where)).length,
      ),
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        setLock: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => (store[arrKey] as any[]).map((x) => ({ ...x }))),
      })),
    } as any;
  };

  const returnRepo = makeRepo('returns', 50);
  const returnItemRepo = makeRepo('returnItems', 500);
  const debtAllocRepo = makeRepo('debtAllocations', 700);
  const poRepo = makeRepo('pos', 10);
  const poItemRepo = makeRepo('poItems', 100);
  const receiptRepo = makeRepo('receipts', 30);
  const receiptItemRepo = makeRepo('receiptItems', 300);
  const issueRepo = makeRepo('issues', 40);
  const issueItemRepo = makeRepo('issueItems', 400);
  const supplierStockRepo = makeRepo('supplierStocks', 80);
  const supplierRepo = makeRepo('suppliers', 20);
  const stockRepo = makeRepo('stocks', 10);
  const historyRepo = makeRepo('histories', 900);
  const productRepo = { findOne: jest.fn(async () => null) } as any;
  const materialRepo = makeRepo('materials', 60);
  const txRepo = makeRepo('transactions', 800);

  const manager: any = {
    connection: { options: { type: 'postgres' } },
    query: jest.fn(async () => []),
    getRepository: (entity: any) => {
      if (entity === PurchaseReturn) return returnRepo;
      if (entity === PurchaseReturnItem) return returnItemRepo;
      if (entity === PurchaseReturnDebtAllocation) return debtAllocRepo;
      if (entity === PurchaseOrder) return poRepo;
      if (entity === PurchaseOrderItem) return poItemRepo;
      if (entity === GoodsReceipt) return receiptRepo;
      if (entity === GoodsReceiptItem) return receiptItemRepo;
      if (entity === GoodsIssue) return issueRepo;
      if (entity === GoodsIssueItem) return issueItemRepo;
      if (entity === Supplier) return supplierRepo;
      if (entity === InventoryStock) return stockRepo;
      if (entity === SupplierStock) return supplierStockRepo;
      if (entity === StockHistory) return historyRepo;
      if (entity === Product) return productRepo;
      if (entity === Material) return materialRepo;
      if (entity === 'Transaction') return txRepo;
      return null;
    },
  };

  const dataSource: any = {
    transaction: jest.fn(async (_isoOrCb: any, maybeCb?: any) => {
      const cb = typeof _isoOrCb === 'function' ? _isoOrCb : maybeCb;
      return cb(manager);
    }),
  };

  const inventoryService: any = {
    assertWarehouseInTx: jest.fn(async () => ({ code: 'KHO_NPL', is_active: true })),
    lockMastersInOrder: jest.fn(async () => ({
      products: new Map(),
      materials: new Map(store.materials.map((m) => [m.id, m])),
    })),
    lockStocksInOrder: jest.fn(async () => undefined),
    updatePODeliveryStatus: jest.fn(async () => undefined),
    adjustSupplierStock: jest.fn(async () => undefined),
    adjustStock: jest.fn(
      async (
        type: 'IMPORT' | 'EXPORT',
        itemType: 'PRODUCT' | 'MATERIAL',
        itemId: number,
        qty: number,
        refCode: string,
        note: string,
        warehouse: string,
      ) => {
        const st = store.stocks.find(
          (s) => s.warehouse_code === warehouse && s.item_type === itemType && s.item_id === itemId,
        );
        const delta = type === 'EXPORT' ? -qty : qty;
        if (st) st.quantity += delta;
        const hist = {
          id: store.histories.length + 1,
          type,
          item_type: itemType,
          item_id: itemId,
          quantity: qty,
          warehouse,
          reference_code: refCode,
          note,
          balance_after: st?.quantity ?? 0,
        };
        store.histories.push(hist);
        return hist;
      },
    ),
  };

  const financeService: any = {
    createTransaction: jest.fn(async (data: any) => {
      const tx = { id: 800 + store.transactions.length, ...data };
      store.transactions.push(tx);
      return tx;
    }),
    getTransactionsByRef: jest.fn(async () => []),
    getTransactionsByRefCodes: jest.fn(async (codes: string[]) =>
      codes.includes('PXK-DEMO-30')
        ? [
            {
              id: 700,
              reference_code: 'PXK-DEMO-30',
              reference_type: 'GOODS_ISSUE_NPL',
              status: 'COMPLETED',
              type: 'EXPENSE',
              amount: 1000,
              allocations: [{ refCode: 'SO-DEMO-01', amount: 1000 }],
            },
          ]
        : [],
    ),
  };

  const service = new PurchaseReturnsService(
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
    inventoryService,
    undefined,
    undefined,
    dataSource,
    financeService,
    undefined,
  );

  return { service, store, financeService };
}

describe('PurchaseReturnsService VN business date (UTC-FIX-2)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(VN_AFTER_MIDNIGHT_UTC);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('generates PTN and PHN codes with YYMMDD in VN time (260401) at 2026-03-31T17:30:00Z', async () => {
    const { service } = setupHarness();

    const vendorRet = await service.createDraft({
      client_request_id: 'req-ptn-vn-01',
      return_type: 'VENDOR_RETURN',
      po_id: 1,
      goods_receipt_id: 20,
      warehouse_code: 'KHO_NPL',
      items: [{ goods_receipt_item_id: 201, quantity: 2 }],
    });
    expect(vendorRet.code).toMatch(/^PTN-260401-/);

    const nplRet = await service.createDraft({
      client_request_id: 'req-phn-vn-01',
      return_type: 'OUTSOURCING_MATERIAL_RETURN',
      goods_issue_id: 30,
      warehouse_code: 'KHO_NPL',
      items: [{ goods_issue_item_id: 301, quantity: 2 }],
    });
    expect(nplRet.code).toMatch(/^PHN-260401-/);
  });

  it('uses VN business date for receive_date, reference_date, and return_date fallback at 2026-03-31T17:30:00Z', async () => {
    const { service } = setupHarness({ receiptCreatedAt: VN_AFTER_MIDNIGHT_UTC, actualReceiveDate: null });

    const returnable = await service.getReturnableForPo(1);
    expect(returnable.receipt_items[0].receive_date).toBe('2026-04-01');
    expect(returnable.policy.reference_date).toBe('2026-04-01');
    expect(returnable.policy.elapsed_days).toBe(0);

    // 30d 23h 30m after 2026-03-31T17:30:00Z: keeps original timestamp for elapsed_days (30, not overdue)
    jest.setSystemTime(new Date('2026-05-01T17:00:00Z'));
    const beforeThreshold = await service.getReturnableForPo(1);
    expect(beforeThreshold.policy.reference_date).toBe('2026-04-01');
    expect(beforeThreshold.policy.elapsed_days).toBe(30);
    expect(beforeThreshold.policy.is_overdue).toBe(false);

    jest.setSystemTime(VN_AFTER_MIDNIGHT_UTC);
    const draft = await service.createDraft({
      client_request_id: 'req-confirm-vn-01',
      return_type: 'VENDOR_RETURN',
      po_id: 1,
      goods_receipt_id: 20,
      warehouse_code: 'KHO_NPL',
      items: [{ goods_receipt_item_id: 201, quantity: 2 }],
      submit: true,
    });
    const confirmed = await service.confirmStock(
      draft.id,
      { confirm_request_key: 'cfm-vn-01' },
      { username: 'kho.demo' },
    );
    expect(confirmed.confirmed_at).toEqual(VN_AFTER_MIDNIGHT_UTC);
    expect(confirmed.return_date).toBe('2026-04-01');
  });

  it('settleReturn defaults empty date to 2026-04-01 (todayVN) and normalizes +07:00 timestamps for DEBT_OFFSET, CASH_REFUND, and NPL_RETURN_ONLY', async () => {
    const { service, store, financeService } = setupHarness({
      poPaidAmount: 1000,
      supplierDebt: 250,
    });

    // 1. DEBT_OFFSET with empty date -> 2026-04-01
    const d1 = await service.createDraft({
      client_request_id: 'req-settle-debt-vn',
      return_type: 'VENDOR_RETURN',
      po_id: 1,
      goods_receipt_id: 20,
      warehouse_code: 'KHO_NPL',
      items: [{ goods_receipt_item_id: 201, quantity: 2 }],
      submit: true,
    });
    await service.confirmStock(d1.id, { confirm_request_key: 'cfm-settle-debt-vn' }, { username: 'kho.demo' });
    await service.settleReturn(
      d1.id,
      { settlement_method: 'DEBT_OFFSET', request_key: 'stl-debt-vn' },
      { username: 'kt.demo' },
    );
    expect(financeService.createTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        date: '2026-04-01',
        reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
      }),
      expect.anything(),
    );

    // 2. CASH_REFUND with +07:00 timestamp at 03:00 on 2026-04-01 -> 2026-04-01
    const d2 = await service.createDraft({
      client_request_id: 'req-settle-cash-vn',
      return_type: 'VENDOR_RETURN',
      po_id: 1,
      goods_receipt_id: 20,
      warehouse_code: 'KHO_NPL',
      items: [{ goods_receipt_item_id: 201, quantity: 3 }],
      submit: true,
    });
    await service.confirmStock(d2.id, { confirm_request_key: 'cfm-settle-cash-vn' }, { username: 'kho.demo' });
    await service.settleReturn(
      d2.id,
      {
        settlement_method: 'CASH_REFUND',
        date: '2026-04-01T03:00:00+07:00',
        request_key: 'stl-cash-vn',
      },
      { username: 'kt.demo' },
    );
    expect(financeService.createTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        date: '2026-04-01',
        reference_type: 'PURCHASE_RETURN_REFUND',
      }),
      expect.anything(),
    );

    // 3. convertRefundToDebtOffset with empty date -> 2026-04-01
    await service.convertRefundToDebtOffset(d2.id, {}, { username: 'kt.demo' });
    expect(financeService.createTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        date: '2026-04-01',
        reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
      }),
      expect.anything(),
    );

    // 4. OUTSOURCING_MATERIAL_RETURN with empty date -> 2026-04-01
    const d3 = await service.createDraft({
      client_request_id: 'req-settle-npl-vn',
      return_type: 'OUTSOURCING_MATERIAL_RETURN',
      goods_issue_id: 30,
      warehouse_code: 'KHO_NPL',
      items: [{ goods_issue_item_id: 301, quantity: 2 }],
      submit: true,
    });
    await service.confirmStock(d3.id, { confirm_request_key: 'cfm-settle-npl-vn' }, { username: 'kho.demo' });
    await service.settleReturn(
      d3.id,
      { settlement_method: 'NPL_RETURN_ONLY', request_key: 'stl-npl-vn' },
      { username: 'kt.demo' },
    );
    expect(financeService.createTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        date: '2026-04-01',
        reference_type: 'GOODS_RETURN_NPL',
      }),
      expect.anything(),
    );

    expect(store.transactions.every((t) => t.date === '2026-04-01')).toBe(true);
  });

  it('settleRequestFingerprint uses VN business date for timestamps while keeping empty date distinct', () => {
    const fpEmpty = settleRequestFingerprint({ settlement_method: 'DEBT_OFFSET' });
    const fpApr01Date = settleRequestFingerprint({
      settlement_method: 'DEBT_OFFSET',
      date: '2026-04-01',
    });
    const fpApr01Ts = settleRequestFingerprint({
      settlement_method: 'DEBT_OFFSET',
      date: '2026-04-01T03:00:00+07:00',
    });
    const fpMar31Ts = settleRequestFingerprint({
      settlement_method: 'DEBT_OFFSET',
      date: '2026-03-31T23:30:00+07:00',
    });

    expect(fpApr01Ts).toBe(fpApr01Date);
    expect(fpApr01Ts).not.toBe(fpMar31Ts);
    expect(fpEmpty).not.toBe(fpApr01Date);
  });
});

describe('toPurchaseReturnTxDate', () => {

    afterEach(() => jest.useRealTimers());

    it('trống ⇒ hôm nay theo giờ VN (00:30 ngày 01/04)', () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-03-31T17:30:00Z'));
        expect(toPurchaseReturnTxDate(undefined)).toBe('2026-04-01');
        expect(toPurchaseReturnTxDate('  ')).toBe('2026-04-01');
    });

    it('giữ ngày thuần, quy thời điểm có múi giờ về ngày VN', () => {
        expect(toPurchaseReturnTxDate('2026-03-31')).toBe('2026-03-31');
        expect(toPurchaseReturnTxDate('2026-03-31T17:30:00Z')).toBe('2026-04-01');
        expect(toPurchaseReturnTxDate('2026-04-01T00:30:00+07:00')).toBe('2026-04-01');
    });

    it('giờ không kèm múi giờ hiểu là giờ VN, không phụ thuộc máy chủ', () => {
        expect(toPurchaseReturnTxDate('2026-03-31T20:00')).toBe('2026-03-31');
        expect(toPurchaseReturnTxDate('2026-04-01T00:30:00')).toBe('2026-04-01');
    });

    it.each(['không phải ngày', '2026-02-30', '04/05/2026', '9999-12-31T18:00:00Z', new Date('invalid')])(
        'ngày sai, mơ hồ hoặc vượt miền trả 400: %s',
        (bad) => {
            expect(() => toPurchaseReturnTxDate(bad)).toThrow(BadRequestException);
        },
    );

    it('dấu vân tay tất toán không ném lỗi với ngày sai (settle tự trả 400)', () => {
        expect(() => settleRequestFingerprint({ date: '9999-12-31T18:00:00Z' } as any)).not.toThrow();
        expect(settleRequestFingerprint({ date: '2026-04-01T00:30:00+07:00' } as any))
            .toBe(settleRequestFingerprint({ date: '2026-04-01' } as any));
    });
});
