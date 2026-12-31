import { AccountingPeriodService } from '../../finance/accounting-periods.service';
import { FinanceService } from '../../finance/finance.service';
import { todayVN } from '../../common/business-date';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Customer } from '../customer.entity';
import { CustomerOpeningBalance } from '../customer-opening-balance.entity';
import { CustomerOpeningBalancesController, parseOpeningBalancePageQuery } from '../customer-opening-balances.controller';
import { CustomerOpeningBalancesService } from '../customer-opening-balances.service';
import { loadCustomerOpeningOutstanding } from '../customer-opening-balance.util';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const writer = { groupId: 1 };

function createHarness(conversionDate: string | null = '2026-11-30') {
  const store = {
    customers: [
      { id: 1, code: 'KH-TEST-01', name: 'Khách Test 01' },
      { id: 2, code: 'KH-TEST-02', name: 'Khách Test 02' },
    ] as any[],
    openings: [] as any[],
    transactions: [] as any[],
    periods: [] as any[],
    orders: [] as any[],
    returns: [] as any[],
    settlements: [] as any[],
    requests: [] as any[],
    credits: [] as any[],
    configs: (conversionDate ? [{ key: 'OPENING_BALANCE_CONVERSION_DATE', value: conversionDate }] : []) as any[],
    permissions: [{ group_id: 1, module_code: 'FINANCE', can_create: true, can_update: true }],
  };
  let nextId = 100;

  const valueOf = (v: any) => (v && typeof v === 'object' && '_value' in v ? v._value : v);
  const matches = (row: any, where: any) =>
    Object.entries(where || {}).every(([k, v]) => {
      const val = valueOf(v);
      if (Array.isArray(val)) return val.includes(row[k]);
      if (v && typeof v === 'object' && '_type' in v) return !!row[k]; // Raw(...) -> bỏ qua trong mock
      return row[k] === val;
    });

  const makeRepo = (list: any[], withCustomer = false) => ({
    find: jest.fn(async (opts: any = {}) => {
      const where = opts.where;
      const rows = Array.isArray(where)
        ? list.filter((r) => where.some((w: any) => matches(r, w)))
        : list.filter((r) => matches(r, where));
      return withCustomer
        ? rows.map((r) => ({ ...r, customer: store.customers.find((c) => c.id === r.customer_id) }))
        : rows;
    }),
    findOne: jest.fn(async (opts: any = {}) => {
      const conditions = Array.isArray(opts.where) ? opts.where : [opts.where];
      const found = list.find(row => conditions.some(where => matches(row, where)));
      return found ? structuredClone(found) : null;
    }),
    insert: jest.fn(async row => { list.push(structuredClone(row)); }),
    update: jest.fn(),
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (e: any) => {
      if (!e.id) {
        e.id = ++nextId;
        list.push(e);
        return e;
      }
      const idx = list.findIndex((r) => r.id === e.id);
      list[idx] = { ...list[idx], ...e };
      return list[idx];
    }),
    delete: jest.fn(async (where: any) => {
      const idx = list.findIndex((r) => matches(r, where));
      if (idx >= 0) list.splice(idx, 1);
      return { affected: idx >= 0 ? 1 : 0 };
    }),
    ...(withCustomer ? {
      createQueryBuilder: jest.fn(() => {
        let likePattern: string | null = null;
        let dir: 'ASC' | 'DESC' = 'DESC';
        const qb: any = {
          leftJoin: jest.fn(() => qb),
          select: jest.fn(() => qb),
          addSelect: jest.fn(() => qb),
          orderBy: jest.fn((_col: string, d: 'ASC' | 'DESC' = 'DESC') => { dir = d; return qb; }),
          andWhere: jest.fn((_sql: string, params?: any) => {
            if (params?.pq !== undefined) likePattern = String(params.pq);
            return qb;
          }),
          getRawMany: jest.fn(async () => {
            const likeRegex = likePattern === null ? null : (() => {
              // Convert SQL LIKE pattern (with '\' escape) to case-insensitive regex
              let out = '^';
              for (let i = 0; i < likePattern.length; i++) {
                const ch = likePattern[i];
                if (ch === '\\' && i + 1 < likePattern.length) {
                  out += likePattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                } else if (ch === '%') {
                  out += '.*';
                } else if (ch === '_') {
                  out += '.';
                } else {
                  out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                }
              }
              return new RegExp(`${out}$`, 'i');
            })();

            return list
              .filter((row) => {
                if (!likeRegex) return true;
                const cust = store.customers.find((c) => c.id === row.customer_id);
                return (
                  likeRegex.test(String(cust?.code ?? '')) ||
                  likeRegex.test(String(cust?.name ?? '')) ||
                  likeRegex.test(String(row.code ?? ''))
                );
              })
              .sort((a, b) => (dir === 'DESC' ? b.id - a.id : a.id - b.id))
              .map((row) => ({ id: row.id, customer_id: row.customer_id }));
          }),
        };
        return qb;
      }),
    } : {}),
  });

  const repos: Record<string, any> = {
    Customer: makeRepo(store.customers),
    CustomerOpeningBalance: makeRepo(store.openings, true),
    Transaction: makeRepo(store.transactions),
    AccountingPeriod: makeRepo(store.periods),
    SalesOrder: makeRepo(store.orders),
    SalesReturn: makeRepo(store.returns),
    SalesReturnSettlement: makeRepo(store.settlements),
    GroupPermission: makeRepo(store.permissions),
    CustomerOpeningRequest: makeRepo(store.requests),
    CustomerCredit: makeRepo(store.credits),
    SystemConfig: makeRepo(store.configs),
  };
  const manager: any = {
    getRepository: jest.fn((e: any) => {
      const name = typeof e === 'string' ? e : e === Customer ? 'Customer' : e === CustomerOpeningBalance ? 'CustomerOpeningBalance' : e?.name;
      const repo = repos[name];
      if (!repo) throw new Error(`No metadata for ${name}`);
      return repo;
    }),
    transaction: jest.fn(async (cb: any) => cb(manager)),
    connection: { options: { type: 'postgres' } },
    query: jest.fn(),
  };
  const repo: any = { ...repos.CustomerOpeningBalance, manager };
  const periods = new AccountingPeriodService(repos.AccountingPeriod, null, repos.Transaction);
  const customersService: any = {
    addCredit: jest.fn(async (customer_id: number, amount: number, type: string, note: string, reference_code: string, opts: any) => {
      const row = { id: ++nextId, customer_id, amount, type, note, reference_code, idempotency_key: opts?.idempotencyKey ?? null };
      store.credits.push(row);
      return row;
    }),
  };
  const service = new CustomerOpeningBalancesService(repo, periods, customersService);
  const finance = new FinanceService(
    { ...repos.Transaction, manager } as any, null, null, null, null, null, null, undefined, periods,
  );
  return { store, service, manager, repos, finance, customersService };
}

