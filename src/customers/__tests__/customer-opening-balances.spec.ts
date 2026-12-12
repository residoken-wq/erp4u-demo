import { BadRequestException, ConflictException } from '@nestjs/common';
import { Customer } from '../customer.entity';
import { CustomerOpeningBalance } from '../customer-opening-balance.entity';
import { CustomerOpeningBalancesService } from '../customer-opening-balances.service';
import { loadCustomerOpeningOutstanding } from '../customer-opening-balance.util';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function createHarness() {
  const store = {
    customers: [
      { id: 1, code: 'KH-TEST-01', name: 'Khách Test 01' },
      { id: 2, code: 'KH-TEST-02', name: 'Khách Test 02' },
    ] as any[],
    openings: [] as any[],
    transactions: [] as any[],
    periods: [] as any[],
    orders: [] as any[],
  };
  let nextId = 100;

  const valueOf = (v: any) => (v && typeof v === 'object' && '_value' in v ? v._value : v);
  const matches = (row: any, where: any) =>
    Object.entries(where || {}).every(([k, v]) => {
      const val = valueOf(v);
      if (Array.isArray(val)) return val.includes(row[k]);
      if (v && typeof v === 'object' && '_type' in v) return true; // Raw(...) -> bỏ qua trong mock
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
    findOne: jest.fn(async (opts: any = {}) => list.find((r) => matches(r, opts.where)) ?? null),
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
  });

  const repos: Record<string, any> = {
    Customer: makeRepo(store.customers),
    CustomerOpeningBalance: makeRepo(store.openings, true),
    Transaction: makeRepo(store.transactions),
    AccountingPeriod: makeRepo(store.periods),
    SalesOrder: makeRepo(store.orders),
  };
  const manager: any = {
    getRepository: jest.fn((e: any) => {
      const name = typeof e === 'string' ? e : e === Customer ? 'Customer' : e === CustomerOpeningBalance ? 'CustomerOpeningBalance' : e?.name;
      const repo = repos[name];
      if (!repo) throw new Error(`No metadata for ${name}`);
      return repo;
    }),
    transaction: jest.fn(async (cb: any) => cb(manager)),
  };
  const repo: any = { ...repos.CustomerOpeningBalance, manager };
  const service = new CustomerOpeningBalancesService(repo);
  return { store, service, manager };
}

describe('CustomerOpeningBalancesService (công nợ đầu kỳ khách hàng)', () => {
  it('tạo khoản đầu kỳ và nhập lại là sửa, không cộng dồn', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30', document: 'BB-TEST-01' }, { actor: 'kt.test' });
    expect(store.openings).toHaveLength(1);
    expect(store.openings[0]).toMatchObject({ customer_id: 1, code: 'DKKH-1', amount: 5000000 });

    await service.upsert(1, { amount: 7000000, as_of_date: '2026-11-30' }, { actor: 'kt.test' });
    expect(store.openings).toHaveLength(1);
    expect(store.openings[0].amount).toBe(7000000);
  });

  it('cùng request_key + cùng nội dung trả lại bản ghi cũ; khác nội dung bị từ chối', async () => {
    const { store, service } = createHarness();
    const first = await service.upsert(1, { amount: 1000000, as_of_date: '2026-11-30' }, { requestKey: 'req-test-1' });
    const again = await service.upsert(1, { amount: 1000000, as_of_date: '2026-11-30' }, { requestKey: 'req-test-1' });
    expect(again.id).toBe(first.id);
    expect(store.openings).toHaveLength(1);
    await expect(
      service.upsert(1, { amount: 2000000, as_of_date: '2026-11-30' }, { requestKey: 'req-test-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('kiểm tra dữ liệu: số tiền dương, tối đa 2 chữ số thập phân, ngày hợp lệ và không ở tương lai', async () => {
    const { service } = createHarness();
    await expect(service.upsert(1, { amount: 0, as_of_date: '2026-11-30' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: -5, as_of_date: '2026-11-30' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 1.234, as_of_date: '2026-11-30' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100, as_of_date: '30/11/2026' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100, as_of_date: '2999-01-01' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.upsert(1, { amount: 100.5, as_of_date: today() })).resolves.toBeTruthy();
  });

  it('chặn ghi vào kỳ kế toán đã khoá', async () => {
    const { store, service } = createHarness();
    store.periods.push({ id: 1, period_key: '2026-10', status: 'LOCKED' });
    await expect(service.upsert(1, { amount: 100, as_of_date: '2026-10-31' })).rejects.toThrow('đã khoá');
  });

  it('đã có phiếu thu cho khoản đầu kỳ thì không cho sửa/xoá', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30' });
    store.transactions.push({ id: 1, type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-1', amount: 2000000 });

    await expect(service.upsert(1, { amount: 6000000, as_of_date: '2026-11-30' })).rejects.toThrow('đã có phiếu thu');
    await expect(service.remove(1)).rejects.toThrow('đã có phiếu thu');
  });

  it('số còn phải thu = số đầu kỳ - phiếu thu đã hoàn tất (không âm)', async () => {
    const { store, service, manager } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30' });
    store.transactions.push(
      { id: 1, type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-1', amount: 2000000 },
      { id: 2, type: 'INCOME', status: 'DRAFT', reference_code: 'DKKH-1', amount: 9000000 },
    );
    const map = await loadCustomerOpeningOutstanding(manager, [1]);
    expect(map.get(1)).toMatchObject({ amount: 5000000, paid_amount: 2000000, remaining_amount: 3000000, customer_name: 'Khách Test 01' });

    store.transactions.push({ id: 3, type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-1', amount: 4000000 });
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
    ]);
    expect(res.count).toBe(1);
    expect(res.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(store.openings).toHaveLength(1);
    expect(store.openings[0].amount).toBe(1000000);
  });

  it('sổ chi tiết công nợ: đầu kỳ + đơn bán - phiếu thu, số dư luỹ kế và số dư đầu kỳ theo khoảng ngày', async () => {
    const { store, service } = createHarness();
    await service.upsert(1, { amount: 5000000, as_of_date: '2026-11-30', document: 'BB-TEST-01' });
    store.orders.push(
      { id: 11, customer_id: 1, order_code: 'SO-TEST-01', order_date: new Date(2026, 11, 2), total_amount: 3000000, status: 'DELIVERED' },
      { id: 12, customer_id: 1, order_code: 'SO-TEST-02', order_date: new Date(2026, 11, 3), total_amount: 9000000, status: 'CANCELLED' },
    );
    store.transactions.push(
      { id: 21, type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-1', amount: 2000000, date: '2026-12-05' },
      { id: 22, type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-TEST-01', amount: 1000000, date: '2026-12-06' },
    );

    const all = await service.getLedger(1);
    expect(all.rows.map((r) => [r.kind, r.ref_code, r.balance])).toEqual([
      ['OPENING', 'DKKH-1', 5000000],
      ['ORDER', 'SO-TEST-01', 8000000],
      ['RECEIPT', 'DKKH-1', 6000000],
      ['RECEIPT', 'SO-TEST-01', 5000000],
    ]);
    expect(all.closing_balance).toBe(5000000);

    const ranged = await service.getLedger(1, '2026-12-04', '2026-12-31');
    expect(ranged.opening_balance).toBe(8000000);
    expect(ranged.rows).toHaveLength(2);
    expect(ranged.closing_balance).toBe(5000000);
  });
});
