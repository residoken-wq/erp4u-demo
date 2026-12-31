import { BadRequestException } from '@nestjs/common';
import { In } from 'typeorm';
import { GoodsReceiptStatus } from './entities/goods-receipt.entity';
import { InventoryController, parsePendingPageQuery } from './inventory.controller';
import { InventoryService } from './inventory.service';

function makeMockQueryBuilder(count: number, idRows: { id: number }[]) {
  const calls = {
    wheres: [] as { sql: string; params?: any }[],
    leftJoins: [] as { prop: string; alias: string }[],
    orderBys: [] as { col: string; dir: string }[],
    offset: undefined as number | undefined,
    limit: undefined as number | undefined,
    selects: [] as { col: string; alias?: string }[],
  };
  const qb: any = {
    where: jest.fn((sql: string, params?: any) => { calls.wheres.push({ sql, params }); return qb; }),
    andWhere: jest.fn((sql: string, params?: any) => { calls.wheres.push({ sql, params }); return qb; }),
    leftJoin: jest.fn((prop: string, alias: string) => { calls.leftJoins.push({ prop, alias }); return qb; }),
    innerJoin: jest.fn(() => qb),
    select: jest.fn((col: string, alias?: string) => { calls.selects.push({ col, alias }); return qb; }),
    from: jest.fn(() => qb),
    orderBy: jest.fn((col: string, dir: string) => { calls.orderBys.push({ col, dir }); return qb; }),
    addOrderBy: jest.fn((col: string, dir: string) => { calls.orderBys.push({ col, dir }); return qb; }),
    offset: jest.fn((v: number) => { calls.offset = v; return qb; }),
    limit: jest.fn((v: number) => { calls.limit = v; return qb; }),
    clone: jest.fn(() => qb),
    getCount: jest.fn(async () => count),
    getRawMany: jest.fn(async () => idRows),
    getQuery: jest.fn(() => '(SELECT 1)'),
    subQuery: jest.fn(() => {
      const sub: any = {
        select: jest.fn(() => sub),
        from: jest.fn(() => sub),
        leftJoin: jest.fn(() => sub),
        innerJoin: jest.fn(() => sub),
        where: jest.fn(() => sub),
        andWhere: jest.fn((sql: string) => { calls.wheres.push({ sql }); return sub; }),
        getQuery: jest.fn(() => '(SELECT 1)'),
      };
      return sub;
    }),
  };
  return { qb, calls };
}

