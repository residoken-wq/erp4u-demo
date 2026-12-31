import 'reflect-metadata';
import { PERMISSION_KEY, RBAC_KEY } from '../../auth/permissions.decorator';
import { DELIVERIES_LIST_LIMIT, ShippingController } from '../shipping.controller';

type MockDelivery = {
  id: number;
  code: string;
  order_id: number;
  delivery_date: string;
  created_at: Date;
  status: string;
  email_sent: boolean;
  note: string;
  attachments: string[];
  delivery_address: string;
  contact_name: string;
  contact_phone: string;
  shipping_carrier: string | null;
  shipping_provider: string | null;
  tracking_code: string;
  shipping_cost: number;
  pick_money: number;
  is_freeship: number;
  weight_gram: number;
  package_count: number;
  items: any[];
  sales_order: {
    id: number;
    order_code: string;
    status: string;
    total_amount: number;
    paid_amount: number;
    customer_id: number;
    customer_name: string;
    customer: { id: number; name: string; phone: string; address: string };
    items: any[];
  };
};

function makeDeliveries(count: number): MockDelivery[] {
  const providers = ['GHTK', 'LALAMOVE', 'OTHER'] as const;
  const statuses = ['PENDING_EXPORT', 'SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED'];
  return Array.from({ length: count }, (_, idx) => {
    const id = idx + 1;
    const provider = providers[idx % providers.length];
    const carrier =
      provider === 'GHTK'
        ? 'GHTK'
        : provider === 'LALAMOVE'
          ? 'LALAMOVE'
          : idx % 2 === 0
            ? 'Chành xe Demo'
            : null;
    const day = String((idx % 28) + 1).padStart(2, '0');
    const month = idx < 300 ? '12' : '11';
    return {
      id,
      code: `DO-${String(id).padStart(4, '0')}`,
      order_id: 1000 + id,
      delivery_date: `2026-${month}-${day}`,
      created_at: new Date(Date.UTC(2026, month === '12' ? 11 : 10, (idx % 28) + 1, 0, 0, id)),
      status: statuses[idx % statuses.length],
      email_sent: false,
      note: '',
      attachments: [],
      delivery_address: 'Địa chỉ Demo',
      contact_name: `Người nhận Demo ${id}`,
      contact_phone: '0900000001',
      shipping_carrier: carrier,
      shipping_provider: provider,
      tracking_code: `VD-${id}`,
      shipping_cost: 10000 + (id % 7) * 5000,
      pick_money: id % 3 === 0 ? 50000 + id * 100 : 0,
      is_freeship: 1,
      weight_gram: 500,
      package_count: 1,
      items: [{ id: id * 10, sku: 'SKU-DEMO-01', quantity: 2 }],
      sales_order: {
        id: 1000 + id,
        order_code: `SO-${String(id).padStart(4, '0')}`,
        status: 'CONFIRMED',
        total_amount: 500000,
        paid_amount: 0,
        customer_id: 2000 + id,
        customer_name: `Khách hàng Demo ${id}`,
        customer: {
          id: 2000 + id,
          name: `Khách hàng Demo ${id}`,
          phone: '0900000001',
          address: 'Địa chỉ Demo',
        },
        items: [{ sku: 'SKU-DEMO-01', unit_price: 250000, quantity: 2, product: { name: 'SP Demo', unit: 'Bộ' } }],
      },
    };
  });
}

function handComputeSummary(rows: MockDelivery[]) {
  return {
    total_count: rows.length,
    ghtk_count: rows.filter(
      (d) => (d.shipping_carrier || '').toUpperCase().includes('GHTK') || d.shipping_provider === 'GHTK',
    ).length,
    lalamove_count: rows.filter(
      (d) => (d.shipping_carrier || '').toUpperCase().includes('LALAMOVE') || d.shipping_provider === 'LALAMOVE',
    ).length,
    other_count: rows.filter(
      (d) =>
        !(d.shipping_carrier || '').toUpperCase().includes('GHTK') &&
        !(d.shipping_carrier || '').toUpperCase().includes('LALAMOVE'),
    ).length,
    total_shipping_cost: rows.reduce((sum, d) => sum + (Number(d.shipping_cost) || 0), 0),
    total_pick_money: rows.reduce((sum, d) => sum + (Number(d.pick_money) || 0), 0),
  };
}

