import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AccountingPeriodService } from '../accounting-periods.service';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { Transaction } from '../transaction.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';

describe('AccountingPeriodService (COV21 edge & rejection coverage)', () => {
  const createDeps = (opts?: { dbType?: string; withCashAccounts?: boolean }) => {
    const periodRows: any[] = [];
    const reconRows: any[] = [];
    const txRows: any[] = [];

    const periodRepo: any = {
      find: jest.fn(async () => [...periodRows]),
      findOne: jest.fn(async ({ where }: any) =>
        periodRows.find((p) => p.period_key === where?.period_key) ?? null,
      ),
      create: jest.fn((d) => ({ id: periodRows.length + 1, ...d })),
      save: jest.fn(async (p) => {
        const idx = periodRows.findIndex((r) => r.period_key === p.period_key);
        if (idx >= 0) periodRows[idx] = p;
        else periodRows.push(p);
        return p;
      }),
      manager: {
        transaction: jest.fn(async (cb: (m: any) => any) => cb(manager)),
      },
    };

    const reconRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        reconRows.filter((r) => !where?.period_id || r.period_id === where.period_id),
      ),
      findOne: jest.fn(async ({ where }: any) =>
        reconRows.find(
          (r) =>
            r.period_id === where?.period_id &&
            r.cash_account_id === where?.cash_account_id,
        ) ?? null,
      ),
      create: jest.fn((d) => ({ id: reconRows.length + 1, ...d })),
      save: jest.fn(async (r) => {
        const idx = reconRows.findIndex(
          (x) =>
            x.period_id === r.period_id &&
            x.cash_account_id === r.cash_account_id,
        );
        if (idx >= 0) reconRows[idx] = r;
        else reconRows.push(r);
        return r;
      }),
    };

    const transRepo: any = {
      find: jest.fn(async () => [...txRows]),
    };

    const activityLogRepo: any = {
      create: jest.fn((d) => d),
      save: jest.fn(async (d) => d),
    };

    const cashAccountsService: any =
      opts?.withCashAccounts === false
        ? undefined
        : {
            getLedger: jest.fn(async () => ({
              period: { periodKey: '2026-11' },
              accounts: [
                {
                  account_id: 2,
                  code: 'CASH_MAIN',
                  name: 'Quỹ tiền mặt Test',
                  type: 'CASH',
                  is_system: false,
                  requires_reconciliation: true,
                  opening_balance: 100000,
                  inflow: 50000,
                  outflow: 0,
                  closing_balance: 150000,
                },
              ],
              totals: {
                opening_balance: 100000,
                inflow: 50000,
                outflow: 0,
                net_change: 50000,
                closing_balance: 150000,
                transaction_count: 1,
                draft_inflow: 0,
                draft_outflow: 0,
              },
              transactions: [],
            })),
          };

    const manager: any = {
      connection: { options: { type: opts?.dbType ?? 'postgres' } },
      query: jest.fn(async () => []),
      getRepository: jest.fn((entity: any) => {
        if (entity === AccountingPeriod) return periodRepo;
        if (entity === AccountingPeriodReconciliation) return reconRepo;
        if (entity === Transaction) return transRepo;
        if (entity === ActivityLog) return activityLogRepo;
        return periodRepo;
      }),
    };

    const service = new AccountingPeriodService(
      periodRepo,
      reconRepo,
      transRepo,
      cashAccountsService,
      activityLogRepo,
    );

    return {
      service,
      periodRepo,
      reconRepo,
      transRepo,
      cashAccountsService,
      manager,
      periodRows,
      reconRows,
      txRows,
    };
  };

  describe('coordinator locks & date open guards', () => {
    it('acquires postgres advisory lock and creates missing OPEN period via manager.query', async () => {
      const { service, manager, periodRepo } = createDeps({ dbType: 'postgres' });
      // findOne returns null on first lookup if INSERT ON CONFLICT mocked without inserting
      periodRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.assertPeriodsOpen(['2026-11-15', null], manager),
      ).resolves.toBeUndefined();

      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock_shared'),
        expect.any(Array),
      );
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO "accounting_periods"'),
        ['2026-11', 2026, 11],
      );
    });

    it('skips postgres advisory lock when dbType is not postgres', async () => {
      const { service, manager } = createDeps({ dbType: 'sqlite' });

      await service.assertPeriodOpenForDate('2026-11-10', manager);

      expect(manager.query).not.toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        expect.anything(),
      );
    });

    it('blocks writing to an earlier open period when a later period is LOCKED', async () => {
      const { service, periodRepo, periodRows } = createDeps();
      periodRows.push(
        { id: 1, period_key: '2026-10', year: 2026, month: 10, status: 'OPEN' },
        { id: 2, period_key: '2026-12', year: 2026, month: 12, status: 'LOCKED' },
        { id: 3, period_key: '2026-11', year: 2026, month: 11, status: 'LOCKED' },
      );
      periodRepo.find.mockResolvedValue(
        periodRows.filter((p) => p.status === 'LOCKED'),
      );

      await expect(
        service.assertPeriodOpenForDate('2026-10-05', undefined, {
          contextLabel: 'tạo phiếu thu test',
        }),
      ).rejects.toThrow(/2026-11.*tạo phiếu thu test/);
    });
  });

  describe('saveReconciliation validation branches', () => {
    it('rejects empty items list', async () => {
      const { service } = createDeps();

      await expect(
        service.saveReconciliation('2026-11', { items: [] }),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates missing OPEN period row and rejects unknown cash_account_id', async () => {
      const { service, periodRepo } = createDeps();

      await expect(
        service.saveReconciliation('2026-11', {
          items: [{ cash_account_id: 999, actual_closing_balance: 100000 }],
        }),
      ).rejects.toThrow(NotFoundException);

      expect(periodRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ period_key: '2026-11', status: 'OPEN' }),
      );
    });

    it('rejects non-finite actual_closing_balance', async () => {
      const { service } = createDeps();

      await expect(
        service.saveReconciliation('2026-11', {
          items: [{ cash_account_id: 2, actual_closing_balance: 'not-a-number' as any }],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('lockPeriod sequential & snapshot branches', () => {
    it('rejects locking an already LOCKED period', async () => {
      const { service, periodRows } = createDeps();
      periodRows.push({
        id: 1,
        period_key: '2026-11',
        year: 2026,
        month: 11,
        status: 'LOCKED',
      });

      await expect(service.lockPeriod('2026-11')).rejects.toThrow(
        /đã được khóa trước đó/,
      );
    });

    it('rejects locking when an earlier period row is still OPEN', async () => {
      const { service, periodRows } = createDeps();
      periodRows.push(
        { id: 1, period_key: '2026-10', year: 2026, month: 10, status: 'OPEN' },
        { id: 2, period_key: '2026-11', year: 2026, month: 11, status: 'OPEN' },
      );

      await expect(service.lockPeriod('2026-11')).rejects.toThrow(
        /2026-10.*vẫn đang mở/,
      );
    });

    it('rejects locking when an earlier month has transactions and is not locked', async () => {
      const { service, periodRows, txRows } = createDeps();
      periodRows.push({
        id: 2,
        period_key: '2026-11',
        year: 2026,
        month: 11,
        status: 'OPEN',
      });
      txRows.push({ id: 10, date: '2026-09-12' });

      await expect(service.lockPeriod('2026-11')).rejects.toThrow(
        /2026-09.*chưa được khóa/,
      );
    });

    it('creates missing reconciliation snapshot row when locking a period with non-required account', async () => {
      const { service, periodRows, cashAccountsService, reconRepo } = createDeps();
      periodRows.push({
        id: 1,
        period_key: '2026-11',
        year: 2026,
        month: 11,
        status: 'OPEN',
      });
      cashAccountsService.getLedger.mockResolvedValue({
        period: { periodKey: '2026-11' },
        accounts: [
          {
            account_id: 5,
            code: 'BANK_01',
            name: 'Ngân hàng Test',
            type: 'BANK',
            is_system: false,
            requires_reconciliation: false,
            opening_balance: 0,
            inflow: 10000,
            outflow: 0,
            closing_balance: 10000,
          },
        ],
        totals: {
          opening_balance: 0,
          inflow: 10000,
          outflow: 0,
          net_change: 10000,
          closing_balance: 10000,
          transaction_count: 0,
          draft_inflow: 0,
          draft_outflow: 0,
        },
        transactions: [],
      });

      const res = await service.lockPeriod(
        '2026-11',
        { note: 'Khóa test' },
        { id: 1, username: 'tester' },
      );

      expect(res.period.status).toBe('LOCKED');
      expect(reconRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ period_id: 1, cash_account_id: 5 }),
      );
      expect(reconRepo.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('reopenPeriod rejection branches', () => {
    it('rejects reopening a period that is OPEN or does not exist', async () => {
      const { service, periodRows } = createDeps();
      periodRows.push({
        id: 1,
        period_key: '2026-11',
        year: 2026,
        month: 11,
        status: 'OPEN',
      });

      await expect(
        service.reopenPeriod('2026-11', { reason: 'Sửa số liệu test' }),
      ).rejects.toThrow(/hiện đang mở/);
    });

    it('rejects reopening when a later period is still LOCKED', async () => {
      const { service, periodRows, periodRepo } = createDeps();
      periodRows.push(
        { id: 1, period_key: '2026-11', year: 2026, month: 11, status: 'LOCKED' },
        { id: 2, period_key: '2026-12', year: 2026, month: 12, status: 'LOCKED' },
      );
      periodRepo.find.mockResolvedValue(periodRows);

      await expect(
        service.reopenPeriod('2026-11', { reason: 'Mở lại test' }),
      ).rejects.toThrow(/2026-12.*vẫn đang khóa/);
    });
  });
});