describe('Inventory pending receipts & deliveries paging', () => {
  describe('parsePendingPageQuery & controller validation', () => {
    it('returns null when page is omitted', () => {
      expect(parsePendingPageQuery({})).toBeNull();
      expect(parsePendingPageQuery({ limit: '50', q: 'abc' })).toBeNull();
    });

    it('defaults limit to 20 and accepts valid page/limit/q', () => {
      expect(parsePendingPageQuery({ page: '2' })).toEqual({ page: 2, limit: 20, q: '' });
      expect(parsePendingPageQuery({ page: '3', limit: '100', q: 'PNK' })).toEqual({ page: 3, limit: 100, q: 'PNK' });
    });

    it.each(['', ' ', '0', '-1', '1.5', 'abc', '1e2'])('rejects invalid page %p with 400', (page) => {
      expect(() => parsePendingPageQuery({ page })).toThrow(BadRequestException);
    });

    it.each(['', ' ', '0', '-1', '101', '1.5', 'abc'])('rejects invalid limit %p with 400', (limit) => {
      expect(() => parsePendingPageQuery({ page: '1', limit })).toThrow(BadRequestException);
    });

    it('rejects overly long or non-string q with 400', () => {
      expect(() => parsePendingPageQuery({ page: '1', q: 'a'.repeat(201) })).toThrow(BadRequestException);
      expect(() => parsePendingPageQuery({ page: '1', q: 123 as any })).toThrow(BadRequestException);
    });

    it('controller keeps count_only=1 and unpaged array behavior, and forwards paging when page is present', async () => {
      const inventoryService = {
        countPendingReceipts: jest.fn(async () => ({ count: 5 })),
        getPendingReceipts: jest.fn(async (p?: any) => (p ? { items: [{ id: 1 }], total: 5 } : [{ id: 1 }])),
        countPendingDeliveries: jest.fn(async () => ({ count: 3 })),
        getPendingDeliveries: jest.fn(async (p?: any) => (p ? { items: [{ id: 2 }], total: 3 } : [{ id: 2 }])),
      };
      const controller = new InventoryController(inventoryService as any);

      await expect(controller.getPendingGoodsReceipts('1', '2', '10', 'x')).resolves.toEqual({ count: 5 });
      expect(inventoryService.countPendingReceipts).toHaveBeenCalledTimes(1);
      expect(inventoryService.getPendingReceipts).not.toHaveBeenCalled();

      await expect(controller.getPendingGoodsReceipts()).resolves.toEqual([{ id: 1 }]);
      expect(inventoryService.getPendingReceipts).toHaveBeenLastCalledWith();

      await expect(controller.getPendingGoodsReceipts(undefined, '2', '15', 'PNK')).resolves.toEqual({
        items: [{ id: 1 }],
        total: 5,
      });
      expect(inventoryService.getPendingReceipts).toHaveBeenLastCalledWith({ page: 2, limit: 15, q: 'PNK' });

      await expect(controller.getPendingDeliveries('1', '1', '10')).resolves.toEqual({ count: 3 });
      await expect(controller.getPendingDeliveries()).resolves.toEqual([{ id: 2 }]);
      await expect(controller.getPendingDeliveries(undefined, '1', undefined, 'DO')).resolves.toEqual({
        items: [{ id: 2 }],
        total: 3,
      });
      expect(inventoryService.getPendingDeliveries).toHaveBeenLastCalledWith({ page: 1, limit: 20, q: 'DO' });

      await expect(controller.getPendingGoodsReceipts(undefined, '0')).rejects.toMatchObject({ status: 400 });
      await expect(controller.getPendingDeliveries(undefined, '1', '101')).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('InventoryService paged queries', () => {
    it('getPendingReceipts paginates IDs first with secondary id DESC sort, skips items join in step 1, and avoids encrypted columns', async () => {
      const { qb, calls } = makeMockQueryBuilder(25, [{ id: 12 }, { id: 11 }]);
      const rows = [{ id: 12, code: 'PNK-12' }, { id: 11, code: 'PNK-11' }];
      const receiptRepo = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn(async () => rows),
        countBy: jest.fn(async () => 25),
      };
      const service = Object.assign(Object.create(InventoryService.prototype), { receiptRepo });

      const result = await service.getPendingReceipts({ page: 2, limit: 10, q: '100%_A\\B' });
      expect(result).toEqual({ items: rows, total: 25 });

      // Step 1 uses shared pending status and paginates on receipt.id without joining receipt.items
      expect(calls.wheres[0]).toEqual({
        sql: 'receipt.status = :pendingStatus',
        params: { pendingStatus: GoodsReceiptStatus.DRAFT },
      });
      expect(calls.leftJoins.some(j => j.prop === 'receipt.items')).toBe(false);
      expect(calls.selects[0]).toEqual({ col: 'receipt.id', alias: 'id' });
      expect(calls.orderBys).toEqual([
        { col: 'receipt.created_at', dir: 'DESC' },
        { col: 'receipt.id', dir: 'DESC' },
      ]);
      expect(calls.offset).toBe(10);
      expect(calls.limit).toBe(10);

      // LIKE escaping & no encrypted columns (email/phone/tax_code/legal_name)
      const allWhereSql = calls.wheres.map(w => w.sql).join(' ');
      expect(allWhereSql).not.toMatch(/email|phone|tax_code|legal_name/i);
      const searchWhere = calls.wheres.find(w => w.params?.pq);
      expect(searchWhere?.params.pq).toBe('%100\\%\\_A\\\\B%');

      // Step 2 loads full relations for exact IDs with same order & shared pending status
      expect(receiptRepo.find).toHaveBeenCalledWith({
        where: { status: GoodsReceiptStatus.DRAFT, id: In([12, 11]) },
        relations: expect.arrayContaining(['items', 'purchase_order', 'purchase_order.supplier']),
        order: { created_at: 'DESC', id: 'DESC' },
      });

      // Shared status with countPendingReceipts
      await service.countPendingReceipts();
      expect(receiptRepo.countBy).toHaveBeenCalledWith({ status: GoodsReceiptStatus.DRAFT });
    });

    it('getPendingReceipts returns empty items without step 2 find when no IDs match', async () => {
      const { qb } = makeMockQueryBuilder(0, []);
      const receiptRepo = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn(),
      };
      const service = Object.assign(Object.create(InventoryService.prototype), { receiptRepo });

      await expect(service.getPendingReceipts({ page: 1, limit: 20, q: 'none' })).resolves.toEqual({ items: [], total: 0 });
      expect(receiptRepo.find).not.toHaveBeenCalled();
    });

    it('getPendingDeliveries paginates IDs first with secondary id DESC sort and avoids encrypted columns', async () => {
      const { qb, calls } = makeMockQueryBuilder(14, [{ id: 8 }, { id: 5 }]);
      const rows = [{ id: 8, code: 'DO-08' }, { id: 5, code: 'DO-05' }];
      const deliveryRepo = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn(async () => rows),
        countBy: jest.fn(async () => 14),
      };
      const service = Object.assign(Object.create(InventoryService.prototype), { deliveryRepo });

      const result = await service.getPendingDeliveries({ page: 2, limit: 5, q: 'Khách Demo' });
      expect(result).toEqual({ items: rows, total: 14 });

      expect(calls.wheres[0]).toEqual({
        sql: 'delivery.status = :pendingStatus',
        params: { pendingStatus: 'PENDING_EXPORT' },
      });
      expect(calls.leftJoins.some(j => j.prop === 'delivery.items')).toBe(false);
      expect(calls.orderBys).toEqual([
        { col: 'delivery.created_at', dir: 'DESC' },
        { col: 'delivery.id', dir: 'DESC' },
      ]);
      expect(calls.offset).toBe(5);
      expect(calls.limit).toBe(5);

      const allWhereSql = calls.wheres.map(w => w.sql).join(' ');
      expect(allWhereSql).not.toMatch(/email|phone|tax_code|legal_name/i);
      expect(allWhereSql).toContain('LOWER(delivery.code)');
      expect(allWhereSql).toContain('LOWER(so.order_code)');
      expect(allWhereSql).toContain('LOWER(so.customer_name)');
      expect(allWhereSql).toContain('LOWER(customer.name)');

      expect(deliveryRepo.find).toHaveBeenCalledWith({
        where: { status: 'PENDING_EXPORT', id: In([8, 5]) },
        relations: ['sales_order', 'sales_order.customer', 'items'],
        order: { created_at: 'DESC', id: 'DESC' },
      });

      await service.countPendingDeliveries();
      expect(deliveryRepo.countBy).toHaveBeenCalledWith({ status: 'PENDING_EXPORT' });
    });

    it('getPendingDeliveries returns empty items without step 2 find when no IDs match', async () => {
      const { qb } = makeMockQueryBuilder(0, []);
      const deliveryRepo = {
        createQueryBuilder: jest.fn(() => qb),
        find: jest.fn(),
      };
      const service = Object.assign(Object.create(InventoryService.prototype), { deliveryRepo });

      await expect(service.getPendingDeliveries({ page: 3, limit: 20 })).resolves.toEqual({ items: [], total: 0 });
      expect(deliveryRepo.find).not.toHaveBeenCalled();
    });
  });
});