describe('CustomerOpeningBalancesService (công nợ đầu kỳ khách hàng)', () => {
  it('tạo khoản đầu kỳ và nhập lại là sửa, không cộng dồn', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30', document: 'BB-TEST-01' }, { ...writer, actor: 'kt.test' });
    expect(store.openings).toHaveLength(1);
    expect(store.openings[0]).toMatchObject({ customer_id: 1, code: expect.stringMatching(/^DKKH-/), amount: 5000000 });

    await service.upsert(1, { amount: 7000000, as_of_date: '2026-11-30' }, { ...writer, actor: 'kt.test' });
    expect(store.openings).toHaveLength(1);
    expect(store.openings[0].amount).toBe(7000000);
  });

  it('cùng request_key + cùng nội dung trả lại bản ghi cũ; khác nội dung bị từ chối', async () => {
    const { store, service } = createHarness();
    const first = await service.upsert(1, { amount: 1000000, as_of_date: '2026-11-30' }, { ...writer, requestKey: 'req-test-1' });
    const again = await service.upsert(1, { amount: 1000000, as_of_date: '2026-11-30' }, { ...writer, requestKey: 'req-test-1' });
    expect(again.id).toBe(first.id);
    expect(store.openings).toHaveLength(1);
    await expect(
      service.upsert(1, { amount: 2000000, as_of_date: '2026-11-30' }, { ...writer, requestKey: 'req-test-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('kiểm tra dữ liệu: số tiền dương, tối đa 2 chữ số thập phân, ngày hợp lệ và không ở tương lai', async () => {
    const { service } = createHarness();
    await expect(service.upsert(1, { amount: 0, as_of_date: '2026-11-30' }, writer)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: -1e13, as_of_date: '2026-11-30' }, writer)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100, as_of_date: '2026-11-29' }, writer)).rejects.toThrow('2026-11-30');
    await expect(service.upsert(1, { amount: 1.234, as_of_date: '2026-11-30' }, writer)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100, as_of_date: '30/11/2026' }, writer)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100, as_of_date: '2026-02-30' }, writer)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100, as_of_date: '2999-01-01' }, writer)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100.5 }, writer)).resolves.toMatchObject({ as_of_date: '2026-11-30' });
  });

  it('chặn ghi vào kỳ kế toán đã khoá', async () => {
    const { store, service } = createHarness('2026-10-31');
    store.periods.push({ id: 1, period_key: '2026-10', status: 'LOCKED' });
    await expect(service.upsert(1, { amount: 100, as_of_date: '2026-10-31' }, writer)).rejects.toThrow('Kỳ kế toán 2026-10 đã khóa');
  });

  it('đã có phiếu thu cho khoản đầu kỳ thì không cho sửa/xoá', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30' }, writer);
    store.transactions.push({ id: 1, type: 'INCOME', status: 'COMPLETED', reference_code: store.openings[0].code, amount: 2000000 });

    await expect(service.upsert(1, { amount: 6000000, as_of_date: '2026-11-30' }, writer)).rejects.toThrow('đã có phiếu thu');
    await expect(service.remove(1)).rejects.toThrow('đã có phiếu thu');
  });

  it('số còn phải thu = số đầu kỳ - phiếu thu đã hoàn tất (không âm)', async () => {
    const { store, service, manager } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30' }, writer);
    store.transactions.push(
      { id: 1, type: 'INCOME', status: 'COMPLETED', reference_code: store.openings[0].code, amount: 2000000 },
      { id: 2, type: 'INCOME', status: 'DRAFT', reference_code: store.openings[0].code, amount: 9000000 },
    );
    const map = await loadCustomerOpeningOutstanding(manager, [1]);
    expect(map.get(1)).toMatchObject({ amount: 5000000, paid_amount: 2000000, remaining_amount: 3000000, customer_name: 'Khách Test 01' });

    store.transactions.push({ id: 3, type: 'INCOME', status: 'COMPLETED', reference_code: store.openings[0].code, amount: 4000000 });
    const map2 = await loadCustomerOpeningOutstanding(manager, [1]);
    expect(map2.get(1)?.remaining_amount).toBe(0);
  });

  it('loadCustomerOpeningOutstanding trả rỗng khi manager không có metadata (an toàn cho module khác)', async () => {
    const map = await loadCustomerOpeningOutstanding({ getRepository: () => { throw new Error('no metadata'); } } as any);
    expect(map.size).toBe(0);
    expect((await loadCustomerOpeningOutstanding(undefined)).size).toBe(0);
  });

  it('import: báo lỗi mã khách không tồn tại và mã trùng trong file, ghi các dòng hợp lệ', async () => {
    const { store, service } = createHarness();
    const res = await service.importRows([
      { row: 2, customer_code: 'KH-TEST-01', amount: 1000000, as_of_date: '2026-11-30' },
      { row: 3, customer_code: 'KH-KHONG-CO', amount: 1000000, as_of_date: '2026-11-30' },
      { row: 4, customer_code: 'KH-TEST-01', amount: 3000000, as_of_date: '2026-11-30' },
      { row: 5, customer_code: 'KH-TEST-02', amount: NaN, as_of_date: '2026-11-30' },
    ], { ...writer, batchKey: 'test-batch' });
    expect(res.count).toBe(1);
    expect(res.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(store.openings).toHaveLength(1);
    expect(store.openings[0].amount).toBe(1000000);
  });

  it('sổ chi tiết công nợ: đầu kỳ + đơn bán - phiếu thu, số dư luỹ kế và số dư đầu kỳ theo khoảng ngày', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30', document: 'BB-TEST-01' }, writer);
    store.orders.push(
      { id: 11, customer_id: 1, order_code: 'SO-TEST-01', order_date: new Date(2026, 11, 2), total_amount: 3000000, status: 'DELIVERED' },
      { id: 12, customer_id: 1, order_code: 'SO-TEST-02', order_date: new Date(2026, 11, 3), total_amount: 9000000, status: 'CANCELLED' },
    );
    store.transactions.push(
      { id: 21, type: 'INCOME', status: 'COMPLETED', reference_code: store.openings[0].code, amount: 2000000, date: '2026-12-05' },
      { id: 22, type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-TEST-01', amount: 1000000, date: '2026-12-06' },
    );

    const all = await service.getLedger(1);
    expect(all.rows.map((r) => [r.kind, r.ref_code, r.balance])).toEqual([
      ['OPENING', store.openings[0].code, 5000000],
      ['ORDER', 'SO-TEST-01', 8000000],
      ['RECEIPT', store.openings[0].code, 6000000],
      ['RECEIPT', 'SO-TEST-01', 5000000],
    ]);
    expect(all.closing_balance).toBe(5000000);

    const ranged = await service.getLedger(1, '2026-12-04', '2026-12-31');
    expect(ranged.opening_balance).toBe(8000000);
    expect(ranged.rows).toHaveLength(2);
    expect(ranged.closing_balance).toBe(5000000);
  });

  it('ghi giảm nợ vào ngày nhận trả hàng và đối chiếu khoản hoàn khi tính phải thu từng đơn', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 500, as_of_date: '2026-11-30' }, writer);
    store.orders.push({ id: 11, customer_id: 1, order_code: 'SO-TEST-01', order_date: '2026-12-01', total_amount: 1000 });
    store.returns.push(
      { id: 1, sales_order_id: 11, status: 'RECEIVED', return_code: 'RT-TEST-01', received_at: new Date('2026-12-02T18:00:00Z'), total_received_amount: 400 },
      { id: 2, sales_order_id: 11, status: 'APPROVED', return_code: 'RT-TEST-02', total_received_amount: 500 },
    );
    expect((await service.getLedger(1, undefined, '2026-12-02')).closing_balance).toBe(1500);
    const returned = await service.getLedger(1);
    expect(returned.rows.at(-1)).toMatchObject({ date: '2026-12-03', kind: 'RETURN', credit: 400, balance: 1100 });

    store.transactions.push(
      { id: 21, type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-TEST-01', amount: 650, date: '2026-12-04' },
      { id: 22, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', status: 'COMPLETED', reference_code: 'SO-TEST-01', amount: 50, date: '2026-12-05' },
    );
    store.settlements.push({
      id: 1, sales_order_id: 11, sales_return_id: 1, settlement_type: 'REFUND', status: 'SETTLED',
      amount: 50, settled_at: new Date('2026-12-05T02:00:00Z'),
    });
    const refunded = await service.getLedger(1);
    expect(refunded.rows.filter(row => row.kind === 'REFUND')).toEqual([
      expect.objectContaining({ date: '2026-12-05', balance: 500 }),
    ]);
    expect(refunded.closing_balance).toBe(500 + Math.max(0, 1000 - 400 - (650 - 50)));
  });

  it('ghi nợ khi đảo cấn trừ Credit vào ngày đảo', async () => {
    const { store, service } = createHarness();
    store.orders.push({ id: 11, customer_id: 1, order_code: 'SO-TEST-01', order_date: '2026-12-01', total_amount: 1000 });
    store.transactions.push(
      { id: 21, type: 'INCOME', status: 'COMPLETED', reference_type: 'CUSTOMER_CREDIT_OFFSET', reference_code: 'SO-TEST-01', amount: 300, date: '2026-12-02' },
      { id: 22, type: 'INCOME', status: 'COMPLETED', reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL', reference_code: 'SO-TEST-01', amount: -300, date: '2026-12-03' },
    );
    const ledger = await service.getLedger(1, '2026-12-03');
    expect(ledger.opening_balance).toBe(700);
    expect(ledger.rows).toEqual([expect.objectContaining({ date: '2026-12-03', kind: 'CREDIT_OFFSET_REVERSAL', debit: 300, credit: 0 })]);
    expect(ledger.closing_balance).toBe(1000);
  });
});

