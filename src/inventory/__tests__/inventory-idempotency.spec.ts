jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException, ConflictException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';
import { InventoryController } from '../inventory.controller';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';
import {
  INVENTORY_IDEMPOTENCY_LOCK_NAMESPACE,
  INVENTORY_RESET_LOCK_NAMESPACE,
} from '../../common/advisory-lock-keys';

describe('Inventory Idempotency & Reset Lock (IDEM2)', () => {
  function createHarness(options?: {
    dbType?: string;
    resetLockAcquired?: boolean;
    stocks?: any[];
  }) {
    const warehouses = [
      { code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { code: 'KHO_LOI', name: 'Kho Hàng Lỗi', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
    ];
    const products = [
      { id: 10, sku: 'SP-A-M', name: 'Áo sơ mi Demo', quantity_in_stock: 20 },
      { id: 11, sku: 'SP-A-L', name: 'Áo sơ mi Demo', quantity_in_stock: 5 },
    ];
    const materials = [
      { id: 20, code: 'NPL-01', name: 'Vải Cotton Demo', quantity_in_stock: 50 },
    ];
    const stocks = (options?.stocks ?? [
      { id: 1, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 20 },
      { id: 2, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_BTP', quantity: 10 },
      { id: 3, item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_BTP', quantity: 5 },
    ]).map((s) => ({ ...s }));
    const histories: any[] = [];
    const queryCalls: Array<{ sql: string; params?: any[] }> = [];

    const txWarehouseRepo: any = {
      findOne: jest.fn(async ({ where }: any) => warehouses.find((w) => w.code === where?.code) ?? null),
    };
    const txProductRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id) return products.find((p) => p.id === where.id) ?? null;
        if (where?.sku) return products.find((p) => p.sku === where.sku) ?? null;
        return null;
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const p = products.find((x) => x.id === id);
        if (p) Object.assign(p, patch);
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn(() => ({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => {
          products.forEach((p) => { p.quantity_in_stock = 0; });
          return { affected: products.length };
        }),
      })),
    };
    const txMaterialRepo: any = {
      findOne: jest.fn(async ({ where }: any) => materials.find((m) => m.id === where?.id) ?? null),
      update: jest.fn(async (id: number, patch: any) => {
        const m = materials.find((x) => x.id === id);
        if (m) Object.assign(m, patch);
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn(() => ({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => {
          materials.forEach((m) => { m.quantity_in_stock = 0; });
          return { affected: materials.length };
        }),
      })),
    };
    const txStockRepo: any = {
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
      save: jest.fn(async (record: any) => {
        const existing = stocks.find(
          (s) =>
            s.item_type === record.item_type &&
            s.item_id === record.item_id &&
            s.warehouse_code === record.warehouse_code,
        );
        if (existing) {
          Object.assign(existing, record);
          return existing;
        }
        const created = { id: stocks.length + 100, ...record };
        stocks.push(created);
        return created;
      }),
      createQueryBuilder: jest.fn(() => ({
        delete: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => {
          stocks.splice(0, stocks.length);
          return { affected: 1 };
        }),
      })),
    };
    const txHistoryRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.client_request_id) {
          return histories.find((h) => h.client_request_id === where.client_request_id) ?? null;
        }
        return null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (record: any) => {
        const saved = { id: histories.length + 1, ...record };
        histories.push(saved);
        return saved;
      }),
      createQueryBuilder: jest.fn(() => ({
        delete: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => {
          histories.splice(0, histories.length);
          return { affected: 1 };
        }),
      })),
    };

    const manager: any = {
      connection: { options: { type: options?.dbType ?? 'postgres' } },
      query: jest.fn(async (sql: string, params?: any[]) => {
        queryCalls.push({ sql, params });
        if (sql.includes('pg_try_advisory_xact_lock')) {
          return [{ acquired: options?.resetLockAcquired ?? true }];
        }
        return [];
      }),
      getRepository: jest.fn((entity: any) => {
        if (entity === Warehouse) return txWarehouseRepo;
        if (entity === Product) return txProductRepo;
        if (entity === Material) return txMaterialRepo;
        if (entity === InventoryStock) return txStockRepo;
        if (entity === StockHistory) return txHistoryRepo;
        throw new Error(`Unexpected entity ${entity?.name}`);
      }),
    };

    const stockRepo: any = {
      manager: {
        connection: { options: { type: options?.dbType ?? 'postgres' } },
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      },
    };

    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
      productRepo: txProductRepo,
      materialRepo: txMaterialRepo,
      historyRepo: txHistoryRepo,
    });

    return { service, products, materials, stocks, histories, queryCalls, stockRepo };
  }

  describe('adjustStock idempotency', () => {
    it('creates stock/history on first call, replays on duplicate key, and throws 409 on payload conflict', async () => {
      const { service, stocks, histories, queryCalls } = createHarness();

      const first = await service.adjustStock(
        'IMPORT',
        'PRODUCT',
        10,
        5,
        'ADJ-01',
        'Nhập kiểm kê',
        'KHO_TP',
        'tester',
        undefined,
        'KEY-ADJ-01',
      );

      expect(first.id).toBe(1);
      expect(first.client_request_id).toBe('KEY-ADJ-01');
      expect(first.client_request_fingerprint).toMatch(/^[a-f0-9]{64}$/);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(25);
      expect(histories).toHaveLength(1);
      expect(queryCalls).toContainEqual({
        sql: "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
        params: [INVENTORY_IDEMPOTENCY_LOCK_NAMESPACE, 'KEY-ADJ-01'],
      });

      const replay = await service.adjustStock(
        'IMPORT',
        'PRODUCT',
        10,
        5,
        'ADJ-01',
        'Nhập kiểm kê',
        'KHO_TP',
        'tester',
        undefined,
        'KEY-ADJ-01',
      );
      expect(replay.id).toBe(first.id);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(25);
      expect(histories).toHaveLength(1);

      await expect(
        service.adjustStock(
          'IMPORT',
          'PRODUCT',
          10,
          9,
          'ADJ-01',
          'Nhập kiểm kê',
          'KHO_TP',
          'tester',
          undefined,
          'KEY-ADJ-01',
        ),
      ).rejects.toThrow(ConflictException);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(25);
      expect(histories).toHaveLength(1);
    });

    it('rejects invalid client_request_id with 400', async () => {
      const { service } = createHarness();
      await expect(
        service.adjustStock('IMPORT', 'PRODUCT', 10, 5, 'ADJ-01', 'note', 'KHO_TP', 'tester', undefined, 'bad key !'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.adjustStock('IMPORT', 'PRODUCT', 10, 5, 'ADJ-01', 'note', 'KHO_TP', 'tester', undefined, 'a'.repeat(65)),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('transferStock idempotency', () => {
    it('transfers once, replays same key without double-moving stock, and rejects conflicting payload or cross-op reuse with 409', async () => {
      const { service, stocks, histories } = createHarness();

      const res1 = await service.transferStock(
        'PRODUCT',
        10,
        4,
        'KHO_TP',
        'KHO_LOI',
        'Hàng lỗi',
        'tester',
        'KEY-XFER-01',
      );
      expect(res1).toEqual({ message: 'Chuyển kho thành công' });
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(16);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_LOI')?.quantity).toBe(4);
      expect(histories).toHaveLength(2);
      expect(histories[0].client_request_id).toBe('KEY-XFER-01');
      expect(histories[1].client_request_id).toBeUndefined();

      const res2 = await service.transferStock(
        'PRODUCT',
        10,
        4,
        'KHO_TP',
        'KHO_LOI',
        'Hàng lỗi',
        'tester',
        'KEY-XFER-01',
      );
      expect(res2).toEqual({ message: 'Chuyển kho thành công' });
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(16);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_LOI')?.quantity).toBe(4);
      expect(histories).toHaveLength(2);

      await expect(
        service.transferStock('PRODUCT', 10, 6, 'KHO_TP', 'KHO_LOI', 'Hàng lỗi', 'tester', 'KEY-XFER-01'),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.adjustStock('EXPORT', 'PRODUCT', 10, 4, 'TRANSFER_OUT', 'Hàng lỗi', 'KHO_TP', 'tester', undefined, 'KEY-XFER-01'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('convertBtp idempotency', () => {
    it('converts once, replays even when remaining source stock is 0, and rejects conflicting reuse with 409', async () => {
      const { service, stocks, histories } = createHarness();

      const res1 = await service.convertBtp('SP-A-M', 'SP-A-L', 10, 'tester', 'KEY-BTP-01');
      expect(res1.success).toBe(true);
      expect(stocks.find((s) => s.item_id === 10 && s.warehouse_code === 'KHO_BTP')?.quantity).toBe(0);
      expect(stocks.find((s) => s.item_id === 11 && s.warehouse_code === 'KHO_BTP')?.quantity).toBe(15);
      expect(histories).toHaveLength(2);
      expect(histories[0].client_request_id).toBe('KEY-BTP-01');
      expect(histories[1].client_request_id).toBeUndefined();

      // Even though source KHO_BTP is now 0, replay succeeds with cached result
      const res2 = await service.convertBtp('SP-A-M', 'SP-A-L', 10, 'tester', 'KEY-BTP-01');
      expect(res2).toEqual(res1);
      expect(stocks.find((s) => s.item_id === 10 && s.warehouse_code === 'KHO_BTP')?.quantity).toBe(0);
      expect(stocks.find((s) => s.item_id === 11 && s.warehouse_code === 'KHO_BTP')?.quantity).toBe(15);
      expect(histories).toHaveLength(2);

      await expect(
        service.convertBtp('SP-A-M', 'SP-A-L', 3, 'tester', 'KEY-BTP-01'),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('resetAllStocks transaction and schema advisory lock', () => {
    it('acquires pg_try_advisory_xact_lock in transaction and clears stock when acquired', async () => {
      const { service, products, materials, stocks, histories, queryCalls, stockRepo } = createHarness({
        resetLockAcquired: true,
      });
      histories.push({ id: 99 });

      const res = await service.resetAllStocks();
      expect(res).toEqual({ message: 'Đã reset toàn bộ tồn kho về 0' });
      expect(stockRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(queryCalls).toContainEqual({
        sql: "SELECT pg_try_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2)) AS acquired",
        params: [INVENTORY_RESET_LOCK_NAMESPACE, 'reset_all_stocks'],
      });
      expect(histories).toHaveLength(0);
      expect(stocks).toHaveLength(0);
      expect(products.every((p) => p.quantity_in_stock === 0)).toBe(true);
      expect(materials.every((m) => m.quantity_in_stock === 0)).toBe(true);
    });

    it('throws 409 ConflictException and leaves data untouched when another reset holds the lock', async () => {
      const { service, products, materials, stocks, histories } = createHarness({
        resetLockAcquired: false,
      });
      histories.push({ id: 99 });

      await expect(service.resetAllStocks()).rejects.toThrow(ConflictException);
      expect(histories).toHaveLength(1);
      expect(stocks).toHaveLength(3);
      expect(products[0].quantity_in_stock).toBe(20);
      expect(materials[0].quantity_in_stock).toBe(50);
    });
  });

  describe('InventoryController header/body client_request_id extraction', () => {
    it('prefers x-client-request-id header over body and forwards to adjust/transfer/convertBtp', async () => {
      const inventoryService = {
        adjustStock: jest.fn(async () => ({ id: 1 })),
        transferStock: jest.fn(async () => ({ message: 'ok' })),
        convertBtp: jest.fn(async () => ({ success: true })),
      };
      const controller = new InventoryController(inventoryService as any);

      await controller.adjust(
        { type: 'IMPORT', itemType: 'PRODUCT', itemId: 10, quantity: 2, warehouse: 'KHO_TP', client_request_id: 'BODY-1' } as any,
        { headers: { 'x-client-request-id': 'HDR-1' }, user: { username: 'u1' } },
      );
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'IMPORT', 'PRODUCT', 10, 2, undefined, undefined, 'KHO_TP', 'u1', undefined, 'HDR-1', { rejectCombo: true },
      );

      await controller.transfer(
        { itemType: 'PRODUCT', itemId: 10, quantity: 2, fromWh: 'KHO_TP', toWh: 'KHO_LOI', note: 'n', client_request_id: 'BODY-2' },
        { headers: {}, user: { username: 'u1' } },
      );
      expect(inventoryService.transferStock).toHaveBeenCalledWith(
        'PRODUCT', 10, 2, 'KHO_TP', 'KHO_LOI', 'n', 'u1', 'BODY-2',
      );

      await controller.convertBtp(
        { sourceSku: 'SP-A-M', targetSku: 'SP-A-L', quantity: 2, clientRequestId: 'BODY-3' },
        { headers: {}, user: { username: 'u1' } },
      );
      expect(inventoryService.convertBtp).toHaveBeenCalledWith(
        'SP-A-M', 'SP-A-L', 2, 'u1', 'BODY-3',
      );
    });
  });
});
