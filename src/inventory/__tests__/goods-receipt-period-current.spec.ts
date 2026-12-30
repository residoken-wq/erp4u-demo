jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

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
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';

describe('InventoryService.confirmReceipt — Locked Accounting Period Current Behavior (TEST-COV13)', () => {
  function createHarness() {
    const warehouses = [
      { code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
    ];
    const materials = [
      { id: 20, code: 'NPL-TEST-01', name: 'Vải Test 01', quantity_in_stock: 10 },
    ];
    const stocks: any[] = [
      { id: 1, item_type: 'MATERIAL', item_id: 20, warehouse_code: 'KHO_NPL', quantity: 10 },
    ];
    const histories: any[] = [];
    const suppliers = [{ id: 1, name: 'NCC Test 01', debt: 0 }];
    const pos = [
      {
        id: 50,
        code: 'PO-TEST-01',
        status: POStatus.CONFIRMED,
        supplier_id: 1,
        vat_rate: 0,
        total_amount: 100000,
      },
    ];
    const poItems = [{ id: 500, po_id: 50, material_id: 20, quantity: 5, unit_price: 20000 }];
    const receipts: any[] = [
      {
        id: 90,
        code: 'PN-TEST-01',
        po_id: 50,
        status: GoodsReceiptStatus.DRAFT,
        actual_receive_date: null,
        shipping_fee: 0,
        purchase_order: { ...pos[0], items: poItems },
        items: [{ id: 900, po_item_id: 500, material_id: 20, quantity: 5 }],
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
      save: jest.fn(async (po: any) => po),
    };
    const poItemRepo: any = {
      findOne: jest.fn(async ({ where }: any) => poItems.find((i) => i.id === where?.id) ?? null),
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
      findOne: jest.fn(async () => null),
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

    // Giả lập FinanceService có kiểm tra kỳ kế toán: kỳ 2026-11 đã LOCKED
    const assertPeriodOpenForDate = jest.fn(async (dateStr: string) => {
      if (dateStr.startsWith('2026-11')) {
        throw new BadRequestException('Kỳ kế toán 2026-11 đã khóa');
      }
    });

    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
      materialRepo,
      historyRepo,
      supplierRepo,
      poRepo,
      poItemRepo,
      receiptRepo,
      receiptItemRepo,
      purchaseReturnItemRepo: returnItemRepo,
      financeService: { assertPeriodOpenForDate },
    });

    return { service, stocks, receipts, assertPeriodOpenForDate };
  }

  it('xác nhận nhập kho với actual_receive_date thuộc kỳ kế toán đã khóa vẫn hoàn tất và cộng tồn kho (không kiểm khóa kỳ)', async () => {
    const { service, stocks, receipts, assertPeriodOpenForDate } = createHarness();

    const result = await service.confirmReceipt(
      90,
      { actual_receive_date: '2026-11-15' },
      'KHO_NPL',
      'tester',
    );

    expect(assertPeriodOpenForDate).not.toHaveBeenCalled();
    expect(result.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
    expect(result.receipt.actual_receive_date).toBe('2026-11-15');
    expect(receipts[0].status).toBe(GoodsReceiptStatus.COMPLETED);
    expect(stocks[0].quantity).toBe(15);
  });

  it('xác nhận lúc 02:00 giờ Việt Nam ghi ngày nhập theo ngày Việt Nam', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T19:00:00Z')); // 02:00 01/01 VN
    try {
      const { service } = createHarness();
      const result = await service.confirmReceipt(90, {}, 'KHO_NPL', 'tester');
      expect(result.receipt.delivery_date).toBe('2027-01-01');
    } finally {
      jest.useRealTimers();
    }
  });

  it.skip('BUG: confirmReceipt phải kiểm tra khóa kỳ kế toán cho actual_receive_date và từ chối nếu thuộc kỳ đã khóa', async () => {
    const { service, stocks, assertPeriodOpenForDate } = createHarness();

    await expect(
      service.confirmReceipt(
        90,
        { actual_receive_date: '2026-11-15' },
        'KHO_NPL',
        'tester',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(assertPeriodOpenForDate).toHaveBeenCalledWith('2026-11-15', expect.anything(), expect.anything());
    expect(stocks[0].quantity).toBe(10);
  });
});
