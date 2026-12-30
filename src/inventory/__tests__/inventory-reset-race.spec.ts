jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('InventoryService.resetAllStocks concurrent race with import/export (RACE-REST)', () => {
  function createConcurrentHarness() {
    const warehouses = [
      { code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
    ];
    let products = [
      { id: 10, sku: 'SP-A-M', name: 'Áo sơ mi Demo', quantity_in_stock: 20 },
      { id: 11, sku: 'SP-A-L', name: 'Áo sơ mi Demo L', quantity_in_stock: 0 },
    ];
    let materials = [
      { id: 5, code: 'NPL-05', name: 'Vải Demo', quantity_in_stock: 50 },
    ];
    let stocks = [
      { id: 1, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 20 },
      { id: 2, item_type: 'MATERIAL', item_id: 5, warehouse_code: 'KHO_TP', quantity: 50 },
    ];
    let histories: any[] = [
      { id: 1, type: 'IMPORT', item_type: 'PRODUCT', item_id: 10, warehouse: 'KHO_TP', quantity: 20, balance_after: 20 },
    ];

    const activeLocks = new Map<string, Promise<void>>();
    const lockEvents: string[] = [];

    const runTx = async (cb: (manager: any) => Promise<any>) => {
      const txLocksHeld = new Set<string>();
      const txReleases: Array<() => void> = [];

      const acquireKey = async (key: string) => {
        if (txLocksHeld.has(key)) return;
        while (activeLocks.has(key)) {
          await activeLocks.get(key);
        }
        let release!: () => void;
        const p = new Promise<void>((resolve) => {
          release = resolve;
        });
        activeLocks.set(key, p);
        txLocksHeld.add(key);
        lockEvents.push(key);
        txReleases.push(() => {
          activeLocks.delete(key);
          release();
        });
      };

      const stagedProducts = new Map<number, any>();
      const stagedMaterials = new Map<number, any>();
      let allProductsReset = false;
      let allMaterialsReset = false;
      const stagedStocks = new Map<string, any>();
      let allStocksDeleted = false;
      let allHistoriesDeleted = false;
      const stagedHistories: any[] = [];

      const stockKey = (s: any) => `${s.warehouse_code}::${s.item_type}::${s.item_id}`;
      const currentProducts = () =>
        products.map((p) => ({ ...(allProductsReset ? { ...p, quantity_in_stock: 0 } : p), ...(stagedProducts.get(p.id) ?? {}) }));
      const currentMaterials = () =>
        materials.map((m) => ({ ...(allMaterialsReset ? { ...m, quantity_in_stock: 0 } : m), ...(stagedMaterials.get(m.id) ?? {}) }));
      const currentStocks = () => {
        const map = new Map<string, any>();
        if (!allStocksDeleted) {
          for (const s of stocks) map.set(stockKey(s), { ...s });
        }
        for (const [k, v] of stagedStocks.entries()) map.set(k, { ...v });
        return Array.from(map.values());
      };

      const txWarehouseRepo: any = {
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (lock?.mode === 'pessimistic_write') await acquireKey(`WH:${where.code}`);
          await tick();
          return warehouses.find((w) => w.code === where?.code) ?? null;
        }),
      };

      const makeMasterRepo = (
        getList: () => any[],
        staged: Map<number, any>,
        markAllReset: () => void,
        prefix: 'PRODUCT' | 'MATERIAL',
      ) => ({
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (lock?.mode === 'pessimistic_write' && where?.id) {
            await acquireKey(`${prefix}:${where.id}`);
          }
          await tick();
          return getList().find((row) => row.id === where?.id) ?? null;
        }),
        update: jest.fn(async (id: number, patch: any) => {
          await tick();
          const row = getList().find((r) => r.id === id);
          if (row) staged.set(id, { ...row, ...patch });
          return { affected: row ? 1 : 0 };
        }),
        createQueryBuilder: jest.fn(() => {
          let isUpdate = false;
          let updatePatch: any = null;
          let lockMode: string | null = null;
          return {
            orderBy() { return this; },
            addOrderBy() { return this; },
            setLock(mode: string) { lockMode = mode; return this; },
            async getMany() {
              const ids = getList().map((r) => r.id).sort((a, b) => a - b);
              for (const id of ids) {
                if (lockMode === 'pessimistic_write') {
                  await acquireKey(`${prefix}:${id}`);
                }
              }
              await tick();
              return getList().sort((a, b) => a.id - b.id);
            },
            update() { isUpdate = true; return this; },
            set(patch: any) { updatePatch = patch; return this; },
            async execute() {
              await tick();
              if (isUpdate && updatePatch && updatePatch.quantity_in_stock === 0) {
                markAllReset();
                staged.clear();
              }
              return { affected: getList().length };
            },
          };
        }),
      });

      const txProductRepo = makeMasterRepo(currentProducts, stagedProducts, () => { allProductsReset = true; }, 'PRODUCT');
      const txMaterialRepo = makeMasterRepo(currentMaterials, stagedMaterials, () => { allMaterialsReset = true; }, 'MATERIAL');

      const txStockRepo: any = {
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (lock?.mode === 'pessimistic_write') {
            await acquireKey(`STOCK:${where.warehouse_code}:${where.item_type}:${where.item_id}`);
          }
          await tick();
          return (
            currentStocks().find(
              (s) =>
                s.item_type === where.item_type &&
                s.item_id === where.item_id &&
                s.warehouse_code === where.warehouse_code,
            ) ?? null
          );
        }),
        find: jest.fn(async ({ where }: any) => {
          await tick();
          return currentStocks().filter(
            (s) => s.item_type === where.item_type && s.item_id === where.item_id,
          );
        }),
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (record: any) => {
          await tick();
          const saved = { id: record.id ?? stocks.length + stagedStocks.size + 100, ...record };
          stagedStocks.set(stockKey(saved), saved);
          return saved;
        }),
        createQueryBuilder: jest.fn(() => {
          let isDelete = false;
          let lockMode: string | null = null;
          return {
            orderBy() { return this; },
            addOrderBy() { return this; },
            setLock(mode: string) { lockMode = mode; return this; },
            async getMany() {
              const keys = currentStocks().sort((a, b) => {
                if (a.warehouse_code !== b.warehouse_code) {
                  return a.warehouse_code < b.warehouse_code ? -1 : 1;
                }
                if (a.item_type !== b.item_type) {
                  return a.item_type < b.item_type ? -1 : 1;
                }
                return a.item_id - b.item_id;
              });
              for (const row of keys) {
                if (lockMode === 'pessimistic_write') {
                  await acquireKey(`STOCK:${row.warehouse_code}:${row.item_type}:${row.item_id}`);
                }
              }
              await tick();
              return currentStocks();
            },
            delete() { isDelete = true; return this; },
            async execute() {
              await tick();
              if (isDelete) {
                allStocksDeleted = true;
                stagedStocks.clear();
              }
              return { affected: 1 };
            },
          };
        }),
      };

      const txHistoryRepo: any = {
        findOne: jest.fn(async () => null),
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (record: any) => {
          await tick();
          const saved = { id: histories.length + stagedHistories.length + 1, ...record };
          stagedHistories.push(saved);
          return saved;
        }),
        createQueryBuilder: jest.fn(() => {
          let isDelete = false;
          return {
            delete() { isDelete = true; return this; },
            async execute() {
              await tick();
              if (isDelete) {
                allHistoriesDeleted = true;
                stagedHistories.splice(0, stagedHistories.length);
              }
              return { affected: 1 };
            },
          };
        }),
      };

      const manager: any = {
        connection: { options: { type: 'postgres' } },
        query: jest.fn(async (sql: string) => {
          if (sql.includes('pg_try_advisory_xact_lock')) {
            await acquireKey('ADVISORY:reset_all_stocks');
            return [{ acquired: true }];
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

      try {
        const res = await cb(manager);
        products = currentProducts();
        materials = currentMaterials();
        stocks = currentStocks();
        histories = allHistoriesDeleted ? [...stagedHistories] : [...histories, ...stagedHistories];
        return res;
      } finally {
        for (const release of txReleases.reverse()) {
          release();
        }
      }
    };

    const stockRepo: any = {
      manager: {
        connection: { options: { type: 'postgres' } },
        transaction: jest.fn(runTx),
      },
    };

    const service = new InventoryService(
      {} as any,
      stockRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    return {
      service,
      getState: () => ({ products, materials, stocks, histories }),
      lockEvents,
    };
  }

  it('serializes resetAllStocks with concurrent adjustStock using Master -> InventoryStock lock order so master and stock rows never diverge', async () => {
    const { service, getState, lockEvents } = createConcurrentHarness();

    await Promise.all([
      service.adjustStock('IMPORT', 'PRODUCT', 10, 5, 'IMP-RACE', 'Concurrent import', 'KHO_TP', 'u1'),
      service.resetAllStocks(),
    ]);

    const { products, materials, stocks, histories } = getState();
    const prod10 = products.find((p) => p.id === 10)!;
    const stock10Total = stocks
      .filter((s) => s.item_type === 'PRODUCT' && s.item_id === 10)
      .reduce((sum, s) => sum + Number(s.quantity), 0);

    expect(prod10.quantity_in_stock).toBe(stock10Total);
    expect(materials.find((m) => m.id === 5)!.quantity_in_stock).toBe(
      stocks.filter((s) => s.item_type === 'MATERIAL' && s.item_id === 5).reduce((sum, s) => sum + Number(s.quantity), 0),
    );
    if (stock10Total === 0) {
      expect(histories).toHaveLength(0);
    } else {
      expect(stock10Total).toBe(5);
      expect(histories).toHaveLength(1);
    }

    // Verify reset acquired Material -> Product -> InventoryStock locks in standard order
    const matIdx = lockEvents.indexOf('MATERIAL:5');
    const prod10Idx = lockEvents.lastIndexOf('PRODUCT:10');
    const stockIdx = lockEvents.lastIndexOf('STOCK:KHO_TP:MATERIAL:5');
    expect(matIdx).toBeGreaterThanOrEqual(0);
    expect(prod10Idx).toBeGreaterThan(matIdx);
    expect(stockIdx).toBeGreaterThan(matIdx);
  });

  it('serializes resetAllStocks with concurrent adjustStock in reverse start order as well', async () => {
    const { service, getState } = createConcurrentHarness();

    await Promise.all([
      service.resetAllStocks(),
      service.adjustStock('IMPORT', 'PRODUCT', 10, 5, 'IMP-RACE-2', 'Concurrent import 2', 'KHO_TP', 'u1'),
    ]);

    const { products, materials, stocks, histories } = getState();
    const prod10 = products.find((p) => p.id === 10)!;
    const stock10Total = stocks
      .filter((s) => s.item_type === 'PRODUCT' && s.item_id === 10)
      .reduce((sum, s) => sum + Number(s.quantity), 0);

    expect(prod10.quantity_in_stock).toBe(stock10Total);
    expect(materials.find((m) => m.id === 5)!.quantity_in_stock).toBe(
      stocks.filter((s) => s.item_type === 'MATERIAL' && s.item_id === 5).reduce((sum, s) => sum + Number(s.quantity), 0),
    );
    if (stock10Total === 0) {
      expect(histories).toHaveLength(0);
    } else {
      expect(stock10Total).toBe(5);
      expect(histories).toHaveLength(1);
    }
  });

  it('locks MATERIAL (id ASC) -> PRODUCT (id ASC) -> InventoryStock (warehouse, item_type, item_id ASC) inside resetAllStocks', async () => {
    const { service, getState, lockEvents } = createConcurrentHarness();

    const res = await service.resetAllStocks();
    expect(res).toEqual({ message: 'Đã reset toàn bộ tồn kho về 0' });
    expect(lockEvents).toEqual([
      'ADVISORY:reset_all_stocks',
      'MATERIAL:5',
      'PRODUCT:10',
      'PRODUCT:11',
      'STOCK:KHO_TP:MATERIAL:5',
      'STOCK:KHO_TP:PRODUCT:10',
    ]);

    const { products, materials, stocks, histories } = getState();
    expect(histories).toHaveLength(0);
    expect(stocks).toHaveLength(0);
    expect(products.every((p) => p.quantity_in_stock === 0)).toBe(true);
    expect(materials.every((m) => m.quantity_in_stock === 0)).toBe(true);
  });
});
