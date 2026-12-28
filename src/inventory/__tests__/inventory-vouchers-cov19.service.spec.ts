jest.mock('../inventory.service', () => ({
  InventoryService: class {},
}));

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryVoucherStatus,
  InventoryVoucherType,
} from '../entities/inventory-voucher.entity';
import {
  InventoryVouchersService,
  buildMasterKey,
  buildStockKey,
  computeOpeningReconciliation,
  computeStocktakeReconciliation,
} from '../inventory-vouchers.service';

function makeService(overrides: Record<string, any> = {}) {
  const repos: Record<string, any> = {
    InventoryVoucher: {
      findOne: jest.fn(),
      findOneOrFail: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
      manager: {
        transaction: jest.fn(),
      },
    },
    InventoryVoucherItem: {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    },
    InventoryStock: {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    },
    StockHistory: {
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    Warehouse: {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    },
    Product: {
      find: jest.fn().mockResolvedValue([]),
    },
    Material: {
      find: jest.fn().mockResolvedValue([]),
    },
    Category: {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
    },
    ...(overrides.repos || {}),
  };

  const txManager: any = {
    query: jest.fn().mockResolvedValue([{ now: '2026-12-08T00:00:00.000Z' }]),
    getRepository: jest.fn((entity: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      if (repos[name]) return repos[name];
      throw new Error(`Unexpected repository: ${name}`);
    }),
  };

  repos.InventoryVoucher.manager.transaction.mockImplementation(
    async (cb: (m: any) => Promise<any>) => cb(txManager),
  );

  const inventoryService = overrides.inventoryService ?? {
    adjustStock: jest.fn().mockResolvedValue({}),
  };

  const warehousesService = overrides.warehousesService ?? {
    assertActiveWarehouse: jest.fn(async (code: string) => ({
      code,
      name: `Kho ${code}`,
      is_active: true,
      allowed_types: ['PRODUCT', 'MATERIAL'],
    })),
    assertWarehouseAllowsItemType: jest.fn(),
  };

  const service = new InventoryVouchersService(
    repos.InventoryVoucher,
    repos.InventoryVoucherItem,
    repos.InventoryStock,
    repos.StockHistory,
    repos.Warehouse,
    repos.Product,
    repos.Material,
    inventoryService,
    warehousesService,
  );

  return { service, repos, txManager, inventoryService, warehousesService };
}

describe('InventoryVouchersService (cov19 pure & transactional edges)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('pure reconciliation conflict branches', () => {
    it('computeOpeningReconciliation flags missing master, missing/inactive warehouse, negative values, and non-zero live stock', () => {
      const res = computeOpeningReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        lines: [
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 99, quantity: 5, unit_cost: 10 },
          { warehouse_code: 'KHO_404', item_type: 'PRODUCT', item_id: 1, quantity: 5, unit_cost: 10 },
          { warehouse_code: 'KHO_OFF', item_type: 'PRODUCT', item_id: 1, quantity: 5, unit_cost: 10 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: -1, unit_cost: 10 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, quantity: 5, unit_cost: 10 },
        ],
        warehouseStockMap: new Map([[buildStockKey('KHO_TP', 'PRODUCT', 2), 3]]),
        masterStockMap: new Map([
          [buildMasterKey('PRODUCT', 1), { code: 'SP-01', name: 'Test 01', unit: 'cai', quantity_in_stock: 0 }],
          [buildMasterKey('PRODUCT', 2), { code: 'SP-02', name: 'Test 02', unit: 'cai', quantity_in_stock: 3 }],
        ]),
        historyCountMap: new Map(),
        warehouseMap: new Map([
          ['KHO_TP', { name: 'Kho TP', is_active: true }],
          ['KHO_OFF', { name: 'Kho Ngung', is_active: false }],
        ]),
      });

      expect(res.summary.can_post).toBe(false);
      expect(res.summary.conflict_lines).toBe(5);
      expect(res.lines[0].conflict_reason).toContain('không tồn tại');
      expect(res.lines[1].conflict_reason).toContain('KHO_404 không tồn tại');
      expect(res.lines[2].conflict_reason).toContain('ngừng hoạt động');
      expect(res.lines[3].conflict_reason).toContain('không được âm');
      expect(res.lines[4].conflict_reason).toContain('đã có số dư tồn');
    });

    it('computeStocktakeReconciliation flags duplicate, missing master/warehouse, inactive warehouse, and negative counted qty', () => {
      const res = computeStocktakeReconciliation({
        status: InventoryVoucherStatus.DRAFT,
        lines: [
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 99, book_quantity: 0, counted_quantity: 0 },
          { warehouse_code: 'KHO_404', item_type: 'PRODUCT', item_id: 1, book_quantity: 0, counted_quantity: 0 },
          { warehouse_code: 'KHO_OFF', item_type: 'PRODUCT', item_id: 1, book_quantity: 0, counted_quantity: 0 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, book_quantity: 0, counted_quantity: 0 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, book_quantity: 0, counted_quantity: 0 },
          { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 2, book_quantity: 0, counted_quantity: -2 },
        ],
        warehouseStockMap: new Map(),
        masterStockMap: new Map([
          [buildMasterKey('PRODUCT', 1), { code: 'SP-01', name: 'Test 01', unit: 'cai', quantity_in_stock: 0 }],
          [buildMasterKey('PRODUCT', 2), { code: 'SP-02', name: 'Test 02', unit: 'cai', quantity_in_stock: 0 }],
        ]),
        latestHistoryMap: new Map(),
        warehouseMap: new Map([
          ['KHO_TP', { name: 'Kho TP', is_active: true }],
          ['KHO_OFF', { name: 'Kho Ngung', is_active: false }],
        ]),
      });

      expect(res.summary.can_post).toBe(false);
      expect(res.lines[0].conflict_reason).toContain('Mã hàng không tồn tại');
      expect(res.lines[1].conflict_reason).toContain('KHO_404 không tồn tại');
      expect(res.lines[2].conflict_reason).toContain('ngừng hoạt động');
      expect(res.lines[3].conflict_reason).toContain('bị trùng');
      expect(res.lines[5].conflict_reason).toContain('không được âm');
    });
  });

  describe('list, getById, deleteDraft, preview', () => {
    it('list applies optional type, status, warehouse_code filters', async () => {
      const { service, repos } = makeService();
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([{ id: 1 }]),
      };
      repos.InventoryVoucher.createQueryBuilder.mockReturnValue(qb);

      const all = await service.list();
      expect(all).toEqual([{ id: 1 }]);
      expect(qb.andWhere).not.toHaveBeenCalled();

      await service.list({ type: 'OPENING', status: 'DRAFT', warehouse_code: 'KHO_TP' });
      expect(qb.andWhere).toHaveBeenCalledTimes(3);
    });

    describe('listLimited (limit_mode)', () => {
      const ids = (from: number, n: number) =>
        Array.from({ length: n }, (_, i) => ({ id: String(from + i) }));
      function setup(pending: any[], rest: any[]) {
        const { service, repos } = makeService();
        const idQb: any = {
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          addOrderBy: jest.fn().mockReturnThis(),
          limit: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getRawMany: jest.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(rest),
        };
        const loadQb: any = {
          leftJoinAndSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          getMany: jest.fn(async () => {
            const arg = loadQb.where.mock.calls[0][1].ids as number[];
            return [...arg].reverse().map((id) => ({ id, items: [] }));
          }),
        };
        repos.InventoryVoucher.createQueryBuilder
          .mockReturnValueOnce(idQb)
          .mockReturnValueOnce(idQb)
          .mockReturnValueOnce(loadQb);
        return { service, idQb, loadQb };
      }

      it('exactly 500 vouchers is not truncated', async () => {
        const { service } = setup([], ids(1, 500));
        const r = await service.listLimited();
        expect(r.items).toHaveLength(500);
        expect(r.truncated).toBe(false);
        expect(r.limit).toBe(500);
      });

      it('501 vouchers is truncated to 500', async () => {
        const { service, idQb } = setup([], ids(1, 501));
        const r = await service.listLimited({ type: 'OPENING' });
        expect(r.items).toHaveLength(500);
        expect(r.truncated).toBe(true);
        expect(idQb.limit).toHaveBeenNthCalledWith(1, 501);
        expect(idQb.limit).toHaveBeenNthCalledWith(2, 501);
      });

      it('old pending vouchers come first and are never cut', async () => {
        const { service } = setup(ids(9000, 3), ids(1, 501));
        const r = await service.listLimited();
        expect(r.items).toHaveLength(500);
        expect(r.truncated).toBe(true);
        expect(r.items.slice(0, 3).map((v: any) => v.id)).toEqual([9000, 9001, 9002]);
      });

      it('dedupes ids present in both groups', async () => {
        const { service } = setup(ids(1, 2), [{ id: '2' }, { id: '3' }]);
        const r = await service.listLimited();
        expect(r.items.map((v: any) => v.id)).toEqual([1, 2, 3]);
        expect(r.truncated).toBe(false);
      });

      it('returns empty without loading when nothing matches', async () => {
        const { service, loadQb } = setup([], []);
        const r = await service.listLimited();
        expect(r).toEqual({ items: [], truncated: false, limit: 500 });
        expect(loadQb.getMany).not.toHaveBeenCalled();
      });
    });

    it('getById throws NotFoundException when voucher is missing', async () => {
      const { service, repos } = makeService();
      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(service.getById(999)).rejects.toThrow(NotFoundException);
    });

    it('deleteDraft throws NotFoundException when missing and BadRequestException when affected=0', async () => {
      const { service, repos } = makeService();
      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(service.deleteDraft(1)).rejects.toThrow(NotFoundException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 2,
        code: 'TDK-02',
        status: InventoryVoucherStatus.DRAFT,
      });
      repos.InventoryVoucher.delete.mockResolvedValueOnce({ affected: 0 });
      await expect(service.deleteDraft(2)).rejects.toThrow(BadRequestException);
    });

    it('previewDraftPayload validates warehouse_code and handles empty items', async () => {
      const { service } = makeService();
      await expect(
        service.previewDraftPayload({ warehouse_code: '  ', items: [] }),
      ).rejects.toThrow(BadRequestException);

      const emptyRes = await service.previewDraftPayload({
        warehouse_code: 'KHO_TP',
        items: [],
      });
      expect(emptyRes.summary.total_lines).toBe(0);
      expect(emptyRes.summary.can_post).toBe(false);
    });

    it('previewSavedVoucher builds opening and stocktake reconciliation including material items and empty lines', async () => {
      const { service, repos } = makeService();

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 10,
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_NPL',
        items: [
          {
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 5,
            quantity: 4,
            unit_cost: 2000,
          },
        ],
      });
      repos.Warehouse.find.mockResolvedValueOnce([{ code: 'KHO_NPL', name: 'Kho NPL', is_active: true }]);
      repos.InventoryStock.find.mockResolvedValueOnce([{ warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5, quantity: 0 }]);
      repos.Material.find.mockResolvedValueOnce([{ id: 5, code: 'NPL-05', name: 'Vai test', unit: 'm', quantity_in_stock: 0 }]);
      repos.StockHistory.find.mockResolvedValueOnce([{ warehouse: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5 }]);

      const openPreview = await service.previewSavedVoucher(10);
      expect(openPreview.reconciliation.lines[0].eligible).toBe(false);
      expect((openPreview.reconciliation.lines[0] as any).has_history).toBe(true);

      // Empty COUNT voucher preview
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 11,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_NPL',
        snapshot_at: new Date(),
        items: [],
      });
      const emptyCount = await service.previewSavedVoucher(11);
      expect(emptyCount.reconciliation.summary.total_lines).toBe(0);

      // Non-empty COUNT voucher with MATERIAL item
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 12,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_NPL',
        snapshot_at: new Date('2026-12-08T00:00:00Z'),
        items: [
          {
            id: 101,
            warehouse_code: 'KHO_NPL',
            item_type: 'MATERIAL',
            item_id: 5,
            book_quantity: 10,
            counted_quantity: 9,
            unit_cost: 2000,
          },
        ],
      });
      repos.Warehouse.find.mockResolvedValueOnce([{ code: 'KHO_NPL', name: 'Kho NPL', is_active: true }]);
      repos.InventoryStock.find.mockResolvedValueOnce([{ warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5, quantity: 10 }]);
      repos.Material.find.mockResolvedValueOnce([{ id: 5, code: 'NPL-05', name: 'Vai test', unit: 'm', quantity_in_stock: 10 }]);
      repos.StockHistory.find.mockResolvedValueOnce([]);

      const matCount = await service.previewSavedVoucher(12);
      expect(matCount.reconciliation.summary.can_post).toBe(true);
    });
  });

  describe('create validation & scope resolution edges', () => {
    it('rejects invalid voucher_type, blank warehouse, invalid effective_date, duplicate batchKey/code, invalid scope', async () => {
      const { service, repos } = makeService();

      await expect(
        service.create({ voucher_type: 'BAD', warehouse_code: 'KHO_TP', items: [] }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({ voucher_type: InventoryVoucherType.OPENING, warehouse_code: '   ', items: [] }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'KHO_TP',
          effective_date: '08-12-2026',
          items: [],
        }),
      ).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({ id: 7, code: 'TDK-EXIST' });
      await expect(
        service.create({
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'KHO_TP',
          import_batch_key: 'BATCH-1',
          items: [],
        }),
      ).rejects.toThrow(ConflictException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({ id: 8, code: 'TDK-DUP' });
      await expect(
        service.create({
          voucher_type: InventoryVoucherType.OPENING,
          warehouse_code: 'KHO_TP',
          code: 'TDK-DUP',
          items: [],
        }),
      ).rejects.toThrow(ConflictException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create({
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'UNKNOWN_SCOPE',
        }),
      ).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create({
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CATEGORY',
        }),
      ).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create({
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_TP',
          scope_type: 'CUSTOM',
          items: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects empty items and invalid line payloads in normalizeAndValidateItems', async () => {
      const { service, repos } = makeService();

      const assertCreateRejects = async (
        dto: any,
        expectedErr: any = BadRequestException,
        actor?: any,
      ) => {
        repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
        await expect(service.create(dto, actor)).rejects.toThrow(expectedErr);
      };

      await assertCreateRejects({ warehouse_code: 'KHO_TP', items: [] });
      await assertCreateRejects({
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'OTHER' as any, item_id: 1, quantity: 1 }],
      });
      await assertCreateRejects({
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'PRODUCT', item_id: 0, quantity: 1 }],
      });
      await assertCreateRejects({
        warehouse_code: 'KHO_TP',
        items: [
          { item_type: 'PRODUCT', item_id: 1, quantity: 1 },
          { item_type: 'PRODUCT', item_id: 1, quantity: 2 },
        ],
      });
      await assertCreateRejects({
        voucher_type: InventoryVoucherType.COUNT,
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: -1 }],
      });
      await assertCreateRejects({
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'PRODUCT', item_id: 1, quantity: -5 }],
      });

      repos.Product.find.mockResolvedValueOnce([]);
      await assertCreateRejects({
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'PRODUCT', item_id: 404, quantity: 5 }],
      });

      repos.Material.find.mockResolvedValueOnce([]);
      await assertCreateRejects({
        warehouse_code: 'KHO_TP',
        items: [{ item_type: 'MATERIAL', item_id: 404, quantity: 5 }],
      });

      repos.Material.find.mockResolvedValueOnce([
        { id: 3, code: 'NPL-03', name: 'Chi may', unit: 'cuon', cost_per_unit: 500 },
      ]);
      await assertCreateRejects(
        {
          warehouse_code: 'KHO_TP',
          items: [{ item_type: 'MATERIAL', item_id: 3, quantity: 5, unit_cost: -10 }],
        },
        BadRequestException,
        { id: 1, name: 'Tester', can_view_cost: true },
      );
    });

    it('resolves COUNT scope by category name for materials and rejects when resolved scope is empty', async () => {
      const { service, repos } = makeService();

      repos.InventoryVoucher.findOne.mockResolvedValue(null);
      repos.Category.find.mockResolvedValueOnce([{ id: 7, name: 'Phu lieu' }]);
      repos.Product.find.mockResolvedValueOnce([]);
      repos.Material.find
        .mockResolvedValueOnce([
          { id: 11, code: 'NPL-11', name: 'Cuc ao', category: 'Phu lieu', material_type: 'TRIM', unit: 'cai', cost_per_unit: 200 },
          { id: 12, code: 'NPL-12', name: 'Vai cotton', category: 'Vai', material_type: 'FABRIC', unit: 'm', cost_per_unit: 50000 },
        ])
        .mockResolvedValueOnce([
          { id: 11, code: 'NPL-11', name: 'Cuc ao', category: 'Phu lieu', material_type: 'TRIM', unit: 'cai', cost_per_unit: 200 },
        ]);
      repos.InventoryStock.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 11, quantity: 10 },
      ]);
      repos.InventoryVoucher.findOneOrFail.mockResolvedValueOnce({ id: 20, code: 'KK-20', items: [] });

      const created = await service.create(
        {
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_NPL',
          scope_type: 'CATEGORY',
          scope_category: 'Phu lieu',
          only_in_stock: true,
        },
        { id: 1, name: 'Tester' },
      );
      expect(created.id).toBe(20);
      expect(repos.InventoryVoucherItem.create).toHaveBeenCalledWith(
        expect.objectContaining({ item_type: 'MATERIAL', item_id: 11 }),
      );

      // Empty resolved scope throws BadRequestException
      repos.Category.find.mockResolvedValueOnce([]);
      repos.Product.find.mockResolvedValueOnce([]);
      repos.Material.find.mockResolvedValueOnce([]);
      await expect(
        service.create({
          voucher_type: InventoryVoucherType.COUNT,
          warehouse_code: 'KHO_NPL',
          scope_type: 'MATERIAL',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('update, updateCounts, resnapshot edges', () => {
    it('update validates missing voucher, count warehouse change, batch conflict, header-only save, and new lines in COUNT', async () => {
      const { service, repos } = makeService();

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(service.update(999, { note: 'x' })).rejects.toThrow(NotFoundException);

      // COUNT cannot change warehouse
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      await expect(
        service.update(1, { warehouse_code: 'KHO_KHAC' }),
      ).rejects.toThrow(BadRequestException);

      // import_batch_key conflict
      repos.InventoryVoucher.findOne
        .mockResolvedValueOnce({
          id: 2,
          voucher_type: InventoryVoucherType.OPENING,
          status: InventoryVoucherStatus.DRAFT,
          warehouse_code: 'KHO_TP',
        })
        .mockResolvedValueOnce({ id: 99, code: 'TDK-99' });
      await expect(
        service.update(2, { import_batch_key: 'DUP-KEY' }),
      ).rejects.toThrow(ConflictException);

      // Header-only update (without items)
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 3,
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucher.findOneOrFail.mockResolvedValueOnce({
        id: 3,
        effective_date: '2026-12-08',
        note: 'Cap nhat note',
      });
      const hdrUpdated = await service.update(3, {
        effective_date: '2026-12-08',
        import_batch_key: '',
        note: '  Cap nhat note  ',
      });
      expect(hdrUpdated.note).toBe('Cap nhat note');

      // COUNT update adding a new line snapshots stock for new line
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 4,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
        snapshot_at: new Date('2026-12-08T00:00:00Z'),
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([]);
      repos.Product.find.mockResolvedValueOnce([
        { id: 1, sku: 'SP-01', name: 'San pham 01', unit: 'cai', cost_price: 1000 },
      ]);
      repos.InventoryStock.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 7 },
      ]);
      repos.InventoryVoucher.findOneOrFail.mockResolvedValueOnce({ id: 4, items: [] });

      await service.update(
        4,
        { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 5 }] },
        { id: 1, name: 'Tester' },
      );
      expect(repos.InventoryVoucherItem.create).toHaveBeenCalledWith(
        expect.objectContaining({ book_quantity: 7, counted_quantity: 5, quantity: -2 }),
      );
    });

    it('updateCounts validates empty payload, missing/wrong-type/non-draft voucher, missing line, null/negative counts, and notes', async () => {
      const { service, repos } = makeService();

      await expect(service.updateCounts(1, { items: [] })).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(
        service.updateCounts(1, { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 1 }] }),
      ).rejects.toThrow(NotFoundException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
      });
      await expect(
        service.updateCounts(1, { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 1 }] }),
      ).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.POSTED,
      });
      await expect(
        service.updateCounts(1, { items: [{ item_type: 'PRODUCT', item_id: 1, counted_quantity: 1 }] }),
      ).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        code: 'KK-01',
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([]);
      await expect(
        service.updateCounts(1, { items: [{ item_type: 'PRODUCT', item_id: 99, counted_quantity: 1 }] }),
      ).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        code: 'KK-01',
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { id: 10, item_type: 'PRODUCT', item_id: 1, item_code: 'SP-01', book_quantity: 5, unit_cost: 100 },
      ]);
      await expect(
        service.updateCounts(1, { items: [{ id: 10, item_type: 'PRODUCT', item_id: 1, counted_quantity: -3 }] }),
      ).rejects.toThrow(BadRequestException);

      // Clearing counted_quantity to null & setting notes
      const itemRow: any = {
        id: 10,
        warehouse_code: 'KHO_TP',
        item_type: 'PRODUCT',
        item_id: 1,
        book_quantity: 5,
        counted_quantity: 4,
        quantity: -1,
        total_value: -100,
        unit_cost: 100,
      };
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        code: 'KK-01',
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([itemRow]);
      repos.InventoryVoucher.findOneOrFail.mockResolvedValueOnce({ id: 1, items: [itemRow] });

      await service.updateCounts(1, {
        note: '  Da xoa so dem  ',
        items: [{ id: 10, item_type: 'PRODUCT', item_id: 1, counted_quantity: null, note: '  Can dem lai  ' }],
      });
      expect(itemRow.counted_quantity).toBeNull();
      expect(itemRow.quantity).toBe(0);
      expect(itemRow.note).toBe('Can dem lai');
    });

    it('resnapshot validates missing/wrong-type/non-draft/empty-items and refreshes material unit_cost', async () => {
      const { service, repos } = makeService();

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(service.resnapshot(1)).rejects.toThrow(NotFoundException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
      });
      await expect(service.resnapshot(1)).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.POSTED,
      });
      await expect(service.resnapshot(1)).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([]);
      await expect(service.resnapshot(1)).rejects.toThrow(BadRequestException);

      // Refresh material line when only_changed: false
      const matLine: any = {
        id: 21,
        warehouse_code: 'KHO_NPL',
        item_type: 'MATERIAL',
        item_id: 5,
        book_quantity: 10,
        counted_quantity: 8,
        unit_cost: 1000,
      };
      repos.InventoryVoucher.findOne
        .mockResolvedValueOnce({
          id: 2,
          voucher_type: InventoryVoucherType.COUNT,
          status: InventoryVoucherStatus.DRAFT,
          warehouse_code: 'KHO_NPL',
        })
        .mockResolvedValueOnce({
          id: 2,
          voucher_type: InventoryVoucherType.COUNT,
          status: InventoryVoucherStatus.DRAFT,
          warehouse_code: 'KHO_NPL',
          items: [matLine],
        });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([matLine]);
      repos.InventoryStock.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5, quantity: 12 },
      ]);
      repos.Material.find.mockResolvedValueOnce([
        { id: 5, code: 'NPL-05', name: 'Vai test', cost_per_unit: 1500 },
      ]);
      repos.InventoryVoucher.findOneOrFail.mockResolvedValueOnce({
        id: 2,
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_NPL',
        items: [matLine],
      });

      const res = await service.resnapshot(2, { only_changed: false }, { name: 'Tester' });
      expect(res.refreshed_count).toBe(1);
      expect(matLine.unit_cost).toBe(1500);
      expect(matLine.counted_quantity).toBeNull();
    });
  });

  describe('post rejection & master lock edges', () => {
    it('rejects missing voucher, invalid type, non-DRAFT status, empty items, and duplicate lines', async () => {
      const { service, repos } = makeService();

      repos.InventoryVoucher.findOne.mockResolvedValueOnce(null);
      await expect(service.post(1)).rejects.toThrow(NotFoundException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: 'UNKNOWN',
        status: InventoryVoucherStatus.DRAFT,
      });
      await expect(service.post(1)).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.OPENING,
        status: 'CANCELLED',
      });
      await expect(service.post(1)).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([]);
      await expect(service.post(1)).rejects.toThrow(BadRequestException);

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 1,
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 1 },
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 2 },
      ]);
      await expect(service.post(1)).rejects.toThrow(BadRequestException);
    });

    it('uses inventoryService.lockMastersInOrder when provided and validates missing masters & negative OPENING/COUNT values', async () => {
      const lockMastersInOrder = jest.fn().mockResolvedValue({
        products: new Map(),
        materials: new Map(),
      });
      const { service, repos } = makeService({
        inventoryService: { lockMastersInOrder, adjustStock: jest.fn() },
      });

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 10,
        code: 'TDK-10',
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 404, quantity: 5, unit_cost: 100 },
      ]);
      await expect(service.post(10)).rejects.toThrow('Sản phẩm #404 không tồn tại');
      expect(lockMastersInOrder).toHaveBeenCalledTimes(1);

      // Missing material
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 11,
        code: 'TDK-11',
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_NPL',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 405, quantity: 5, unit_cost: 100 },
      ]);
      await expect(service.post(11)).rejects.toThrow('Nguyên phụ liệu #405 không tồn tại');

      // COUNT negative counted_quantity and negative unit_cost
      lockMastersInOrder.mockResolvedValue({
        products: new Map([[1, { id: 1, sku: 'SP-01' }]]),
        materials: new Map(),
      });
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 12,
        code: 'KK-12',
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: -1, unit_cost: 100 },
      ]);
      await expect(service.post(12)).rejects.toThrow('Số đếm thực tế không hợp lệ');

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 13,
        code: 'KK-13',
        voucher_type: InventoryVoucherType.COUNT,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, counted_quantity: 5, unit_cost: -10 },
      ]);
      await expect(service.post(13)).rejects.toThrow('Đơn giá vốn không hợp lệ');

      // OPENING negative quantity and negative unit_cost
      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 14,
        code: 'TDK-14',
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: -2, unit_cost: 100 },
      ]);
      await expect(service.post(14)).rejects.toThrow('Số lượng không hợp lệ');

      repos.InventoryVoucher.findOne.mockResolvedValueOnce({
        id: 15,
        code: 'TDK-15',
        voucher_type: InventoryVoucherType.OPENING,
        status: InventoryVoucherStatus.DRAFT,
        warehouse_code: 'KHO_TP',
      });
      repos.InventoryVoucherItem.find.mockResolvedValueOnce([
        { warehouse_code: 'KHO_TP', item_type: 'PRODUCT', item_id: 1, quantity: 2, unit_cost: -50 },
      ]);
      await expect(service.post(15)).rejects.toThrow('Đơn giá vốn không hợp lệ');
    });
  });
});
