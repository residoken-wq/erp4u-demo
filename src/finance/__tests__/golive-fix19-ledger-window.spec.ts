/**
 * GOLIVE-FIX19: sổ quỹ (getLedger) và chi tiết kỳ (getPeriodDetail) không còn tải toàn bảng
 * `transactions`. Test so sánh đầu ra đường cũ (tải toàn bảng) với đường mới (lọc trong SQL)
 * trên cùng bộ dữ liệu giả — phải giống hệt nhau.
 *
 * Đường cũ được tái hiện bằng cách ép `isSqlComparableDate` trả false: khi đó getLedger chạy
 * đúng mã cũ (một lần find không where, lọc toàn bộ trong JS).
 */
import { FindOperator } from 'typeorm';
import { CashAccountsService } from '../cash-accounts.service';
import { AccountingPeriodService } from '../accounting-periods.service';
import { UNCLASSIFIED_ACCOUNT_CODE } from '../cash-account.utils';
import { firstDayOfNextMonth, isLedgerMonthKey, isSqlComparableDate } from '../ledger-window.util';

let mockForceLegacy = false;
jest.mock('../ledger-window.util', () => {
  const actual = jest.requireActual('../ledger-window.util');
  return {
    ...actual,
    isSqlComparableDate: (value: any) => !mockForceLegacy && actual.isSqlComparableDate(value),
  };
});

// ---- Bộ đánh giá FindOperator tối giản, theo ngữ nghĩa SQL (NULL so sánh → false) ----
function matchOperand(value: any, cond: any): boolean {
  if (cond instanceof FindOperator) {
    const op: any = cond;
    switch (op.type) {
      case 'between':
        return value != null && value >= op.value[0] && value <= op.value[1];
      case 'lessThan':
        return value != null && value < op.value;
      case 'lessThanOrEqual':
        return value != null && value <= op.value;
      case 'moreThanOrEqual':
        return value != null && value >= op.value;
      case 'in':
        return value != null && op.value.includes(value);
      case 'isNull':
        return value == null;
      case 'and':
        return op.value.every((inner: any) => matchOperand(value, inner));
      case 'not':
        if (value == null && op._value?.type !== 'isNull') return false;
        return !matchOperand(value, op._value);
      default:
        throw new Error(`Unsupported operator in fake repo: ${op.type}`);
    }
  }
  return value === cond;
}

function matchWhere(row: any, where: any): boolean {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((w) => matchWhere(row, w));
  return Object.entries(where).every(([k, cond]) => matchOperand(row[k], cond));
}

