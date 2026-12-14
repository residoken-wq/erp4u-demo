jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { StockHistory } from '../stock-history.entity';
import { Warehouse } from '../entities/warehouse.entity';

describe('InventoryService.convertBtp (TEST-COV3)', () => {
  function createHarness(overrides?: {
    products?: any[];
    stocks?: any[];
    warehouse?: any;
  }) {
    const products = overrides?.products ?? [
      { id: 10, sku: 'SP-A-M', name: 'Áo sơ mi Linen Demo', quantity_in_stock: 20 },
      { id: 11, sku: 'SP-A-L', name: 'Áo sơ mi Linen Demo', quantity_in_stock: 5 },
    ];
    const stocks = (overrides?.stocks ?? [
      { id: 1, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_BTP', quantity: 15 },
      { id: 2, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 5 },
      { id: 3, item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_BTP', quantity: 5 },
    ]).map((s) => ({ ...s }));
    const warehouse =
      overrides && 'warehouse' in overrides
        ? overrides.warehouse
        : { code: 'KHO_BTP', name: 'Kho BTP Demo', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] };
    const histories: any[] = [];

    const txProductRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.sku) return products.find((p) => p.sku === where.sku) ?? null;
        if (where?.id) return products.find((p) => p.id === where.id) ?? null;
        return null;
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const p = products.find((x) => x.id === id);
        if (p) Object.assign(p, patch);
        return { affected: 1 };
      }),
    };

    const txStockRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        return (
          stocks.find(
            (s) =>
              s.item_type === where.item_type &&
              s.item_id === where.item_id &&
              s.warehouse_code === where.warehouse_code,
          ) ?? null
        );
      }),
      find: jest.fn(async ({ where }: any) => {
        return stocks.filter((s) => s.item_type === where.item_type && s.item_id === where.item_id);
      }),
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
    };

    const txHistoryRepo: any = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        const saved = { id: histories.length + 1, ...data };
        histories.push(saved);
        return saved;
      }),
    };

    const txWarehouseRepo: any = {
      findOne: jest.fn(async () => warehouse),
    };

    const txMaterialRepo: any = {
      findOne: jest.fn(async () => null),
      update: jest.fn(),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Product) return txProductRepo;
        if (entity === InventoryStock) return txStockRepo;
        if (entity === StockHistory) return txHistoryRepo;
        if (entity === Warehouse) return txWarehouseRepo;
        if (entity === Material) return txMaterialRepo;
        throw new Error(`Unexpected entity ${entity?.name}`);
      }),
    };

    const stockRepo: any = {
      manager: {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      },
    };

    const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
      productRepo: txProductRepo,
      materialRepo: txMaterialRepo,
      historyRepo: txHistoryRepo,
    });

    return { service, products, stocks, histories, txProductRepo };
  }

  it.each([0, -5])('rejects non-positive conversion quantity (%s)', async (badQty) => {
    const { service } = createHarness();
    await expect(service.convertBtp('SP-A-M', 'SP-A-L', badQty)).rejects.toThrow(BadRequestException);
  });

  it('rejects identical source and target SKU', async () => {
    const { service } = createHarness();
    await expect(service.convertBtp('SP-A-M', 'SP-A-M', 5)).rejects.toThrow(BadRequestException);
  });

  it('rejects when source or target SKU does not exist', async () => {
    const { service } = createHarness();
    await expect(service.convertBtp('MISSING', 'SP-A-L', 5)).rejects.toThrow(BadRequestException);
    await expect(service.convertBtp('SP-A-M', 'MISSING', 5)).rejects.toThrow(BadRequestException);
  });

  it('rejects converting between products with different parent names', async () => {
    const { service } = createHarness({
      products: [
        { id: 10, sku: 'SP-A-M', name: 'Áo sơ mi Demo' },
        { id: 11, sku: 'SP-B-L', name: 'Quần tây Demo' },
      ],
    });
    await expect(service.convertBtp('SP-A-M', 'SP-B-L', 5)).rejects.toThrow(BadRequestException);
  });

  it('rejects when KHO_BTP stock is insufficient even if KHO_MAU has stock', async () => {
    const { service, histories } = createHarness({
      stocks: [
        { id: 1, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_BTP', quantity: 4 },
        { id: 2, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 100 },
      ],
    });

    await expect(service.convertBtp('SP-A-M', 'SP-A-L', 5)).rejects.toThrow(BadRequestException);
    expect(histories).toHaveLength(0);
  });

  it('transfers KHO_BTP stock from source to target, updates master totals excluding KHO_MAU, and logs histories', async () => {
    const { service, products, stocks, histories } = createHarness();

    const res = await service.convertBtp('SP-A-M', 'SP-A-L', 6, 'tester01');

    expect(res.success).toBe(true);
    const sourceBtp = stocks.find((s) => s.item_id === 10 && s.warehouse_code === 'KHO_BTP');
    const targetBtp = stocks.find((s) => s.item_id === 11 && s.warehouse_code === 'KHO_BTP');
    expect(sourceBtp.quantity).toBe(9);
    expect(targetBtp.quantity).toBe(11);

    // Master quantity_in_stock excludes KHO_MAU (so source = 9, not 9+5)
    expect(products.find((p) => p.id === 10).quantity_in_stock).toBe(9);
    expect(products.find((p) => p.id === 11).quantity_in_stock).toBe(11);

    expect(histories).toHaveLength(2);
    expect(histories[0]).toMatchObject({
      type: 'EXPORT',
      item_code: 'SP-A-M',
      quantity: 6,
      balance_after: 9,
      warehouse: 'KHO_BTP',
      updated_by: 'tester01',
    });
    expect(histories[1]).toMatchObject({
      type: 'IMPORT',
      item_code: 'SP-A-L',
      quantity: 6,
      balance_after: 11,
      warehouse: 'KHO_BTP',
      updated_by: 'tester01',
    });
    expect(histories[0].reference_code).toBe(histories[1].reference_code);
    expect(histories[0].reference_code).toMatch(/^CVT-/);
  });
});
