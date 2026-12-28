import { SalesReturnService } from '../sales-return.service';

type Row = { id: number; status: string; created_at: Date; items?: any[] };

// In-memory fake of the query builder subset used by listQuery/listAllLimited.
function makeQb(rows: Row[], log: { scopeSql: string[] }) {
  const state: any = { conds: [] as Array<(r: Row) => boolean>, take: undefined, ids: undefined };
  const qb: any = {
    andWhere: jest.fn((sql: string, params?: any) => {
      if (sql.includes('filterStatuses')) state.conds.push((r: Row) => params.filterStatuses.includes(r.status));
      else if (sql.includes('NOT IN')) state.conds.push((r: Row) => !params.openStatuses.includes(r.status));
      else if (sql.includes('IN (:...openStatuses)')) state.conds.push((r: Row) => params.openStatuses.includes(r.status));
      else if (sql.includes('owner')) { log.scopeSql.push(sql); state.conds.push((r: Row) => (r as any).owner === params.uid); }
      return qb;
    }),
    where: jest.fn((_sql: string, params: any) => { state.ids = params.ids; return qb; }),
    innerJoin: jest.fn(() => qb),
    leftJoinAndSelect: jest.fn(() => qb),
    select: jest.fn(() => qb),
    orderBy: jest.fn(() => qb),
    addOrderBy: jest.fn(() => qb),
    take: jest.fn((n: number) => { state.take = n; return qb; }),
    getCount: jest.fn(async () => rows.filter((r) => state.conds.every((c: any) => c(r))).length),
    getMany: jest.fn(async () => {
      let out = rows.filter((r) => state.conds.every((c: any) => c(r)));
      if (state.ids) out = out.filter((r) => state.ids.includes(r.id));
      out = [...out].sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id - a.id);
      if (state.take !== undefined) out = out.slice(0, state.take);
      return out.map((r) => ({ ...r }));
    }),
  };
  return qb;
}

function make(rows: Row[], scope: any = null) {
  const log = { scopeSql: [] as string[] };
  const svc: any = Object.create(SalesReturnService.prototype);
  svc.returnRepo = { createQueryBuilder: jest.fn(() => makeQb(rows, log)) };
  svc.ownerScope = { predicate: jest.fn(async () => scope) };
  svc.settlementRepo = {
    find: jest.fn(async ({ where }: any) => {
      const ids: number[] = where.sales_return_id._value;
      return ids.map((id) => ({ id, sales_return_id: id, status: 'SETTLED', amount: id * 1000, receivable_offset_amount: 10 }));
    }),
  };
  svc.vatLinkRepo = {
    find: jest.fn(async ({ where }: any) =>
      (where.sales_return_id._value as number[]).map((id) => ({ id, sales_return_id: id, handling_status: 'NEEDS_ACTION' }))),
  };
  return { svc, log };
}

const mk = (n: number, status: string, base = 0): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    id: base + i + 1, status, created_at: new Date(2026, 0, 1, 0, 0, base + i),
  }));