const ACCOUNTS = [
  { id: 1, code: 'CASH', name: 'Tiền mặt Test', type: 'CASH', initial_balance: '1000.00', is_system: false, is_active: true, is_default: true, sort_order: 1, account_number: null },
  { id: 2, code: 'BANK', name: 'Ngân hàng Test', type: 'BANK', initial_balance: '-250.50', is_system: false, is_active: true, is_default: false, sort_order: 2, account_number: '000111222333' },
  { id: 3, code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Chưa phân loại', type: 'UNCLASSIFIED', initial_balance: '0', is_system: true, is_active: true, is_default: false, sort_order: 99, account_number: null },
  { id: 4, code: 'BANK2', name: 'Ngân hàng Test 2', type: 'BANK', initial_balance: '0', is_system: false, is_active: false, is_default: false, sort_order: 3, account_number: null },
];

const REF_TYPES = [null, '', '  ', 'SALES', ' sales ', 'PURCHASE', 'GOODS_ISSUE_PRODUCT', 'CUSTOMER_CREDIT', 'POS_SHIFT_CASH_IN', 'RANDOM_TYPE', 'PAYSLIP'];
const STATUSES = ['COMPLETED', 'COMPLETED', 'DRAFT', 'CANCELLED', 'COMPLETED'];
const TYPES = ['INCOME', 'EXPENSE', 'INCOME', 'EXPENSE', 'ADJUST'];
const ACCOUNT_IDS = [1, 2, 3, null, 99, 1, 2, 4];
const AMOUNT_CENTS = ['', '.25', '.50', '.75', '.00'];

function buildTransactions() {
  const rows: any[] = [];
  const months = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
  let id = 1;
  for (let i = 0; i < 260; i += 1) {
    const month = months[i % months.length];
    const day = String((i * 7) % 28 + 1).padStart(2, '0');
    const amountInt = 1000 + ((i * 7919) % 90000);
    rows.push({
      // id không đơn điệu theo ngày để kiểm thứ tự (date, id)
      id: (id++ * 37) % 1009,
      date: `${month}-${day}`,
      type: TYPES[i % TYPES.length],
      status: STATUSES[(i >> 1) % STATUSES.length],
      amount: `${amountInt}${AMOUNT_CENTS[i % AMOUNT_CENTS.length]}`,
      cash_account_id: ACCOUNT_IDS[i % ACCOUNT_IDS.length],
      reference_type: REF_TYPES[i % REF_TYPES.length],
      reference_code: `REF-${i}`,
      description: `Giao dịch test ${i}`,
      partner_name: 'Đối tác Test',
      is_accounting: i % 2 === 0,
      category_id: i % 3 === 0 ? 7 : null,
    });
  }
  // Biên kỳ 2026-12: đúng ngày đầu / cuối kỳ, cùng ngày khác id
  rows.push(
    { id: 2001, date: '2026-11-30', type: 'INCOME', status: 'COMPLETED', amount: '500.00', cash_account_id: 1, reference_type: null },
    { id: 2002, date: '2026-12-01', type: 'EXPENSE', status: 'COMPLETED', amount: '120.00', cash_account_id: 1, reference_type: 'SALES' },
    { id: 1999, date: '2026-12-01', type: 'INCOME', status: 'COMPLETED', amount: '80.00', cash_account_id: 1, reference_type: null },
    { id: 2003, date: '2026-12-31', type: 'INCOME', status: 'COMPLETED', amount: '42.00', cash_account_id: 2, reference_type: null },
    { id: 2004, date: '2027-01-01', type: 'INCOME', status: 'COMPLETED', amount: '9999.00', cash_account_id: 2, reference_type: null },
  );
  return rows.map((row) => ({
    description: null,
    partner_name: null,
    reference_code: null,
    is_accounting: false,
    category_id: null,
    ...row,
  }));
}

function createHarness(options: { snapshots?: any[]; accounts?: any[] } = {}) {
  const transactions = buildTransactions();
  const accounts = options.accounts ?? ACCOUNTS;
  const category = { id: 7, name: 'Danh mục Test', color: '#123456' };
  const findCalls: any[] = [];

  const transRepo: any = {
    find: jest.fn(async (opts: any = {}) => {
      findCalls.push(opts);
      let rows = transactions.filter((row) => matchWhere(row, opts.where));
      rows = [...rows].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id));
      const relations: string[] = opts.relations ?? [];
      return rows.map((row) => {
        const hydrated: any = { ...row };
        if (relations.includes('category')) hydrated.category = row.category_id === 7 ? category : null;
        if (relations.includes('cash_account')) {
          hydrated.cash_account = accounts.find((acc) => acc.id === row.cash_account_id) ?? null;
        }
        if (opts.select) {
          const projected: any = {};
          for (const key of opts.select) projected[key] = hydrated[key];
          return projected;
        }
        return hydrated;
      });
    }),
  };
  const accountRepo: any = { find: jest.fn(async () => accounts.map((acc) => ({ ...acc }))) };
  const accountingPeriodService: any = {
    getLedgerSnapshots: jest.fn(async (month: string) =>
      (options.snapshots ?? []).filter((s) => s.month <= month).sort((a, b) => (a.month < b.month ? 1 : -1))),
  };
  const service = new CashAccountsService(accountRepo, transRepo, undefined, undefined, accountingPeriodService);
  return { service, transRepo, findCalls };
}

