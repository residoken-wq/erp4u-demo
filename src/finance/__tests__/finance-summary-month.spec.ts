import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FinanceController } from '../finance.controller';
import { FinanceService } from '../finance.service';

function makeQb(rows: any[] | ((qb: any) => any[])) {
  const qb = new DataSource({ type: 'postgres' }).createQueryBuilder().from('transactions', 't');
  jest.spyOn(qb, 'getRawMany').mockImplementation(async () => (typeof rows === 'function' ? rows(qb) : rows));
  return qb;
}

function makeService(qbs: any[], cashAccounts: any[] = [{ id: 1, is_active: true, initial_balance: 1000 }], scopeActor?: number) {
  const transRepo: any = { createQueryBuilder: jest.fn(() => qbs.shift()), find: jest.fn() };
  return {
    transRepo,
    service: Object.assign(new FinanceService(
      transRepo, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      { findAll: jest.fn().mockResolvedValue(cashAccounts) } as any,
    ), scopeActor ? {
      ownerScope: { predicate: async () => ({ parameters: { salesOwnerScopeActorId: scopeActor } }) },
      orderRepo: { find: async () => [{ order_code: 'SO-A', assigned_to_id: scopeActor }] },
    } : {}) as FinanceService,
  };
}

describe('GET /finance/summary theo tháng', () => {
  it('có month: income/expense lọc theo tháng, balance tính mọi thời gian', async () => {
    const monthQb = makeQb([{ type: 'INCOME', total: '300' }, { type: 'EXPENSE', total: '100' }]);
    const allQb = makeQb([{ type: 'INCOME', total: '900' }, { type: 'EXPENSE', total: '400' }]);
    const { service } = makeService([monthQb, allQb]);

    expect(await service.getSummary(null, '2026-11')).toEqual({ income: 300, expense: 100, balance: 1000 + 900 - 400 });
    expect(monthQb.getQuery()).toContain('t.date BETWEEN :monthStart AND :monthEnd');
    expect(monthQb.getParameters()).toMatchObject({ monthStart: '2026-11-01', monthEnd: '2026-11-30', status: 'COMPLETED' });
    expect(allQb.getQuery()).not.toContain('monthStart');
  });

  it('balance không đổi khi đổi tháng', async () => {
    const all = [{ type: 'INCOME', total: '900' }, { type: 'EXPENSE', total: '400' }];
    const a = await makeService([makeQb([{ type: 'INCOME', total: '1' }]), makeQb(all)]).service.getSummary(null, '2026-10');
    const b = await makeService([makeQb([{ type: 'EXPENSE', total: '7' }]), makeQb(all)]).service.getSummary(null, '2026-12');
    expect(a.balance).toBe(1500);
    expect(b.balance).toBe(1500);
    expect(a).toMatchObject({ income: 1, expense: 0 });
    expect(b).toMatchObject({ income: 0, expense: 7 });
  });

  it('không có month: giữ nguyên hành vi, một truy vấn, không lọc ngày', async () => {
    const qb = makeQb([{ type: 'INCOME', total: '300' }, { type: 'EXPENSE', total: '100' }]);
    const { service, transRepo } = makeService([qb]);
    expect(await service.getSummary()).toEqual({ income: 300, expense: 100, balance: 1200 });
    expect(transRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
    expect(qb.getQuery()).not.toContain('t.date BETWEEN');
  });

  it('phạm vi chủ sở hữu: lọc tháng ở cả truy vấn con p lẫn t, balance null', async () => {
    const qb = makeQb([{ type: 'INCOME', reference_type: 'SALES', reference_code: 'SO-A', total: '50', count: '1', last_id: 3 }]);
    const { service } = makeService([qb], undefined, 9);
    expect(await service.getSummary({} as any, '2026-11')).toEqual({ income: 50, expense: 0, balance: null });
    const sql = qb.getQuery();
    expect(sql).toContain('t.date BETWEEN :monthStart AND :monthEnd');
    expect(sql).toContain('p.date BETWEEN :monthStart AND :monthEnd');
    expect(qb.getParameters()).toMatchObject({ monthStart: '2026-11-01', monthEnd: '2026-11-30' });
  });

  it('controller: tháng sai định dạng bị từ chối bằng tiếng Việt, tháng hợp lệ được chuyển xuống service', async () => {
    const getSummary = jest.fn().mockResolvedValue({ income: 0, expense: 0, balance: 0 });
    const controller = new FinanceController({ getSummary } as any);
    for (const bad of ['2026-13', '2026-1', 'abc', '', '2026-11-01']) {
      expect(() => controller.getSummary({ user: null }, bad)).toThrow(BadRequestException);
    }
    expect(() => controller.getSummary({ user: null }, 'abc')).toThrow('Tháng phải có định dạng YYYY-MM');
    await controller.getSummary({ user: null }, '2026-11');
    expect(getSummary).toHaveBeenCalledWith(null, '2026-11');
    await controller.getSummary({ user: null });
    expect(getSummary).toHaveBeenLastCalledWith(null, undefined);
  });
});
