import { BadRequestException } from '@nestjs/common';
import {
  AccountingPeriodService,
  getNextMonthFirstDate,
  normalizeDateOnly,
  parsePeriodKey,
} from '../accounting-periods.service';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';

describe('AccountingPeriodService — Date Helpers, listPeriods, AutoAdjust & Audit (TEST-COV4)', () => {
  describe('pure period & date helpers', () => {
    it.each(['', '2026-1', '2026/12', '1999-12', '2101-01', '2026-00', '2026-13'])(
      'parsePeriodKey rejects invalid key %s',
      (badKey) => {
        expect(() => parsePeriodKey(badKey)).toThrow(BadRequestException);
      },
    );

    it('computes leap-year February end date and December year rollover', () => {
      expect(parsePeriodKey('2024-02')).toEqual({
        periodKey: '2024-02',
        year: 2024,
        month: 2,
        dateFrom: '2024-02-01',
        dateTo: '2024-02-29',
      });
      expect(getNextMonthFirstDate('2026-12')).toBe('2027-01-01');
      expect(getNextMonthFirstDate('2026-01')).toBe('2026-02-01');
    });

    it('normalizeDateOnly rejects impossible calendar dates and invalid Date objects', () => {
      expect(() => normalizeDateOnly('2026-02-29')).toThrow(BadRequestException);
      expect(() => normalizeDateOnly('not-a-date')).toThrow(BadRequestException);
      expect(() => normalizeDateOnly(new Date('invalid'))).toThrow(BadRequestException);
      expect(() => normalizeDateOnly(12345 as any)).toThrow(BadRequestException);
      expect(normalizeDateOnly('2024-02-29')).toBe('2024-02-29');
      expect(normalizeDateOnly(new Date('2026-05-15T10:30:00Z'))).toBe('2026-05-15');
      expect(normalizeDateOnly('')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  function createHarness(overrides?: {
    periods?: Partial<AccountingPeriod>[];
    reconRows?: Array<{ period_id: number; total_rows: string | number; diff_rows: string | number }>;
    auditLogs?: Partial<ActivityLog>[];
    omitActivityLogRepo?: boolean;
  }) {
    const periods = (overrides?.periods ?? []).map((p, i) => ({
      id: p.id ?? i + 1,
      status: 'OPEN',
      ...p,
    }));

    const periodRepo: any = {
      find: jest.fn(async ({ where }: any = {}) => {
        if (where?.status) return periods.filter((p) => p.status === where.status);
        if (where?.year) return periods.filter((p) => p.year === where.year);
        return periods;
      }),
      findOne: jest.fn(async ({ where }: any) => {
        return periods.find((p) => p.period_key === where?.period_key) ?? null;
      }),
    };

    const qb: any = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(async () => overrides?.reconRows ?? []),
    };
    const reconRepo: any = {
      createQueryBuilder: jest.fn(() => qb),
    };

    const activityLogRepo: any = {
      find: jest.fn(async ({ where, take }: any) => {
        const list = (overrides?.auditLogs ?? []).filter((r) =>
          where?.entity_id ? r.entity_id === where.entity_id : true,
        );
        return list.slice(0, take);
      }),
    };

    const service: AccountingPeriodService = Object.assign(
      Object.create(AccountingPeriodService.prototype),
      {
        periodRepo,
        reconRepo,
        transRepo: {},
        activityLogRepo: overrides?.omitActivityLogRepo ? undefined : activityLogRepo,
      },
    );

    return { service, periodRepo, reconRepo, activityLogRepo, qb };
  }

  describe('listPeriods', () => {
    it('returns all 12 months for requested year merged with DB periods and reconciliation counts', async () => {
      const { service } = createHarness({
        periods: [
          {
            id: 7,
            period_key: '2026-10',
            year: 2026,
            month: 10,
            status: 'LOCKED',
            locked_by: 'ketoan.demo',
          },
          {
            id: 8,
            period_key: '2025-12',
            year: 2025,
            month: 12,
            status: 'LOCKED',
          },
        ],
        reconRows: [{ period_id: 7, total_rows: '3', diff_rows: '1' }],
      });

      const list = await service.listPeriods(2026);
      expect(list).toHaveLength(12);
      expect(list[0].period_key).toBe('2026-12');
      expect(list[11].period_key).toBe('2026-01');

      const oct = list.find((p) => p.period_key === '2026-10')!;
      expect(oct).toMatchObject({
        id: 7,
        status: 'LOCKED',
        locked_by: 'ketoan.demo',
        reconciled_accounts_count: 3,
        diff_accounts_count: 1,
      });

      const jan = list.find((p) => p.period_key === '2026-01')!;
      expect(jan).toMatchObject({
        id: null,
        status: 'OPEN',
        reconciled_accounts_count: 0,
        diff_accounts_count: 0,
      });
    });
  });

  describe('listPeriods year pushdown', () => {
    const periods = [
      { id: 7, period_key: '2026-10', year: 2026, month: 10, status: 'LOCKED' as const },
      { id: 8, period_key: '2025-12', year: 2025, month: 12, status: 'LOCKED' as const },
    ];

    it('filters periods and reconciliation by year in the query, same result as filtering afterwards', async () => {
      const reconRows = [{ period_id: 7, total_rows: '3', diff_rows: '1' }];
      const filtered = createHarness({ periods, reconRows });
      const withYear = await filtered.service.listPeriods(2026);
      expect(filtered.periodRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: { year: 2026 } }));
      expect(filtered.qb.innerJoin).toHaveBeenCalledWith('r.period', 'p', 'p.year = :targetYear', { targetYear: 2026 });

      // Old behaviour: read everything, filter keys by year afterwards
      expect(withYear.map((p) => p.period_key)).not.toContain('2025-12');
      expect(withYear).toHaveLength(12);
      expect(withYear.find((p) => p.period_key === '2026-10')).toMatchObject({
        id: 7, status: 'LOCKED', reconciled_accounts_count: 3, diff_accounts_count: 1,
      });
    });

    it('without year keeps reading all periods without join', async () => {
      const h = createHarness({ periods });
      const all = await h.service.listPeriods();
      expect(h.periodRepo.find).toHaveBeenCalledWith({ order: { period_key: 'DESC' } });
      expect(h.qb.innerJoin).not.toHaveBeenCalled();
      expect(all.map((p) => p.period_key)).toContain('2025-12');
    });
  });

  describe('resolveOpenAccountingDate', () => {
    it('returns original date when allowAutoAdjust is false and period is OPEN', async () => {
      const { service } = createHarness({ periods: [] });
      const res = await service.resolveOpenAccountingDate('2026-11-15', undefined, {
        allowAutoAdjust: false,
      });
      expect(res).toEqual({
        date: '2026-11-15',
        adjustedFromDate: null,
        adjustedFromPeriod: null,
      });
    });

    it('advances across locked months (including year rollover) to the next open month without later locked periods', async () => {
      const { service } = createHarness({
        periods: [
          { id: 1, period_key: '2026-11', year: 2026, month: 11, status: 'LOCKED' },
          { id: 2, period_key: '2026-12', year: 2026, month: 12, status: 'LOCKED' },
        ],
      });

      const res = await service.resolveOpenAccountingDate('2026-11-20', undefined, {
        allowAutoAdjust: true,
      });
      expect(res).toEqual({
        date: '2027-01-01',
        adjustedFromDate: '2026-11-20',
        adjustedFromPeriod: '2026-11',
      });
    });

    it('throws when no open period exists within 24 consecutive months', async () => {
      const lockedTwoYears: Partial<AccountingPeriod>[] = [];
      for (let i = 0; i < 25; i += 1) {
        const y = 2026 + Math.floor(i / 12);
        const m = (i % 12) + 1;
        lockedTwoYears.push({
          id: i + 1,
          period_key: `${y}-${String(m).padStart(2, '0')}`,
          year: y,
          month: m,
          status: 'LOCKED',
        });
      }
      const { service } = createHarness({ periods: lockedTwoYears });

      await expect(
        service.resolveOpenAccountingDate('2026-01-10', undefined, { allowAutoAdjust: true }),
      ).rejects.toThrow('Không tìm thấy kỳ kế toán đang mở trong 24 tháng tiếp theo');
    });
  });

  describe('getAuditLogs', () => {
    it('returns [] when activityLogRepo is absent and filters period actions + caps limit', async () => {
      const withoutRepo = createHarness({ omitActivityLogRepo: true });
      expect(await withoutRepo.service.getAuditLogs('2026-11')).toEqual([]);

      const withLogs = createHarness({
        auditLogs: [
          { id: 1, entity_id: '2026-11', action: 'LOCK_ACCOUNTING_PERIOD' },
          { id: 2, entity_id: '2026-11', action: 'UNRELATED_ACTION' },
          { id: 3, entity_id: '2026-11', action: 'REOPEN_ACCOUNTING_PERIOD' },
        ],
      });

      const filtered = await withLogs.service.getAuditLogs('2026-11', 500);
      expect(withLogs.activityLogRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { module: 'FINANCE', entity_id: '2026-11' },
          take: 200,
        }),
      );
      expect(filtered.map((x) => x.id)).toEqual([1, 3]);
    });
  });
});
