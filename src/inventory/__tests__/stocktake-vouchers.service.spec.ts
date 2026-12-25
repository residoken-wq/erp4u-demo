import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  InventoryVouchersService,
  STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY,
  buildLatestHistoryMapFromRows,
  buildMasterKey,
  buildStockKey,
  computeStocktakeReconciliation,
  resolveCurrentUnitCost,
  summarizeStocktakeVarianceValue,
} from '../inventory-vouchers.service';
import { InventoryVouchersController } from '../inventory-vouchers.controller';
import {
  InventoryVoucherStatus,
  InventoryVoucherType,
} from '../entities/inventory-voucher.entity';

describe('InventoryVouchersService — Stocktake (INV-021)', () => {
  describe('computeStocktakeReconciliation (pure variance & Q5 movement detection)', () => {
    it('distinguishes counted_quantity = 0 (counted) from null (uncounted)', () => {
      const snapAt = new Date('2026-12-03T08:00:00Z');
      const warehouseMap = new Map([
        ['KHO_TP', { name: 'Kho Thành Phẩm', is_active: true }],
      ]);
      const warehouseStockMap = new Map([
        [buildStockKey('KHO_TP', 'PRODUCT', 1), 10],
        [buildStockKey('KHO_TP', 'PRODUCT', 2), 5],
      ]);
      const masterStockMap = new Map([
        [
          buildMasterKey('PRODUCT', 1),
          { code: 'SP-01', name: 'Áo sơ mi', unit: 'cái', quantity_in_stock: 10 },
        ],
        [
          buildMasterKey('PRODUCT', 2),
          { code: 'SP-02', name: 'Quần tây', unit: 'cái', quantity_in_stock: 5 },
        ],
      ]);

      const result = computeStocktakeReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        voucherSnapshotAt: snapAt,
        lines: [
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 1,
            book_quantity: 10,
            counted_quantity: 0,
            unit_cost: 100000,
            snapshot_at: snapAt,
            snapshot_history_id: 50,
          },
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 2,
            book_quantity: 5,
            counted_quantity: null,
            unit_cost: 200000,
            snapshot_at: snapAt,
            snapshot_history_id: 51,
          },
        ],
        warehouseStockMap,
        masterStockMap,
        latestHistoryMap: new Map([
          [buildStockKey('KHO_TP', 'PRODUCT', 1), { max_id: 50, latest_at: snapAt }],
          [buildStockKey('KHO_TP', 'PRODUCT', 2), { max_id: 51, latest_at: snapAt }],
        ]),
        warehouseMap,
      });

      expect(result.lines[0]).toMatchObject({
        is_counted: true,
        counted_quantity: 0,
        variance_qty: -10,
        variance_value: -1000000,
        eligible: true,
        conflict_reason: null,
      });
      expect(result.lines[1]).toMatchObject({
        is_counted: false,
        counted_quantity: null,
        variance_qty: null,
        eligible: false,
      });
      expect(result.lines[1].conflict_reason).toContain('Chưa nhập số đếm');
      expect(result.summary.counted_lines).toBe(1);
      expect(result.summary.uncounted_lines).toBe(1);
      expect(result.summary.shortage_lines).toBe(1);
      expect(result.summary.can_post).toBe(false);
    });

    it('detects movement after snapshot via live balance OR newer StockHistory even if net balance matches', () => {
      const snapAt = new Date('2026-12-03T08:00:00Z');
      const afterSnapAt = new Date('2026-12-03T08:15:00Z');
      const warehouseMap = new Map([
        ['KHO_NPL', { name: 'Kho Nguyên Phụ Liệu', is_active: true }],
      ]);
      const warehouseStockMap = new Map([
        [buildStockKey('KHO_NPL', 'MATERIAL', 10), 12], // changed from 10 -> 12
        [buildStockKey('KHO_NPL', 'MATERIAL', 11), 20], // same balance 20, but newer history id!
      ]);
      const masterStockMap = new Map([
        [
          buildMasterKey('MATERIAL', 10),
          { code: 'NPL-10', name: 'Vải linen', unit: 'mét', quantity_in_stock: 12 },
        ],
        [
          buildMasterKey('MATERIAL', 11),
          { code: 'NPL-11', name: 'Nút áo', unit: 'hộp', quantity_in_stock: 20 },
        ],
      ]);

      const result = computeStocktakeReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        voucherSnapshotAt: snapAt,
        lines: [
          {
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 10,
            book_quantity: 10,
            counted_quantity: 10,
            snapshot_at: snapAt,
            snapshot_history_id: 100,
          },
          {
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 11,
            book_quantity: 20,
            counted_quantity: 20,
            snapshot_at: snapAt,
            snapshot_history_id: 105,
          },
        ],
        warehouseStockMap,
        masterStockMap,
        latestHistoryMap: new Map([
          [buildStockKey('KHO_NPL', 'MATERIAL', 10), { max_id: 101, latest_at: afterSnapAt }],
          [buildStockKey('KHO_NPL', 'MATERIAL', 11), { max_id: 106, latest_at: afterSnapAt }],
        ]),
        warehouseMap,
      });

      expect(result.lines[0].has_moved_after_snapshot).toBe(true);
      expect(result.lines[1].has_moved_after_snapshot).toBe(true);
      expect(result.summary.changed_after_snapshot_lines).toBe(2);
      expect(result.summary.can_post).toBe(false);
    });

    it('ignores DB clock skew when snapshot_history_id matches latestHistoryId and liveQty === bookQty', () => {
      const snapAt = new Date('2026-12-03T08:00:00.000Z');
      const dbClockAheadAt = new Date('2026-12-03T08:00:02.000Z'); // DB clock 2s ahead of app clock
      const warehouseMap = new Map([
        ['KHO_TP', { name: 'Kho Thành Phẩm', is_active: true }],
      ]);

      const result = computeStocktakeReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        voucherSnapshotAt: snapAt,
        lines: [
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 1,
            book_quantity: 10,
            counted_quantity: 10,
            snapshot_at: snapAt,
            snapshot_history_id: 50,
          },
          {
            warehouse_code: 'KHO_TP',
            item_type: 'PRODUCT',
            item_id: 2,
            book_quantity: 5,
            counted_quantity: 5,
            snapshot_at: snapAt,
            snapshot_history_id: null, // fallback to timestamp when null
          },
        ],
        warehouseStockMap: new Map([
          [buildStockKey('KHO_TP', 'PRODUCT', 1), 10],
          [buildStockKey('KHO_TP', 'PRODUCT', 2), 5],
        ]),
        masterStockMap: new Map([
          [buildMasterKey('PRODUCT', 1), { code: 'SP-01', name: 'SP 1', unit: 'cái', quantity_in_stock: 10 }],
          [buildMasterKey('PRODUCT', 2), { code: 'SP-02', name: 'SP 2', unit: 'cái', quantity_in_stock: 5 }],
        ]),
        latestHistoryMap: new Map([
          [buildStockKey('KHO_TP', 'PRODUCT', 1), { max_id: 50, latest_at: dbClockAheadAt }],
          [buildStockKey('KHO_TP', 'PRODUCT', 2), { max_id: 51, latest_at: dbClockAheadAt }],
        ]),
        warehouseMap,
      });

      expect(result.lines[0].has_moved_after_snapshot).toBe(false);
      expect(result.lines[0].eligible).toBe(true);
      expect(result.lines[1].has_moved_after_snapshot).toBe(true);
    });
  });

  describe('Stocktake lifecycle: snapshot, count, Q5 reject, resnapshot & atomic post', () => {
    function setupStocktakeHarness(
      financeService?: any,
      snapshotAt?: Date,
      adjustmentRequests?: any,
      systemService?: any,
    ) {
      const t0 = new Date(Date.now() - 60_000);
      const state = {
        vouchers: [] as any[],
        items: [] as any[],
        nextVoucherId: 1,
        nextItemId: 1,
        products: [
          { id: 1, sku: 'SP-01', name: 'Áo thun', unit: 'cái', category: 'Ao', cost_price: 50000, quantity_in_stock: 10, is_active: true },
          { id: 2, sku: 'SP-02', name: 'Quần jean', unit: 'cái', category: 'Quan', cost_price: 120000, quantity_in_stock: 8, is_active: true },
          { id: 3, sku: 'SP-03', name: 'Áo khoác', unit: 'cái', category: 'Ao', cost_price: 200000, quantity_in_stock: 5, is_active: true },
        ],
        materials: [
          { id: 10, code: 'NPL-01', name: 'Vải cotton', unit: 'mét', category: 'Vai', cost_price: 30000, cost_per_unit: 30000, quantity_in_stock: 100 },
        ],
        stocks: new Map<string, number>([
          [buildStockKey('KHO_TP', 'PRODUCT', 1), 10],
          [buildStockKey('KHO_TP', 'PRODUCT', 2), 8],
          [buildStockKey('KHO_TP', 'PRODUCT', 3), 5],
        ]),
        histories: [
          { id: 10, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t0 },
          { id: 11, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, created_at: t0 },
          { id: 12, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 3, created_at: t0 },
        ] as any[],
      };

      const cloneVoucherWithItems = (v: any) => ({
        ...v,
        items: state.items
          .filter((i) => i.voucher_id === v.id)
          .sort((a, b) => a.line_no - b.line_no)
          .map((i) => ({ ...i })),
      });

      const txVRepo = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (v: any) => {
          if (!v.id) {
            const created = { ...v, id: state.nextVoucherId++, created_at: new Date(), updated_at: new Date() };
            state.vouchers.push(created);
            return created;
          }
          const idx = state.vouchers.findIndex((x) => x.id === v.id);
          if (idx >= 0) {
            state.vouchers[idx] = { ...state.vouchers[idx], ...v, updated_at: new Date() };
            return state.vouchers[idx];
          }
          state.vouchers.push(v);
          return v;
        }),
        findOne: jest.fn(async ({ where }: any) => {
          if (where?.id) return state.vouchers.find((v) => v.id === where.id) || null;
          if (where?.code) return state.vouchers.find((v) => v.code === where.code) || null;
          return null;
        }),
        findOneOrFail: jest.fn(async ({ where }: any) => {
          const found = state.vouchers.find((v) => v.id === where.id);
          if (!found) throw new Error('Not found');
          return cloneVoucherWithItems(found);
        }),
      };

      const txItemRepo = {
        create: jest.fn((data: any) => ({ ...data })),
        save: jest.fn(async (arr: any[]) => {
          for (const item of arr) {
            if (!item.id) {
              const created = { ...item, id: state.nextItemId++ };
              state.items.push(created);
            } else {
              const idx = state.items.findIndex((x) => x.id === item.id);
              if (idx >= 0) state.items[idx] = { ...state.items[idx], ...item };
            }
          }
          return arr;
        }),
        find: jest.fn(async ({ where, order }: any) => {
          let rows = state.items.filter((i) => !where?.voucher_id || i.voucher_id === where.voucher_id);
          if (order?.line_no === 'ASC') {
            rows = [...rows].sort((a, b) => a.line_no - b.line_no);
          } else {
            rows = [...rows].sort((a, b) => a.item_id - b.item_id);
          }
          return rows.map((r) => ({ ...r }));
        }),
        delete: jest.fn(async ({ voucher_id }: any) => {
          state.items = state.items.filter((i) => i.voucher_id !== voucher_id);
        }),
      };

      const txStockRepo = {
        find: jest.fn(async ({ where }: any) => {
          const whList = Array.isArray(where?.warehouse_code?.value)
            ? where.warehouse_code.value
            : where?.warehouse_code
              ? [where.warehouse_code]
              : [];
          const out: any[] = [];
          for (const [key, qty] of state.stocks.entries()) {
            const [wh, itemType, itemId] = key.split('::');
            if (whList.length === 0 || whList.includes(wh)) {
              out.push({ warehouse_code: wh, item_type: itemType, item_id: Number(itemId), quantity: qty });
            }
          }
          return out;
        }),
        findOne: jest.fn(async ({ where }: any) => {
          const key = buildStockKey(where.warehouse_code, where.item_type, where.item_id);
          const qty = state.stocks.get(key);
          return qty !== undefined ? { ...where, quantity: qty } : null;
        }),
      };

      const txHistoryRepo: {
        find: jest.Mock;
        findOne: jest.Mock;
        count: jest.Mock;
        createQueryBuilder?: jest.Mock;
      } = {
        find: jest.fn(async () => state.histories.map((h) => ({ ...h }))),
        count: jest.fn(async ({ where }: any) =>
          state.histories.filter(
            (h) =>
              (!where?.warehouse || h.warehouse === where.warehouse) &&
              (!where?.item_type || h.item_type === where.item_type) &&
              (!where?.item_id || h.item_id === where.item_id),
          ).length,
        ),
        findOne: jest.fn(async ({ where }: any) => {
          const matching = state.histories
            .filter(
              (h) =>
                h.warehouse === where.warehouse &&
                h.item_type === where.item_type &&
                h.item_id === where.item_id,
            )
            .sort((a, b) => b.id - a.id);
          return matching[0] || null;
        }),
      };

      const txProductRepo = {
        find: jest.fn(async ({ where }: any) => {
          if (where?.id?.value) {
            return state.products.filter((p) => where.id.value.includes(p.id));
          }
          return state.products;
        }),
        findOne: jest.fn(async ({ where }: any) => state.products.find((p) => p.id === where.id) || null),
      };

      const txMaterialRepo = {
        find: jest.fn(async ({ where }: any) => {
          if (where?.id?.value) {
            return state.materials.filter((m) => where.id.value.includes(m.id));
          }
          return state.materials;
        }),
        findOne: jest.fn(async ({ where }: any) => state.materials.find((m) => m.id === where.id) || null),
      };

      const txWarehouseRepo = {
        find: jest.fn(async () => [
          { code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT'] },
          { code: 'KHO_NPL', name: 'Kho Nguyên Phụ Liệu', is_active: true, allowed_types: ['MATERIAL'] },
        ]),
      };

      const manager: any = {
        query: snapshotAt ? jest.fn(async () => [{ now: snapshotAt }]) : undefined,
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
          const found = state.vouchers.find(
            (v) =>
              (where?.id && v.id === where.id) ||
              (where?.code && v.code === where.code),
          );
          return found ? cloneVoucherWithItems(found) : null;
        }),
        manager: {
          transaction: jest.fn(async (cb: (m: any) => Promise<any>) => {
            const vSnap = state.vouchers.map((v) => ({ ...v }));
            const iSnap = state.items.map((i) => ({ ...i }));
            try {
              return await cb(manager);
            } catch (err) {
              state.vouchers = vSnap;
              state.items = iSnap;
              throw err;
            }
          }),
        },
      };

      const inventoryService: any = {
        adjustStock: jest.fn(async () => ({ id: 999 })),
      };
      const warehousesService: any = {
        assertActiveWarehouse: jest.fn(async (code: string) => ({
          id: code === 'KHO_NPL' ? 2 : 1,
          code,
          name: code === 'KHO_NPL' ? 'Kho Nguyên Phụ Liệu' : 'Kho Thành Phẩm',
          is_active: true,
          allowed_types: code === 'KHO_NPL' ? ['MATERIAL'] : ['PRODUCT'],
        })),
      };

      const service = new InventoryVouchersService(
        voucherRepo,
        {} as any,
        txStockRepo as any,
        txHistoryRepo as any,
        txWarehouseRepo as any,
        txProductRepo as any,
        txMaterialRepo as any,
        inventoryService,
        warehousesService,
        financeService,
        adjustmentRequests,
        systemService,
      );

      return { service, state, manager, inventoryService, txHistoryRepo, txStockRepo };
    }

    it('creates a COUNT voucher by CATEGORY scope and captures book_quantity + snapshot_at + snapshot_history_id', async () => {
      const { service } = setupStocktakeHarness();

      const voucher = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          effective_date: '2026-12-03',
          scope_type: 'CATEGORY',
          scope_category: 'Ao',
        },
        { id: 5, name: 'Thủ kho Lan' },
      );

      expect(voucher.voucher_type).toBe(InventoryVoucherType.COUNT);
      expect(voucher.code).toMatch(/^KK-/);
      expect(voucher.snapshot_at).toBeTruthy();
      expect(voucher.items).toHaveLength(2); // SP-01 and SP-03 only
      expect(voucher.items[0]).toMatchObject({
        item_code: 'SP-01',
        book_quantity: 10,
        counted_quantity: null,
        snapshot_history_id: 10,
      });
      expect(voucher.items[1]).toMatchObject({
        item_code: 'SP-03',
        book_quantity: 5,
        counted_quantity: null,
        snapshot_history_id: 12,
      });
    });

    describe('cài đặt duyệt điều chỉnh tồn', () => {
      async function countAndPost(adjustmentRequests?: any, financeService?: any) {
        const h = setupStocktakeHarness(financeService, undefined, adjustmentRequests);
        const created = await h.service.create(
          { voucher_type: InventoryVoucherType.COUNT, warehouse_code: 'KHO_TP', scope_type: 'CATEGORY', scope_category: 'Ao' },
          { id: 5, name: 'Thủ kho Test 01' },
        );
        await h.service.updateCounts(
          created.id,
          {
            items: [
              { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
              { item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 },
            ],
          },
          { id: 6, name: 'Nhân viên Test 01' },
        );
        const posted = await h.service.post(created.id, { id: 7, name: 'Trưởng kho Test 01' });
        return { ...h, created, posted };
      }

      it('BẬT: chốt kiểm kê trong kỳ đã khóa và tạo phiếu chờ duyệt', async () => {
        const adjustmentRequests = {
          isApprovalRequired: jest.fn(async () => true),
          createPendingInTransaction: jest.fn(async () => ({ code: 'DCT-TEST-01' })),
        };
        const financeService = {
          assertPeriodOpenForDate: jest.fn(async () => {
            throw new BadRequestException('Kỳ kế toán đã khóa');
          }),
          createStocktakeTransaction: jest.fn(async (data: any) => ({ id: 1, ...data })),
        };
        const { posted, created, manager, inventoryService } = await countAndPost(adjustmentRequests, financeService);
        expect(adjustmentRequests.isApprovalRequired).toHaveBeenCalledTimes(1);
        expect(financeService.assertPeriodOpenForDate).not.toHaveBeenCalled();
        expect(inventoryService.adjustStock).not.toHaveBeenCalled();
        // Tồn chưa đổi khi chờ duyệt nên chưa hạch toán chênh lệch kiểm kê
        expect(financeService.createStocktakeTransaction).not.toHaveBeenCalled();
        expect(adjustmentRequests.createPendingInTransaction).toHaveBeenCalledTimes(1);
        expect(adjustmentRequests.createPendingInTransaction).toHaveBeenCalledWith(
          manager,
          expect.objectContaining({
            type: 'IMPORT',
            itemType: 'PRODUCT',
            itemId: 1,
            quantity: 2,
            warehouse: 'KHO_TP',
            ref: created.code,
            stockAtRequest: 10,
          }),
          { id: 7, name: 'Trưởng kho Test 01' },
        );
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
        expect(posted.pending_approval).toBe(true);
        expect(posted.adjustment_request_codes).toEqual(['DCT-TEST-01']);
      });

      it('TẮT: chốt kiểm kê ghi tồn ngay như cũ', async () => {
        const adjustmentRequests = {
          isApprovalRequired: jest.fn(async () => false),
          createPendingInTransaction: jest.fn(),
        };
        const { posted, inventoryService } = await countAndPost(adjustmentRequests);
        expect(adjustmentRequests.createPendingInTransaction).not.toHaveBeenCalled();
        expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
        expect(posted.pending_approval).toBeUndefined();
      });
    });

    it('rejects posting if any line is uncounted (null), but allows counted_quantity = 0', async () => {
      const { service, inventoryService } = setupStocktakeHarness();
      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CATEGORY',
          scope_category: 'Ao',
        },
        { id: 5, name: 'Thủ kho Lan' },
      );

      // Only count first line to 0, leave second line null
      await service.updateCounts(
        created.id,
        {
          items: [
            { item_type: 'PRODUCT', item_id: 1, counted_quantity: 0 },
          ],
        },
        { id: 6, name: 'Nhân viên Kiểm' },
      );

      await expect(
        service.post(created.id, { id: 7, name: 'Trưởng kho Hùng' }),
      ).rejects.toThrow(BadRequestException);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('blocks posting atomically and demands recount when stock moved after snapshot (Q5), then succeeds after resnapshot + recount', async () => {
      const { service, state, manager, inventoryService } = setupStocktakeHarness();
      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CATEGORY',
          scope_category: 'Ao',
        },
        { id: 5, name: 'Thủ kho Lan' },
      );

      // Enter counts: SP-01 = 12 (+2), SP-03 = 3 (-2)
      const counted = await service.updateCounts(
        created.id,
        {
          items: [
            { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
            { item_type: 'PRODUCT', item_id: 3, counted_quantity: 3 },
          ],
        },
        { id: 6, name: 'Nhân viên Kiểm' },
      );
      expect(counted.counted_by).toBe('Nhân viên Kiểm');
      expect(counted.counted_by_id).toBe(6);

      // Concurrent stock movement happens on SP-03 after snapshot!
      await new Promise((resolve) => setTimeout(resolve, 15));
      state.stocks.set(buildStockKey('KHO_TP', 'PRODUCT', 3), 4);
      state.histories.push({
        id: 13,
        warehouse: 'KHO_TP',
        item_type: 'PRODUCT',
        item_id: 3,
        created_at: new Date(),
      });
      await new Promise((resolve) => setTimeout(resolve, 15));

      await expect(
        service.post(created.id, { id: 7, name: 'Trưởng kho Hùng' }),
      ).rejects.toThrow(ConflictException);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(state.vouchers[0].status).toBe(InventoryVoucherStatus.DRAFT);

      // Re-snapshot changed line only -> SP-03 book_quantity becomes 4, counted_quantity reset to null; SP-01 stays 12!
      const resnapped = await service.resnapshot(
        created.id,
        { only_changed: true },
        { id: 6, name: 'Nhân viên Kiểm' },
      );
      expect(resnapped.refreshed_count).toBe(1);
      const sp01Line = resnapped.voucher.items.find((i) => i.item_id === 1);
      const sp03Line = resnapped.voucher.items.find((i) => i.item_id === 3);
      expect(sp01Line?.counted_quantity).toBe(12);
      expect(sp03Line?.book_quantity).toBe(4);
      expect(sp03Line?.counted_quantity).toBeNull();

      // Re-count SP-03 as 2 (variance = -2)
      await service.updateCounts(
        created.id,
        {
          items: [{ item_type: 'PRODUCT', item_id: 3, counted_quantity: 2 }],
        },
        { id: 6, name: 'Nhân viên Kiểm' },
      );

      const posted = await service.post(created.id, { id: 7, name: 'Trưởng kho Hùng' });
      expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect(posted.voucher.posted_by).toBe('Trưởng kho Hùng');
      expect(posted.voucher.counted_by).toBe('Nhân viên Kiểm');
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
      expect(inventoryService.adjustStock).toHaveBeenNthCalledWith(
        1,
        'IMPORT',
        'PRODUCT',
        1,
        2,
        created.code,
        expect.stringContaining('Kiểm kê kho'),
        'KHO_TP',
        'Trưởng kho Hùng',
        manager,
      );
      expect(inventoryService.adjustStock).toHaveBeenNthCalledWith(
        2,
        'EXPORT',
        'PRODUCT',
        3,
        2,
        created.code,
        expect.stringContaining('Kiểm kê kho'),
        'KHO_TP',
        'Trưởng kho Hùng',
        manager,
      );

      // Double-post blocked
      await expect(
        service.post(created.id, { id: 7, name: 'Trưởng kho Hùng' }),
      ).rejects.toThrow(ConflictException);
    });

    async function prepareCountedVoucher(service: any) {
      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CATEGORY',
          scope_category: 'Ao',
        },
        { id: 5, name: 'Thủ kho Test 01' },
      );
      // SP-01: sổ 10, đếm 12 (+2); SP-03: sổ 5, đếm 3 (-2)
      await service.updateCounts(
        created.id,
        {
          items: [
            { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
            { item_type: 'PRODUCT', item_id: 3, counted_quantity: 3 },
          ],
        },
        { id: 6, name: 'Nhân viên Test 02' },
      );
      return created;
    }

    it('STOCKTAKE-ACCT: chốt kiểm kê sinh bút toán giá trị thiếu/thừa theo giá vốn hiện hành', async () => {
      const financeService = {
        assertPeriodOpenForDate: jest.fn(async () => undefined),
        createStocktakeTransaction: jest.fn(async (data: any, _m?: any) => ({ id: 1, ...data })),
      };
      const { service, state, manager } = setupStocktakeHarness(financeService);
      const created = await prepareCountedVoucher(service);
      // Giá vốn thay đổi sau khi chụp sổ: dùng giá tại thời điểm chốt
      state.products[0].cost_price = 55000;
      state.products[2].cost_price = 210000;

      const posted = await service.post(created.id, { id: 7, name: 'Trưởng kho Test 03' });
      expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect(financeService.assertPeriodOpenForDate).toHaveBeenCalledWith(
        posted.voucher.effective_date,
        manager,
        { contextLabel: 'chốt kiểm kê' },
      );
      expect(financeService.createStocktakeTransaction).toHaveBeenCalledTimes(2);
      const calls = financeService.createStocktakeTransaction.mock.calls.map((c: any[]) => c[0]);
      const shortage = calls.find((c: any) => c.reference_type === 'STOCKTAKE_SHORTAGE');
      const surplus = calls.find((c: any) => c.reference_type === 'STOCKTAKE_SURPLUS');
      expect(shortage).toMatchObject({
        amount: 420000,
        reference_code: created.code,
        stocktake_voucher_id: created.id,
      });
      expect(shortage.allocations).toEqual([
        expect.objectContaining({ item_id: 3, variance: -2, unit_cost: 210000, value: 420000 }),
      ]);
      expect(surplus).toMatchObject({ amount: 110000, reference_code: created.code, stocktake_voucher_id: created.id });
      expect(financeService.createStocktakeTransaction.mock.calls[0][1]).toBe(manager);
      const sp03 = state.items.find((i) => i.item_id === 3);
      expect(sp03.unit_cost).toBe(210000);
      expect(sp03.total_value).toBe(-420000);
    });

    it('TẮT: chặn chốt kiểm kê khi kỳ kế toán của ngày hiệu lực đã khóa', async () => {
      const financeService = {
        assertPeriodOpenForDate: jest.fn(async () => {
          throw new BadRequestException('Kỳ kế toán đã khóa');
        }),
        createStocktakeTransaction: jest.fn(),
      };
      const adjustmentRequests = {
        isApprovalRequired: jest.fn(async () => false),
        createPendingInTransaction: jest.fn(),
      };
      const { service, state, inventoryService } = setupStocktakeHarness(financeService, undefined, adjustmentRequests);
      const created = await prepareCountedVoucher(service);
      await expect(
        service.post(created.id, { id: 7, name: 'Trưởng kho Test 03' }),
      ).rejects.toThrow('Kỳ kế toán đã khóa');
      expect(adjustmentRequests.isApprovalRequired).toHaveBeenCalledTimes(1);
      expect(adjustmentRequests.createPendingInTransaction).not.toHaveBeenCalled();
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(financeService.createStocktakeTransaction).not.toHaveBeenCalled();
      expect(state.vouchers[0].status).toBe(InventoryVoucherStatus.DRAFT);
    });

    it('rejects backdating before a receipt included in the snapshot and refreshes on a draft date change', async () => {
      const financeService = {
        assertPeriodOpenForDate: jest.fn(),
        createStocktakeTransaction: jest.fn(),
      };
      const snapshot = new Date('2026-12-01T18:00:00Z'); // 02/12 tại Việt Nam
      const { service, state, manager, inventoryService } = setupStocktakeHarness(financeService, snapshot);
      state.histories = [
        { id: 13, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: new Date('2026-12-01T08:00:00Z'), quantity: 8 },
      ];
      const voucher = await service.create({
        voucher_type: InventoryVoucherType.COUNT,
        warehouse_code: 'KHO_TP',
        effective_date: '2026-11-30',
        items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 9 }],
      });
      expect(voucher.items[0]).toMatchObject({ book_quantity: 10, snapshot_history_id: 13 });
      await expect(service.post(voucher.id)).rejects.toThrow('Ngày hiệu lực không được trước ngày chụp số sổ');
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(financeService.createStocktakeTransaction).not.toHaveBeenCalled();

      const refreshedAt = new Date('2026-12-02T02:00:00Z');
      manager.query.mockResolvedValue([{ now: refreshedAt }]);
      state.stocks.set(buildStockKey('KHO_TP', 'PRODUCT', 1), 11);
      state.histories.push({ ...state.histories[0], id: 14, created_at: new Date('2026-12-02T01:00:00Z') });
      const updated = await service.update(voucher.id, { effective_date: '2026-12-02' });
      expect(updated).toMatchObject({ snapshot_at: refreshedAt, counted_at: null });
      expect(updated.items[0]).toMatchObject({
        book_quantity: 11, snapshot_history_id: 14, counted_quantity: null, quantity: 0, snapshot_at: refreshedAt,
      });
      await service.updateCounts(voucher.id, { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 10 }] });
      await service.post(voucher.id);
      expect(financeService.createStocktakeTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ stocktake_voucher_id: voucher.id, amount: 50000, date: '2026-12-02' }),
        manager,
      );
    });

    it('preserves prev.unit_cost on COUNT update when omitted for cost-privileged actor and refreshes unit_cost from master on resnapshot', async () => {
      const { service, state } = setupStocktakeHarness();
      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CUSTOM',
          items: [{ warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1 }],
        },
        { id: 5, name: 'Kế toán kho', can_view_cost: true },
      );
      expect(created.items[0].unit_cost).toBe(50000);

      // Master cost_price changes AFTER snapshot
      state.products[0].cost_price = 75000;

      // Update COUNT without unit_cost by cost-privileged actor -> preserves snapshotted unit_cost (50000)
      const updated = await service.update(
        created.id,
        {
          items: [{ warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: 9 }],
        },
        { id: 5, name: 'Kế toán kho', can_view_cost: true },
      );
      expect(updated.items[0].unit_cost).toBe(50000);
      expect(updated.items[0].total_value).toBe(-50000);

      // Resnapshot refreshes book_quantity AND updates unit_cost to current master cost_price (75000)
      const resnapped = await service.resnapshot(
        created.id,
        { only_changed: false },
        { id: 5, name: 'Kế toán kho', can_view_cost: true },
      );
      expect(resnapped.refreshed_count).toBe(1);
      expect(resnapped.voucher.items[0].unit_cost).toBe(75000);
    });

    it('40-04: warns on post when new stock drops below booking/reserved without blocking post or cancelling bookings', async () => {
      const { service, state, inventoryService } = setupStocktakeHarness();
      (state.products[0] as any).booking_stock = 7;
      (state.products[0] as any).approved_booking_stock = 6;
      (state.products[2] as any).booking_stock = 2;
      (state.products[2] as any).approved_booking_stock = 2;
      state.stocks.set(buildStockKey('KHO_NPL', 'MATERIAL', 10), 20);
      (state.materials[0] as any).quantity_in_stock = 20;
      (state.materials[0] as any).reserved_stock = 15;

      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: 4 },
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 3, counted_quantity: 3 },
          ],
        },
        { id: 5, name: 'Thủ kho Test' },
      );

      const posted = await service.post(created.id, { id: 7, name: 'Trưởng kho Test' });
      expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
      // Booking fields on product are NOT cancelled or modified
      expect((state.products[0] as any).booking_stock).toBe(7);
      expect((state.products[0] as any).approved_booking_stock).toBe(6);
      // Only SP-01 (new=4 < reserved=7) triggers warning; SP-03 (new=3 >= reserved=2) does not
      expect(posted.warnings).toHaveLength(1);
      expect(posted.warnings?.[0]).toMatchObject({
        warehouse_code: 'KHO_TP',
        item_type: 'PRODUCT',
        item_id: 1,
        item_code: 'SP-01',
        new_quantity: 4,
        total_stock_after: 4,
        reserved_quantity: 7,
        shortage_vs_reserved: 3,
      });

      // Material reserved_stock warning check
      const matVoucher = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_NPL',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, counted_quantity: 10 },
          ],
        },
        { id: 5, name: 'Thủ kho Test' },
      );
      // Mock warehousesService.assertActiveWarehouse allows MATERIAL in setupStocktakeHarness
      const matPosted = await service.post(matVoucher.id, { id: 7, name: 'Trưởng kho Test' });
      expect(matPosted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      expect((state.materials[0] as any).reserved_stock).toBe(15);
      expect(matPosted.warnings).toHaveLength(1);
      expect(matPosted.warnings?.[0]).toMatchObject({
        warehouse_code: 'KHO_NPL',
        item_type: 'MATERIAL',
        item_id: 10,
        item_code: 'NPL-01',
        new_quantity: 10,
        total_stock_after: 10,
        reserved_quantity: 15,
        shortage_vs_reserved: 5,
      });

      // No warning when stock >= reserved
      (state.products[1] as any).booking_stock = 5;
      const okVoucher = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, counted_quantity: 6 },
          ],
        },
        { id: 5, name: 'Thủ kho Test' },
      );
      const okPosted = await service.post(okVoucher.id, { id: 7, name: 'Trưởng kho Test' });
      expect(okPosted.warnings).toBeUndefined();
    });

    it('PUR-REVIEW-FIX 5: non-cost user edit keeps unit cost set by cost user; new line by non-cost user gets default cost', async () => {
      const { service } = setupStocktakeHarness();
      const costActor = { id: 6, name: 'Kế toán kho Demo', can_view_cost: true };
      const warehouseActor = { id: 5, name: 'Nhân viên kho Demo', can_view_cost: false };

      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, unit_cost: 50000, counted_quantity: 9 },
          ],
        },
        costActor,
      );
      const costSet = await service.update(
        created.id,
        { items: [{ warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, unit_cost: 42000, counted_quantity: 9 }] },
        costActor,
      );
      expect(costSet.items[0].unit_cost).toBe(42000);

      const edited = await service.update(
        created.id,
        {
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, unit_cost: 1, counted_quantity: 8 },
          ],
        },
        warehouseActor,
      );
      expect(edited.items[0].unit_cost).toBe(42000);
      expect(edited.items[0].total_value).toBe(-84000);

      const createdMat = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_NPL',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, unit_cost: 7, counted_quantity: 1 },
          ],
        },
        warehouseActor,
      );
      // Dòng mới do người không có quyền giá vốn: lấy giá vốn hiện hành
      expect(createdMat.items[0].unit_cost).toBe(30000);
    });

    it('40-05: ignores client unit_cost on COUNT create/update for normal warehouse user and fills current master cost', async () => {
      const { service, state } = setupStocktakeHarness();
      const warehouseActor = { id: 5, name: 'Nhân viên kho Demo', can_view_cost: false };

      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, unit_cost: 999999, counted_quantity: 9 },
          ],
        },
        warehouseActor,
      );

      expect(created.items[0].unit_cost).toBe(50000);
      expect(created.items[0].total_value).toBe(-50000);

      const createdMat = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_NPL',
          scope_type: 'CUSTOM',
          items: [
            { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, unit_cost: 1, counted_quantity: 0 },
          ],
        },
        warehouseActor,
      );
      expect(createdMat.items[0].unit_cost).toBe(30000);

      // Master cost updates -> draft update by normal warehouse user ignores client unit_cost and keeps the line's existing cost
      // (PUR-REVIEW-FIX 5: không ghi đè đơn giá đã có trên dòng)
      state.products[0].cost_price = 65000;
      state.materials[0].cost_price = 38000;

      const updated = await service.update(
        created.id,
        {
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, unit_cost: 123, counted_quantity: 8 },
          ],
        },
        warehouseActor,
      );

      expect(updated.items[0].unit_cost).toBe(50000);
      expect(updated.items[0].total_value).toBe(-100000);

      const updatedMat = await service.update(
        createdMat.id,
        {
          items: [
            { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, unit_cost: 456, counted_quantity: 1 },
          ],
        },
        warehouseActor,
      );
      expect(updatedMat.items[0].unit_cost).toBe(30000);
      expect(updatedMat.items[0].total_value).toBe(30000);

      // Controller passes can_view_cost from PermissionCacheService
      const mockService = {
        create: jest.fn(async (_dto: any, actor: any) => actor),
        update: jest.fn(async (_id: number, _dto: any, actor: any) => actor),
      };
      const permCache = {
        canViewCostPrice: jest
          .fn()
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(true),
      };
      const controller = new InventoryVouchersController(mockService as any, permCache as any);
      const actorNoCost = await controller.create(
        { voucher_type: InventoryVoucherType.COUNT, warehouse_code: 'KHO_TP', items: [] },
        { user: { id: 10, username: 'kho01' } },
      );
      expect(actorNoCost).toMatchObject({ id: 10, name: 'kho01', can_view_cost: false });

      const actorWithCost = await controller.updatePut(
        1,
        { note: 'ok' },
        { user: { id: 1, full_name: 'Kế toán' } },
      );
      expect(actorWithCost).toMatchObject({ id: 1, name: 'Kế toán', can_view_cost: true });
    });

    it('40-05: on OPENING (non-COUNT), ignores client unit_cost without cost permission and preserves client unit_cost with permission', async () => {
      const { service } = setupStocktakeHarness();
      const warehouseActor = { id: 5, name: 'Nhân viên kho Demo', can_view_cost: false };
      const costActor = { id: 6, name: 'Kế toán kho Demo', can_view_cost: true };

      // Actor lacks cost permission: client unit_cost on OPENING is ignored -> uses master cost_price
      const openingNoCost = await service.create(
        {
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'KHO_TP',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 5, unit_cost: 999999 },
            { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, quantity: 3, unit_cost: 12345 },
          ],
        },
        warehouseActor,
      );
      expect(openingNoCost.items[0].unit_cost).toBe(50000);
      expect(openingNoCost.items[1].unit_cost).toBe(30000);

      // Update by non-cost actor: client unit_cost ignored, existing line cost kept
      const updatedNoCost = await service.update(
        openingNoCost.id,
        {
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 6, unit_cost: 888888 },
          ],
        },
        warehouseActor,
      );
      expect(updatedNoCost.items[0].unit_cost).toBe(50000);
      expect(updatedNoCost.items[0].total_value).toBe(300000);

      // Actor with cost permission: client unit_cost on OPENING is accepted on create & update
      const openingWithCost = await service.create(
        {
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'KHO_TP',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 4, unit_cost: 62000 },
          ],
        },
        costActor,
      );
      expect(openingWithCost.items[0].unit_cost).toBe(62000);
      expect(openingWithCost.items[0].total_value).toBe(248000);

      const updatedWithCost = await service.update(
        openingWithCost.id,
        {
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 4, unit_cost: 64500 },
          ],
        },
        costActor,
      );
      expect(updatedWithCost.items[0].unit_cost).toBe(64500);
      expect(updatedWithCost.items[0].total_value).toBe(258000);
    });

    it('40-05b (F6): preserves custom unit_cost (62k != master 50k) when non-cost actor edits qty on OPENING, and uses master cost on newly added line', async () => {
      const { service } = setupStocktakeHarness();
      const costActor = { id: 6, name: 'Kế toán kho Demo', can_view_cost: true };
      const warehouseActor = { id: 5, name: 'Nhân viên kho Demo', can_view_cost: false };

      // 1. Actor WITH cost permission creates OPENING with custom unit_cost 62.000 (master is 50.000)
      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'KHO_TP',
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 4, unit_cost: 62000 },
          ],
        },
        costActor,
      );
      expect(created.items[0].unit_cost).toBe(62000);
      expect(created.items[0].total_value).toBe(248000);

      // 2. Actor WITHOUT cost permission edits quantity -> 6, sends unit_cost: 1,
      //    and adds a new line (PRODUCT #2, master cost_price = 120.000) with client unit_cost: 777
      const updated = await service.update(
        created.id,
        {
          items: [
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 6, unit_cost: 1 },
            { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, quantity: 2, unit_cost: 777 },
          ],
        },
        warehouseActor,
      );

      expect(updated.items).toHaveLength(2);
      expect(updated.items[0]).toMatchObject({
        item_type: 'PRODUCT',
        item_id: 1,
        quantity: 6,
        unit_cost: 62000,
        total_value: 372000,
      });
      expect(updated.items[1]).toMatchObject({
        item_type: 'PRODUCT',
        item_id: 2,
        quantity: 2,
        unit_cost: 120000,
        total_value: 240000,
      });
    });

    it('40-07: uses DB GROUP BY aggregation instead of loading full stock_history and produces identical snapshot & reconciliation results', async () => {
      const legacyHarness = setupStocktakeHarness();
      const aggHarness = setupStocktakeHarness();

      const t1 = new Date('2026-12-01T08:00:00Z');
      const t2 = new Date('2026-12-02T09:30:00Z');
      const t3 = new Date('2026-12-03T10:15:00Z');
      const fakeHistories = [
        { id: 10, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t1 },
        { id: 15, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t2 },
        { id: 22, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t3 },
        { id: 11, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, created_at: t1 },
        { id: 19, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, created_at: t2 },
        { id: 12, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 3, created_at: t1 },
        // Noise rows from other warehouse / unselected items
        { id: 99, warehouse: 'KHO_KHAC', item_type: 'PRODUCT', item_id: 1, created_at: t3 },
        { id: 100, warehouse: 'KHO_TP', item_type: 'MATERIAL', item_id: 10, created_at: t3 },
      ];
      legacyHarness.state.histories = fakeHistories.map((h) => ({ ...h }));
      aggHarness.state.histories = fakeHistories.map((h) => ({ ...h }));

      // Attach SQL GROUP BY mock createQueryBuilder ONLY to aggHarness.txHistoryRepo
      const attachGroupByQb = (repo: any, stateObj: any) => {
        repo.createQueryBuilder = jest.fn(() => {
          let whFilter: string[] | null = null;
          let targetPtIds: number[] | null = null;
          let targetMtIds: number[] | null = null;
          const qb: any = {
            select: jest.fn(() => qb),
            addSelect: jest.fn(() => qb),
            where: jest.fn((_sql: string, params: any) => {
              if (params?.whCodes) whFilter = params.whCodes;
              return qb;
            }),
            andWhere: jest.fn((_sql: string, params: any) => {
              if (params?.targetProductIds) targetPtIds = params.targetProductIds;
              if (params?.targetMaterialIds) targetMtIds = params.targetMaterialIds;
              return qb;
            }),
            groupBy: jest.fn(() => qb),
            addGroupBy: jest.fn(() => qb),
            getRawMany: jest.fn(async () => {
              const filtered = stateObj.histories.filter((h: any) => {
                if (whFilter && !whFilter.includes(h.warehouse)) return false;
                if (targetPtIds || targetMtIds) {
                  if (h.item_type === 'PRODUCT') return Boolean(targetPtIds?.includes(h.item_id));
                  if (h.item_type === 'MATERIAL') return Boolean(targetMtIds?.includes(h.item_id));
                }
                return true;
              });
              const map = buildLatestHistoryMapFromRows(filtered);
              return Array.from(map.entries()).map(([key, val]) => {
                const [warehouse, item_type, item_id] = key.split('::');
                return {
                  warehouse,
                  item_type,
                  item_id: Number(item_id),
                  max_id: val.max_id,
                  latest_at: val.latest_at,
                };
              });
            }),
          };
          return qb;
        });
      };
      attachGroupByQb(aggHarness.txHistoryRepo, aggHarness.state);

      const createDto = {
        voucher_type: InventoryVoucherType.COUNT,
        warehouse_code: 'KHO_TP',
        effective_date: '2026-12-03',
        scope_type: 'CATEGORY' as const,
        scope_category: 'Ao',
      };

      const legacyVoucher = await legacyHarness.service.create(createDto, { id: 5, name: 'Test' });
      const aggVoucher = await aggHarness.service.create(createDto, { id: 5, name: 'Test' });

      expect(aggHarness.txHistoryRepo.createQueryBuilder).toHaveBeenCalled();
      expect(aggHarness.txHistoryRepo.find).not.toHaveBeenCalled();

      expect(aggVoucher.items.map((i) => ({
        item_id: i.item_id,
        book_quantity: i.book_quantity,
        snapshot_history_id: i.snapshot_history_id,
      }))).toEqual(
        legacyVoucher.items.map((i) => ({
          item_id: i.item_id,
          book_quantity: i.book_quantity,
          snapshot_history_id: i.snapshot_history_id,
        })),
      );
      expect(aggVoucher.items[0].snapshot_history_id).toBe(22);

      // Simulate stock movement on SP-01 and compare reconciliation + resnapshot
      const t4 = new Date('2026-12-04T08:00:00Z');
      legacyHarness.state.stocks.set(buildStockKey('KHO_TP', 'PRODUCT', 1), 14);
      aggHarness.state.stocks.set(buildStockKey('KHO_TP', 'PRODUCT', 1), 14);
      legacyHarness.state.histories.push({ id: 105, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t4 });
      aggHarness.state.histories.push({ id: 105, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t4 });

      const legacyPreview = await legacyHarness.service.previewSavedVoucher(legacyVoucher.id);
      const aggPreview = await aggHarness.service.previewSavedVoucher(aggVoucher.id);

      expect(aggHarness.txHistoryRepo.find).not.toHaveBeenCalled();
      expect((aggPreview.reconciliation as any).summary).toEqual(
        (legacyPreview.reconciliation as any).summary,
      );
      expect((aggPreview.reconciliation as any).lines.map((l: any) => ({
        item_id: l.item_id,
        book_quantity: l.book_quantity,
        latest_history_id: l.latest_history_id,
        has_moved_after_snapshot: l.has_moved_after_snapshot,
      }))).toEqual(
        (legacyPreview.reconciliation as any).lines.map((l: any) => ({
          item_id: l.item_id,
          book_quantity: l.book_quantity,
          latest_history_id: l.latest_history_id,
          has_moved_after_snapshot: l.has_moved_after_snapshot,
        })),
      );

      const legacyResnap = await legacyHarness.service.resnapshot(legacyVoucher.id, { only_changed: true });
      const aggResnap = await aggHarness.service.resnapshot(aggVoucher.id, { only_changed: true });
      expect(aggHarness.txHistoryRepo.find).not.toHaveBeenCalled();
      expect(aggResnap.refreshed_count).toBe(legacyResnap.refreshed_count);
      expect(aggResnap.voucher.items[0].book_quantity).toBe(legacyResnap.voucher.items[0].book_quantity);
      expect(aggResnap.voucher.items[0].snapshot_history_id).toBe(105);
    });

    it('40-07: CUSTOM scope queries only selected item_ids across multiple warehouses and matches legacy id/Date types', async () => {
      const fixedSnapAt = new Date('2026-12-03T11:00:00Z');
      const legacyHarness = setupStocktakeHarness(undefined, fixedSnapAt);
      const aggHarness = setupStocktakeHarness(undefined, fixedSnapAt);

      const t1 = new Date('2026-12-01T08:00:00Z');
      const t2 = new Date('2026-12-02T09:30:00Z');
      const t3 = new Date('2026-12-03T10:15:00Z');
      const fakeHistories = [
        { id: 10, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t1 },
        { id: 25, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, created_at: t2 },
        // Unselected item in same warehouse
        { id: 30, warehouse: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, created_at: t3 },
        // Selected material in KHO_NPL
        { id: 40, warehouse: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, created_at: t1 },
        { id: 52, warehouse: 'KHO_NPL', item_type: 'MATERIAL', item_id: 10, created_at: t3 },
        // Noise warehouse
        { id: 99, warehouse: 'KHO_KHAC', item_type: 'PRODUCT', item_id: 1, created_at: t3 },
      ];
      legacyHarness.state.stocks.set(buildStockKey('KHO_NPL', 'MATERIAL', 10), 7);
      aggHarness.state.stocks.set(buildStockKey('KHO_NPL', 'MATERIAL', 10), 7);
      legacyHarness.state.histories = fakeHistories.map((h) => ({ ...h }));
      aggHarness.state.histories = fakeHistories.map((h) => ({ ...h }));

      const andWhereCalls: Array<{ sql: string; params: any }> = [];
      aggHarness.txHistoryRepo.createQueryBuilder = jest.fn(() => {
        let whFilter: string[] | null = null;
        let targetPtIds: number[] | null = null;
        let targetMtIds: number[] | null = null;
        const qb: any = {
          select: jest.fn(() => qb),
          addSelect: jest.fn(() => qb),
          where: jest.fn((_sql: string, params: any) => {
            if (params?.whCodes) whFilter = params.whCodes;
            return qb;
          }),
          andWhere: jest.fn((sql: string, params: any) => {
            andWhereCalls.push({ sql, params });
            if (params?.targetProductIds) targetPtIds = params.targetProductIds;
            if (params?.targetMaterialIds) targetMtIds = params.targetMaterialIds;
            return qb;
          }),
          groupBy: jest.fn(() => qb),
          addGroupBy: jest.fn(() => qb),
          getRawMany: jest.fn(async () => {
            const filtered = aggHarness.state.histories.filter((h: any) => {
              if (whFilter && !whFilter.includes(h.warehouse)) return false;
              if (targetPtIds || targetMtIds) {
                if (h.item_type === 'PRODUCT') return Boolean(targetPtIds?.includes(h.item_id));
                if (h.item_type === 'MATERIAL') return Boolean(targetMtIds?.includes(h.item_id));
              }
              return true;
            });
            const map = buildLatestHistoryMapFromRows(filtered);
            return Array.from(map.entries()).map(([key, val]) => {
              const [warehouse, item_type, item_id] = key.split('::');
              return {
                warehouse,
                item_type,
                item_id: Number(item_id),
                max_id: String(val.max_id),
                latest_at: val.latest_at ? val.latest_at.toISOString() : null,
              };
            });
          }),
        };
        return qb;
      });

      const customDto = {
        voucher_type: InventoryVoucherType.COUNT,
        warehouse_code: 'KHO_TP',
        effective_date: '2026-12-03',
        scope_type: 'CUSTOM' as const,
        items: [
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT' as const, item_id: 1, counted_quantity: 10 },
          { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL' as const, item_id: 10, counted_quantity: 7 },
        ],
      };

      const legacyVoucher = await legacyHarness.service.create(customDto, { id: 5, name: 'Test' });
      const aggVoucher = await aggHarness.service.create(customDto, { id: 5, name: 'Test' });

      expect(aggHarness.txHistoryRepo.find).not.toHaveBeenCalled();
      expect(andWhereCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            params: expect.objectContaining({
              targetProductIds: [1],
              targetMaterialIds: [10],
            }),
          }),
        ]),
      );
      expect(aggVoucher.items.map((i) => ({
        wh: i.warehouse_code,
        type: i.item_type,
        id: i.item_id,
        snapId: i.snapshot_history_id,
        book: i.book_quantity,
      }))).toEqual(
        legacyVoucher.items.map((i) => ({
          wh: i.warehouse_code,
          type: i.item_type,
          id: i.item_id,
          snapId: i.snapshot_history_id,
          book: i.book_quantity,
        })),
      );
      expect(aggVoucher.items[0].snapshot_history_id).toBe(25);
      expect(aggVoucher.items[1].snapshot_history_id).toBe(52);

      const legacyPreview = await legacyHarness.service.previewSavedVoucher(legacyVoucher.id);
      const aggPreview = await aggHarness.service.previewSavedVoucher(aggVoucher.id);
      expect(aggHarness.txHistoryRepo.find).not.toHaveBeenCalled();
      expect((aggPreview.reconciliation as any).lines).toEqual(
        (legacyPreview.reconciliation as any).lines,
      );
      for (const line of (aggPreview.reconciliation as any).lines) {
        expect(typeof line.latest_history_id).toBe('number');
        expect(line.latest_history_at).toBeInstanceOf(Date);
      }
    });

    describe('cài đặt tách người đếm và người chốt kiểm kê (STOCKTAKE_REQUIRE_SEPARATE_POSTER)', () => {
      const creator = { id: 5, name: 'Thủ kho Demo 01' };
      const counter = { id: 6, name: 'Nhân viên đếm Demo 01' };
      const poster = { id: 7, name: 'Trưởng kho Demo 01' };

      async function createCountedStocktake(
        systemService?: any,
        countActor = counter,
      ) {
        const h = setupStocktakeHarness(undefined, undefined, undefined, systemService);
        const created = await h.service.create(
          {
            voucher_type: InventoryVoucherType.COUNT,
            warehouse_code: 'KHO_TP',
            scope_type: 'CATEGORY',
            scope_category: 'Ao',
          },
          creator,
        );
        await h.service.updateCounts(
          created.id,
          {
            items: [
              { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
              { item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 },
            ],
          },
          countActor,
        );
        return { ...h, created };
      }

      it.each([null, 'false', '0'])('TẮT (%p): người tạo hoặc người đếm vẫn tự chốt được như cũ', async (flag) => {
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? flag : null,
          ),
        };
        const h1 = await createCountedStocktake(systemService);
        const res1 = await h1.service.post(h1.created.id, counter);
        expect(res1.voucher.status).toBe(InventoryVoucherStatus.POSTED);
        expect(h1.inventoryService.adjustStock).toHaveBeenCalledTimes(1);

        const h2 = await createCountedStocktake(systemService);
        const res2 = await h2.service.post(h2.created.id, creator);
        expect(res2.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      });

      it.each(['true', '1'])('BẬT (%p): chặn người lập phiếu và người cập nhật số đếm gần nhất, cho phép người khác chốt', async (flag) => {
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? flag : null,
          ),
        };
        const { service, created, state, inventoryService } = await createCountedStocktake(systemService);

        await expect(service.post(created.id, creator)).rejects.toThrow(ForbiddenException);
        await expect(service.post(created.id, counter)).rejects.toThrow(
          'Người lập phiếu hoặc người nhập số đếm không được tự chốt phiếu kiểm kê',
        );
        expect(inventoryService.adjustStock).not.toHaveBeenCalled();
        expect(state.vouchers[0].status).toBe(InventoryVoucherStatus.DRAFT);

        const posted = await service.post(created.id, poster);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
        expect(posted.voucher.posted_by_id).toBe(poster.id);
        expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
      });

      it('OPENING voucher không bị ảnh hưởng khi bật cài đặt hoặc lỗi đọc cài đặt', async () => {
        const systemService = {
          getValue: jest.fn(async () => {
            throw new Error('db down');
          }),
        };
        const h = setupStocktakeHarness(undefined, undefined, undefined, systemService);
        h.state.stocks.clear();
        h.state.histories = [];
        const opening = await h.service.create(
          {
            voucher_type: InventoryVoucherType.OPENING,
            warehouse_code: 'KHO_TP',
            items: [{ warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 10, unit_cost: 50000 }],
          },
          creator,
        );
        const posted = await h.service.post(opening.id, creator);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
        expect(systemService.getValue).not.toHaveBeenCalled();
      });

      it('lỗi đọc cài đặt: ném 503 ServiceUnavailableException, không âm thầm coi là tắt', async () => {
        const systemService = {
          getValue: jest.fn(async () => {
            throw new Error('config read error');
          }),
        };
        const { service, created, state, inventoryService } = await createCountedStocktake(systemService);
        await expect(service.post(created.id, poster)).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
        expect(inventoryService.adjustStock).not.toHaveBeenCalled();
        expect(state.vouchers[0].status).toBe(InventoryVoucherStatus.DRAFT);
      });

      it('nhiều người nhập số đếm từng phần (A tạo, B đếm dòng 1, C đếm dòng 2): ghi theo dòng, B và C đều bị chặn, D chốt được; tắt cài đặt thì B chốt được', async () => {
        const counterC = { id: 8, name: 'Nhân viên đếm Demo 02' };
        const unrelatedD = { id: 9, name: 'Trưởng kho Demo 02' };
        let flag: string | null = 'true';
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? flag : null,
          ),
        };
        const h = setupStocktakeHarness(undefined, undefined, undefined, systemService);

        // A lập phiếu kiểm kê
        const created = await h.service.create(
          {
            voucher_type: InventoryVoucherType.COUNT,
            warehouse_code: 'KHO_TP',
            scope_type: 'CATEGORY',
            scope_category: 'Ao',
          },
          creator,
        );

        // B nhập số đếm dòng 1
        const afterB = await h.service.updateCounts(
          created.id,
          { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 }] },
          counter,
        );
        expect(afterB.items.find((i) => i.item_id === 1)).toMatchObject({
          counted_by_id: counter.id,
          counted_by: counter.name,
        });
        expect(afterB.items.find((i) => i.item_id === 3)).toMatchObject({
          counted_by_id: null,
          counted_by: null,
        });

        // C nhập số đếm dòng 2 (kèm dòng 1 giữ nguyên số đếm không đổi -> vẫn giữ người đếm B ở dòng 1)
        const afterC = await h.service.updateCounts(
          created.id,
          {
            items: [
              { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
              { item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 },
            ],
          },
          counterC,
        );
        expect(afterC.counted_by_id).toBe(counterC.id);
        expect(afterC.counted_by).toBe(counterC.name);
        expect(afterC.items.find((i) => i.item_id === 1)).toMatchObject({
          counted_by_id: counter.id,
          counted_by: counter.name,
        });
        expect(afterC.items.find((i) => i.item_id === 3)).toMatchObject({
          counted_by_id: counterC.id,
          counted_by: counterC.name,
        });

        // Bật cài đặt: A, B, C đều bị chặn; D chốt được
        const previewSummary = async (viewer: typeof counter) =>
          (await h.service.previewSavedVoucher(created.id, viewer)).reconciliation.summary;
        for (const viewer of [creator, counter, counterC]) {
          expect(await previewSummary(viewer)).toMatchObject({
            can_post: true,
            can_post_by_viewer: false,
            post_block_reason: 'Người lập phiếu hoặc người nhập số đếm không được tự chốt phiếu kiểm kê',
          });
        }
        expect(await previewSummary(unrelatedD)).toMatchObject({
          can_post: true, can_post_by_viewer: true, post_block_reason: null,
        });
        await expect(h.service.post(created.id, creator)).rejects.toThrow(ForbiddenException);
        await expect(h.service.post(created.id, counter)).rejects.toThrow(ForbiddenException);
        await expect(h.service.post(created.id, counterC)).rejects.toThrow(ForbiddenException);
        expect(h.inventoryService.adjustStock).not.toHaveBeenCalled();

        // Tắt cài đặt: B chốt được như cũ
        flag = 'false';
        expect(await previewSummary(counter)).toMatchObject({
          can_post_by_viewer: true, post_block_reason: null,
        });
        const postedByB = await h.service.post(created.id, counter);
        expect(postedByB.voucher.status).toBe(InventoryVoucherStatus.POSTED);

        // Bật lại cài đặt với phiếu mới A/B/C -> D (không liên quan) chốt được
        flag = 'true';
        const h2 = setupStocktakeHarness(undefined, undefined, undefined, systemService);
        const created2 = await h2.service.create(
          {
            voucher_type: InventoryVoucherType.COUNT,
            warehouse_code: 'KHO_TP',
            scope_type: 'CATEGORY',
            scope_category: 'Ao',
          },
          creator,
        );
        await h2.service.updateCounts(
          created2.id,
          { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 11 }] },
          counter,
        );
        await h2.service.updateCounts(
          created2.id,
          { items: [{ item_type: 'PRODUCT', item_id: 3, counted_quantity: 4 }] },
          counterC,
        );
        const postedByD = await h2.service.post(created2.id, unrelatedD);
        expect(postedByD.voucher.status).toBe(InventoryVoucherStatus.POSTED);
        expect(postedByD.voucher.posted_by_id).toBe(unrelatedD.id);
      });

      it('dòng cũ chưa có counted_by/counted_by_id (NULL) chỉ dựa vào đầu phiếu như cũ', async () => {
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? 'true' : null,
          ),
        };
        const { service, created, state, inventoryService } = await createCountedStocktake(systemService);
        // Giả lập dòng dữ liệu cũ trước migration: counted_by & counted_by_id là null
        for (const item of state.items) {
          item.counted_by = null;
          item.counted_by_id = null;
        }
        await expect(service.post(created.id, counter)).rejects.toThrow(ForbiddenException);
        expect(inventoryService.adjustStock).not.toHaveBeenCalled();

        const posted = await service.post(created.id, poster);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      });

      it('Lỗi 1 (updateCounts): dòng cũ có counted_by/counted_by_id NULL được điền người đếm cũ của đầu phiếu trước khi đổi đầu phiếu', async () => {
        const counterB = { id: 8, name: 'Nhân viên đếm Demo 02' };
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? 'true' : null,
          ),
        };
        const h = setupStocktakeHarness(undefined, undefined, undefined, systemService);
        const created = await h.service.create(
          {
            voucher_type: InventoryVoucherType.COUNT,
            warehouse_code: 'KHO_TP',
            scope_type: 'CATEGORY',
            scope_category: 'Ao',
          },
          creator,
        );
        // A đếm dòng 1, giả lập trạng thái sau migration: dòng 1 có counted_by/counted_by_id = NULL, đầu phiếu = A
        await h.service.updateCounts(
          created.id,
          { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 }] },
          counter,
        );
        const line1 = h.state.items.find((i) => i.item_id === 1);
        line1.counted_by = null;
        line1.counted_by_id = null;

        // B cập nhật dòng 2 qua updateCounts (không gửi lại dòng 1)
        const afterB = await h.service.updateCounts(
          created.id,
          { items: [{ item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 }] },
          counterB,
        );
        expect(afterB.counted_by_id).toBe(counterB.id);
        expect(afterB.counted_by).toBe(counterB.name);
        expect(afterB.items.find((i) => i.item_id === 1)).toMatchObject({
          counted_by_id: counter.id,
          counted_by: counter.name,
        });
        expect(afterB.items.find((i) => i.item_id === 3)).toMatchObject({
          counted_by_id: counterB.id,
          counted_by: counterB.name,
        });

        await expect(h.service.post(created.id, counter)).rejects.toThrow(ForbiddenException);
        await expect(h.service.post(created.id, counterB)).rejects.toThrow(ForbiddenException);
        await expect(h.service.post(created.id, creator)).rejects.toThrow(ForbiddenException);

        const posted = await h.service.post(created.id, poster);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      });

      it('Lỗi 1 (update): dòng cũ có counted_by/counted_by_id NULL được điền người đếm cũ của đầu phiếu trước khi đổi đầu phiếu', async () => {
        const counterB = { id: 8, name: 'Nhân viên đếm Demo 02' };
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? 'true' : null,
          ),
        };
        const h = setupStocktakeHarness(undefined, undefined, undefined, systemService);
        const created = await h.service.create(
          {
            voucher_type: InventoryVoucherType.COUNT,
            warehouse_code: 'KHO_TP',
            scope_type: 'CATEGORY',
            scope_category: 'Ao',
          },
          creator,
        );
        await h.service.updateCounts(
          created.id,
          { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 }] },
          counter,
        );
        const line1 = h.state.items.find((i) => i.item_id === 1);
        line1.counted_by = null;
        line1.counted_by_id = null;

        // B cập nhật phiếu qua update: giữ nguyên số đếm dòng 1, nhập dòng 2
        const afterB = await h.service.update(
          created.id,
          {
            items: [
              { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
              { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 },
            ],
          },
          counterB,
        );
        expect(afterB.counted_by_id).toBe(counterB.id);
        expect(afterB.counted_by).toBe(counterB.name);
        expect(afterB.items.find((i) => i.item_id === 1)).toMatchObject({
          counted_by_id: counter.id,
          counted_by: counter.name,
        });
        expect(afterB.items.find((i) => i.item_id === 3)).toMatchObject({
          counted_by_id: counterB.id,
          counted_by: counterB.name,
        });

        await expect(h.service.post(created.id, counter)).rejects.toThrow(ForbiddenException);
        await expect(h.service.post(created.id, counterB)).rejects.toThrow(ForbiddenException);
        await expect(h.service.post(created.id, creator)).rejects.toThrow(ForbiddenException);

        const posted = await h.service.post(created.id, poster);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
      });

      it('Lỗi 2 (updateCounts): gửi lại đúng số đếm hiện có (sau round2) không ghi đè đầu phiếu, vẫn cho phép người đó chốt; xoá số đếm thì có cập nhật đầu phiếu', async () => {
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? 'true' : null,
          ),
        };
        const { service, created, state } = await createCountedStocktake(systemService);
        const originalCountedAt = new Date('2026-01-01T08:00:00.000Z');
        state.vouchers[0].counted_at = originalCountedAt;

        // Người chốt (poster) gửi lại đúng số hiện có (bao gồm số lẻ làm tròn sau round2) và sửa ghi chú
        const afterUnchanged = await service.updateCounts(
          created.id,
          {
            note: 'Kiểm tra ghi chú',
            items: [
              { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12.004 },
              { item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 },
            ],
          },
          poster,
        );
        expect(afterUnchanged.counted_by_id).toBe(counter.id);
        expect(afterUnchanged.counted_by).toBe(counter.name);
        expect(afterUnchanged.counted_at).toEqual(originalCountedAt);
        expect(afterUnchanged.note).toBe('Kiểm tra ghi chú');

        // Người chốt vẫn tự chốt được vì không thay đổi số đếm nào
        const posted = await service.post(created.id, poster);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);

        // Xoá số đếm của một dòng qua updateCounts được tính là thay đổi -> cập nhật đầu phiếu
        const h2 = await createCountedStocktake(systemService);
        h2.state.vouchers[0].counted_at = originalCountedAt;
        const afterClear = await h2.service.updateCounts(
          h2.created.id,
          {
            items: [
              { item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
              { item_type: 'PRODUCT', item_id: 3, counted_quantity: null },
            ],
          },
          poster,
        );
        expect(afterClear.counted_by_id).toBe(poster.id);
        expect(afterClear.counted_by).toBe(poster.name);
        expect(afterClear.counted_at).not.toEqual(originalCountedAt);
        expect(afterClear.items.find((i) => i.item_id === 1)).toMatchObject({
          counted_by_id: counter.id,
          counted_by: counter.name,
        });
        expect(afterClear.items.find((i) => i.item_id === 3)).toMatchObject({
          counted_quantity: null,
          counted_by_id: null,
          counted_by: null,
        });
      });

      it('Lỗi 2 (update): gửi lại đúng số đếm hiện có không ghi đè đầu phiếu, vẫn cho phép người đó chốt; xoá số đếm thì có cập nhật đầu phiếu', async () => {
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? 'true' : null,
          ),
        };
        const { service, created, state } = await createCountedStocktake(systemService);
        const originalCountedAt = new Date('2026-01-01T08:00:00.000Z');
        state.vouchers[0].counted_at = originalCountedAt;

        const afterUnchanged = await service.update(
          created.id,
          {
            note: 'Sửa ghi chú qua update',
            items: [
              { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: 12.004 },
              { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 3, counted_quantity: 5 },
            ],
          },
          poster,
        );
        expect(afterUnchanged.counted_by_id).toBe(counter.id);
        expect(afterUnchanged.counted_by).toBe(counter.name);
        expect(afterUnchanged.counted_at).toEqual(originalCountedAt);

        const posted = await service.post(created.id, poster);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);

        // Xoá số đếm của một dòng qua update được tính là thay đổi -> cập nhật đầu phiếu
        const h2 = await createCountedStocktake(systemService);
        h2.state.vouchers[0].counted_at = originalCountedAt;
        const afterClear = await h2.service.update(
          h2.created.id,
          {
            items: [
              { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: 12 },
              { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 3, counted_quantity: null },
            ],
          },
          poster,
        );
        expect(afterClear.counted_by_id).toBe(poster.id);
        expect(afterClear.counted_by).toBe(poster.name);
        expect(afterClear.counted_at).not.toEqual(originalCountedAt);
        expect(afterClear.items.find((i) => i.item_id === 1)).toMatchObject({
          counted_by_id: counter.id,
          counted_by: counter.name,
        });
        expect(afterClear.items.find((i) => i.item_id === 3)).toMatchObject({
          counted_quantity: null,
          counted_by_id: null,
          counted_by: null,
        });
      });

      it('OPENING voucher có cài đặt bật vẫn không bị chặn kể cả người lập tự chốt', async () => {
        const systemService = {
          getValue: jest.fn(async (key: string) =>
            key === STOCKTAKE_REQUIRE_SEPARATE_POSTER_KEY ? 'true' : null,
          ),
        };
        const h = setupStocktakeHarness(undefined, undefined, undefined, systemService);
        h.state.stocks.clear();
        h.state.histories = [];
        const opening = await h.service.create(
          {
            voucher_type: InventoryVoucherType.OPENING,
            warehouse_code: 'KHO_TP',
            items: [{ warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 10, unit_cost: 50000 }],
          },
          creator,
        );
        expect(opening.items[0].counted_by).toBeNull();
        expect(opening.items[0].counted_by_id).toBeNull();
        const posted = await h.service.post(opening.id, creator);
        expect(posted.voucher.status).toBe(InventoryVoucherStatus.POSTED);
        expect(systemService.getValue).not.toHaveBeenCalled();
      });
    });
  });
});

