import { BadRequestException } from '@nestjs/common';
import { InventoryController, parseHistoryQuery } from './inventory.controller';
import { InventoryService } from './inventory.service';

function makeHistoryQueryBuilder(count: number, rows: any[] = []) {
  const calls = {
    wheres: [] as { sql: string; params?: any }[],
    selectCols: [] as string[],
    orderBys: [] as { col: string; dir: string }[],
    offset: undefined as number | undefined,
    limit: undefined as number | undefined,
  };
  const qb: any = {
    andWhere: jest.fn((sql: string, params?: any) => {
      calls.wheres.push({ sql, params });
      return qb;
    }),
    select: jest.fn((cols: string[]) => {
      calls.selectCols = cols;
      return qb;
    }),
    orderBy: jest.fn((col: string, dir: string) => {
      calls.orderBys.push({ col, dir });
      return qb;
    }),
    addOrderBy: jest.fn((col: string, dir: string) => {
      calls.orderBys.push({ col, dir });
      return qb;
    }),
    offset: jest.fn((v: number) => {
      calls.offset = v;
      return qb;
    }),
    limit: jest.fn((v: number) => {
      calls.limit = v;
      return qb;
    }),
    clone: jest.fn(() => qb),
    getCount: jest.fn(async () => count),
    getMany: jest.fn(async () => rows),
  };
  return { qb, calls };
}

