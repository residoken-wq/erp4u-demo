import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  InventoryVouchersService,
  buildMasterKey,
  buildStockKey,
  computeOpeningReconciliation,
} from '../inventory-vouchers.service';
import {
  InventoryVoucherStatus,
  InventoryVoucherType,
} from '../entities/inventory-voucher.entity';

describe('InventoryVouchersService & Opening Reconciliation (INV-004)', () => {
  describe('computeOpeningReconciliation (pure totals & conflict checks)', () => {
    it('computes before/after totals, monetary value, and marks eligible lines when clean', () => {
      const warehouseMap = new Map([
        ['KHO_TP', { name: 'Kho Thành Phẩm', is_active: true }],
      ]);
      const warehouseStockMap = new Map<string, number>();
      const masterStockMap = new Map([
        [
          buildMasterKey('PRODUCT', 1),
          { code: 'SP-01', name: 'Áo thun', unit: 'cái', quantity_in_stock: 5 },
        ],
        [
          buildMasterKey('PRODUCT', 2),
          { code: 'SP-02', name: 'Quần short', unit: 'cái', quantity_in_stock: 0 },
        ],
      ]);
      const historyCountMap = new Map<string, number>();

      const result = computeOpeningReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        lines: [
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 1,
            quantity: 10,
            unit_cost: 50000,
          },
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 2,
            quantity: 20,
            unit_cost: 30000,
          },
        ],
        warehouseStockMap,
        masterStockMap,
        historyCountMap,
        warehouseMap,
      });

      expect(result.summary).toEqual({
        total_lines: 2,
        eligible_lines: 2,
        conflict_lines: 0,
        total_quantity: 30,
        total_value: 1100000,
        before_warehouse_total_qty: 0,
        after_warehouse_total_qty: 30,
        delta_qty: 30,
        can_post: true,
      });
      expect(result.lines[0]).toMatchObject({
        item_code: 'SP-01',
        before_warehouse_qty: 0,
        opening_qty: 10,
        projected_warehouse_qty: 10,
        before_total_qty: 5,
        projected_total_qty: 15,
        line_value: 500000,
        eligible: true,
        conflict_reason: null,
      });
    });

    it('detects existing StockHistory, duplicate lines, and disables can_post', () => {
      const warehouseMap = new Map([
        ['KHO_NPL', { name: 'Kho Nguyên Phụ Liệu', is_active: true }],
      ]);
      const warehouseStockMap = new Map([
        [buildStockKey('KHO_NPL', 'MATERIAL', 10), 0],
      ]);
      const masterStockMap = new Map([
        [
          buildMasterKey('MATERIAL', 10),
          { code: 'NPL-01', name: 'Vải cotton', unit: 'mét', quantity_in_stock: 0 },
        ],
        [
          buildMasterKey('MATERIAL', 11),
          { code: 'NPL-02', name: 'Chỉ may', unit: 'cuộn', quantity_in_stock: 0 },
        ],
      ]);
      const historyCountMap = new Map([
        [buildStockKey('KHO_NPL', 'MATERIAL', 10), 2],
      ]);

      const result = computeOpeningReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        lines: [
          {
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 10,
            quantity: 100,
            unit_cost: 25000,
          },
          {
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 11,
            quantity: 50,
            unit_cost: 10000,
          },
          {
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 11,
            quantity: 10,
            unit_cost: 10000,
          },
        ],
        warehouseStockMap,
        masterStockMap,
        historyCountMap,
        warehouseMap,
      });

      expect(result.summary.can_post).toBe(false);
      expect(result.summary.conflict_lines).toBe(3);
      expect(result.lines[0].eligible).toBe(false);
      expect(result.lines[0].conflict_reason).toContain('StockHistory');
      expect(result.lines[1].conflict_reason).toContain('trùng');
      expect(result.lines[2].conflict_reason).toContain('trùng');
    });

    it('reconciles POSTED vouchers using saved book_quantity snapshot', () => {
      const warehouseMap = new Map([
        ['KHO_TP', { name: 'Kho Thành Phẩm', is_active: true }],
      ]);
      const warehouseStockMap = new Map([
        [buildStockKey('KHO_TP', 'PRODUCT', 1), 15],
      ]);
      const masterStockMap = new Map([
        [
          buildMasterKey('PRODUCT', 1),
          { code: 'SP-01', name: 'Áo thun', unit: 'cái', quantity_in_stock: 15 },
        ],
      ]);

      const result = computeOpeningReconciliation({
        status: InventoryVoucherStatus.POSTED,
        lines: [
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 1,
            quantity: 20,
            unit_cost: 50000,
            book_quantity: 0,
          },
        ],
        warehouseStockMap,
        masterStockMap,
        historyCountMap: new Map([[buildStockKey('KHO_TP', 'PRODUCT', 1), 2]]),
        warehouseMap,
      });

      expect(result.summary.before_warehouse_total_qty).toBe(0);
      expect(result.summary.after_warehouse_total_qty).toBe(20);
      expect(result.summary.delta_qty).toBe(20);
      expect(result.summary.can_post).toBe(false);
      expect(result.lines[0].current_live_warehouse_qty).toBe(15);
    });
  });

  describe('atomic posting & locking (Q4)', () => {
    function setupService() {
      const state = {
        voucher: {
          id: 1,
          code: 'TDK-20261203-0001',
          voucher_type: InventoryVoucherType.OPENING,
          status: InventoryVoucherStatus.DRAFT,
          warehouse_code: 'KHO_TP',
          effective_date: '2026-12-03',
          import_batch_key: null,
          note: null,
          posted_by: null as string | null,
          posted_by_id: null as number | null,
          posted_at: null as Date | null,
        },
        items: [
          {
            id: 101,
            voucher_id: 1,
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT' as 'PRODUCT' | 'MATERIAL',
            item_id: 11,
            item_code: 'SP-011',
            item_name: 'SP 11',
            unit: 'cái',
            quantity: 25,
            unit_cost: 40000,
            total_value: 1000000,
            book_quantity: null as number | null,
            note: 'Initial stock',
            line_no: 1,
          },
          {
            id: 102,
            voucher_id: 1,
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT' as 'PRODUCT' | 'MATERIAL',
            item_id: 12,
            item_code: 'SP-012',
            item_name: 'SP 12',
            unit: 'cái',
            quantity: 10,
            unit_cost: 60000,
            total_value: 600000,
            book_quantity: null as number | null,
            note: null as string | null,
            line_no: 2,
          },
        ] as any[],
        historyCounts: new Map<string, number>(),
        stocks: new Map<string, number>(),
      };

      const txVRepo = {
        findOne: jest.fn(async ({ where }: any) =>
          where?.id === state.voucher.id ? state.voucher : null,
        ),
        findOneOrFail: jest.fn(async () => ({
          ...state.voucher,
          items: state.items.map((i) => ({ ...i })),
        })),
        save: jest.fn(async (v: any) => {
          Object.assign(state.voucher, v);
          return state.voucher;
        }),
        delete: jest.fn(async () => ({ affected: 1 })),
      };

      const txItemRepo = {
        find: jest.fn(async () => state.items),
        save: jest.fn(async (items: any[]) => items),
      };

      const txHistoryRepo = {
        count: jest.fn(async ({ where }: any) => {
          return (
            state.historyCounts.get(
              buildStockKey(where.warehouse, where.item_type, where.item_id),
            ) || 0
          );
        }),
      };

      const txStockRepo = {
        findOne: jest.fn(async ({ where }: any) => {
          const qty = state.stocks.get(
            buildStockKey(where.warehouse_code, where.item_type, where.item_id),
          );
          return qty !== undefined ? { ...where, quantity: qty } : null;
        }),
      };

      const txProductRepo = {
        findOne: jest.fn(async ({ where }: any) => ({
          id: where.id,
          sku: `SP-0${where.id}`,
          name: `SP ${where.id}`,
          unit: 'cái',
          quantity_in_stock: 0,
        })),
      };

      const txMaterialRepo = {
        findOne: jest.fn(async ({ where }: any) => ({
          id: where.id,
          code: `NPL-0${where.id}`,
          name: `NPL ${where.id}`,
          unit: 'mét',
          quantity_in_stock: 0,
        })),
      };

      const txWarehouseRepo = {
        findOne: jest.fn(async ({ where }: any) => ({
          id: 1,
          code: where.code,
          name: 'Kho Thành Phẩm',
          is_active: true,
        })),
      };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || '';
          if (name === 'InventoryVoucher') return txVRepo;
          if (name === 'InventoryVoucherItem') return txItemRepo;
          if (name === 'StockHistory') return txHistoryRepo;
          if (name === 'InventoryStock') return txStockRepo;
          if (name === 'Product') return txProductRepo;
          if (name === 'Material') return txMaterialRepo;
          if (name === 'Warehouse') return txWarehouseRepo;
          throw new Error(`Unexpected repo ${name}`);
        }),
      };

      const voucherRepo: any = {
        findOne: jest.fn(async () => ({ ...state.voucher, items: state.items })),
        manager: {
          transaction: jest.fn(async (cb: (m: any) => Promise<any>) => {
            // Snapshot to verify rollback semantics if cb throws
            const voucherSnap = { ...state.voucher };
            const itemsSnap = state.items.map((i) => ({ ...i }));
            try {
              return await cb(manager);
            } catch (err) {
              Object.assign(state.voucher, voucherSnap);
              state.items = itemsSnap;
              throw err;
            }
          }),
        },
      };

      const readWarehouseRepo: any = {
        find: jest.fn(async () => [{ code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true }]),
      };
      const readStockRepo: any = { find: jest.fn(async () => []) };
      const readHistoryRepo: any = { find: jest.fn(async () => []) };
      const readProductRepo: any = {
        find: jest.fn(async () => [
          { id: 11, sku: 'SP-011', name: 'SP 11', unit: 'cái', quantity_in_stock: 25 },
          { id: 12, sku: 'SP-012', name: 'SP 12', unit: 'cái', quantity_in_stock: 10 },
        ]),
      };
      const readMaterialRepo: any = { find: jest.fn(async () => []) };

      const inventoryService: any = {
        adjustStock: jest.fn(async () => ({ id: 999 })),
      };
      const warehousesService: any = {
        assertActiveWarehouse: jest.fn(async (code: string) => ({
          id: 1,
          code,
          name: code === 'KHO_NPL' ? 'Kho NPL' : 'Kho Thành Phẩm',
          is_active: true,
          allowed_types: code === 'KHO_NPL' ? ['MATERIAL'] : ['PRODUCT', 'MATERIAL'],
        })),
      };

      const service = new InventoryVouchersService(
        voucherRepo,
        {} as any,
        readStockRepo,
        readHistoryRepo,
        readWarehouseRepo,
        readProductRepo,
        readMaterialRepo,
        inventoryService,
        warehousesService,
      );

      return {
        service,
        state,
        manager,
        txVRepo,
        txProductRepo,
        inventoryService,
      };
    }

    it('posts opening voucher atomically with pessimistic_write locks and StockHistory type OPENING + voucher ref', async () => {
      const { service, state, manager, txVRepo, txProductRepo, inventoryService } =
        setupService();

      const res = await service.post(1, { id: 7, name: 'Thu Kho A' });

      expect(txVRepo.findOne).toHaveBeenCalledWith({
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(txProductRepo.findOne).toHaveBeenCalledWith({
        where: { id: 11 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
      expect(inventoryService.adjustStock).toHaveBeenNthCalledWith(
        1,
        'OPENING',
        'PRODUCT',
        11,
        25,
        'TDK-20261203-0001',
        expect.stringContaining('2026-12-03'),
        'KHO_TP',
        'Thu Kho A',
        manager,
      );
      expect(inventoryService.adjustStock).toHaveBeenNthCalledWith(
        2,
        'OPENING',
        'PRODUCT',
        12,
        10,
        'TDK-20261203-0001',
        expect.stringContaining('2026-12-03'),
        'KHO_TP',
        'Thu Kho A',
        manager,
      );
      expect(state.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect(state.voucher.posted_by).toBe('Thu Kho A');
      expect(state.voucher.posted_by_id).toBe(7);
      expect(state.items[0].book_quantity).toBe(0);
      expect(res.voucher.status).toBe(InventoryVoucherStatus.POSTED);
    });

    it('blocks double posting when voucher is already POSTED', async () => {
      const { service, state, inventoryService } = setupService();
      state.voucher.status = InventoryVoucherStatus.POSTED;

      await expect(service.post(1, { id: 7, name: 'Thu Kho A' })).rejects.toThrow(
        ConflictException,
      );
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('blocks posting and rolls back if second line already has StockHistory (Q4)', async () => {
      const { service, state, inventoryService } = setupService();
      state.historyCounts.set(buildStockKey('KHO_TP', 'PRODUCT', 12), 1);

      await expect(service.post(1, { id: 7, name: 'Thu Kho A' })).rejects.toThrow(
        ConflictException,
      );
      // All lines are validated under locks before mutating stock, so no adjustStock runs when line 2 fails Q4
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(state.voucher.status).toBe(InventoryVoucherStatus.DRAFT);
      expect(state.voucher.posted_at).toBeNull();
    });

    it('blocks posting if SKU/warehouse already has non-zero InventoryStock', async () => {
      const { service, state, inventoryService } = setupService();
      state.stocks.set(buildStockKey('KHO_TP', 'PRODUCT', 11), 3);

      await expect(service.post(1, { id: 7, name: 'Thu Kho A' })).rejects.toThrow(
        ConflictException,
      );
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(state.voucher.status).toBe(InventoryVoucherStatus.DRAFT);
    });

    it('rejects modifying or deleting a POSTED voucher', async () => {
      const { service, state } = setupService();
      state.voucher.status = InventoryVoucherStatus.POSTED;

      await expect(
        service.update(1, { note: 'Sua sau chot' }, { name: 'admin' }),
      ).rejects.toThrow(BadRequestException);

      await expect(service.deleteDraft(1)).rejects.toThrow(BadRequestException);
    });

    it('deleteDraft acquires pessimistic_write lock inside transaction and aborts if concurrent post committed POSTED', async () => {
      const { service, state, txVRepo } = setupService();

      txVRepo.findOne.mockImplementationOnce(async () => {
        state.voucher.status = InventoryVoucherStatus.POSTED;
        return state.voucher;
      });
      await expect(service.deleteDraft(1)).rejects.toThrow(BadRequestException);
      expect(txVRepo.delete).not.toHaveBeenCalled();

      state.voucher.status = InventoryVoucherStatus.DRAFT;
      const deleted = await service.deleteDraft(1);
      expect(deleted.success).toBe(true);
      expect(txVRepo.findOne).toHaveBeenCalledWith({
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(txVRepo.delete).toHaveBeenCalledWith({
        id: 1,
        status: InventoryVoucherStatus.DRAFT,
      });
    });

    it('locks all masters in canonical (MATERIAL -> PRODUCT, id ASC) order before InventoryStock across multi-warehouse lines', async () => {
      const { service, state, manager, inventoryService } = setupService();
      const lockEvents: string[] = [];

      state.items = [
        {
          id: 201,
          voucher_id: 1,
          warehouse_code: 'KHO_B',
          item_type: 'PRODUCT' as const,
          item_id: 12,
          item_code: 'SP-012',
          item_name: 'SP 12',
          unit: 'cái',
          quantity: 5,
          unit_cost: 10000,
          total_value: 50000,
          book_quantity: null,
          note: null,
          line_no: 1,
        },
        {
          id: 202,
          voucher_id: 1,
          warehouse_code: 'KHO_A',
          item_type: 'PRODUCT' as const,
          item_id: 11,
          item_code: 'SP-011',
          item_name: 'SP 11',
          unit: 'cái',
          quantity: 8,
          unit_cost: 20000,
          total_value: 160000,
          book_quantity: null,
          note: null,
          line_no: 2,
        },
        {
          id: 203,
          voucher_id: 1,
          warehouse_code: 'KHO_A',
          item_type: 'MATERIAL' as const,
          item_id: 3,
          item_code: 'NPL-03',
          item_name: 'NPL 3',
          unit: 'mét',
          quantity: 10,
          unit_cost: 5000,
          total_value: 50000,
          book_quantity: null,
          note: null,
          line_no: 3,
        },
      ];

      const origGetRepo = manager.getRepository;
      manager.getRepository = jest.fn((entity: any) => {
        const repo = origGetRepo(entity);
        const name = entity?.name || '';
        if (name === 'Material') {
          return {
            findOne: jest.fn(async ({ where }: any) => {
              lockEvents.push(`MASTER:MATERIAL:${where.id}`);
              return { id: where.id, code: `NPL-0${where.id}`, quantity_in_stock: 0 };
            }),
          };
        }
        if (name === 'Product') {
          return {
            findOne: jest.fn(async ({ where }: any) => {
              lockEvents.push(`MASTER:PRODUCT:${where.id}`);
              return { id: where.id, sku: `SP-0${where.id}`, quantity_in_stock: 0 };
            }),
          };
        }
        if (name === 'InventoryStock') {
          return {
            findOne: jest.fn(async ({ where }: any) => {
              lockEvents.push(`STOCK:${where.warehouse_code}:${where.item_type}:${where.item_id}`);
              return null;
            }),
          };
        }
        return repo;
      });

      await service.post(1, { id: 7, name: 'Thu Kho A' });

      expect(lockEvents).toEqual([
        'MASTER:MATERIAL:3',
        'MASTER:PRODUCT:11',
        'MASTER:PRODUCT:12',
        'STOCK:KHO_A:MATERIAL:3',
        'STOCK:KHO_A:PRODUCT:11',
        'STOCK:KHO_B:PRODUCT:12',
      ]);
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(3);
    });

    it('rejects posting when line item_type violates warehouse allowed_types', async () => {
      const { service, state, inventoryService } = setupService();
      state.voucher.warehouse_code = 'KHO_NPL';
      state.items = [
        {
          ...state.items[0],
          warehouse_code: 'KHO_NPL',
          item_type: 'PRODUCT',
          item_id: 11,
        },
      ];

      await expect(service.post(1, { id: 7, name: 'Thu Kho A' })).rejects.toThrow(
        BadRequestException,
      );
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });
  });
});