function createInMemoryHarness(allRows: MockDelivery[], ownerScopePredicate?: { sql: string; parameters: Record<string, any> } | null) {
  const createdQbs: any[] = [];

  const applyClause = (rows: MockDelivery[], sql: string, params: Record<string, any> = {}) => {
    if (sql.includes("UPPER(d.shipping_carrier) LIKE '%GHTK%'")) {
      return rows.filter(
        (d) =>
          (d.shipping_carrier || '').toUpperCase().includes('GHTK') ||
          (d.shipping_provider || '').toUpperCase() === 'GHTK',
      );
    }
    if (sql.includes("UPPER(d.shipping_carrier) LIKE '%LALAMOVE%'")) {
      return rows.filter(
        (d) =>
          (d.shipping_carrier || '').toUpperCase().includes('LALAMOVE') ||
          (d.shipping_provider || '').toUpperCase() === 'LALAMOVE',
      );
    }
    if (sql.includes("NOT LIKE '%GHTK%'") && sql.includes("d.shipping_provider = 'OTHER'")) {
      return rows.filter(
        (d) =>
          !(d.shipping_carrier || '').toUpperCase().includes('GHTK') &&
          !(d.shipping_carrier || '').toUpperCase().includes('LALAMOVE') &&
          (d.shipping_provider == null || d.shipping_provider === 'OTHER'),
      );
    }
    if (sql === 'd.status = :status') {
      return rows.filter((d) => d.status === params.status);
    }
    if (sql === 'd.delivery_date >= :startDate') {
      return rows.filter((d) => d.delivery_date >= params.startDate);
    }
    if (sql === 'd.delivery_date <= :endDate') {
      return rows.filter((d) => d.delivery_date <= params.endDate);
    }
    if (sql.includes('LOWER(so.order_code) LIKE :term')) {
      const needle = String(params.term || '').replace(/^%|%$/g, '');
      return rows.filter((d) =>
        [
          d.sales_order?.order_code,
          d.code,
          d.tracking_code,
          d.sales_order?.customer?.name,
          d.sales_order?.customer_name,
          d.contact_name,
          d.contact_phone,
        ].some((v) => String(v || '').toLowerCase().includes(needle)),
      );
    }
    if (sql === 'd.id IN (:...pageIds)') {
      const set = new Set<number>(params.pageIds || []);
      return rows.filter((d) => set.has(d.id));
    }
    if (ownerScopePredicate && sql === ownerScopePredicate.sql) {
      return rows.filter((d) => d.sales_order?.customer_id === ownerScopePredicate.parameters.ownerId);
    }
    return rows;
  };

  const makeQb = () => {
    const clauses: Array<{ sql: string; params?: Record<string, any> }> = [];
    const orderCols: Array<{ col: string; dir: 'ASC' | 'DESC' }> = [];
    let limitNum: number | undefined;
    const joins: string[] = [];
    const selectJoins: string[] = [];

    const runFilteredSorted = () => {
      let current = [...allRows];
      for (const c of clauses) {
        current = applyClause(current, c.sql, c.params);
      }
      if (orderCols.length > 0) {
        current.sort((a, b) => {
          for (const o of orderCols) {
            const getVal = (row: MockDelivery) => {
              if (o.col === 'd.created_at') return row.created_at.getTime();
              if (o.col === 'd.delivery_date') return row.delivery_date;
              return row.id;
            };
            const av = getVal(a);
            const bv = getVal(b);
            if (av < bv) return o.dir === 'ASC' ? -1 : 1;
            if (av > bv) return o.dir === 'ASC' ? 1 : -1;
          }
          return 0;
        });
      }
      return current;
    };

    const qb: any = {
      _joins: joins,
      _selectJoins: selectJoins,
      _clauses: clauses,
      _orderCols: orderCols,
      get _limit() {
        return limitNum;
      },
      leftJoin: jest.fn((rel: string) => {
        joins.push(rel);
        return qb;
      }),
      leftJoinAndSelect: jest.fn((rel: string) => {
        selectJoins.push(rel);
        return qb;
      }),
      andWhere: jest.fn((sql: string, params?: Record<string, any>) => {
        clauses.push({ sql, params });
        return qb;
      }),
      where: jest.fn((sql: string, params?: Record<string, any>) => {
        clauses.push({ sql, params });
        return qb;
      }),
      select: jest.fn(() => qb),
      addSelect: jest.fn(() => qb),
      orderBy: jest.fn((col: string, dir: 'ASC' | 'DESC' = 'ASC') => {
        orderCols.length = 0;
        orderCols.push({ col, dir });
        return qb;
      }),
      addOrderBy: jest.fn((col: string, dir: 'ASC' | 'DESC' = 'ASC') => {
        orderCols.push({ col, dir });
        return qb;
      }),
      limit: jest.fn((n: number) => {
        limitNum = n;
        return qb;
      }),
      getRawOne: jest.fn(async () => {
        const filtered = runFilteredSorted();
        const s = handComputeSummary(filtered);
        return {
          total_count: String(s.total_count),
          ghtk_count: String(s.ghtk_count),
          lalamove_count: String(s.lalamove_count),
          other_count: String(s.other_count),
          total_shipping_cost: String(s.total_shipping_cost),
          total_pick_money: String(s.total_pick_money),
        };
      }),
      getRawMany: jest.fn(async () => {
        const rows = runFilteredSorted();
        const sliced = limitNum !== undefined ? rows.slice(0, limitNum) : rows;
        return sliced.map((r) => ({ id: r.id }));
      }),
      getMany: jest.fn(async () => {
        const rows = runFilteredSorted();
        return limitNum !== undefined ? rows.slice(0, limitNum) : rows;
      }),
    };

    createdQbs.push(qb);
    return qb;
  };

  const deliveryRepo: any = {
    createQueryBuilder: jest.fn(() => makeQb()),
    find: jest.fn(async () => []),
  };
  const transRepo: any = {
    find: jest.fn(async () => []),
  };
  const ownerScope: any = ownerScopePredicate
    ? { predicate: jest.fn(async () => ownerScopePredicate) }
    : undefined;

  const controller = new ShippingController(
    null as any,
    null as any,
    null as any,
    deliveryRepo,
    transRepo,
    undefined,
    ownerScope,
  );

  return { controller, createdQbs, deliveryRepo };
}