describe('Inventory stock history paging & filters', () => {
  describe('parseHistoryQuery & InventoryController.getHistory', () => {
    it('returns null when page is omitted and keeps legacy array behavior', async () => {
      expect(parseHistoryQuery({})).toBeNull();
      expect(parseHistoryQuery({ limit: '50', q: 'SP01' })).toBeNull();

      const legacyRows = [{ id: 1, item_code: 'SP01' }];
      const inventoryService = {
        getHistory: jest.fn(async (q?: any) => (q ? { items: [], total: 0 } : legacyRows)),
      };
      const controller = new InventoryController(inventoryService as any);

      await expect(controller.getHistory()).resolves.toBe(legacyRows);
      expect(inventoryService.getHistory).toHaveBeenLastCalledWith();
    });

    it('parses valid page, limit, q, type, warehouse, from, to and forwards to service', async () => {
      const parsed = parseHistoryQuery({
        page: '2',
        limit: '50',
        q: 'SP_01',
        type: 'IMPORT',
        warehouse: ' KHO_TP ',
        from: '2026-12-01',
        to: '2026-12-31',
      });
      expect(parsed).toEqual({
        page: 2,
        limit: 50,
        q: 'SP_01',
        type: 'IMPORT',
        warehouse: 'KHO_TP',
        from: '2026-12-01',
        to: '2026-12-31',
      });

      const pagedResult = { items: [{ id: 10 }], total: 1 };
      const inventoryService = { getHistory: jest.fn(async () => pagedResult) };
      const controller = new InventoryController(inventoryService as any);

      await expect(
        controller.getHistory('1', undefined, undefined, 'OPENING', 'KHO_NPL', '2026-12-31', '2026-12-31'),
      ).resolves.toBe(pagedResult);
      expect(inventoryService.getHistory).toHaveBeenCalledWith({
        page: 1,
        limit: 20,
        q: '',
        type: 'OPENING',
        warehouse: 'KHO_NPL',
        from: '2026-12-31',
        to: '2026-12-31',
      });
    });

    it.each([
      { page: '' },
      { page: '0' },
      { page: '-1' },
      { page: '1.5' },
      { page: 'abc' },
      { page: '1', limit: '0' },
      { page: '1', limit: '101' },
      { page: '1', limit: 'abc' },
      { page: '1', q: 'a'.repeat(201) },
      { page: '1', type: '' },
      { page: '1', type: 'TRANSFER' },
      { page: '1', type: 'import' },
      { page: '1', warehouse: '' },
      { page: '1', warehouse: '   ' },
      { page: '1', warehouse: 'W'.repeat(65) },
      { page: '1', from: '' },
      { page: '1', from: '2026/12/01' },
      { page: '1', from: '2026-02-29' },
      { page: '1', from: '2026-12-01T00:00:00Z' },
      { page: '1', to: '2026-13-01' },
      { page: '1', from: '2026-12-10', to: '2026-12-01' },
    ])('rejects invalid query %p with 400 BadRequestException', (raw) => {
      expect(() => parseHistoryQuery(raw as any)).toThrow(BadRequestException);
    });
  });

  describe('InventoryService.getHistory', () => {
    it('keeps legacy unpaged query (order created_at DESC, take 100)', async () => {
      const legacy = [{ id: 1, unit_cost: 5000 }];
      const historyRepo = { find: jest.fn(async () => legacy) };
      const service = Object.assign(Object.create(InventoryService.prototype), { historyRepo });

      await expect(service.getHistory()).resolves.toBe(legacy);
      expect(historyRepo.find).toHaveBeenCalledWith(expect.objectContaining({ order: { created_at: 'DESC' }, take: 100 }));
      const { select } = (historyRepo.find.mock.calls as unknown as [{ select: string[] }][])[0][0];
      expect(select).toContain('balance_after');
      expect(select.filter((column: string) => /cost|snapshot/.test(column))).toEqual([]);
    });

    it('paginates, sorts created_at DESC id DESC, selects only display columns (no cost/snapshot), and applies filters with VN day bounds', async () => {
      const rows = [{ id: 25, item_code: 'SP01', type: 'EXPORT' }];
      const { qb, calls } = makeHistoryQueryBuilder(42, rows);
      const historyRepo = { createQueryBuilder: jest.fn(() => qb) };
      const service = Object.assign(Object.create(InventoryService.prototype), { historyRepo });

      const result = await service.getHistory({
        page: 2,
        limit: 20,
        q: '100%_A\\B',
        type: 'EXPORT',
        warehouse: 'KHO_TP',
        from: '2026-12-01',
        to: '2026-12-31',
      });

      expect(result).toEqual({ items: rows, total: 42 });
      expect(calls.orderBys).toEqual([
        { col: 'h.created_at', dir: 'DESC' },
        { col: 'h.id', dir: 'DESC' },
      ]);
      expect(calls.offset).toBe(20);
      expect(calls.limit).toBe(20);

      // Only screen columns selected; no cost or snapshot columns
      expect(calls.selectCols).toEqual([
        'h.id',
        'h.type',
        'h.item_code',
        'h.warehouse',
        'h.quantity',
        'h.balance_after',
        'h.reference_code',
        'h.note',
        'h.updated_by',
        'h.created_at',
      ]);
      const joinedCols = calls.selectCols.join(',');
      expect(joinedCols).not.toMatch(/cost|snapshot|formula_version_id|client_request/i);

      // Search escapes %, _, \ and filters item_code / reference_code case-insensitively
      const qWhere = calls.wheres.find(w => w.params?.hq);
      expect(qWhere?.sql).toContain('LOWER(h.item_code)');
      expect(qWhere?.sql).toContain('LOWER(h.reference_code)');
      expect(qWhere?.sql).toContain("ESCAPE '\\'");
      expect(qWhere?.params.hq).toBe('%100\\%\\_A\\\\B%');

      // Type and warehouse filters
      expect(calls.wheres).toContainEqual({ sql: 'h.type = :type', params: { type: 'EXPORT' } });
      expect(calls.wheres).toContainEqual({ sql: 'h.warehouse = :warehouse', params: { warehouse: 'KHO_TP' } });

      // VN timezone boundaries: 2026-12-01 00:00+07:00 .. < 2027-01-01 00:00+07:00
      const fromWhere = calls.wheres.find(w => w.params?.fromDate);
      const toWhere = calls.wheres.find(w => w.params?.toDate);
      expect(fromWhere?.sql).toBe('h.created_at >= :fromDate');
      expect((fromWhere?.params.fromDate as Date).toISOString()).toBe('2026-11-30T17:00:00.000Z');
      expect(toWhere?.sql).toBe('h.created_at < :toDate');
      expect((toWhere?.params.toDate as Date).toISOString()).toBe('2026-12-31T17:00:00.000Z');
    });

    it('returns empty items without getMany when total is 0 or page is beyond end', async () => {
      const zero = makeHistoryQueryBuilder(0, []);
      const serviceZero = Object.assign(Object.create(InventoryService.prototype), {
        historyRepo: { createQueryBuilder: jest.fn(() => zero.qb) },
      });
      await expect(serviceZero.getHistory({ page: 1, limit: 20 })).resolves.toEqual({ items: [], total: 0 });
      expect(zero.qb.getMany).not.toHaveBeenCalled();

      const beyond = makeHistoryQueryBuilder(15, []);
      const serviceBeyond = Object.assign(Object.create(InventoryService.prototype), {
        historyRepo: { createQueryBuilder: jest.fn(() => beyond.qb) },
      });
      await expect(serviceBeyond.getHistory({ page: 2, limit: 20 })).resolves.toEqual({ items: [], total: 15 });
      expect(beyond.qb.getMany).not.toHaveBeenCalled();
    });
  });
});
