import { BadRequestException } from '@nestjs/common';
import { InventoryController } from '../inventory.controller';
import { InventoryService } from '../inventory.service';
import { InventoryVouchersService } from '../inventory-vouchers.service';
import {
  InventoryVoucherStatus,
  InventoryVoucherType,
} from '../entities/inventory-voucher.entity';
import { COMBO_STOCK_ADJUST_ERROR } from '../inventory-lock.helper';

describe('FIX-INV5 — Chặn điều chỉnh tồn và kiểm kê trực tiếp cho sản phẩm COMBO', () => {
  function createAdjustHarness() {
    const products = [
      { id: 10, sku: 'SP-STD-01', name: 'Sản phẩm thường', product_type: 'STANDARD', quantity_in_stock: 10 },
      { id: 20, sku: 'CB-01', name: 'Combo bộ đôi', product_type: 'COMBO', quantity_in_stock: 0 },
    ];
    const stocks: any[] = [
      { id: 1, item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 10 },
    ];
    const histories: any[] = [];
    const warehouses = [
      { id: 1, code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT'] },
    ];

    const productRepo: any = {
      findOne: jest.fn(async ({ where }: any) => products.find((p) => p.id === where.id) || null),
      update: jest.fn(async (id: number, patch: any) => {
        const prod = products.find((p) => p.id === id);
        if (prod) Object.assign(prod, patch);
      }),
    };
    const materialRepo: any = {
      findOne: jest.fn(async () => null),
      update: jest.fn(),
    };
    const stockRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        stocks.find(
          (s) =>
            s.item_type === where.item_type &&
            s.item_id === where.item_id &&
            s.warehouse_code === where.warehouse_code,
        ) || null,
      ),
      find: jest.fn(async ({ where }: any) =>
        stocks.filter((s) => s.item_type === where.item_type && s.item_id === where.item_id),
      ),
      create: jest.fn((data: any) => ({ id: stocks.length + 1, ...data })),
      save: jest.fn(async (rec: any) => {
        const idx = stocks.findIndex((s) => s.id === rec.id);
        if (idx >= 0) stocks[idx] = rec;
        else stocks.push(rec);
        return rec;
      }),
    };
    const historyRepo: any = {
      create: jest.fn((data: any) => ({ id: histories.length + 1, ...data })),
      save: jest.fn(async (rec: any) => {
        histories.push(rec);
        return rec;
      }),
    };
    const warehouseRepo: any = {
      findOne: jest.fn(async ({ where }: any) => warehouses.find((w) => w.code === where.code) || null),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || '';
        if (name === 'InventoryStock') return stockRepo;
        if (name === 'Product') return productRepo;
        if (name === 'Material') return materialRepo;
        if (name === 'StockHistory') return historyRepo;
        if (name === 'Warehouse') return warehouseRepo;
        throw new Error(`Unexpected repo ${name}`);
      }),
    };
    stockRepo.manager = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };

    const warehousesService: any = {
      assertActiveWarehouse: jest.fn(async (code: string) => {
        const wh = warehouses.find((w) => w.code === code);
        if (!wh) throw new BadRequestException('Kho không tồn tại');
        return wh;
      }),
      assertWarehouseAllowsItemType: jest.fn(),
    };

    const inventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
      productRepo,
      materialRepo,
      historyRepo,
      warehousesService,
      assertWarehouseInTx: InventoryService.prototype.assertWarehouseInTx,
      lockMastersInOrder: InventoryService.prototype.lockMastersInOrder,
    });

    const controller = new InventoryController(inventoryService, undefined, warehousesService);

    return { controller, inventoryService, products, stocks, histories, stockRepo, historyRepo };
  }

  function createVoucherHarness(initialVouchers: any[] = [], initialItems: any[] = []) {
    const state = {
      vouchers: [...initialVouchers],
      items: [...initialItems],
      products: [
        { id: 10, sku: 'SP-STD-01', name: 'Sản phẩm thường', product_type: 'STANDARD', unit: 'cái', cost_price: 50000, is_active: true },
        { id: 20, sku: 'CB-01', name: 'Combo bộ đôi', product_type: 'COMBO', unit: 'bộ', cost_price: 90000, is_active: true },
      ],
      materials: [],
      stocks: [
        { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 10 },
      ],
      histories: [] as any[],
      nextVoucherId: 100,
      nextItemId: 1000,
    };

    const cloneVoucher = (v: any) => ({
      ...v,
      items: state.items.filter((i) => i.voucher_id === v.id).map((i) => ({ ...i })),
    });

    const txVRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const v = state.vouchers.find((row) => row.id === where?.id || row.code === where?.code);
        return v ? { ...v } : null;
      }),
      findOneOrFail: jest.fn(async ({ where }: any) => cloneVoucher(state.vouchers.find((row) => row.id === where.id)!)),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (v: any) => {
        if (!v.id) {
          v.id = state.nextVoucherId++;
          state.vouchers.push({ ...v });
        } else {
          const idx = state.vouchers.findIndex((row) => row.id === v.id);
          if (idx >= 0) state.vouchers[idx] = { ...v };
        }
        return { ...v };
      }),
    };
    const txItemRepo: any = {
      find: jest.fn(async ({ where }: any) => state.items.filter((i) => i.voucher_id === where.voucher_id).map((i) => ({ ...i }))),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (rows: any[]) =>
        rows.map((r) => {
          if (!r.id) {
            r.id = state.nextItemId++;
            state.items.push({ ...r });
          } else {
            const idx = state.items.findIndex((row) => row.id === r.id);
            if (idx >= 0) state.items[idx] = { ...r };
          }
          return { ...r };
        }),
      ),
    };
    const txStockRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        state.stocks.filter((s) => !where?.warehouse_code || s.warehouse_code === where.warehouse_code),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        state.stocks.find(
          (s) =>
            s.warehouse_code === where.warehouse_code &&
            s.item_type === where.item_type &&
            s.item_id === where.item_id,
        ) || null,
      ),
    };
    const txHistoryRepo: any = {
      find: jest.fn(async () => [...state.histories]),
      findOne: jest.fn(async () => null),
      count: jest.fn(async () => 0),
    };
    const txProductRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        where?.id?.value ? state.products.filter((p) => where.id.value.includes(p.id)) : state.products,
      ),
      findOne: jest.fn(async ({ where }: any) => state.products.find((p) => p.id === where.id) || null),
    };
    const txMaterialRepo: any = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
    };
    const txWarehouseRepo: any = {
      find: jest.fn(async () => [{ code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT'] }]),
    };

    const manager: any = {
      query: jest.fn(async () => [{ now: new Date('2026-12-09T00:00:00Z') }]),
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || '';
        if (name === 'InventoryVoucher') return txVRepo;
        if (name === 'InventoryVoucherItem') return txItemRepo;
        if (name === 'InventoryStock') return txStockRepo;
        if (name === 'StockHistory') return txHistoryRepo;
        if (name === 'Product') return txProductRepo;
        if (name === 'Material') return txMaterialRepo;
        if (name === 'Warehouse') return txWarehouseRepo;
        throw new Error(`Unexpected repo ${name}`);
      }),
    };
    const voucherRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        const found = state.vouchers.find((v) => v.id === where?.id || v.code === where?.code);
        return found ? cloneVoucher(found) : null;
      }),
      manager: {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
      },
    };
    const inventoryService: any = {
      adjustStock: jest.fn(async (...args: any[]) => {
        state.histories.push({
          type: args[0],
          item_type: args[1],
          item_id: args[2],
          quantity: args[3],
          reference_code: args[4],
        });
        return { id: state.histories.length };
      }),
    };
    const warehousesService: any = {
      assertActiveWarehouse: jest.fn(async (code: string) => ({
        id: 1,
        code,
        name: 'Kho Thành Phẩm',
        is_active: true,
        allowed_types: ['PRODUCT'],
      })),
    };

    const service = new InventoryVouchersService(
      voucherRepo,
      {} as any,
      txStockRepo,
      txHistoryRepo,
      txWarehouseRepo,
      txProductRepo,
      txMaterialRepo,
      inventoryService,
      warehousesService,
    );

    return { service, state, inventoryService };
  }

  it('POST /inventory/adjust rejects COMBO product with 400 and does not write stock_history', async () => {
    const { controller, stocks, histories, stockRepo, historyRepo } = createAdjustHarness();

    await expect(
      controller.adjust(
        { type: 'IMPORT', itemType: 'PRODUCT', itemId: 20, quantity: 5, warehouse: 'KHO_TP' } as any,
        { user: { username: 'tester' } },
      ),
    ).rejects.toMatchObject({
      status: 400,
      message: COMBO_STOCK_ADJUST_ERROR,
    });

    expect(stockRepo.save).not.toHaveBeenCalled();
    expect(historyRepo.save).not.toHaveBeenCalled();
    expect(histories).toHaveLength(0);
    expect(stocks.find((s) => s.item_id === 20)).toBeUndefined();
  });

  it('POST /inventory/adjust allows STANDARD product and records stock_history', async () => {
    const { controller, products, stocks, histories } = createAdjustHarness();

    const result = await controller.adjust(
      { type: 'IMPORT', itemType: 'PRODUCT', itemId: 10, quantity: 3, warehouse: 'KHO_TP', note: 'Kiểm tra' } as any,
      { user: { full_name: 'Nhân viên kho' } },
    );

    expect(result).toMatchObject({ item_id: 10, quantity: 3, balance_after: 13 });
    expect(stocks.find((s) => s.item_id === 10)?.quantity).toBe(13);
    expect(products.find((p) => p.id === 10)?.quantity_in_stock).toBe(13);
    expect(histories).toHaveLength(1);
  });

  it('internal adjustStock without rejectCombo remains available for legacy internal flows', async () => {
    const { inventoryService, histories } = createAdjustHarness();

    const result = await inventoryService.adjustStock(
      'IMPORT',
      'PRODUCT',
      20,
      2,
      'PN-LEGACY',
      'Internal PO receipt',
      'KHO_TP',
      'System',
    );

    expect(result).toMatchObject({ item_id: 20, quantity: 2, balance_after: 2 });
    expect(histories).toHaveLength(1);
  });

  it('InventoryVouchersService.create rejects COMBO in COUNT and OPENING vouchers and skips COMBO in ALL scope', async () => {
    const { service, state } = createVoucherHarness();

    await expect(
      service.create({
        voucher_type: InventoryVoucherType.COUNT,
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'PRODUCT', item_id: 20, counted_quantity: 5 }],
      }),
    ).rejects.toMatchObject({ status: 400, message: COMBO_STOCK_ADJUST_ERROR });

    await expect(
      service.create({
        voucher_type: InventoryVoucherType.OPENING,
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'PRODUCT', item_id: 20, quantity: 5 }],
      }),
    ).rejects.toMatchObject({ status: 400, message: COMBO_STOCK_ADJUST_ERROR });

    expect(state.vouchers).toHaveLength(0);
    expect(state.histories).toHaveLength(0);

    const allScopeVoucher = await service.create({
      voucher_type: InventoryVoucherType.COUNT,
      warehouse_code: 'KHO_TP',
      scope_type: 'ALL',
    });

    expect(allScopeVoucher.items.map((i) => i.item_id)).toEqual([10]);
  });

  it('InventoryVouchersService.post rejects draft voucher containing COMBO with 400 without writing stock_history, while STANDARD posts normally', async () => {
    const snapAt = new Date('2026-12-09T00:00:00Z');
    const comboHarness = createVoucherHarness(
      [
        {
          id: 1,
          code: 'KK-COMBO',
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          effective_date: '2026-12-09',
          status: InventoryVoucherStatus.DRAFT,
          snapshot_at: snapAt,
        },
      ],
      [
        {
          id: 11,
          voucher_id: 1,
          line_no: 1,
          warehouse_code: 'KHO_TP',
          item_type: 'PRODUCT',
          item_id: 20,
          item_code: 'CB-01',
          book_quantity: 0,
          counted_quantity: 2,
          unit_cost: 90000,
          snapshot_at: snapAt,
          snapshot_history_id: 0,
        },
      ],
    );

    await expect(comboHarness.service.post(1, { name: 'Kho' })).rejects.toMatchObject({
      status: 400,
      message: COMBO_STOCK_ADJUST_ERROR,
    });
    expect(comboHarness.inventoryService.adjustStock).not.toHaveBeenCalled();
    expect(comboHarness.state.histories).toHaveLength(0);

    const stdHarness = createVoucherHarness(
      [
        {
          id: 2,
          code: 'KK-STD',
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          effective_date: '2026-12-09',
          status: InventoryVoucherStatus.DRAFT,
          snapshot_at: snapAt,
        },
      ],
      [
        {
          id: 12,
          voucher_id: 2,
          line_no: 1,
          warehouse_code: 'KHO_TP',
          item_type: 'PRODUCT',
          item_id: 10,
          item_code: 'SP-STD-01',
          book_quantity: 10,
          counted_quantity: 12,
          unit_cost: 50000,
          snapshot_at: snapAt,
          snapshot_history_id: 0,
        },
      ],
    );

    const posted = await stdHarness.service.post(2, { name: 'Kho' });
    expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
    expect(stdHarness.inventoryService.adjustStock).toHaveBeenCalledTimes(1);
    expect(stdHarness.state.histories).toHaveLength(1);
  });
});