async function runBoth(query: any, options: { snapshots?: any[]; accounts?: any[] } = {}) {
  mockForceLegacy = true;
  const legacy = createHarness(options);
  let legacyResult: any;
  let legacyError: any;
  try {
    legacyResult = await legacy.service.getLedger(query);
  } catch (e) {
    legacyError = e;
  } finally {
    mockForceLegacy = false;
  }
  const windowed = createHarness(options);
  let windowedResult: any;
  let windowedError: any;
  try {
    windowedResult = await windowed.service.getLedger(query);
  } catch (e) {
    windowedError = e;
  }
  return { legacyResult, legacyError, windowedResult, windowedError, legacy, windowed };
}

const SNAPSHOTS_PREVIOUS = [
  // snapshot kiểu mới: chỉ có tài khoản 1
  { month: '2026-10', accounts: [{ account_id: 1, closing_balance: 5000.5 }], legacy: [] },
  // snapshot kiểu cũ: tài khoản 2 + 3
  { month: '2026-09', accounts: undefined, legacy: [{ cash_account_id: 2, book_closing_balance: '700.00' }, { cash_account_id: 3, book_closing_balance: '0.00' }] },
];

describe('GOLIVE-FIX19 getLedger: windowed load == legacy full-table load', () => {
  const cases: Array<[string, any, any]> = [
    ['month 2026-12, no snapshots', { month: '2026-12' }, {}],
    ['month 2026-12, accountId=1', { month: '2026-12', accountId: 1 }, {}],
    ['month 2026-12, accountId=3 (unclassified)', { month: '2026-12', accountId: 3 }, {}],
    ['month 2026-12, excludes unclassified', { month: '2026-12', includeUnclassified: false }, {}],
    ['custom range mid-month', { dateFrom: '2026-10-10', dateTo: '2026-12-20' }, {}],
    ['custom range with time suffix', { dateFrom: '2026-11-15T00:00:00.000Z', dateTo: '2026-12-01T23:59:59Z', accountId: 2 }, {}],
    ['inverted range (dateFrom > dateTo)', { dateFrom: '2026-12-20', dateTo: '2026-11-05' }, {}],
    ['before any data', { month: '2026-07' }, {}],
    ['after all data', { month: '2027-03' }, {}],
    ['previous snapshots (cutoff per account)', { month: '2026-12' }, { snapshots: SNAPSHOTS_PREVIOUS }],
    ['previous snapshots, every account has cutoff → SQL lower bound', { month: '2026-12' }, {
      snapshots: [
        { month: '2026-10', accounts: [{ account_id: 1, closing_balance: 1 }, { account_id: 2, closing_balance: 2 }, { account_id: 3, closing_balance: 0 }, { account_id: 4, closing_balance: 0 }], legacy: [] },
        { month: '2026-09', accounts: [{ account_id: 1, closing_balance: 99 }], legacy: [] },
      ],
    }],
    ['previous snapshots with custom range', { dateFrom: '2026-11-05', dateTo: '2026-12-31', accountId: 1 }, { snapshots: SNAPSHOTS_PREVIOUS }],
    ['current legacy snapshot (frozen account 1 only)', { month: '2026-11' }, {
      snapshots: [{ month: '2026-11', accounts: undefined, legacy: [{ cash_account_id: 1, book_opening_balance: '10', book_inflow: '20', book_outflow: '5', book_closing_balance: '25' }] }, ...SNAPSHOTS_PREVIOUS],
    }],
    ['current new-style snapshot', { month: '2026-11', accountId: 2 }, {
      snapshots: [{ month: '2026-11', accounts: [{ account_id: 1, code: 'CASH', is_system: false, type: 'CASH', opening_balance: 1, inflow: 2, outflow: 3, net_change: -1, closing_balance: 0, transaction_count: 4, draft_inflow: 0, draft_outflow: 0 }, { account_id: 2, code: 'BANK', is_system: false, type: 'BANK', opening_balance: 7, inflow: 0, outflow: 0, net_change: 0, closing_balance: 7, transaction_count: 0, draft_inflow: 0, draft_outflow: 0 }], legacy: [] }],
    }],
    ['no unclassified account (null cash_account_id rows dropped)', { month: '2026-12' }, { accounts: ACCOUNTS.filter((a) => a.id !== 3) }],
    ['unknown accountId → NotFound', { month: '2026-12', accountId: 404 }, {}],
    ['invalid month falls back to legacy path', { month: '2026-13' }, {}],
    ['invalid custom date falls back to legacy path', { dateFrom: '2026-02-30', dateTo: '2026-12-31' }, {}],
  ];

  it.each(cases)('%s', async (_name, query, options) => {
    const { legacyResult, legacyError, windowedResult, windowedError, legacy } = await runBoth(query, options);
    // Đường cũ đúng là 1 lần find không where
    expect(legacy.findCalls).toHaveLength(legacyError ? 0 : 1);
    if (legacy.findCalls[0]) expect(legacy.findCalls[0].where).toBeUndefined();
    expect(windowedError?.constructor).toBe(legacyError?.constructor);
    expect(windowedError?.message).toBe(legacyError?.message);
    if (legacyResult) {
      // So phần tổng hợp trước (diff ngắn khi lệch), rồi toàn bộ.
      expect(windowedResult.totals).toStrictEqual(legacyResult.totals);
      expect(windowedResult.accounts).toStrictEqual(legacyResult.accounts);
      expect(windowedResult.transactions.length).toBe(legacyResult.transactions.length);
    }
    expect(JSON.stringify(windowedResult)).toBe(JSON.stringify(legacyResult));
    expect(windowedResult).toStrictEqual(legacyResult);
  });

  it('really narrows the query on the windowed path (no full-table find)', async () => {
    const { windowed } = await runBoth({ month: '2026-12' });
    expect(windowed.findCalls).toHaveLength(2);
    const [pre, inPeriod] = windowed.findCalls;
    expect(pre.where.status).toBe('COMPLETED');
    expect(pre.where.date).toBeInstanceOf(FindOperator);
    expect(pre.relations).toBeUndefined();
    expect(pre.select).toEqual(['id', 'date', 'type', 'status', 'amount', 'cash_account_id', 'reference_type']);
    expect(inPeriod.where.date.type).toBe('between');
    expect(inPeriod.where.date.value).toEqual(['2026-12-01', '2026-12-31']);
    for (const call of windowed.findCalls) expect(call.where).toBeDefined();
  });

  it('uses the earliest locked month as SQL lower bound only when every account has one', async () => {
    const { windowed } = await runBoth({ month: '2026-12' }, {
      snapshots: [{ month: '2026-10', accounts: ACCOUNTS.map((a) => ({ account_id: a.id, closing_balance: 0 })), legacy: [] }],
    });
    const pre = windowed.findCalls[0];
    expect(pre.where.date.type).toBe('and');
    expect(pre.where.date.value[0].value).toBe('2026-11-01');

    const partial = await runBoth({ month: '2026-12' }, { snapshots: SNAPSHOTS_PREVIOUS.slice(0, 1) });
    expect(partial.windowed.findCalls[0].where.date.type).toBe('lessThan');
  });

  it('skips the pre-period load when the current month has a new-style snapshot', async () => {
    const { windowed } = await runBoth({ month: '2026-11' }, {
      snapshots: [{ month: '2026-11', accounts: [], legacy: [] }],
    });
    expect(windowed.findCalls).toHaveLength(1);
    expect(windowed.findCalls[0].where.date.type).toBe('between');
  });
});

