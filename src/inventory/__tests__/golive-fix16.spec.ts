import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  InventoryVouchersService,
  buildMasterKey,
  buildStockKey,
} from '../inventory-vouchers.service';
import {
  InventoryVoucher,
  InventoryVoucherStatus,
  InventoryVoucherType,
} from '../entities/inventory-voucher.entity';
import { InventoryVoucherItem } from '../entities/inventory-voucher-item.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { InventoryAdjustmentRequest } from '../entities/inventory-adjustment-request.entity';
import { PurchaseReturnsService } from '../purchase-returns.service';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturnDebtAllocation } from '../entities/purchase-return-debt-allocation.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsIssue } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { Supplier } from '../../suppliers/supplier.entity';

describe('GOLIVE-FIX16', () => {
  describe('40-06: Đảo phiếu kiểm kê đã chốt (InventoryVouchersService.reverse)', () => {
    function setupReverseHarness(options?: {
      financeService?: any;
      systemService?: any;
      initialStocks?: Array<{ warehouse_code: string; item_type: 'PRODUCT' | 'MATERIAL'; item_id: number; quantity: number }>;
    }) {
      const state = {
        nextVoucherId: 10,
        nextItemId: 100,
        vouchers: [] as any[],
        items: [] as any[],
        stocks: (options?.initialStocks ?? [
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT' as const, item_id: 1, quantity: 12 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT' as const, item_id: 2, quantity: 3 },
        ]).map((s, idx) => ({ id: idx + 1, ...s })),
        histories: [] as any[],
        products: [
          { id: 1, sku: 'SP-DEMO-01', name: 'Áo Demo 01', unit: 'cái', cost_price: 100000, product_type: 'STANDARD', quantity_in_stock: 12 },
          { id: 2, sku: 'SP-DEMO-02', name: 'Quần Demo 02', unit: 'cái', cost_price: 200000, product_type: 'STANDARD', quantity_in_stock: 3 },
        ],
        materials: [] as any[],
        adjRequests: [] as any[],
      };

      const matchesWhere = (row: any, where: any): boolean => {
        if (!where) return true;
        return Object.entries(where).every(([k, v]: [string, any]) => {
          if (v && typeof v === 'object' && v._type === 'in' && Array.isArray(v._value)) {
            return v._value.includes(row[k]);
          }
          return row[k] === v;
        });
      };

      const locks: string[] = [];
      const voucherRepo: any = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (data: any) => {
          if (!data.id) {
            const row = { ...data, id: state.nextVoucherId++ };
            state.vouchers.push(row);
            return { ...row };
          }
          const idx = state.vouchers.findIndex((v) => v.id === data.id);
          if (idx >= 0) {
            state.vouchers[idx] = { ...state.vouchers[idx], ...data };
            return { ...state.vouchers[idx] };
          }
          state.vouchers.push({ ...data });
          return { ...data };
        }),
        find: jest.fn(async ({ where }: any = {}) =>
          state.vouchers.filter((v) => matchesWhere(v, where)).map((v) => ({ ...v })),
        ),
        findOne: jest.fn(async ({ where, relations, lock }: any) => {
          if (lock) locks.push('voucher');
          const found = state.vouchers.find((v) => matchesWhere(v, where));
          if (!found) return null;
          const copy = { ...found };
          if (relations?.includes('items')) {
            copy.items = state.items
              .filter((i) => i.voucher_id === found.id)
              .map((i) => ({ ...i }));
          }
          return copy;
        }),
        findOneOrFail: jest.fn(async (opts: any) => {
          const found = await voucherRepo.findOne(opts);
          if (!found) throw new Error('Not found');
          return found;
        }),
        manager: null as any,
      };

      const itemRepo: any = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (data: any) => {
          const rows = Array.isArray(data) ? data : [data];
          const saved = rows.map((r) => {
            if (!r.id) {
              const row = { ...r, id: state.nextItemId++ };
              state.items.push(row);
              return { ...row };
            }
            const idx = state.items.findIndex((i) => i.id === r.id);
            if (idx >= 0) state.items[idx] = { ...state.items[idx], ...r };
            return { ...r };
          });
          return Array.isArray(data) ? saved : saved[0];
        }),
        find: jest.fn(async ({ where }: any = {}) =>
          state.items.filter((i) => matchesWhere(i, where)).map((i) => ({ ...i })),
        ),
      };

      const stockRepo: any = {
        findOne: jest.fn(async ({ where }: any) =>
          state.stocks.find((s) => matchesWhere(s, where)) ?? null,
        ),
      };

      const historyRepo: any = {
        find: jest.fn(async () => [...state.histories]),
        findOne: jest.fn(async ({ where }: any) =>
          state.histories.find((h) => matchesWhere(h, where)) ?? null,
        ),
      };

      const warehouseRepo: any = {
        findOne: jest.fn(async ({ where }: any) => ({
          id: 1,
          code: where.code,
          name: 'Kho Demo',
          is_active: true,
          allowed_types: ['PRODUCT', 'MATERIAL'],
        })),
      };

      const productRepo: any = {
        find: jest.fn(async () => state.products.map((p) => ({ ...p }))),
        createQueryBuilder: jest.fn(() => ({
          setLock: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn(async () => state.products.map((p) => ({ ...p }))),
        })),
      };

      const materialRepo: any = {
        find: jest.fn(async () => state.materials.map((m) => ({ ...m }))),
        createQueryBuilder: jest.fn(() => ({
          setLock: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn(async () => state.materials.map((m) => ({ ...m }))),
        })),
      };

      const adjRepo: any = {
        find: jest.fn(async ({ where, lock }: any) => {
          if (lock) locks.push('requests');
          return state.adjRequests.filter((r) => matchesWhere(r, where));
        }),
      };

      const manager: any = {
        connection: { options: { type: 'postgres' } },
        getRepository: (entity: any) => {
          if (entity === InventoryVoucher) return voucherRepo;
          if (entity === InventoryVoucherItem) return itemRepo;
          if (entity === InventoryStock) return stockRepo;
          if (entity === StockHistory) return historyRepo;
          if (entity === Warehouse) return warehouseRepo;
          if (entity === Product) return productRepo;
          if (entity === Material) return materialRepo;
          if (entity === InventoryAdjustmentRequest) return adjRepo;
          throw new Error(`Unexpected repo ${entity?.name || entity}`);
        },
      };

      voucherRepo.manager = {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => {
          const vSnap = state.vouchers.map((v) => ({ ...v }));
          const iSnap = state.items.map((i) => ({ ...i }));
          const sSnap = state.stocks.map((s) => ({ ...s }));
          try {
            return await cb(manager);
          } catch (err) {
            state.vouchers = vSnap;
            state.items = iSnap;
            state.stocks = sSnap;
            throw err;
          }
        }),
      };

      const inventoryService: any = {
        lockMastersInOrder: jest.fn(async () => ({
          products: new Map(state.products.map((p) => [p.id, p])),
          materials: new Map(state.materials.map((m) => [m.id, m])),
        })),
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
            const st = state.stocks.find(
              (s) => s.warehouse_code === warehouse && s.item_type === itemType && s.item_id === itemId,
            );
            const delta = type === 'EXPORT' ? -qty : qty;
            if (st) st.quantity += delta;
            const hist = {
              id: state.histories.length + 1,
              type,
              item_type: itemType,
              item_id: itemId,
              quantity: qty,
              warehouse,
              reference_code: refCode,
              note,
              balance_after: st?.quantity ?? 0,
            };
            state.histories.push(hist);
            return hist;
          },
        ),
      };

      const warehousesService: any = {
        assertActiveWarehouse: jest.fn(async (code: string) => ({
          id: 1,
          code,
          name: 'Kho Demo',
          is_active: true,
          allowed_types: ['PRODUCT', 'MATERIAL'],
        })),
      };

      const financeService = options?.financeService ?? {
        lockTransactionPeriod: jest.fn(async (date: string) => locks.push(date)),
        assertPeriodOpenForDate: jest.fn(async () => '2026-12-15'),
        createStocktakeTransaction: jest.fn(async (data: any) => ({ id: 500, ...data })),
      };

      const systemService = options?.systemService ?? {
        logAction: jest.fn(async () => ({ id: 1 })),
      };

      const service = new InventoryVouchersService(
        voucherRepo,
        itemRepo,
        stockRepo,
        historyRepo,
        warehouseRepo,
        productRepo,
        materialRepo,
        inventoryService,
        warehousesService,
        financeService,
        undefined,
        systemService,
      );

      // Seed a POSTED COUNT voucher:
      // SP-DEMO-01: book 10 -> counted 12 (variance +2, unit_cost 100000, total_value +200000)
      // SP-DEMO-02: book 5  -> counted 3  (variance -2, unit_cost 200000, total_value -400000)
      state.vouchers.push({
        id: 1,
        code: 'KK-20261215-0001',
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.POSTED,
        warehouse_code: 'KHO_TP',
        effective_date: '2026-12-15',
        posted_by: 'Thủ kho Demo 01',
        posted_at: new Date('2026-12-15T01:00:00Z'),
        is_reversed: false,
        reversal_of_id: null,
      });
      state.items.push(
        {
          id: 11,
          voucher_id: 1,
          warehouse_code: 'KHO_TP',
          item_type: 'PRODUCT',
          item_id: 1,
          item_code: 'SP-DEMO-01',
          item_name: 'Áo Demo 01',
          unit: 'cái',
          book_quantity: 10,
          counted_quantity: 12,
          quantity: 2,
          unit_cost: 100000,
          total_value: 200000,
          line_no: 1,
        },
        {
          id: 12,
          voucher_id: 1,
          warehouse_code: 'KHO_TP',
          item_type: 'PRODUCT',
          item_id: 2,
          item_code: 'SP-DEMO-02',
          item_name: 'Quần Demo 02',
          unit: 'cái',
          book_quantity: 5,
          counted_quantity: 3,
          quantity: -2,
          unit_cost: 200000,
          total_value: -400000,
          line_no: 2,
        },
      );

      return { service, state, inventoryService, financeService, systemService, locks };
    }

    it('đảo lùi tháng khóa kỳ tăng dần trước phiếu và yêu cầu đang chờ', async () => {
      const { service, state, locks } = setupReverseHarness();
      state.adjRequests.push({ source_stocktake_voucher_id: 1, status: 'PENDING' });
      await expect(service.reverse(1, { reason: 'Đảo kiểm kê', effective_date: '2026-11-30' }))
        .rejects.toThrow(/chờ duyệt/);
      expect(locks).toEqual(['2026-11-30', '2026-12-15', 'voucher', 'requests']);
    });

    it('reverses POSTED COUNT voucher accurately (quantities, unit_cost, reversal_of_id, keeps POSTED, logs action)', async () => {
      const { service, state, inventoryService, financeService, systemService } = setupReverseHarness();

      const original = { ...state.vouchers[0] };
      const res = await service.reverse(
        1,
        { reason: 'Kiểm đếm nhầm lô', effective_date: '2026-12-15' },
        { id: 9, name: 'Kế toán Demo 01' },
      );

      expect(state.vouchers[0]).toEqual(original);
      expect(state.vouchers[1]).toMatchObject({
        posted_by: 'Kế toán Demo 01', posted_by_id: 9, posted_at: expect.any(Date),
        reversal_reason: 'Kiểm đếm nhầm lô', reversal_of_id: 1,
      });
      expect(res.idempotent).toBe(false);
      expect(res.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect(res.voucher.is_reversed).toBe(true);
      expect(res.voucher.reversed_by).toBe('Kế toán Demo 01');
      expect(res.voucher.reversal_reason).toBe('Kiểm đếm nhầm lô');

      expect(res.reversal_voucher.voucher_type).toBe(InventoryVoucherType.COUNT_REVERSAL);
      expect(res.reversal_voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect(res.reversal_voucher.reversal_of_id).toBe(1);

      // Stock reverted back to book quantities: SP-1: 12 -> 10; SP-2: 3 -> 5
      expect(state.stocks.find((s) => s.item_id === 1)?.quantity).toBe(10);
      expect(state.stocks.find((s) => s.item_id === 2)?.quantity).toBe(5);

      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        1,
        2,
        res.reversal_voucher.code,
        expect.any(String),
        'KHO_TP',
        'Kế toán Demo 01',
        expect.anything(),
      );
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'IMPORT',
        'PRODUCT',
        2,
        2,
        res.reversal_voucher.code,
        expect.any(String),
        'KHO_TP',
        'Kế toán Demo 01',
        expect.anything(),
      );

      // Reversal items preserve unit_cost and invert variance & total_value
      const revItem1 = res.reversal_voucher.items.find((i: any) => i.item_id === 1);
      const revItem2 = res.reversal_voucher.items.find((i: any) => i.item_id === 2);
      expect(revItem1).toMatchObject({
        quantity: -2,
        unit_cost: 100000,
        total_value: -200000,
        book_quantity: 12,
        counted_quantity: 10,
      });
      expect(revItem2).toMatchObject({
        quantity: 2,
        unit_cost: 200000,
        total_value: 400000,
        book_quantity: 3,
        counted_quantity: 5,
      });

      // Finance reversal entries created for the reversed surplus/shortage values
      expect(financeService.createStocktakeTransaction).toHaveBeenCalledTimes(2);
      expect(systemService.logAction).toHaveBeenCalledWith(
        'INVENTORY',
        'REVERSE_STOCKTAKE',
        expect.stringContaining('KK-20261215-0001'),
        9,
        'Kế toán Demo 01',
        '1',
        expect.objectContaining({ original_voucher_id: 1, reversal_voucher_id: res.reversal_voucher.id }),
        null,
        'Kế toán Demo 01',
        expect.anything(),
      );
    });

    it.each([undefined, '   ', 123])('rejects missing or invalid reversal reason %p', async (reason) => {
      const { service, inventoryService, state } = setupReverseHarness();
      await expect(service.reverse(1, { reason: reason as any })).rejects.toThrow(/lý do/);
      expect(state.vouchers).toHaveLength(1);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('returns 409 on a second attempt without repeating movements or postings', async () => {
      const { service, state, inventoryService, financeService, systemService } = setupReverseHarness();
      await service.reverse(1, { reason: ' Đảo lần 1 ', note: 'Ghi chú' }, { id: 9, name: 'Kế toán Demo 01' });
      await expect(service.reverse(1, { reason: 'Đảo lần 2' })).rejects.toBeInstanceOf(ConflictException);
      expect(state.vouchers).toHaveLength(2);
      expect(state.vouchers[1].reversal_reason).toBe('Đảo lần 1');
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
      expect(financeService.createStocktakeTransaction).toHaveBeenCalledTimes(2);
      expect(systemService.logAction).toHaveBeenCalledTimes(1);
      expect(state.stocks.find((s) => s.item_id === 1)?.quantity).toBe(10);
      expect(state.stocks.find((s) => s.item_id === 2)?.quantity).toBe(5);
    });

    it('blocks reversal with clear item info when reversing surplus causes negative stock', async () => {
      // SP-DEMO-01 had surplus +2; suppose 1 unit was sold leaving only 1 -> exporting 2 would go -1
      const { service, state, inventoryService } = setupReverseHarness({
        initialStocks: [
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 1 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, quantity: 3 },
        ],
      });

      await expect(
        service.reverse(1, { reason: 'Thử đảo' }, { id: 9, name: 'Kế toán Demo 01' }),
      ).rejects.toThrow(/SP-DEMO-01/);

      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(state.vouchers).toHaveLength(1);
      expect(state.vouchers[0].is_reversed).toBe(false);
    });

    it('blocks reversal when inventory/accounting period is locked', async () => {
      const financeService = {
        lockTransactionPeriod: jest.fn(),
        assertPeriodOpenForDate: jest.fn(async () => {
          throw new BadRequestException('Kỳ kế toán 2026-12 đã khoá');
        }),
        createStocktakeTransaction: jest.fn(),
      };
      const { service, inventoryService } = setupReverseHarness({ financeService });

      await expect(
        service.reverse(1, { reason: 'Thử đảo kỳ khoá' }, { id: 9, name: 'Kế toán Demo 01' }),
      ).rejects.toThrow(/đã khoá/);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });
  });

  describe('42-06: Huỷ phiếu trả NCC ở STOCK_CONFIRMED & chuyển DRAFT refund sang DEBT_OFFSET', () => {
    function setupPurchaseReturnHarness(options?: {
      initialStockQty?: number;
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
            paid_amount: options?.poPaidAmount ?? 1000,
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
            actual_receive_date: new Date().toISOString().split('T')[0],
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
        suppliers: [
          {
            id: 10,
            name: 'Nhà cung cấp Demo 01',
            debt: options?.supplierDebt ?? 0,
            credit_balance: 0,
          },
        ] as any[],
        stocks: [
          { id: 1, warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 50, quantity: options?.initialStockQty ?? 10 },
        ] as any[],
        histories: [] as any[],
        transactions: [] as any[],
        materials: [{ id: 50, code: 'NPL-DEMO-50', name: 'Vải Demo 50', quantity_in_stock: options?.initialStockQty ?? 10 }],
      };

      const matchesWhere = (row: any, where: any): boolean => {
        if (!where) return true;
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

      const makeRepo = (arrKey: keyof typeof store, idCounterStart = 100) => {
        let nextId = idCounterStart;
        const repo: any = {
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
          find: jest.fn(async ({ where, relations }: any = {}) => {
            const arr = store[arrKey] as any[];
            return arr
              .filter((r) => matchesWhere(r, where))
              .map((r) => {
                const copy = { ...r };
                if (arrKey === 'returns' && relations?.includes('items')) {
                  copy.items = store.returnItems.filter((it) => it.return_id === r.id).map((it) => ({ ...it }));
                }
                if (arrKey === 'receipts' && relations?.includes('items')) {
                  copy.items = store.receiptItems.filter((it) => it.receipt_id === r.id).map((it) => ({ ...it }));
                }
                if (arrKey === 'pos' && relations?.includes('items')) {
                  copy.items = store.poItems.filter((it) => it.po_id === r.id).map((it) => ({ ...it }));
                }
                return copy;
              });
          }),
          findOne: jest.fn(async ({ where, relations }: any) => {
            const arr = store[arrKey] as any[];
            const found = arr.find((r) => matchesWhere(r, where));
            if (!found) return null;
            const copy = { ...found };
            if (arrKey === 'returns' && relations?.includes('items')) {
              copy.items = store.returnItems.filter((it) => it.return_id === found.id).map((it) => ({ ...it }));
            }
            if (arrKey === 'pos' && relations?.includes('items')) {
              copy.items = store.poItems.filter((it) => it.po_id === found.id).map((it) => ({ ...it }));
            }
            return copy;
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
        };
        return repo;
      };

      const returnRepo = makeRepo('returns', 50);
      const returnItemRepo = makeRepo('returnItems', 500);
      const debtAllocRepo = makeRepo('debtAllocations', 700);
      const poRepo = makeRepo('pos', 10);
      const poItemRepo = makeRepo('poItems', 100);
      const receiptRepo = makeRepo('receipts', 30);
      const receiptItemRepo = makeRepo('receiptItems', 300);
      const issueRepo = { findOne: jest.fn(async () => null), find: jest.fn(async () => []) } as any;
      const issueItemRepo = { findOne: jest.fn(async () => null), find: jest.fn(async () => []) } as any;
      const supplierRepo = makeRepo('suppliers', 20);
      const stockRepo = makeRepo('stocks', 10);
      const supplierStockRepo = { findOne: jest.fn(async () => null) } as any;
      const historyRepo = makeRepo('histories', 900);
      const productRepo = { findOne: jest.fn(async () => null) } as any;
      const materialRepo = makeRepo('materials', 60);
      const txRepo = makeRepo('transactions', 800);

      const manager: any = {
        connection: { options: { type: 'postgres' } },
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
        updatePODeliveryStatus: jest.fn(async (poId: number) => {
          const po = store.pos.find((p) => p.id === poId);
          if (po) po.status = POStatus.DELIVERED;
        }),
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

      // Helper to mock getTransactions for loadPoTransactions
      (service as any).loadPoTransactions = jest.fn(async () => store.transactions);

      return { service, store, inventoryService, financeService };
    }

    it('cancels STOCK_CONFIRMED return: restores exact exported stock without deleting StockHistory, updates PO delivery status, and is idempotent on 2nd call', async () => {
      const { service, store, inventoryService } = setupPurchaseReturnHarness({ initialStockQty: 10 });

      const draft = await service.createDraft({
        client_request_id: 'req-4206a',
        return_type: 'VENDOR_RETURN',
        po_id: 1,
        goods_receipt_id: 20,
        warehouse_code: 'KHO_NPL',
        items: [{ goods_receipt_item_id: 201, quantity: 4 }],
        submit: true,
      });
      await service.confirmStock(draft.id, { confirm_request_key: 'cfm-4206a' }, { username: 'kho.demo' });

      expect(store.stocks[0].quantity).toBe(6);
      expect(store.histories.filter((h) => h.reference_code === draft.code && h.type === 'EXPORT')).toHaveLength(1);

      inventoryService.updatePODeliveryStatus.mockClear();

      // Cancel at STOCK_CONFIRMED
      const cancelled = await service.cancelReturn(
        draft.id,
        { cancel_reason: 'Kho xuất nhầm số lượng' },
        { username: 'kho.demo' },
      );

      expect(cancelled.status).toBe('CANCELLED');
      expect(cancelled.cancel_reason).toBe('Kho xuất nhầm số lượng');
      expect(store.stocks[0].quantity).toBe(10);
      // Original EXPORT StockHistory preserved + new IMPORT reversal StockHistory added
      expect(store.histories.filter((h) => h.reference_code === draft.code && h.type === 'EXPORT')).toHaveLength(1);
      expect(store.histories.filter((h) => h.reference_code === draft.code && h.type === 'IMPORT')).toHaveLength(1);
      expect(inventoryService.updatePODeliveryStatus).toHaveBeenCalledWith(1, expect.anything());

      // 2nd cancel call is idempotent: no duplicate IMPORT, no duplicate updatePODeliveryStatus
      const adjustCallsBefore = inventoryService.adjustStock.mock.calls.length;
      inventoryService.updatePODeliveryStatus.mockClear();
      const cancelledAgain = await service.cancelReturn(draft.id, { cancel_reason: 'Gọi lần 2' });
      expect(cancelledAgain.status).toBe('CANCELLED');
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(adjustCallsBefore);
      expect(inventoryService.updatePODeliveryStatus).not.toHaveBeenCalled();
    });

    it.each([
      ['COMPLETED', GoodsReceiptStatus.COMPLETED],
      ['DRAFT', GoodsReceiptStatus.DRAFT],
    ])('PUR-REVIEW-FIX 1: blocks cancelling a STOCK_CONFIRMED return once a %s replacement receipt used its head-room', async (_label, replacementStatus) => {
      const { service, store, inventoryService } = setupPurchaseReturnHarness({ initialStockQty: 10 });

      const draft = await service.createDraft({
        client_request_id: `req-prf1-${_label}`,
        return_type: 'VENDOR_RETURN',
        po_id: 1,
        goods_receipt_id: 20,
        warehouse_code: 'KHO_NPL',
        items: [{ goods_receipt_item_id: 201, quantity: 4 }],
        submit: true,
      });
      await service.confirmStock(draft.id, { confirm_request_key: `cfm-prf1-${_label}` }, { username: 'kho.demo' });

      // Phiếu nhập bù 4 dùng phần trống do phiếu trả mở ra (10 nhận - 4 trả + 4 bù = 10 đặt)
      store.receipts.push({ id: 21, code: 'PNK-DEMO-21', po_id: 1, status: replacementStatus });
      store.receiptItems.push({ id: 211, receipt_id: 21, po_item_id: 101, material_id: 50, quantity: 4 });
      const adjustCalls = inventoryService.adjustStock.mock.calls.length;

      await expect(
        service.cancelReturn(draft.id, { cancel_reason: 'Thử huỷ sau nhập bù' }, { username: 'kho.demo' }),
      ).rejects.toThrow(/huỷ hoặc điều chỉnh phiếu nhập bù trước/);
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(adjustCalls);
      expect(store.returns.find((r) => r.id === draft.id)?.status).toBe('STOCK_CONFIRMED');

      // Phiếu nhập bù đã huỷ -> cho huỷ phiếu trả
      store.receipts.find((r) => r.id === 21)!.status = GoodsReceiptStatus.CANCELLED;
      const cancelled = await service.cancelReturn(draft.id, { cancel_reason: 'Huỷ sau khi bỏ nhập bù' });
      expect(cancelled.status).toBe('CANCELLED');
    });

    it('GOLIVE-REVIEW2 2: blocks cancelling an outsourcing output return (no po_item_id) once a replacement receipt used its head-room', async () => {
      const { service, store } = setupPurchaseReturnHarness();
      store.pos.push({
        id: 2, po_code: 'PO-DEMO-GC-02', type: POType.OUTSOURCING, status: POStatus.PARTIAL_DELIVERED,
        supplier_id: 10, semi_finished_products: [{ product_id: 70, output_quantity: 100 }],
      });
      store.receipts.push({ id: 30, code: 'PNK-DEMO-30', po_id: 2, status: GoodsReceiptStatus.COMPLETED });
      store.receiptItems.push({ id: 301, receipt_id: 30, po_item_id: null, material_id: null, product_id: 70, quantity: 100 });
      store.returns.push({ id: 900, po_id: 2, return_type: 'VENDOR_RETURN', status: 'STOCK_CONFIRMED' });
      store.returnItems.push({ id: 9001, return_id: 900, child_po_id: 2, po_item_id: null, material_id: null, product_id: 70, quantity: 20 });
      const items = store.returnItems.filter((it) => it.return_id === 900);
      const assertCancel = (retId: number) =>
        (service as any).assertCancelKeepsReceiptsWithinOrdered(retId, items, undefined, 2);

      // Chưa nhập bù: huỷ phiếu trả không vượt (100 nhận / 100 đặt)
      await expect(assertCancel(900)).resolves.toBeUndefined();

      // Phiếu nhập bù nháp 20 dùng phần trống: huỷ phiếu trả sẽ thành 120 / 100
      store.receipts.push({ id: 31, code: 'PNK-DEMO-31', po_id: 2, status: GoodsReceiptStatus.DRAFT });
      store.receiptItems.push({ id: 311, receipt_id: 31, po_item_id: null, material_id: null, product_id: 70, quantity: 20 });
      await expect(assertCancel(900)).rejects.toThrow(/đầu ra gia công.*vượt số lượng đặt \(100\)/);

      // Có phiếu trả khác còn hiệu lực trả thêm 20 thì vẫn cho huỷ (120 - 20 = 100)
      store.returns.push({ id: 901, po_id: 2, return_type: 'VENDOR_RETURN', status: 'COMPLETED' });
      store.returnItems.push({ id: 9011, return_id: 901, child_po_id: 2, po_item_id: null, material_id: null, product_id: 70, quantity: 20 });
      await expect(assertCancel(900)).resolves.toBeUndefined();
    });

    it('cancels linked DRAFT PURCHASE_RETURN_REFUND transaction when cancelling at STOCK_CONFIRMED', async () => {
      const { service, store } = setupPurchaseReturnHarness({ initialStockQty: 10 });

      store.transactions.push({
        id: 801,
        type: 'INCOME',
        status: 'DRAFT',
        amount: 400,
        reference_type: 'PURCHASE_RETURN_REFUND',
        reference_code: 'PO-DEMO-01',
        description: '[CHỜ NCC HOÀN TIỀN TRẢ HÀNG] PTN-DEMO-1',
      });
      store.returns.push({
        id: 51,
        code: 'PTN-DEMO-1',
        return_type: 'VENDOR_RETURN',
        status: 'STOCK_CONFIRMED',
        po_id: 1,
        goods_receipt_id: 20,
        supplier_id: 10,
        warehouse_code: 'KHO_NPL',
        finance_transaction_id: 801,
      });
      store.returnItems.push({
        id: 501,
        return_id: 51,
        po_item_id: 101,
        goods_receipt_item_id: 201,
        material_id: 50,
        warehouse_code: 'KHO_NPL',
        quantity: 4,
      });
      store.stocks[0].quantity = 6;

      const cancelled = await service.cancelReturn(
        51, { cancel_reason: 'Huỷ phiếu hoàn nháp' }, { full_name: 'Kho Demo' },
      );
      expect(store.transactions[0].description).toContain('PTN-DEMO-1: Huỷ phiếu hoàn nháp');
      expect(store.returns[0]).toMatchObject({
        cancelled_by: 'Kho Demo', cancelled_at: expect.any(Date), cancel_reason: 'Huỷ phiếu hoàn nháp',
      });
      expect(cancelled.status).toBe('CANCELLED');
      expect(store.stocks[0].quantity).toBe(10);
      expect(store.transactions[0].status).toBe('CANCELLED');
    });

    it('blocks cancelReturn with clear error when linked PURCHASE_RETURN_REFUND is COMPLETED', async () => {
      const { service, store, inventoryService } = setupPurchaseReturnHarness({ initialStockQty: 6 });

      store.transactions.push({
        id: 802,
        type: 'INCOME',
        status: 'COMPLETED',
        amount: 400,
        reference_type: 'PURCHASE_RETURN_REFUND',
        reference_code: 'PO-DEMO-01',
      });
      store.returns.push({
        id: 52,
        code: 'PTN-DEMO-2',
        return_type: 'VENDOR_RETURN',
        status: 'STOCK_CONFIRMED',
        po_id: 1,
        goods_receipt_id: 20,
        supplier_id: 10,
        warehouse_code: 'KHO_NPL',
        finance_transaction_id: 802,
      });
      store.returnItems.push({
        id: 502,
        return_id: 52,
        po_item_id: 101,
        goods_receipt_item_id: 201,
        material_id: 50,
        warehouse_code: 'KHO_NPL',
        quantity: 4,
      });

      await expect(
        service.cancelReturn(52, { cancel_reason: 'Thử huỷ khi phiếu thu đã hoàn tất' }),
      ).rejects.toThrow(/đảo phiếu hoàn NCC trước/);
      expect(store.transactions[0].status).toBe('COMPLETED');
      expect(store.returns[0].status).toBe('STOCK_CONFIRMED');
      expect(store.stocks[0].quantity).toBe(6);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('converts DRAFT CASH_REFUND settlement to DEBT_OFFSET (cancels DRAFT refund tx, updates debt/credit/paid_amount, idempotent)', async () => {
      const { service, store } = setupPurchaseReturnHarness({
        initialStockQty: 10,
        poPaidAmount: 1000,
        supplierDebt: 250,
      });

      const draft = await service.createDraft({
        client_request_id: 'req-4206b',
        return_type: 'VENDOR_RETURN',
        po_id: 1,
        goods_receipt_id: 20,
        warehouse_code: 'KHO_NPL',
        items: [{ goods_receipt_item_id: 201, quantity: 4 }],
        submit: true,
      });
      await service.confirmStock(draft.id, { confirm_request_key: 'cfm-4206b' }, { username: 'kho.demo' });

      // Settle as CASH_REFUND -> creates DRAFT PURCHASE_RETURN_REFUND for 400
      const settled = await service.settleReturn(
        draft.id,
        { settlement_method: 'CASH_REFUND', request_key: 'stl-4206b' },
        { username: 'kt.demo' },
      );
      expect(settled.status).toBe('COMPLETED');
      expect(settled.settlement_method).toBe('CASH_REFUND');
      expect(settled.refund_amount).toBe(400);
      expect(store.transactions).toHaveLength(1);
      expect(store.transactions[0].reference_type).toBe('PURCHASE_RETURN_REFUND');
      expect(store.transactions[0].status).toBe('DRAFT');

      // Convert DRAFT refund -> DEBT_OFFSET
      const converted = await service.convertRefundToDebtOffset(
        draft.id,
        { note: 'NCC không hoàn tiền mặt, chuyển cấn trừ công nợ' },
        { username: 'kt.demo' },
      );

      expect(converted.status).toBe('COMPLETED');
      expect(converted.settlement_method).toBe('DEBT_OFFSET');
      expect(converted.refund_amount).toBe(0);
      expect(converted.debt_reduced_amount).toBe(250);
      expect(store.suppliers[0].debt).toBe(0);
      expect(store.suppliers[0].credit_balance).toBe(150);
      expect(store.pos[0].paid_amount).toBe(600);
      expect(store.transactions[0].status).toBe('CANCELLED');
      expect(store.transactions[1]).toMatchObject({
        reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
        status: 'COMPLETED',
        amount: 400,
      });

      // 2nd call is idempotent
      const txCountBefore = store.transactions.length;
      const convertedAgain = await service.convertRefundToDebtOffset(draft.id, {}, { username: 'kt.demo' });
      expect(convertedAgain.settlement_method).toBe('DEBT_OFFSET');
      expect(store.transactions).toHaveLength(txCountBefore);
    });

    describe('GOLIVE-REVIEW-FIX1: convert/cancel consistency', () => {
      async function settleCashRefund(service: any, reqSuffix: string) {
        const draft = await service.createDraft({
          client_request_id: `req-rf1-${reqSuffix}`,
          return_type: 'VENDOR_RETURN',
          po_id: 1,
          goods_receipt_id: 20,
          warehouse_code: 'KHO_NPL',
          items: [{ goods_receipt_item_id: 201, quantity: 4 }],
          submit: true,
        });
        await service.confirmStock(draft.id, { confirm_request_key: `cfm-rf1-${reqSuffix}` }, { username: 'kho.demo' });
        const settled = await service.settleReturn(
          draft.id,
          { settlement_method: 'CASH_REFUND', request_key: `stl-rf1-${reqSuffix}` },
          { username: 'kt.demo' },
        );
        expect(settled.refund_amount).toBe(400);
        return draft;
      }

      it('rejects convert when stored refund_amount differs from the recomputed PO overpaid amount', async () => {
        const { service, store } = setupPurchaseReturnHarness({ initialStockQty: 10, poPaidAmount: 1000, supplierDebt: 250 });
        const draft = await settleCashRefund(service, 'a');
        store.returns.find((r) => r.id === draft.id).refund_amount = 300;

        await expect(
          service.convertRefundToDebtOffset(draft.id, {}, { username: 'kt.demo' }),
        ).rejects.toThrow(/không khớp số đã trả thừa/);
        expect(store.suppliers[0].debt).toBe(250);
        expect(store.suppliers[0].credit_balance || 0).toBe(0);
        expect(store.pos[0].paid_amount).toBe(1000);
        expect(store.transactions.filter((t) => t.reference_type === 'PURCHASE_RETURN_DEBT_OFFSET')).toHaveLength(0);
      });

      it('loads debt allocation inputs before reducing PO paid_amount (same order as settleReturn)', async () => {
        const { service } = setupPurchaseReturnHarness({ initialStockQty: 10, poPaidAmount: 1000, supplierDebt: 250 });
        const draft = await settleCashRefund(service, 'b');
        const loadSpy = jest.spyOn(service as any, 'loadDebtAllocationInputs');
        const reduceSpy = jest.spyOn(service as any, 'applyOverpaidPoPaidReductions');

        const converted = await service.convertRefundToDebtOffset(draft.id, {}, { username: 'kt.demo' });
        expect(converted.settlement_method).toBe('DEBT_OFFSET');
        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(reduceSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy.mock.invocationCallOrder[0]).toBeLessThan(reduceSpy.mock.invocationCallOrder[0]);
      });

      it('points to "chuyển sang cấn trừ công nợ" when cancelling a COMPLETED CASH_REFUND return with a DRAFT refund receipt', async () => {
        const { service, store } = setupPurchaseReturnHarness({ initialStockQty: 10, poPaidAmount: 1000, supplierDebt: 250 });
        const draft = await settleCashRefund(service, 'c');
        const stockBefore = store.stocks[0].quantity;

        await expect(
          service.cancelReturn(draft.id, { cancel_reason: 'Thử huỷ sau tất toán' }),
        ).rejects.toThrow(/Chuyển sang cấn trừ công nợ/);
        expect(store.transactions[0].status).toBe('DRAFT');
        expect(store.stocks[0].quantity).toBe(stockBefore);
      });
    });
  });
});