describe('STOCKTAKE-ACCT helpers', () => {
  it.each([0, '0.00'])('uses the material fallback when cost_price is %p', (costPrice) => {
    expect(resolveCurrentUnitCost({ cost_price: costPrice, cost_per_unit: '30000.00' })).toBe(30000);
  });

  it('resolveCurrentUnitCost ưu tiên cost_price, dự phòng cost_per_unit, bỏ qua giá trị không hợp lệ', () => {
    expect(resolveCurrentUnitCost({ cost_price: '12500.456' })).toBe(12500.46);
    expect(resolveCurrentUnitCost({ cost_price: null, cost_per_unit: 3000 })).toBe(3000);
    expect(resolveCurrentUnitCost({ cost_price: -1 })).toBeNull();
    expect(resolveCurrentUnitCost(undefined)).toBeNull();
  });

  it('summarizeStocktakeVarianceValue tách tổng thiếu/thừa, giá trị dương', () => {
    const summary = summarizeStocktakeVarianceValue([
      { item_type: 'PRODUCT', item_id: 1, item_code: 'SP-01', warehouse_code: 'KHO_TP', variance: 2, unit_cost: 100.1, value: 200.2 },
      { item_type: 'MATERIAL', item_id: 10, item_code: 'NPL-01', warehouse_code: 'KHO_NPL', variance: -1.5, unit_cost: 30, value: -45 },
      { item_type: 'PRODUCT', item_id: 2, item_code: 'SP-02', warehouse_code: 'KHO_TP', variance: -1, unit_cost: 0, value: 0 },
    ]);
    expect(summary.surplus_value).toBe(200.2);
    expect(summary.shortage_value).toBe(45);
    expect(summary.shortage_lines.map((l) => l.value)).toEqual([45, 0]);
  });
});