describe('ShippingController.getAllDeliveries limit_mode=1 cap & summary', () => {
  it('returns 500 newest items by (delivery_date, created_at, id), truncated=true, and SQL summary matching hand-computed total over > 500 rows', async () => {
    const dataset = makeDeliveries(525);
    const expectedSummary = handComputeSummary(dataset);
    const { controller, createdQbs } = createInMemoryHarness(dataset);

    const res: any = await controller.getAllDeliveries(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { user: { groupId: 1 } },
      '1',
    );

    expect(res.limit).toBe(DELIVERIES_LIST_LIMIT);
    expect(res.truncated).toBe(true);
    expect(res.items).toHaveLength(DELIVERIES_LIST_LIMIT);
    expect(res.summary).toEqual(expectedSummary);
    expect(res.summary.total_count).toBe(525);
    // Vận đơn đã huỷ không cộng cước và tiền thu hộ.
    const sums = createdQbs[0].addSelect.mock.calls.filter(([, name]: string[]) => name?.startsWith('total_'));
    expect(sums.map(([, name]: string[]) => name)).toEqual(['total_shipping_cost', 'total_pick_money']);
    for (const [sql] of sums) {
      expect(sql).toMatch(/shipping_status_id = -1 OR .*'CANCELED'.* THEN 0 ELSE/);
    }

    // Cùng thứ tự với bản đủ: (delivery_date DESC, created_at DESC, id DESC)
    const expectedTopIds = [...dataset]
      .sort((a, b) => b.delivery_date.localeCompare(a.delivery_date) || b.created_at.getTime() - a.created_at.getTime() || b.id - a.id)
      .slice(0, DELIVERIES_LIST_LIMIT)
      .map((d) => d.id);
    expect(res.items.map((d: any) => d.id)).toEqual(expectedTopIds);

    // Verify ID pagination runs BEFORE loading line items (detailQb)
    expect(createdQbs).toHaveLength(3);
    const [, idQb, detailQb] = createdQbs;
    expect(idQb._selectJoins).toEqual([]);
    expect(idQb.select).toHaveBeenCalledWith('d.id', 'id');
    expect(idQb.orderBy).toHaveBeenCalledWith('d.delivery_date', 'DESC');
    expect(idQb.addOrderBy).toHaveBeenCalledWith('d.created_at', 'DESC');
    expect(idQb.addOrderBy).toHaveBeenCalledWith('d.id', 'DESC');
    expect(idQb.limit).toHaveBeenCalledWith(DELIVERIES_LIST_LIMIT + 1);

    expect(detailQb._selectJoins).toContain('d.items');
    expect(detailQb.where).toHaveBeenCalledWith('d.id IN (:...pageIds)', {
      pageIds: expectedTopIds,
    });
  });

  it.each([0, 12, DELIVERIES_LIST_LIMIT])(
    'sets truncated=false when filtered dataset has %i rows (<= 500)',
    async (count) => {
      const dataset = makeDeliveries(count);
      const expectedSummary = handComputeSummary(dataset);
      const { controller, createdQbs } = createInMemoryHarness(dataset);

      const res: any = await controller.getAllDeliveries(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { user: { groupId: 1 } },
        '1',
      );

      expect(res.truncated).toBe(false);
      expect(res.limit).toBe(DELIVERIES_LIST_LIMIT);
      expect(res.items).toHaveLength(count);
      expect(res.summary).toEqual(expectedSummary);

      if (count === 0) {
        // Skips detail query when no IDs match
        expect(createdQbs).toHaveLength(2);
      } else {
        expect(createdQbs).toHaveLength(3);
      }
    },
  );

  it('preserves carrier, status, date range, and search filters for both items and summary', async () => {
    const dataset = makeDeliveries(600);
    const { controller } = createInMemoryHarness(dataset);

    const res: any = await controller.getAllDeliveries(
      'GHTK',
      'DELIVERED',
      'SO-0',
      '2026-12-01',
      '2026-12-28',
      { user: { groupId: 1 } },
      '1',
    );

    const filteredExpected = dataset.filter(
      (d) =>
        ((d.shipping_carrier || '').toUpperCase().includes('GHTK') ||
          (d.shipping_provider || '').toUpperCase() === 'GHTK') &&
        d.status === 'DELIVERED' &&
        d.delivery_date >= '2026-12-01' &&
        d.delivery_date <= '2026-12-28' &&
        d.sales_order.order_code.toLowerCase().includes('so-0'),
    );

    expect(res.summary).toEqual(handComputeSummary(filteredExpected));
    expect(res.items).toHaveLength(Math.min(filteredExpected.length, DELIVERIES_LIST_LIMIT));
    expect(res.truncated).toBe(filteredExpected.length > DELIVERIES_LIST_LIMIT);
  });

  it('preserves legacy { data, stats } response without limit_mode', async () => {
    const dataset = makeDeliveries(510);
    const expectedStats = handComputeSummary(dataset);
    const { controller } = createInMemoryHarness(dataset);

    const res: any = await controller.getAllDeliveries(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { user: { groupId: 1 } },
    );

    expect(res.data).toHaveLength(510);
    expect(res.stats).toEqual(expectedStats);
    expect(res.items).toBeUndefined();
    expect(res.truncated).toBeUndefined();
  });

  it('keeps route permissions on GET /shipping/deliveries unchanged', () => {
    const handler = ShippingController.prototype.getAllDeliveries;
    const rbacRule = Reflect.getMetadata(RBAC_KEY, handler);
    const legacyPerm = Reflect.getMetadata(PERMISSION_KEY, handler);

    expect(rbacRule).toEqual({
      tier: 'PERM',
      any: [
        { module: 'SALES', action: 'view' },
        { module: 'INVENTORY', action: 'view' },
      ],
    });
    expect(legacyPerm).toEqual({
      any: [
        { moduleCode: 'SALES', action: 'can_view' },
        { moduleCode: 'INVENTORY', action: 'can_view' },
      ],
    });
  });

  it('áp lại phạm vi người bán khi đọc chi tiết (không chỉ lọc theo ID)', async () => {
    const dataset = makeDeliveries(30);
    const ownerId = dataset[0].sales_order?.customer_id;
    const scope = { sql: 'owner_scope_test', parameters: { ownerId } };
    const { controller, createdQbs } = createInMemoryHarness(dataset, scope as any);

    const res: any = await controller.getAllDeliveries(undefined, undefined, undefined, undefined, undefined, { user: { id: 9, groupId: 1 } }, '1');

    const [summaryQb, idQb, detailQb] = createdQbs;
    expect(summaryQb.andWhere).toHaveBeenCalledWith(scope.sql, scope.parameters);
    expect(idQb.andWhere).toHaveBeenCalledWith(scope.sql, scope.parameters);
    expect(detailQb.andWhere).toHaveBeenCalledWith(scope.sql, scope.parameters);
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.every((d: any) => dataset.find((r) => r.id === d.id)?.sales_order?.customer_id === ownerId)).toBe(true);
  });
});