describe('SalesReturnService.listAllLimited', () => {
  it('returns same money/settlement/VAT data as listAll for a returned row', async () => {
    const rows = [...mk(3, 'RECEIVED'), ...mk(2, 'APPROVED', 10)];
    const { svc } = make(rows);
    const full = await svc.listAll();
    const lim = await svc.listAllLimited();
    expect(lim.truncated).toBe(false);
    expect(lim.total).toBe(5);
    for (const r of lim.items as any[]) {
      const same = (full as any[]).find((f) => f.id === r.id);
      expect(r.settled_amount).toBe(same.settled_amount);
      expect(r.receivable_offset_amount).toBe(same.receivable_offset_amount);
      expect(r.settlement_status).toBe(same.settlement_status);
      expect(r.has_pending_vat).toBe(same.has_pending_vat);
      expect(r.settlements).toEqual(same.settlements);
      expect(r.vat_links).toEqual(same.vat_links);
    }
  });

  it('keeps all open returns even when they exceed 500, and loads details only for the returned ids', async () => {
    const rows = [...mk(520, 'APPROVED'), ...mk(50, 'COMPLETED', 1000)];
    const { svc } = make(rows);
    const lim = await svc.listAllLimited();
    expect(lim.items).toHaveLength(520);
    expect((lim.items as any[]).every((r) => r.status === 'APPROVED')).toBe(true);
    expect(lim.total).toBe(570);
    expect(lim.truncated).toBe(true);
    expect(svc.settlementRepo.find).toHaveBeenCalledTimes(1);
  });

  it('fills the rest with the newest finished returns up to 500', async () => {
    const rows = [...mk(10, 'DRAFT'), ...mk(600, 'COMPLETED', 1000)];
    const { svc } = make(rows);
    const lim = await svc.listAllLimited();
    expect(lim.items).toHaveLength(500);
    expect(lim.limit).toBe(500);
    expect(lim.total).toBe(610);
    const done = (lim.items as any[]).filter((r) => r.status === 'COMPLETED');
    expect(done).toHaveLength(490);
    expect(Math.min(...done.map((r) => r.id))).toBe(1000 + 600 - 490 + 1);
  });

  it('applies owner scope to the count as well as the list', async () => {
    const rows: any[] = [
      ...mk(3, 'COMPLETED').map((r) => ({ ...r, owner: 7 })),
      ...mk(4, 'COMPLETED', 10).map((r) => ({ ...r, owner: 8 })),
    ];
    const { svc, log } = make(rows, { sql: 'owner.user_id = :uid', parameters: { uid: 7 } });
    const lim = await svc.listAllLimited({}, { id: 7 } as any);
    expect(lim.total).toBe(3);
    expect(lim.items).toHaveLength(3);
    expect(log.scopeSql.length).toBe(3);
  });

  it('listAll without params is unchanged (array, no cap)', async () => {
    const { svc } = make(mk(600, 'COMPLETED'));
    const all = await svc.listAll();
    expect(Array.isArray(all)).toBe(true);
    expect(all).toHaveLength(600);
  });

  it('statuses filters count and ids; DRAFT/CANCELLED do not take slots', async () => {
    const rows = [...mk(5, 'DRAFT', 100), ...mk(4, 'CANCELLED', 200), ...mk(3, 'APPROVED', 10), ...mk(2, 'RECEIVED', 20)];
    const { svc } = make(rows);
    const lim = await svc.listAllLimited({ statuses: ['APPROVED', 'RECEIVED', 'COMPLETED'] });
    expect(lim.total).toBe(5);
    expect(lim.items.map((r: any) => r.status).sort()).toEqual(['APPROVED', 'APPROVED', 'APPROVED', 'RECEIVED', 'RECEIVED']);
    expect(lim.truncated).toBe(false);
    const cnt = await svc.countAll({ statuses: ['RECEIVED'] });
    expect(cnt.count).toBe(2);
  });

  it('without statuses behaves as before (DRAFT included)', async () => {
    const rows = [...mk(2, 'DRAFT', 100), ...mk(1, 'APPROVED', 10)];
    const { svc } = make(rows);
    const lim = await svc.listAllLimited();
    expect(lim.total).toBe(3);
    expect(lim.items.length).toBe(3);
  });
});

describe('InventoryController.listSalesReturns statuses validation', () => {
  it('rejects unknown status with BadRequest and passes valid list', async () => {
    const { InventoryController } = require('../../inventory/inventory.controller');
    const ctrl: any = Object.create(InventoryController.prototype);
    const listAllLimited = jest.fn(async () => ({ items: [], total: 0, limit: 500, truncated: false }));
    ctrl.salesReturnService = { listAllLimited };
    await expect(ctrl.listSalesReturns(undefined, undefined, {}, undefined, '1', 'APPROVED,FOO')).rejects.toThrow('statuses');
    await ctrl.listSalesReturns(undefined, 'abc', { user: { id: 1 } }, undefined, '1', 'APPROVED,RECEIVED');
    expect(listAllLimited).toHaveBeenCalledWith({ status: undefined, search: 'abc', statuses: ['APPROVED', 'RECEIVED'] }, { id: 1 });
  });
});
