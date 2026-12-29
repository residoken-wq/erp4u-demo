/**
 * GOLIVE-FIX19: truy vấn lead trong báo cáo bán hàng không còn tải toàn bộ lead (mọi cột) lên RAM.
 * - calculateScorecardData: chỉ lead đã gán người phụ trách, 3 cột id/assigned_to_id/history.
 * - calculateForecastData: loại WON/LOST trong SQL (giữ lead_status NULL), 3 cột id/lead_status/potential_value.
 * So sánh với đường cũ (find chỉ lọc type=LEAD [+ assigned_to_id], trả đủ cột) trên cùng dữ liệu giả.
 */
import { FindOperator } from 'typeorm';
import { SalesService } from '../sales.service';

function matchOperand(value: any, cond: any): boolean {
  if (cond instanceof FindOperator) {
    const op: any = cond;
    switch (op.type) {
      case 'in':
        return value != null && op.value.includes(value);
      case 'isNull':
        return value == null;
      case 'not':
        // SQL: NOT (NULL IN (...)) là NULL → loại; NOT (x IS NULL) là true khi x có giá trị
        // `.value` của Not(...) trả giá trị đã bóc của toán tử con → dùng `_value` để lấy toán tử con
        if (op._value?.type === 'isNull') return value != null;
        if (value == null) return false;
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

const STATUSES = [null, '', 'NEW', 'CONTACTED', 'QUALIFIED', 'SAMPLE_APPROVED', 'NEGOTIATION', 'WON', 'LOST', 'FOO'];
const ASSIGNEES = [null, 0, 1, 2, 1, 3];
const VALUES = ['1000000.00', null, '2500000.50', '0', '777777.77', '12345678.90'];

function buildCustomers() {
  const rows: any[] = [];
  for (let i = 1; i <= 90; i += 1) {
    const history = i % 7 === 0
      ? null
      : Array.from({ length: i % 5 }, (_, k) => ({
        date: k % 2 === 0 ? `2026-12-${String((i + k) % 28 + 1).padStart(2, '0')}T08:00:00Z` : `2026-10-0${(k % 9) + 1}T08:00:00Z`,
        action: 'Gọi điện test',
      }));
    rows.push({
      id: i,
      type: i % 9 === 0 ? 'CUSTOMER' : 'LEAD',
      name: `Học viên Test ${String(i).padStart(2, '0')}`,
      phone: '0900000000',
      email: `lead${i}@example.com`,
      lead_status: STATUSES[i % STATUSES.length],
      assigned_to_id: ASSIGNEES[i % ASSIGNEES.length],
      potential_value: VALUES[i % VALUES.length],
      history,
    });
  }
  return rows;
}

function chain(result: { rawMany?: any[]; many?: any[]; rawOne?: any; count?: number } = {}): any {
  const target: any = {
    getRawMany: async () => result.rawMany ?? [],
    getMany: async () => result.many ?? [],
    getRawOne: async () => result.rawOne ?? { total: 0 },
    getCount: async () => result.count ?? 0,
  };
  const proxy: any = new Proxy(target, {
    get: (obj, prop) => (prop in obj ? obj[prop] : () => proxy),
  });
  return proxy;
}

function createService(mode: 'legacy' | 'new') {
  const customers = buildCustomers();
  const calls: any[] = [];
  const customerRepo: any = {
    find: jest.fn(async (opts: any) => {
      calls.push(opts);
      if (mode === 'legacy') {
        // Đường cũ: where { type: 'LEAD', [assigned_to_id] }, mọi cột
        const legacyWhere = { type: 'LEAD', ...(opts?.where?.assigned_to_id && !(opts.where.assigned_to_id instanceof FindOperator)
          ? { assigned_to_id: opts.where.assigned_to_id }
          : Array.isArray(opts?.where) && typeof opts.where[0].assigned_to_id === 'number'
            ? { assigned_to_id: opts.where[0].assigned_to_id }
            : {}) };
        return customers.filter((c) => matchWhere(c, legacyWhere)).map((c) => ({ ...c }));
      }
      return customers
        .filter((c) => matchWhere(c, opts.where))
        .map((c) => {
          if (!opts.select) return { ...c };
          const projected: any = {};
          for (const key of opts.select) projected[key] = c[key];
          return projected;
        });
    }),
    createQueryBuilder: jest.fn(() => chain()),
  };
  const users = [
    { id: 1, full_name: 'Nhân viên Test 01' },
    { id: 2, username: 'test02' },
    { id: 3, full_name: 'Nhân viên Test 03' },
    { id: 4, full_name: 'Nhân viên Test 04' },
  ];
  const service: any = new (SalesService as any)();
  Object.assign(service, {
    customerRepo,
    orderRepo: { createQueryBuilder: jest.fn(() => chain()) },
    userRepo: { find: jest.fn(async (opts?: any) => (opts?.where?.id ? users.filter((u) => u.id === opts.where.id) : users)) },
    targetRepo: { find: jest.fn(async () => [{ user_id: 4, target_revenue: '1000', target_leads: 2, target_activities: 3 }]) },
  });
  jest.spyOn(service, 'getNetSalesRevenue').mockResolvedValue(1234567.5);
  jest.spyOn(service, 'getNetSalesRevenueByMonth').mockResolvedValue(new Map());
  return { service, calls };
}

describe('GOLIVE-FIX19 SalesService LEAD queries: narrowed SQL == legacy full load', () => {
  const start = new Date('2026-12-01T00:00:00Z');
  const end = new Date('2026-12-31T23:59:59Z');

  it.each([[undefined], [1], [2], [3]])('calculateScorecardData (assignedToId=%s)', async (assignedToId) => {
    const legacy = createService('legacy');
    const narrowed = createService('new');
    const legacyResult = await legacy.service.calculateScorecardData(start, end, assignedToId);
    const newResult = await narrowed.service.calculateScorecardData(start, end, assignedToId);
    expect(newResult).toStrictEqual(legacyResult);
    expect(legacyResult.some((u: any) => u.activities > 0)).toBe(true);

    const opts = narrowed.calls[0];
    expect(opts.select).toEqual(['id', 'assigned_to_id', 'history']);
    expect(opts.where.type).toBe('LEAD');
    if (assignedToId) expect(opts.where.assigned_to_id).toBe(assignedToId);
    else expect(opts.where.assigned_to_id).toBeInstanceOf(FindOperator);
  });

  it.each([[undefined], [1], [2], [3]])('calculateForecastData (assignedToId=%s)', async (assignedToId) => {
    const legacy = createService('legacy');
    const narrowed = createService('new');
    const legacyResult = await legacy.service.calculateForecastData(assignedToId);
    const newResult = await narrowed.service.calculateForecastData(assignedToId);
    expect(newResult).toStrictEqual(legacyResult);

    const opts = narrowed.calls[0];
    expect(opts.select).toEqual(['id', 'lead_status', 'potential_value']);
    expect(Array.isArray(opts.where)).toBe(true);
    // lead WON/LOST không còn được tải; lead_status NULL vẫn được giữ
    const loaded = await narrowed.service.customerRepo.find.mock.results[0].value;
    expect(loaded.some((l: any) => l.lead_status === 'WON' || l.lead_status === 'LOST')).toBe(false);
    if (!assignedToId) expect(loaded.some((l: any) => l.lead_status == null)).toBe(true);
    expect(loaded.every((l: any) => !('phone' in l))).toBe(true);
  });
});
