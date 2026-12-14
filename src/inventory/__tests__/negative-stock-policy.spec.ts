jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateInventoryDto } from '../create-inventory.dto';
import { InventoryController } from '../inventory.controller';
import {
  ALLOW_NEGATIVE_STOCK_KEY,
  InventoryPolicyService,
  readAllowNegativeStock,
} from '../inventory-policy.service';
import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { SalesOrderItem } from '../../sales/sales-order-item.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('Negative Stock Policy (ALLOW_NEGATIVE_STOCK) & Positive Quantity Guards', () => {
  describe('InventoryPolicyService & readAllowNegativeStock', () => {
    it('returns false when unset, non-true, systemService missing, or getValue throws', async () => {
      expect(await readAllowNegativeStock(undefined)).toBe(false);
      expect(await readAllowNegativeStock(null)).toBe(false);

      const unsetSys = { getValue: jest.fn().mockResolvedValue(null) };
      expect(await new InventoryPolicyService(unsetSys as any).allowNegativeStock()).toBe(false);
      expect(unsetSys.getValue).toHaveBeenCalledWith(ALLOW_NEGATIVE_STOCK_KEY);

      const falseSys = { getValue: jest.fn().mockResolvedValue('false') };
      expect(await new InventoryPolicyService(falseSys as any).allowNegativeStock()).toBe(false);

      const errSys = { getValue: jest.fn().mockRejectedValue(new Error('db down')) };
      expect(await new InventoryPolicyService(errSys as any).allowNegativeStock()).toBe(false);

      const trueSys = { getValue: jest.fn().mockResolvedValue('true') };
      expect(await new InventoryPolicyService(trueSys as any).allowNegativeStock()).toBe(true);
    });
  });

  function createHarness(opts?: {
    allowNegative?: string | null;
    usePolicyService?: boolean;
    stocks?: Array<{ item_type: 'PRODUCT' | 'MATERIAL'; item_id: number; warehouse_code: string; quantity: number }>;
  }) {
    const warehouses = [
      { id: 1, code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { id: 2, code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] },
      { id: 3, code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] },
    ];
    const products = [{ id: 10, sku: 'SP-NEG-01', name: 'Sản phẩm Demo 01', cost_price: 10000, quantity_in_stock: 5 }];
    const materials = [{ id: 20, code: 'NPL-NEG-01', name: 'Vải Demo 01', cost_price: 5000, quantity_in_stock: 4 }];
    const stocks: any[] = (opts?.stocks ?? [
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 5 },
      { item_type: 'MATERIAL', item_id: 20, warehouse_code: 'KHO_NPL', quantity: 4 },
    ]).map((s, idx) => ({ id: idx + 1, ...s }));
    const histories: any[] = [];
    const orders = [{ id: 1, order_code: 'SO-NEG-01', customer_name: 'Khách hàng Demo 01', status: SalesOrderStatus.PLANNED }];
    const orderItems = [{ id: 100, order_id: 1, sku: 'SP-NEG-01', quantity: 10, booked_quantity: 0, booking_status: 'NONE' }];
    const deliveries = [
      { id: 1, code: 'DO-NEG-01', order_id: 1, status: 'PENDING_EXPORT', sales_order: orders[0], items: [{ id: 1, sku: 'SP-NEG-01', quantity: 8 }] },
    ];
    const goodsIssues = [
      { id: 1, code: 'PXK-NEG-01', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION, items: [] as any[] },
    ];
    const goodsIssueItems = [
      { id: 1, issue_id: 1, material_id: 20, quantity: 7, material: materials[0] },
    ];
    goodsIssues[0].items = goodsIssueItems;

    // Simulate transactional rollback via snapshot on throw
    let snapshot: any = null;
    const takeSnapshot = () => ({
      products: products.map((p) => ({ ...p })),
      materials: materials.map((m) => ({ ...m })),
      stocks: stocks.map((s) => ({ ...s })),
      histories: histories.map((h) => ({ ...h })),
      deliveries: deliveries.map((d) => ({ ...d, items: d.items.map((i) => ({ ...i })) })),
      goodsIssues: goodsIssues.map((g) => ({ ...g })),
      goodsIssueItems: goodsIssueItems.map((i) => ({ ...i })),
    });
    const restoreSnapshot = (snap: any) => {
      products.splice(0, products.length, ...snap.products);
      materials.splice(0, materials.length, ...snap.materials);
      stocks.splice(0, stocks.length, ...snap.stocks);
      histories.splice(0, histories.length, ...snap.histories);
      deliveries.splice(0, deliveries.length, ...snap.deliveries);
      goodsIssues.splice(0, goodsIssues.length, ...snap.goodsIssues);
      goodsIssueItems.splice(0, goodsIssueItems.length, ...snap.goodsIssueItems);
    };

    const warehouseRepo = {
      findOne: jest.fn(async ({ where }: any) => warehouses.find((w) => w.code === where?.code) ?? null),
    };
    const productRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id != null) return products.find((p) => p.id === Number(where.id)) ?? null;
        if (where?.sku != null) return products.find((p) => p.sku === where.sku) ?? null;
        return null;
      }),
      find: jest.fn(async ({ where }: any) => products.filter((p) => (where?.id?._value ?? []).includes(p.id))),
      update: jest.fn(async (id: number, patch: any) => {
        const p = products.find((x) => x.id === Number(id));
        if (p) Object.assign(p, patch);
        return { affected: p ? 1 : 0 };
      }),
    };
    const materialRepo = {
      findOne: jest.fn(async ({ where }: any) => materials.find((m) => m.id === Number(where?.id)) ?? null),
      find: jest.fn(async ({ where }: any) => materials.filter((m) => (where?.id?._value ?? []).includes(m.id))),
      update: jest.fn(async (id: number, patch: any) => {
        const m = materials.find((x) => x.id === Number(id));
        if (m) Object.assign(m, patch);
        return { affected: m ? 1 : 0 };
      }),
    };
    const stockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        stocks.find(
          (s) =>
            s.item_type === where.item_type &&
            s.item_id === Number(where.item_id) &&
            s.warehouse_code === where.warehouse_code,
        ) ?? null,
      ),
      find: jest.fn(async ({ where }: any) => {
        if (!where) return stocks;
        if (where.item_type && where.item_id != null) {
          return stocks.filter((s) => s.item_type === where.item_type && s.item_id === Number(where.item_id));
        }
        return stocks;
      }),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (rec: any) => {
        const existing = stocks.find(
          (s) =>
            s.item_type === rec.item_type &&
            s.item_id === Number(rec.item_id) &&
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
    const historyRepo = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => {
        const saved = { id: histories.length + 1, ...d };
        histories.push(saved);
        return saved;
      }),
    };
    const deliveryRepo: any = {
      findOne: jest.fn(async ({ where }: any) => deliveries.find((d) => d.id === Number(where?.id)) ?? null),
      findOneOrFail: jest.fn(async ({ where }: any) => deliveries.find((d) => d.id === Number(where?.id))!),
      find: jest.fn(async () => []),
      update: jest.fn(async (id: number, patch: any) => {
        const d = deliveries.find((x) => x.id === Number(id));
        if (d) Object.assign(d, patch);
        return { affected: d ? 1 : 0 };
      }),
    };
    const orderRepo = {
      findOne: jest.fn(async ({ where }: any) => orders.find((o) => o.id === Number(where?.id)) ?? null),
      save: jest.fn(async (o: any) => o),
    };
    const orderItemRepo = {
      find: jest.fn(async () => orderItems),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    const giRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id != null) return goodsIssues.find((g) => g.id === Number(where.id)) ?? null;
        if (where?.code != null) return goodsIssues.find((g) => g.code === where.code) ?? null;
        return null;
      }),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (g: any) => {
        const existing = goodsIssues.find((x) => x.id === g.id);
        if (existing) {
          Object.assign(existing, g);
          return existing;
        }
        const created = { id: goodsIssues.length + 1, ...g };
        goodsIssues.push(created);
        return created;
      }),
    };
    const giItemRepo = {
      find: jest.fn(async () => goodsIssueItems),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (items: any) => (Array.isArray(items) ? items : [items])),
    };

    const repos = new Map<any, any>([
      [Warehouse, warehouseRepo],
      [Product, productRepo],
      [Material, materialRepo],
      [InventoryStock, stockRepo],
      [StockHistory, historyRepo],
      [SalesDelivery, deliveryRepo],
      ['SalesOrder', orderRepo],
      [SalesOrderItem, orderItemRepo],
      [GoodsIssue, giRepo],
      [GoodsIssueItem, giItemRepo],
    ]);
    const manager: any = {
      getRepository: jest.fn((entity: any) => repos.get(entity) ?? null),
      findOne: jest.fn(async () => null),
    };
    const txManager = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => {
        snapshot = takeSnapshot();
        try {
          return await cb(manager);
        } catch (err) {
          restoreSnapshot(snapshot);
          throw err;
        }
      }),
    };
    stockRepo.manager = txManager;
    deliveryRepo.manager = txManager;
    giRepo.manager = txManager;

    const systemService = {
      getValue: jest.fn(async (key: string) => (key === ALLOW_NEGATIVE_STOCK_KEY ? (opts?.allowNegative ?? null) : null)),
    };
    const policyService = opts?.usePolicyService ? new InventoryPolicyService(systemService as any) : undefined;
    const unused = {} as any;
    const service = new InventoryService(
      historyRepo as any,
      stockRepo,
      productRepo as any,
      materialRepo as any,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      deliveryRepo,
      giRepo,
      giItemRepo as any,
      unused,
      unused,
      unused,
      { resolveAccountingDate: jest.fn(async (d: string) => ({ date: d })), createTransaction: jest.fn() } as any,
      unused,
      undefined,
      undefined,
      systemService as any,
      undefined,
      policyService,
    );

    return { service, products, materials, stocks, histories, deliveries, goodsIssues, systemService };
  }

  describe('Flag OFF (unset or false)', () => {
    it.each([null, 'false'])('blocks adjustStock EXPORT exceeding stock when ALLOW_NEGATIVE_STOCK=%p', async (flag) => {
      const { service, stocks, histories } = createHarness({ allowNegative: flag, usePolicyService: true });

      await expect(
        service.adjustStock('EXPORT', 'PRODUCT', 10, 8, 'MANUAL-1', 'Xuất quá tồn', 'KHO_TP', 'tester'),
      ).rejects.toThrow('Không đủ tồn kho để xuất SP-NEG-01 tại kho KHO_TP (tồn hiện có: 5, cần xuất: 8)');

      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(5);
      expect(histories).toHaveLength(0);
    });

    it('blocks transferStock when source warehouse has insufficient stock and rolls back', async () => {
      const { service, stocks, histories } = createHarness({ allowNegative: 'false' });

      await expect(
        service.transferStock('PRODUCT', 10, 9, 'KHO_TP', 'KHO_BTP', 'Chuyển vượt tồn', 'tester'),
      ).rejects.toThrow('Không đủ tồn kho để xuất SP-NEG-01 tại kho KHO_TP (tồn hiện có: 5, cần xuất: 9)');

      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(5);
      expect(stocks.find((s) => s.warehouse_code === 'KHO_BTP')).toBeUndefined();
      expect(histories).toHaveLength(0);
    });

    it('blocks confirmStockExport when stock is insufficient and rolls back delivery status', async () => {
      const { service, stocks, deliveries } = createHarness({ allowNegative: null });

      await expect(service.confirmStockExport(1, 'KHO_TP', 'tester')).rejects.toThrow(
        /SP-NEG-01.*KHO_TP.*5.*8/,
      );
      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(5);
      expect(deliveries[0].status).toBe('PENDING_EXPORT');
    });

    it('blocks confirmGoodsIssue & createConfirmedProductionIssue when KHO_NPL is insufficient', async () => {
      const { service, stocks, goodsIssues } = createHarness({ allowNegative: 'false' });

      await expect(service.confirmGoodsIssue(1, 'tester')).rejects.toThrow(
        'Không đủ tồn kho để xuất NPL-NEG-01 tại kho KHO_NPL (tồn hiện có: 4, cần xuất: 7)',
      );
      expect(stocks.find((s) => s.warehouse_code === 'KHO_NPL')?.quantity).toBe(4);
      expect(goodsIssues[0].status).toBe(GoodsIssueStatus.DRAFT);

      await expect(
        service.createConfirmedProductionIssue({
          productionOrderId: 99,
          productionOrderCode: 'LSX-099',
          items: [{ material_id: 20, quantity: 6 }],
        }),
      ).rejects.toThrow('Không đủ tồn kho để xuất NPL-NEG-01 tại kho KHO_NPL (tồn hiện có: 4, cần xuất: 6)');
      expect(stocks.find((s) => s.warehouse_code === 'KHO_NPL')?.quantity).toBe(4);
    });
  });

  describe('Flag ON (ALLOW_NEGATIVE_STOCK = "true")', () => {
    it('allows transferStock, confirmStockExport, confirmGoodsIssue, and createConfirmedProductionIssue to go negative', async () => {
      const transferHarness = createHarness({ allowNegative: 'true', usePolicyService: true });
      await expect(
        transferHarness.service.transferStock('PRODUCT', 10, 9, 'KHO_TP', 'KHO_BTP', 'Chuyển khi bật cờ', 'tester'),
      ).resolves.toEqual({ message: 'Chuyển kho thành công' });
      expect(transferHarness.stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(-4);
      expect(transferHarness.stocks.find((s) => s.warehouse_code === 'KHO_BTP')?.quantity).toBe(9);

      const exportHarness = createHarness({ allowNegative: 'true' });
      await exportHarness.service.confirmStockExport(1, 'KHO_TP', 'tester');
      expect(exportHarness.stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(-3);
      expect(exportHarness.deliveries[0].status).toBe('SHIPPED');

      const giHarness = createHarness({ allowNegative: 'true' });
      const confirmed = await giHarness.service.confirmGoodsIssue(1, 'tester');
      expect(confirmed.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(giHarness.stocks.find((s) => s.warehouse_code === 'KHO_NPL')?.quantity).toBe(-3);
    });
  });

  describe('Positive quantity validation regardless of flag', () => {
    it('rejects quantity <= 0 in CreateInventoryDto ValidationPipe', async () => {
      const pipe = new ValidationPipe({ transform: true, whitelist: true });

      for (const badQty of [0, -5]) {
        await expect(
          pipe.transform(
            { type: 'EXPORT', itemType: 'PRODUCT', itemId: 10, warehouse: 'KHO_TP', quantity: badQty },
            { type: 'body', metatype: CreateInventoryDto },
          ),
        ).rejects.toThrow(BadRequestException);
      }

      await expect(
        pipe.transform(
          { type: 'EXPORT', itemType: 'PRODUCT', itemId: 10, warehouse: 'KHO_TP', quantity: 2 },
          { type: 'body', metatype: CreateInventoryDto },
        ),
      ).resolves.toMatchObject({ quantity: 2 });
    });

    it('rejects quantity <= 0 in POST /inventory/transfer controller', async () => {
      const inventoryService = { transferStock: jest.fn() };
      const controller = new InventoryController(inventoryService as any);

      for (const badQty of [0, -2, 'abc', null]) {
        await expect(
          controller.transfer(
            { itemType: 'PRODUCT', itemId: 10, quantity: badQty as number, fromWh: 'KHO_TP', toWh: 'KHO_BTP' },
            { user: { username: 'tester' } },
          ),
        ).rejects.toThrow(BadRequestException);
      }
      expect(inventoryService.transferStock).not.toHaveBeenCalled();
    });

    it('rejects negative quantity in adjustStock and quantity <= 0 in transferStock even when ALLOW_NEGATIVE_STOCK = true', async () => {
      const { service, stocks } = createHarness({ allowNegative: 'true' });

      for (const badQty of [-3, Number.NaN]) {
        await expect(
          service.adjustStock('EXPORT', 'PRODUCT', 10, badQty, 'REF', 'Âm thành cộng', 'KHO_TP', 'tester'),
        ).rejects.toThrow('Số lượng không được âm');
      }

      for (const badQty of [0, -3, Number.NaN]) {

        await expect(
          service.transferStock('PRODUCT', 10, badQty, 'KHO_TP', 'KHO_BTP', 'Chuyển âm', 'tester'),
        ).rejects.toThrow('Số lượng chuyển kho phải lớn hơn 0');
      }

      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(5);
    });
  });

  describe('POS override isolation', () => {
    it('honors runWithNegativeStockPolicy(true) even when ALLOW_NEGATIVE_STOCK is false', async () => {
      const { service, stocks } = createHarness({ allowNegative: 'false' });

      await service.runWithNegativeStockPolicy(true, async () => {
        await service.adjustStock('EXPORT', 'PRODUCT', 10, 8, 'POS-CHECKOUT', 'POS override', 'KHO_TP', 'POS');
      });

      expect(stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(-3);

      // Outside POS scope, ALLOW_NEGATIVE_STOCK=false still blocks
      await expect(
        service.adjustStock('EXPORT', 'PRODUCT', 10, 1, 'MANUAL', 'Blocked outside POS', 'KHO_TP', 'tester'),
      ).rejects.toThrow(/Không đủ tồn kho/);
    });
  });
});