describe('Opening balance write safeguards', () => {
  const input = { amount: 100, as_of_date: '2026-10-31' };

  it('retains older and unchanged request keys across edits and deletion', async () => {
    const { service, store } = createHarness('2026-10-31');
    const first = await service.upsert(1, input, { ...writer, requestKey: 'first' });
    await service.upsert(1, input, { ...writer, requestKey: 'unchanged' });
    await service.upsert(1, { ...input, amount: 60 }, { ...writer, requestKey: 'edit' });
    expect(await service.upsert(1, input, { ...writer, requestKey: 'first' })).toEqual(first);
    await expect(service.upsert(1, { ...input, amount: 80 }, { ...writer, requestKey: 'unchanged' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(store.openings[0].amount).toBe(60);
    await service.remove(1);
    const replacement = await service.upsert(1, input, writer);
    expect(replacement.code).not.toBe(first.code);
    expect((await service.upsert(1, input, { ...writer, requestKey: 'first' })).id).toBe(first.id);
  });

  it('checks both months under the namespace-2 lock before business locks', async () => {
    const { service, manager, store, repos } = createHarness('2026-10-31');
    await service.upsert(1, input, writer);
    store.periods.push({ period_key: '2026-11', status: 'LOCKED' });
    manager.query.mockClear();
    repos.Customer.findOne.mockClear();
    store.configs[0].value = '2026-11-30';
    await expect(service.upsert(1, { ...input, as_of_date: '2026-11-30' }, writer))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock_shared'), [2, 'accounting_periods']);
    expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(repos.Customer.findOne.mock.invocationCallOrder[0]);
  });

  it('applies create and update permissions and requires explicit Excel adjustments', async () => {
    const { service, store } = createHarness('2026-10-31');
    store.permissions[0].can_update = false;
    const rows = [{ ...input, row: 2, customer_code: 'KH-TEST-01' }];
    const batch = { ...writer, batchKey: 'create-batch' };
    expect((await service.importRows(rows, batch)).count).toBe(1);
    await expect(service.upsert(1, { ...input, amount: 30 }, writer)).rejects.toBeInstanceOf(ForbiddenException);
    const adjustment = [{ ...rows[0], amount: 30, operation: 'update' }];
    expect((await service.importRows(adjustment, { ...batch, batchKey: 'adjustment' })).count).toBe(0);
    store.permissions[0].can_update = true;
    expect((await service.importRows(rows, { ...batch, batchKey: 'other-batch' })).count).toBe(0);
    expect((await service.importRows(adjustment, { ...batch, batchKey: 'adjustment' })).count).toBe(1);
    expect((await service.importRows(rows, batch)).count).toBe(1);
    expect(store.openings[0].amount).toBe(30);
    store.permissions[0].can_create = false;
    await expect(service.upsert(2, input, writer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.upsert(1, { ...input, amount: 50 }, writer)).resolves.toBeTruthy();
  });

  it('links receipts by ID, replays safely and rejects excess and stale collections', async () => {
    const { service, finance, store, repos } = createHarness('2026-10-31');
    const opening = await service.upsert(1, input, writer);
    const receipt = { amount: 60, date: todayVN(), client_request_id: 'receipt-1' };
    const saved = await finance.recordOpeningReceipt(opening.id, receipt);
    expect(saved).toMatchObject({ customer_opening_balance_id: opening.id, reference_code: opening.code });
    expect(repos.CustomerOpeningBalance.findOne).toHaveBeenCalledWith({
      where: { id: opening.id }, lock: { mode: 'pessimistic_write' },
    });
    expect((await finance.recordOpeningReceipt(opening.id, receipt)).id).toBe(saved.id);
    await expect(finance.recordOpeningReceipt(opening.id, { ...receipt, amount: 20 })).rejects.toBeInstanceOf(ConflictException);
    await expect(finance.recordOpeningReceipt(opening.id, { ...receipt, client_request_id: 'receipt-2' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(store.transactions).toHaveLength(1);
    await expect(finance.createTransaction({ type: 'INCOME', reference_code: opening.code })).rejects.toBeInstanceOf(BadRequestException);
    await expect(finance.updateTransaction(saved.id, { amount: 110 })).rejects.toBeInstanceOf(BadRequestException);
    const removed = await service.upsert(2, input, writer);
    await service.remove(2);
    await expect(finance.recordOpeningReceipt(removed.id, { ...receipt, client_request_id: 'receipt-3' }))
      .rejects.toMatchObject({ status: 404 });
  });

  it('rechecks the balance after a concurrent receipt releases the opening row lock', async () => {
    const { service, finance, repos, store } = createHarness('2026-10-31');
    const opening = await service.upsert(1, input, writer);
    const findOpening = repos.CustomerOpeningBalance.findOne.getMockImplementation();
    let releaseRow: () => void;
    const rowReleased = new Promise<void>(resolve => { releaseRow = resolve; });
    repos.CustomerOpeningBalance.findOne
      .mockImplementationOnce(findOpening)
      .mockImplementationOnce(async where => {
        await rowReleased;
        return findOpening(where);
      });
    const save = repos.Transaction.save.getMockImplementation();
    let enterSave: () => void;
    const saving = new Promise<void>(resolve => { enterSave = resolve; });
    let commitFirst: () => void;
    const commit = new Promise<void>(resolve => { commitFirst = resolve; });
    repos.Transaction.save.mockImplementationOnce(async value => {
      enterSave();
      await commit;
      return save(value);
    });

    const first = finance.recordOpeningReceipt(opening.id, { amount: 70, client_request_id: 'first' })
      .finally(releaseRow);
    await saving;
    const second = finance.recordOpeningReceipt(opening.id, { amount: 70, client_request_id: 'second' });
    const rejected = expect(second).rejects.toBeInstanceOf(BadRequestException);
    commitFirst();
    await first;
    await rejected;
    expect(store.transactions).toHaveLength(1);
  });

  it('counts completed receipts before approving or editing a legacy draft and blocks opening changes', async () => {
    const { service, finance, store, repos } = createHarness('2026-10-31');
    const opening = await service.upsert(1, input, writer);
    await finance.recordOpeningReceipt(opening.id, { amount: 60, client_request_id: 'receipt' });
    store.transactions.push({
      id: 44, date: todayVN(), type: 'INCOME', status: 'DRAFT', reference_type: 'SALES',
      reference_code: opening.code, customer_opening_balance_id: opening.id, amount: 50,
    });
    await expect(finance.approveTransaction(44, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(finance.updateTransaction(44, { amount: 45 })).rejects.toBeInstanceOf(BadRequestException);
    expect(repos.Transaction.update).not.toHaveBeenCalled();
    await expect(service.remove(1)).rejects.toBeInstanceOf(BadRequestException);
    store.transactions.shift();
    await expect(service.upsert(1, { ...input, amount: 90 }, writer)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Opening balance conversion date, overlap confirmation and opening credit', () => {
  it('import without a conversion date fails once for the whole file instead of on every row', async () => {
    const { service, store } = createHarness(null);
    const rows = [
      { row: 2, customer_code: 'KH-TEST-01', amount: 1000000 },
      { row: 3, customer_code: 'KH-TEST-02', amount: 2000000 },
    ];
    await expect(service.importRows(rows, { ...writer, batchKey: 'no-date' })).rejects.toThrow('Chưa cấu hình ngày chuyển đổi');
    expect(store.openings).toHaveLength(0);
  });

  it('refuses opening balances until a conversion date is configured; date can be set then locked', async () => {
    const { service, store } = createHarness(null);
    await expect(service.upsert(1, { amount: 100 }, writer)).rejects.toThrow('Chưa cấu hình ngày chuyển đổi');
    await expect(service.lockConversionDate('kt.test')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setConversionDate('2999-01-01')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setConversionDate('30/11/2026')).rejects.toBeInstanceOf(BadRequestException);
    store.periods.push({ id: 1, period_key: '2026-09', status: 'LOCKED' });
    await expect(service.setConversionDate('2026-09-30')).rejects.toThrow('2026-09');
    expect(await service.setConversionDate('2026-11-30')).toEqual({ date: '2026-11-30', locked: false });
    await service.upsert(1, { amount: 100 }, writer);
    await expect(service.setConversionDate('2026-10-31')).rejects.toBeInstanceOf(ConflictException);
    expect(await service.lockConversionDate('kt.test')).toEqual({ date: '2026-11-30', locked: true });
    await expect(service.setConversionDate('2026-11-30')).rejects.toThrow('đã khoá');
  });

  it('requires explicit confirmation when unpaid orders exist on/before the conversion date and records who confirmed', async () => {
    const { service, store } = createHarness();
    store.orders.push(
      { id: 1, customer_id: 1, order_code: 'SO-TEST-01', order_date: '2026-11-20', total_amount: 500, paid_amount: 100, status: 'CONFIRMED' },
      { id: 2, customer_id: 1, order_code: 'SO-TEST-02', order_date: '2026-12-02', total_amount: 900, paid_amount: 0, status: 'CONFIRMED' },
      { id: 3, customer_id: 1, order_code: 'SO-TEST-03', order_date: '2026-11-10', total_amount: 300, paid_amount: 300, status: 'COMPLETED' },
      { id: 4, customer_id: 1, order_code: 'SO-TEST-04', order_date: '2026-11-10', total_amount: 300, paid_amount: 0, status: 'CANCELLED' },
    );
    const err = await service.upsert(1, { amount: 1000 }, { ...writer, actor: 'kt.test' }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({
      code: 'OPENING_OVERLAP_UNCONFIRMED',
      orders: [{ order_code: 'SO-TEST-01', order_date: '2026-11-20', outstanding: 400 }],
    });
    expect(store.openings).toHaveLength(0);
    const saved = await service.upsert(1, { amount: 1000, confirm_no_overlap: true }, { ...writer, actor: 'kt.test' });
    expect(saved.overlap_confirmed_by).toBe('kt.test');
    expect(saved.overlap_confirmed_at).toBeInstanceOf(Date);
    const plain = await service.upsert(2, { amount: 50 }, { ...writer, actor: 'kt.test' });
    expect(plain.overlap_confirmed_by).toBeNull();
  });

  it('records a negative opening balance as idempotent customer credit, not a receivable', async () => {
    const { service, store, customersService } = createHarness();
    const first = await service.upsert(1, { amount: -2500, document: 'BB-TEST-CR' }, { ...writer, actor: 'kt.test' });
    expect(first).toMatchObject({ kind: 'OPENING_CREDIT', amount: -2500, reference_code: 'DKKH-CR-1' });
    expect(customersService.addCredit).toHaveBeenCalledWith(
      1, 2500, 'ADD', expect.stringContaining('Credit đầu kỳ chuyển đổi ngày 2026-11-30'), 'DKKH-CR-1',
      expect.objectContaining({ createdBy: 'kt.test' }),
    );
    expect(store.openings).toHaveLength(0);
    const again = await service.upsert(1, { amount: -2500, document: 'BB-TEST-CR' }, writer);
    expect(again.credit_id).toBe(first.credit_id);
    expect(store.credits).toHaveLength(1);
    await expect(service.upsert(1, { amount: -3000, document: 'BB-TEST-CR' }, writer)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.upsert(1, { amount: 100 }, writer)).rejects.toThrow('Credit đầu kỳ');
    await service.upsert(2, { amount: 100 }, writer);
    await expect(service.upsert(2, { amount: -100 }, writer)).rejects.toThrow('công nợ phải thu đầu kỳ');
  });

  it('findOverlapOrders trừ hàng trả, hoàn tiền và ghi Credit theo chuẩn order-receivable', async () => {
    const { service, store, manager, customersService } = createHarness();
    customersService.getOrderReturnSummaryLoader = () => async () => new Map([
      [11, { returned_amount: 400, refunded_amount: 400, credited_amount: 0, refund_transaction_ids: [103] }],
      [12, { returned_amount: 400, refunded_amount: 400, credited_amount: 0, refund_transaction_ids: [105] }],
      [13, { returned_amount: 400, refunded_amount: 0, credited_amount: 400, refund_transaction_ids: [], credited_ids: [501] }],
      [14, { returned_amount: 400, refunded_amount: 0, credited_amount: 400, refund_transaction_ids: [], credited_ids: [502] }],
    ]);
    store.orders.push(
      { id: 10, customer_id: 1, order_code: 'SO-NO-RET', order_date: '2026-11-10', total_amount: 1000, paid_amount: 400, status: 'CONFIRMED' },
      { id: 11, customer_id: 1, order_code: 'SO-REFUND-FULL', order_date: '2026-11-11', total_amount: 1000, paid_amount: 600, status: 'COMPLETED' },
      { id: 12, customer_id: 1, order_code: 'SO-REFUND-PART', order_date: '2026-11-12', total_amount: 1000, paid_amount: 500, status: 'COMPLETED' },
      { id: 13, customer_id: 1, order_code: 'SO-CREDIT-FULL', order_date: '2026-11-13', total_amount: 1000, paid_amount: 600, status: 'COMPLETED' },
      { id: 14, customer_id: 1, order_code: 'SO-CREDIT-PART', order_date: '2026-11-14', total_amount: 1000, paid_amount: 500, status: 'COMPLETED' },
    );
    store.transactions.push(
      { id: 101, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-NO-RET', amount: 400, date: '2026-11-10' },
      { id: 102, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-REFUND-FULL', amount: 1000, date: '2026-11-11' },
      { id: 103, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-REFUND-FULL', amount: 400, date: '2026-11-12' },
      { id: 104, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-REFUND-PART', amount: 900, date: '2026-11-12' },
      { id: 105, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', reference_code: 'SO-REFUND-PART', amount: 400, date: '2026-11-13' },
      { id: 106, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-CREDIT-FULL', amount: 1000, date: '2026-11-13' },
      { id: 107, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-CREDIT-PART', amount: 900, date: '2026-11-14' },
    );

    const overlap = await service.findOverlapOrders(manager, 1, '2026-11-30');
    expect(overlap).toEqual([
      { order_code: 'SO-NO-RET', order_date: '2026-11-10', outstanding: 600 },
      { order_code: 'SO-REFUND-PART', order_date: '2026-11-12', outstanding: 100 },
      { order_code: 'SO-CREDIT-PART', order_date: '2026-11-14', outstanding: 100 },
    ]);
  });

  describe('GET /customer-debts/opening-balances phân trang & lọc', () => {
    function createPagedFixture() {
      const harness = createHarness();
      harness.store.customers.push(
        { id: 3, code: 'KH-TEST-03', name: 'Khách Demo Ba' },
        { id: 4, code: 'KH-VIP_04', name: 'Khách 100% Đặc Biệt' },
      );
      return {
        ...harness,
        controller: new CustomerOpeningBalancesController(harness.service),
      };
    }

    it('không truyền page -> trả mảng như cũ (tương thích)', async () => {
      const { service, controller } = createPagedFixture();
      await service.upsert(1, { amount: 1000, as_of_date: '2026-11-30' }, writer);
      await service.upsert(2, { amount: 2000, as_of_date: '2026-11-30' }, writer);
      const legacy = await controller.list();
      expect(Array.isArray(legacy)).toBe(true);
      expect(legacy).toHaveLength(2);
    });

    it('trang 2 trả đúng lát cắt theo id giảm dần và total/totals tính trên toàn bộ kết quả', async () => {
      const { store, service, controller } = createPagedFixture();
      const ob1 = await service.upsert(1, { amount: 1000, as_of_date: '2026-11-30' }, writer); // id 101
      const ob2 = await service.upsert(2, { amount: 2500, as_of_date: '2026-11-30' }, writer); // id 102
      await service.upsert(3, { amount: 4000, as_of_date: '2026-11-30' }, writer); // id 103
      store.transactions.push(
        { id: 1, type: 'INCOME', status: 'COMPLETED', reference_code: ob1.code, amount: 400 },
        { id: 2, type: 'INCOME', status: 'DRAFT', reference_code: ob2.code, amount: 999 },
      );

      const page2 = await controller.list('2', '2') as any;
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0]).toMatchObject({
        customer_id: 1,
        amount: 1000,
        paid_amount: 400,
        remaining_amount: 600,
      });
      expect(page2.total).toBe(3);
      expect(page2.totals).toEqual({ amount: 7500, remaining: 7100 });
    });

    it('lọc q theo mã khách, tên khách, mã đầu kỳ không phân biệt hoa thường và tính totals theo kết quả lọc', async () => {
      const { store, service, controller } = createPagedFixture();
      const ob1 = await service.upsert(1, { amount: 1000, as_of_date: '2026-11-30' }, writer);
      await service.upsert(2, { amount: 2000, as_of_date: '2026-11-30' }, writer);
      await service.upsert(3, { amount: 3000, as_of_date: '2026-11-30' }, writer);
      const ob4 = await service.upsert(4, { amount: 4000, as_of_date: '2026-11-30' }, writer);
      store.transactions.push(
        { id: 1, type: 'INCOME', status: 'COMPLETED', reference_code: ob1.code, amount: 250 },
      );

      // Khớp theo mã khách (không phân biệt hoa thường) + phân trang vẫn giữ tổng sau lọc
      const byCode = await controller.list('2', '1', 'kh-test') as any;
      expect(byCode.total).toBe(3);
      expect(byCode.totals).toEqual({ amount: 6000, remaining: 5750 });
      expect(byCode.items).toHaveLength(1);
      expect(byCode.items[0].customer_code).toBe('KH-TEST-02');

      // Khớp theo tên khách
      const byName = await controller.list('1', '20', 'demo ba') as any;
      expect(byName.total).toBe(1);
      expect(byName.items[0].customer_id).toBe(3);

      // Khớp theo mã đầu kỳ
      const byOpeningCode = await controller.list('1', '20', ob4.code.toLowerCase()) as any;
      expect(byOpeningCode.total).toBe(1);
      expect(byOpeningCode.items[0].customer_id).toBe(4);

      // Escape ký tự đặc biệt LIKE (%, _)
      const withWildcard = await controller.list('1', '20', '100%') as any;
      expect(withWildcard.total).toBe(1);
      expect(withWildcard.items[0].customer_id).toBe(4);
    });

    it('từ chối limit vượt 100 hoặc page/limit sai với BadRequestException', async () => {
      const { controller } = createPagedFixture();
      await expect(controller.list('1', '101')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('1', '0')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('1', '-5')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('1', 'abc')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('0')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('-1')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('1.5')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('abc')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.list('')).rejects.toBeInstanceOf(BadRequestException);
      expect(() => parseOpeningBalancePageQuery({ page: ['1'] as any })).toThrow(BadRequestException);
    });
  });
});