describe('GOLIVE-FIX19 ledger-window helpers', () => {
  it('isSqlComparableDate accepts only real YYYY-MM-DD dates', () => {
    expect(isSqlComparableDate('2026-12-31')).toBe(true);
    expect(isSqlComparableDate('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-05', '0999-01-01', '', undefined, null, '2026-12-31T00:00']) {
      expect(isSqlComparableDate(bad as any)).toBe(false);
    }
  });

  it('firstDayOfNextMonth matches the string-slice month comparison', () => {
    expect(firstDayOfNextMonth('2026-12')).toBe('2027-01-01');
    expect(firstDayOfNextMonth('2026-01')).toBe('2026-02-01');
    const cutoff = '2026-10';
    for (const date of ['2026-10-31', '2026-11-01', '2026-09-30', '2027-01-15']) {
      expect(date.slice(0, 7) > cutoff).toBe(date >= firstDayOfNextMonth(cutoff));
    }
    expect(isLedgerMonthKey('2026-12')).toBe(true);
    expect(isLedgerMonthKey('2026-13')).toBe(false);
    expect(isLedgerMonthKey(undefined)).toBe(false);
  });
});

describe('GOLIVE-FIX19 getPeriodDetail: in-period load == legacy full-table load', () => {
  function createPeriodService(ignoreWhere: boolean, existing: any, recons: any[]) {
    mockForceLegacy = ignoreWhere;
    const harness = createHarness({ snapshots: SNAPSHOTS_PREVIOUS });
    const originalFind = harness.transRepo.find;
    const transRepo: any = {
      find: jest.fn(async (opts: any = {}) => originalFind(ignoreWhere ? { ...opts, where: undefined } : opts)),
    };
    const ledgerService: any = {
      getLedger: async (query: any, manager: any) => {
        mockForceLegacy = ignoreWhere;
        try {
          return await harness.service.getLedger(query, manager);
        } finally {
          mockForceLegacy = false;
        }
      },
    };
    const periodRepo: any = { findOne: jest.fn(async () => existing) };
    const reconRepo: any = { find: jest.fn(async () => recons) };
    const service = new AccountingPeriodService(periodRepo, reconRepo, transRepo, ledgerService);
    mockForceLegacy = false;
    return { service, transRepo };
  }

  const cases: Array<[string, string, any, any[]]> = [
    ['open period without record', '2026-12', null, []],
    ['open period with reconciliation', '2026-11', { id: 5, status: 'OPEN', period_key: '2026-11' }, [{ cash_account_id: 1, actual_closing_balance: '123.45', note: 'Ghi chú test' }]],
    ['locked period uses frozen recon values', '2026-12', { id: 6, status: 'LOCKED', period_key: '2026-12' }, [{ cash_account_id: 2, book_opening_balance: '1', book_inflow: '2', book_outflow: '3', book_closing_balance: '0', actual_closing_balance: '0' }]],
    ['period with no transactions', '2025-05', null, []],
  ];

  it.each(cases)('%s', async (_name, key, existing, recons) => {
    const legacy = createPeriodService(true, existing, recons);
    const legacyResult = await legacy.service.getPeriodDetail(key);
    const windowed = createPeriodService(false, existing, recons);
    const windowedResult = await windowed.service.getPeriodDetail(key);

    expect(windowedResult).toStrictEqual(legacyResult);
    expect(JSON.stringify(windowedResult)).toBe(JSON.stringify(legacyResult));
    const detailCall = windowed.transRepo.find.mock.calls.find((c: any[]) => c[0]?.relations?.length === 1);
    expect(detailCall[0].where.date.type).toBe('between');
    expect(windowedResult.checks.draft_cash_count + windowedResult.checks.unclassified_cash_count)
      .toBe(legacyResult.checks.draft_cash_count + legacyResult.checks.unclassified_cash_count);
  });

  it('period 2026-12 actually exercises draft and unclassified counters', async () => {
    const windowed = createPeriodService(false, null, []);
    const result = await windowed.service.getPeriodDetail('2026-12');
    expect(result.checks.draft_cash_count).toBeGreaterThan(0);
    expect(result.checks.unclassified_cash_count).toBeGreaterThan(0);
  });
});
