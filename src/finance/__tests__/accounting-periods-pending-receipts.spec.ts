import { BadRequestException } from '@nestjs/common';
import { AccountingPeriodService } from '../accounting-periods.service';
import { AccountingPeriod } from '../entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from '../entities/accounting-period-reconciliation.entity';
import { Transaction } from '../transaction.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';

describe('AccountingPeriodService.lockPeriod — pending sales receipts guard (RCP-RULES #2)', () => {
  function createHarness(txRows: any[], periodRows: any[] = []) {
    const callOrder: string[] = [];
    const periodRepo: any = {
      find: jest.fn(async () => {
        callOrder.push('periodRepo.find');
        return [...periodRows];
      }),
      findOne: jest.fn(async ({ where }: any) => {
        callOrder.push('periodRepo.findOne');
        return periodRows.find((p) => p.period_key === where?.period_key) ?? null;
      }),
      create: jest.fn((d) => ({ id: periodRows.length + 1, ...d })),
      save: jest.fn(async (p) => {
        const idx = periodRows.findIndex((r) => r.period_key === p.period_key);
        if (idx >= 0) periodRows[idx] = p;
        else periodRows.push(p);
        return p;
      }),
      manager: {
        transaction: jest.fn(async (cb: (m: any) => any) => {
          callOrder.push('tx.start');
          const res = await cb(manager);
          callOrder.push('tx.end');
          return res;
        }),
      },
    };

    const reconRepo: any = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
      create: jest.fn((d) => d),
      save: jest.fn(async (r) => r),
    };

    const transRepo: any = {
      find: jest.fn(async () => {
        callOrder.push('transRepo.find');
        return [...txRows];
      }),
    };

    const activityLogRepo: any = {
      create: jest.fn((d) => d),
      save: jest.fn(async (d) => d),
    };

    const cashAccountsService: any = {
      getLedger: jest.fn(async () => ({
        period: { periodKey: '2026-11' },
        accounts: [],
        totals: {
          opening_balance: 0,
          inflow: 0,
          outflow: 0,
          net_change: 0,
          closing_balance: 0,
          transaction_count: 0,
          draft_inflow: 0,
          draft_outflow: 0,
        },
        transactions: [],
      })),
    };

    const manager: any = {
      connection: { options: { type: 'postgres' } },
      query: jest.fn(async (sql: string) => {
        if (sql.includes('pg_advisory_xact_lock')) callOrder.push('advisory_lock');
        return [];
      }),
      getRepository: jest.fn((entity: any) => {
        if (entity === AccountingPeriod) return periodRepo;
        if (entity === AccountingPeriodReconciliation) return reconRepo;
        if (entity === Transaction) return transRepo;
        if (entity === 'SalesOrder') return {
          find: async () => [{ id: 1, order_code: 'SO-DEMO', tracking_code: 'DEMO-1' }, { id: 2, order_code: 'SO-OTHER' }],
        };
        if (entity === 'SalesDelivery') return {
          find: async () => [{ order_id: 2, tracking_code: 'DEMO-2', shipping_carrier: 'GHTK' }],
        };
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

    return { service, callOrder, periodRows };
  }

  it('blocks locking when pending or returned DRAFT sales receipts exist in the month or earlier months, inside tx after locking period', async () => {
    const { service, callOrder } = createHarness(
      [
        {
          id: 101,
          date: '2026-10-15',
          type: 'INCOME',
          status: 'DRAFT',
          amount: 250000,
          reference_type: 'SALES',
          reference_code: 'SO-OCT-01',
          is_external_order: false,
          payment_return_reason: 'Sai số tiền',
        },
        {
          id: 102,
          date: '2026-11-05',
          type: 'INCOME',
          status: 'DRAFT',
          amount: 500000,
          reference_type: 'SALES',
          allocations: [{ refCode: 'SO-NOV-02', amount: 500000 }],
          is_external_order: false,
          payment_return_reason: null,
        },
        // Non-blocking rows:
        { id: 103, date: '2026-12-01', type: 'INCOME', status: 'DRAFT', amount: 100000, reference_type: 'SALES', reference_code: 'SO-DEC-01', is_external_order: false },
        { id: 104, date: '2026-11-10', type: 'EXPENSE', status: 'DRAFT', amount: 50000, reference_type: 'SHIPPING', reference_code: 'PXK-1', is_external_order: false },
        { id: 105, date: '2026-11-11', type: 'INCOME', status: 'DRAFT', amount: 90000, reference_type: 'SALES', reference_code: 'SO-EXT', is_external_order: true },
        { id: 106, date: '2026-11-12', type: 'INCOME', status: 'DRAFT', amount: 70000, reference_type: 'SALES', reference_code: 'SO-COD', cod_tracking_code: 'COD-1', is_external_order: false },
        { id: 107, date: '2026-11-13', type: 'INCOME', status: 'COMPLETED', amount: 300000, reference_type: 'SALES', reference_code: 'SO-OK', is_external_order: false },
      ],
      [{ id: 1, period_key: '2026-10', year: 2026, month: 10, status: 'LOCKED' }],
    );

    let err: any;
    try {
      await service.lockPeriod('2026-11', {});
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getStatus()).toBe(400);
    const body = err.getResponse() as any;
    expect(body.message).toMatch(/khoản thu đơn bán đang chờ xác nhận hoặc bị trả lại/);
    expect(body.total).toBe(2);
    expect(body.items).toEqual([
      { id: 101, order_code: 'SO-OCT-01', date: '2026-10-15', amount: 250000 },
      { id: 102, order_code: 'SO-NOV-02', date: '2026-11-05', amount: 500000 },
    ]);

    // Checked inside transaction AFTER exclusive advisory lock and period row locks
    const txStartIdx = callOrder.indexOf('tx.start');
    const lockIdx = callOrder.indexOf('advisory_lock');
    const periodLockIdx = callOrder.lastIndexOf('periodRepo.find');
    const transFindIdx = callOrder.indexOf('transRepo.find');
    expect(txStartIdx).toBeGreaterThanOrEqual(0);
    expect(lockIdx).toBeGreaterThan(txStartIdx);
    expect(periodLockIdx).toBeGreaterThan(lockIdx);
    expect(transFindIdx).toBeGreaterThan(periodLockIdx);
  });

  it('chỉ loại COD cũ khi mã vận đơn khớp chính đơn đó', async () => {
    const row = { date: '2026-11-04', type: 'INCOME', status: 'DRAFT', amount: 100,
      reference_type: 'SALES', reference_code: 'SO-DEMO', description: 'Đối soát COD GHTK DEMO-1' };
    const { service } = createHarness([
      { ...row, id: 1 }, { ...row, id: 2, description: row.description + ' [ghi chú]' },
      { ...row, id: 6, reference_code: 'SO-OTHER', description: 'Đối soát COD GHTK DEMO-2' },
      { ...row, id: 3, description: row.description + '0' },
      { ...row, id: 4, reference_code: 'SO-OTHER' },
      { ...row, id: 5, allocations: [{ refCode: 'SO-OTHER', amount: 100 }] },
    ]);
    await expect(service.lockPeriod('2026-11', {})).rejects.toMatchObject({
      response: { total: 3, items: [{ id: 3 }, { id: 4 }, { id: 5 }] },
    });
  });

  it('caps the returned list at 20 items while reporting exact total', async () => {
    const txs = Array.from({ length: 25 }, (_, i) => ({
      id: i + 1,
      date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
      type: 'INCOME',
      status: 'DRAFT',
      amount: 10000 * (i + 1),
      reference_type: 'SALES',
      reference_code: `SO-${i + 1}`,
      is_external_order: false,
    }));
    const { service } = createHarness(txs);

    let err: any;
    try {
      await service.lockPeriod('2026-11', {});
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(BadRequestException);
    const body = err.getResponse() as any;
    expect(body.total).toBe(25);
    expect(body.items).toHaveLength(20);
  });
});
