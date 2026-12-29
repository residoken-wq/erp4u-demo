jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { InventoryVouchersService } from '../inventory-vouchers.service';
import { InventoryVoucherType } from '../entities/inventory-voucher.entity';
import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { Product } from '../../products/product.entity';
import { StockHistory } from '../stock-history.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { GoodsIssue } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';

describe('Inventory & Vouchers — Vietnam time at year rollover (2026-12-31T18:00:00Z)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T18:00:00Z')); // 2027-01-01 01:00:00 VN
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('generates KK/TDK/KKD voucher codes with 20270101 VN date', () => {
    const voucherService = Object.create(InventoryVouchersService.prototype) as any;
    expect(voucherService.generateCode(InventoryVoucherType.COUNT)).toMatch(/^KK-20270101-[A-Z0-9]{6}$/);
    expect(voucherService.generateCode(InventoryVoucherType.OPENING)).toMatch(/^TDK-20270101-[A-Z0-9]{6}$/);
    expect(voucherService.generateCode(InventoryVoucherType.COUNT_REVERSAL)).toMatch(/^KKD-20270101-[A-Z0-9]{6}$/);
  });

  it('records CVT-20270101010000 in convertBtp using Vietnam YYYYMMDDHHmmss', async () => {
    const products = [
      { id: 1, sku: 'BTP-M', name: 'Áo Demo', quantity_in_stock: 10 },
      { id: 2, sku: 'BTP-L', name: 'Áo Demo', quantity_in_stock: 2 },
    ];
    const stocks = [
      { id: 1, item_type: 'PRODUCT', item_id: 1, warehouse_code: 'KHO_BTP', quantity: 10 },
      { id: 2, item_type: 'PRODUCT', item_id: 2, warehouse_code: 'KHO_BTP', quantity: 2 },
    ];
    const histories: any[] = [];
    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Product) {
          return {
            findOne: jest.fn(async ({ where }: any) => products.find((p) => p.sku === where?.sku || p.id === where?.id) ?? null),
            update: jest.fn(async () => ({ affected: 1 })),
          };
        }
        if (entity === InventoryStock) {
          return {
            findOne: jest.fn(async ({ where }: any) =>
              stocks.find((s) => s.item_type === where.item_type && s.item_id === where.item_id && s.warehouse_code === where.warehouse_code) ?? null,
            ),
            find: jest.fn(async ({ where }: any) =>
              stocks.filter((s) => s.item_type === where.item_type && s.item_id === where.item_id),
            ),
            create: jest.fn((d: any) => ({ ...d })),
            save: jest.fn(async (d: any) => d),
          };
        }
        if (entity === StockHistory) {
          return {
            findOne: jest.fn(async () => null),
            create: jest.fn((d: any) => ({ ...d })),
            save: jest.fn(async (d: any) => {
              const saved = { id: histories.length + 1, ...d };
              histories.push(saved);
              return saved;
            }),
          };
        }
        if (entity === Warehouse) {
          return {
            findOne: jest.fn(async () => ({ code: 'KHO_BTP', name: 'Kho BTP', is_active: true, allowed_types: ['PRODUCT', 'MATERIAL'] })),
          };
        }
        return { findOne: jest.fn(async () => null) };
      }),
    };

    const service = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo: { manager: { transaction: jest.fn(async (cb: any) => cb(manager)) } },
      round2: (n: number) => Math.round(n * 100) / 100,
    }) as InventoryService;

    await service.convertBtp('BTP-M', 'BTP-L', 3, 'Tester');
    expect(histories).toHaveLength(2);
    expect(histories[0].reference_code).toBe('CVT-20270101010000');
    expect(histories[1].reference_code).toBe('CVT-20270101010000');
  });

  it('generates PXK-270101-* in createGoodsIssue and PXK-REQ-<id>-270101010000 in issueMaterialForPfoRequirement', async () => {
    const savedIssues: any[] = [];
    const giRepo = {
      findOne: jest.fn(async ({ where }: any) =>
        where?.id !== undefined ? savedIssues.find((x) => x.id === where.id) ?? null : null,
      ),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => {
        const saved = { id: savedIssues.length + 1, ...d };
        savedIssues.push(saved);
        return saved;
      }),
    };
    const giItemRepo = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => (Array.isArray(d) ? d : { id: 10, ...d })),
    };
    const reqRepo = {
      findOne: jest.fn(async () => ({
        id: 88,
        pfo_id: null,
        material_id: 5,
        supplier_id: null,
        planned_quantity: 10,
        issued_quantity: 0,
      })),
    };
    const manager: any = {
      connection: { options: { type: 'postgres' } },
      query: jest.fn(async () => []),
      getRepository: jest.fn((entity: any) => {
        if (entity === GoodsIssue) return giRepo;
        if (entity === GoodsIssueItem) return giItemRepo;
        if (entity === 'PfoMaterialRequirement') return reqRepo;
        return { findOne: jest.fn(async () => null), find: jest.fn(async () => []) };
      }),
    };

    const service = Object.assign(Object.create(InventoryService.prototype), {
      goodsIssueRepo: { manager: { transaction: jest.fn(async (cb: any) => cb(manager)) } },
      giItemRepo,
      round2: (n: number) => Math.round(n * 100) / 100,
    }) as InventoryService;

    jest.spyOn(service as any, 'applyGoodsIssueConfirmationEffects').mockImplementation(async (gi: any) => gi);

    const gi = await service.createGoodsIssue({
      items: [{ material_id: 5, quantity: 2 }],
    });
    expect(gi.code).toMatch(/^PXK-270101-[A-Z0-9]{6}$/);

    const reqRes = await service.issueMaterialForPfoRequirement({
      reqId: 88,
      issueQty: 2,
      client_request_id: 'rollover-req-88',
    });
    expect(reqRes.goods_issue_code).toBe('PXK-REQ-88-270101010000');
  });
});
