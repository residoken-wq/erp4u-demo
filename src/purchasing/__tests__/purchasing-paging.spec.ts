import { BadRequestException, ExecutionContext, CallHandler } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of, lastValueFrom } from 'rxjs';
import { PurchasingController, parsePurchasingPageQuery } from '../purchasing.controller';
import { PurchasingService } from '../purchasing.service';
import { POStatus, POType } from '../entities/purchase-order.entity';
import { CostVisibilityInterceptor } from '../../auth/cost-visibility';

describe('parsePurchasingPageQuery', () => {
  it('returns null when page is omitted (keeps legacy mode)', () => {
    expect(parsePurchasingPageQuery({ lite: '1', status: 'DRAFT', supplier_id: '5' })).toBeNull();
  });

  it('parses defaults and full filter/sort options', () => {
    expect(parsePurchasingPageQuery({ page: '2' })).toEqual({
      page: 2,
      pageSize: 20,
      q: '',
      sort: 'created_at:desc',
      hideDelivered: false,
    });

    expect(
      parsePurchasingPageQuery({
        page: '1',
        page_size: '100',
        q: '  NCC Demo  ',
        sort: 'po_code:asc',
        status: 'DRAFT, SENT',
        supplier_id: '12',
        type: 'OUTSOURCING',
        hide_delivered: '1',
        date_from: '2026-05-01',
        date_to: '2026-05-31',
      }),
    ).toEqual({
      page: 1,
      pageSize: 100,
      q: '  NCC Demo  ',
      sort: 'po_code:asc',
      statuses: [POStatus.DRAFT, POStatus.SENT],
      supplierId: 12,
      type: POType.OUTSOURCING,
      hideDelivered: true,
      dateFrom: '2026-05-01',
      dateTo: '2026-05-31',
    });

    expect(parsePurchasingPageQuery({ page: '1', supplier_id: 'none', supplier_groups: '1' })).toEqual({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'created_at:desc',
      supplierId: null,
      hideDelivered: false,
      withSupplierGroups: true,
    });

    expect(parsePurchasingPageQuery({ page: '1', type: 'ALL', hide_delivered: 'false', supplier_groups: '0' })).toEqual({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'created_at:desc',
      hideDelivered: false,
    });
  });

  it.each([
    [{ page: '0' }],
    [{ page: '-1' }],
    [{ page: '1.5' }],
    [{ page: 'abc' }],
    [{ page: '' }],
    [{ page: ['1', '2'] as any }],
    [{ page: '1', lite: '1' }],
    [{ page: '1', page_size: '0' }],
    [{ page: '1', page_size: '101' }],
    [{ page: '1', page_size: 'x' }],
    [{ page: '1', page_size: '' }],
    [{ page: '1', q: 'x'.repeat(201) }],
    [{ page: '1', q: ['a'] as any }],
    [{ page: '1', sort: 'name:asc' }],
    [{ page: '1', sort: 'id' }],
    [{ page: '1', sort: 'created_at:up' }],
    [{ page: '1', status: 'NOPE' }],
    [{ page: '1', status: ',' }],
    [{ page: '1', status: ['DRAFT'] as any }],
    [{ page: '1', supplier_id: '0' }],
    [{ page: '1', supplier_id: '-3' }],
    [{ page: '1', supplier_id: 'abc' }],
    [{ page: '1', supplier_id: 'NONE' }],
    [{ page: '1', type: 'INVALID' }],
    [{ page: '1', hide_delivered: 'yes' }],
    [{ page: '1', supplier_groups: 'yes' }],
    [{ page: '1', date_from: '2026/05/01' }],
    [{ page: '1', date_from: '2026-02-30' }],
    [{ page: '1', date_to: '2026-13-01' }],
    [{ page: '1', date_from: '2026-05-10', date_to: '2026-05-01' }],
  ])('rejects invalid query %j with 400 BadRequestException', (raw) => {
    expect(() => parsePurchasingPageQuery(raw as any)).toThrow(BadRequestException);
  });
});

describe('PurchasingController.findAll + CostVisibilityInterceptor', () => {
  it('without page keeps legacy getAllPOs call unchanged', async () => {
    const legacyRows = [{ id: 1, po_code: 'PO-01' }];
    const s: any = { getAllPOs: jest.fn().mockResolvedValue(legacyRows), findPage: jest.fn() };
    const c = new PurchasingController(s);

    const out = await c.findAll('1', 'DRAFT,SENT', '7');
    expect(out).toBe(legacyRows);
    expect(s.getAllPOs).toHaveBeenCalledWith({
      lite: true,
      status: ['DRAFT', 'SENT'],
      supplier_id: 7,
    });
    expect(s.findPage).not.toHaveBeenCalled();
  });

  it('with page delegates to findPage and applies @CostVisible stripping inside { items }', async () => {
    const pageData = {
      items: [
        {
          id: 10,
          po_code: 'PO-DEMO-01',
          type: POType.MATERIAL,
          status: POStatus.SENT,
          total_amount: 1500000,
          supplier: { id: 3, name: 'NCC Demo 01' },
          items: [
            {
              id: 1,
              po_id: 10,
              material_id: 50,
              quantity: 20,
              unit_price: 50000,
              subtotal: 1000000,
              material: { id: 50, code: 'MAT-01', name: 'Vải Demo', cost_per_unit: 50000, cost_price: 50000 },
            },
            {
              id: 2,
              po_id: 10,
              product_id: 100,
              quantity: 5,
              unit_price: 100000,
              subtotal: 500000,
              product: { id: 100, sku: 'SP-01', name: 'SP Demo', base_price: 250000, cost_price: 120000, profit_margin: 35 },
            },
          ],
          pfo: {
            id: 5,
            code: 'PFO-005',
            sales_order: {
              id: 20,
              order_code: 'SO-020',
              total_amount: 3000000,
              total_cost: 1800000,
              customer_name: 'Khách hàng Demo 01',
              customer: { id: 1, name: 'Khách hàng Demo 01' },
            },
          },
        },
      ],
      total: 12,
    };

    const makeCtx = (): ExecutionContext =>
      ({
        getHandler: () => PurchasingController.prototype.findAll,
        getClass: () => PurchasingController,
        switchToHttp: () => ({
          getRequest: () => ({ method: 'GET', user: { id: 1, groupId: 2 } }),
        }),
      }) as any;

    // Fresh deep clone per call because stripCostFields mutates objects in place
    const sNoCost: any = {
      getAllPOs: jest.fn(),
      findPage: jest.fn().mockImplementation(async () => JSON.parse(JSON.stringify(pageData))),
    };
    const cNoCost = new PurchasingController(sNoCost);
    const noCostInterceptor = new CostVisibilityInterceptor(new Reflector(), {
      canViewCostPrice: jest.fn().mockResolvedValue(false),
      canViewPurchaseCost: jest.fn().mockResolvedValue(false),
    } as any);
    const rawResult = await cNoCost.findAll(undefined, undefined, 'none', '1', '10', undefined, undefined, undefined, undefined, undefined, undefined, '1');
    const obsNoCost$ = await noCostInterceptor.intercept(makeCtx(), {
      handle: () => of(rawResult),
    } as CallHandler);
    const stripped: any = await lastValueFrom(obsNoCost$);

    expect(sNoCost.getAllPOs).not.toHaveBeenCalled();
    expect(sNoCost.findPage).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 10, supplierId: null, withSupplierGroups: true }));
    expect(stripped.total).toBe(12);
    expect(stripped.items[0].po_code).toBe('PO-DEMO-01');
    expect(stripped.items[0].items[0]).not.toHaveProperty('unit_price');
    expect(stripped.items[0].items[0].material).not.toHaveProperty('cost_per_unit');
    expect(stripped.items[0].items[0].material).not.toHaveProperty('cost_price');
    expect(stripped.items[0].items[1].product).not.toHaveProperty('cost_price');
    expect(stripped.items[0].items[1].product).not.toHaveProperty('profit_margin');
    expect(stripped.items[0].pfo.sales_order).not.toHaveProperty('total_cost');
    expect(stripped.items[0].pfo.sales_order.customer.name).toBe('Khách hàng Demo 01');

    // User with purchase cost only (no general cost price) sees PO item unit_price, still loses product.cost_price & total_cost
    const purchOnlyInterceptor = new CostVisibilityInterceptor(new Reflector(), {
      canViewCostPrice: jest.fn().mockResolvedValue(false),
      canViewPurchaseCost: jest.fn().mockResolvedValue(true),
    } as any);
    const rawResult2 = await cNoCost.findAll(undefined, undefined, undefined, '1', '10');
    const obsPurchOnly$ = await purchOnlyInterceptor.intercept(makeCtx(), {
      handle: () => of(rawResult2),
    } as CallHandler);
    const purchOnly: any = await lastValueFrom(obsPurchOnly$);

    expect(purchOnly.items[0].items[0].unit_price).toBe(50000);
    expect(purchOnly.items[0].items[1].product).not.toHaveProperty('cost_price');
    expect(purchOnly.items[0].pfo.sales_order).not.toHaveProperty('total_cost');
  });
});

describe('PurchasingService.findPage parity against getAllPOs + FE filters', () => {
  type FakePO = {
    id: number;
    po_code: string;
    type: POType;
    status: POStatus;
    supplier_id: number | null;
    supplier: { id: number; name: string } | null;
    parent_po_id?: number | null;
    note: string | null;
    total_amount: number;
    created_at: Date;
    items: any[];
    pfo: any;
  };

  const dataset: FakePO[] = [
    {
      id: 101,
      po_code: 'PO-NPL-001',
      type: POType.MATERIAL,
      status: POStatus.DRAFT,
      supplier_id: 10,
      supplier: { id: 10, name: 'NCC Vải Demo 01' },
      note: null,
      total_amount: 500000,
      created_at: new Date('2026-05-01T03:00:00.000Z'), // 2026-05-01 10:00 +07
      items: [{ id: 1, material_id: 1, quantity: 10, unit_price: 50000, material: { id: 1, name: 'Vải A' }, product: null, print_design: null }],
      pfo: { id: 1, code: 'PFO-1', sales_order: { id: 1, customer_name: 'Khách Lẻ Demo', customer: { id: 1, name: 'Khách hàng Demo 01' } } },
    },
    {
      id: 102,
      po_code: 'PO-NPL-002',
      type: POType.MATERIAL,
      status: POStatus.DELIVERED,
      supplier_id: 10,
      supplier: { id: 10, name: 'NCC Vải Demo 01' },
      note: null,
      total_amount: 800000,
      created_at: new Date('2026-05-05T04:00:00.000Z'), // 2026-05-05 11:00 +07
      items: [{ id: 2, material_id: 2, quantity: 8, unit_price: 100000, material: { id: 2, name: 'Chỉ B' }, product: null, print_design: null }],
      pfo: { id: 2, code: 'PFO-2', sales_order: { id: 2, customer_name: 'Khách Dự Án 02', customer: null } },
    },
    {
      id: 103,
      po_code: 'PO-GC-003',
      type: POType.OUTSOURCING,
      status: POStatus.SENT,
      supplier_id: null,
      supplier: null,
      note: 'Tạo nhanh - NCC: Xưởng May Demo 03',
      total_amount: 1200000,
      // Same timestamp as id 104 to test deterministic tie-breaker by id
      created_at: new Date('2026-05-10T17:30:00.000Z'), // 2026-05-11 00:30 +07
      items: [{ id: 3, product_id: 5, quantity: 20, unit_price: 60000, material: null, product: { id: 5, sku: 'SP-05' }, print_design: null }],
      pfo: null,
    },
    {
      id: 104,
      po_code: 'PO-GC-004',
      type: POType.OUTSOURCING,
      status: POStatus.DELIVERED,
      supplier_id: 20,
      supplier: { id: 20, name: 'Xưởng In 50%_Demo' },
      note: null,
      total_amount: 300000,
      created_at: new Date('2026-05-10T17:30:00.000Z'), // 2026-05-11 00:30 +07
      items: [{ id: 4, product_id: 6, quantity: 5, unit_price: 60000, material: null, product: { id: 6, sku: 'SP-06' }, print_design: null }],
      pfo: { id: 3, code: 'PFO-3', sales_order: { id: 3, customer_name: 'Khách Dự Án 03', customer: { id: 3, name: 'Khách hàng Demo 03' } } },
    },
    {
      id: 105,
      po_code: 'PO-GOP-005',
      type: POType.POOLED,
      status: POStatus.ORDERED,
      supplier_id: 20,
      supplier: { id: 20, name: 'Xưởng In 50%_Demo' },
      note: null,
      total_amount: 2000000,
      created_at: new Date('2026-05-15T09:00:00.000Z'), // 2026-05-15 16:00 +07
      items: [],
      pfo: null,
    },
    {
      id: 106,
      po_code: 'PO-BS\\006',
      type: POType.MATERIAL,
      status: POStatus.COMPLETED,
      supplier_id: 30,
      supplier: { id: 30, name: 'NCC Phụ Liệu Demo 04' },
      note: null,
      total_amount: 450000,
      created_at: new Date('2026-05-20T02:00:00.000Z'), // 2026-05-20 09:00 +07
      items: [{ id: 5, material_id: 3, quantity: 15, unit_price: 30000, material: { id: 3, name: 'Khuy C' }, product: null, print_design: null }],
      pfo: null,
    },
  ];

  // Minimal SQL-clause evaluator for TypeORM QueryBuilder calls made by PurchasingService.findPage
  function createInMemoryPoRepo(rows: FakePO[]) {
    const qbCalls: { joins: string[]; pids?: number[] }[] = [];

    const matchesLike = (haystack: string, likePattern: string): boolean => {
      // Unescape ESCAPE '\' LIKE pattern into RegExp
      let regex = '^';
      for (let i = 0; i < likePattern.length; i++) {
        const ch = likePattern[i];
        if (ch === '\\' && i + 1 < likePattern.length) {
          regex += likePattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        } else if (ch === '%') {
          regex += '.*';
        } else if (ch === '_') {
          regex += '.';
        } else {
          regex += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
      }
      regex += '$';
      return new RegExp(regex, 'is').test(haystack);
    };

    const makeQb = () => {
      const state: {
        filters: Array<(po: FakePO) => boolean>;
        orders: Array<{ field: string; dir: 'ASC' | 'DESC' }>;
        offsetVal: number;
        limitVal?: number;
        joins: string[];
        pids?: number[];
        groupedBySupplier?: boolean;
      } = {
        filters: [],
        orders: [],
        offsetVal: 0,
        joins: [],
      };

      const applyAll = () => {
        let out = rows.filter((po) => state.filters.every((fn) => fn(po)));
        if (state.orders.length > 0) {
          out = [...out].sort((a, b) => {
            for (const o of state.orders) {
              const col = o.field.replace(/^po\./, '');
              const va = (a as any)[col];
              const vb = (b as any)[col];
              const cmp =
                va instanceof Date && vb instanceof Date
                  ? va.getTime() - vb.getTime()
                  : typeof va === 'number' && typeof vb === 'number'
                    ? va - vb
                    : String(va).localeCompare(String(vb));
              if (cmp !== 0) return o.dir === 'ASC' ? cmp : -cmp;
            }
            return 0;
          });
        }
        return out;
      };

      const qb: any = {
        leftJoin: jest.fn((rel: string) => {
          state.joins.push(`leftJoin:${rel}`);
          return qb;
        }),
        leftJoinAndSelect: jest.fn((rel: string) => {
          state.joins.push(`leftJoinAndSelect:${rel}`);
          return qb;
        }),
        where: jest.fn((sql: string, params: any = {}) => {
          return qb.andWhere(sql, params);
        }),
        andWhere: jest.fn((sql: string, params: any = {}) => {
          if (sql.includes('po.status IN')) {
            state.filters.push((po) => params.statuses.includes(po.status));
          } else if (sql.includes('po.supplier_id IS NULL')) {
            state.filters.push((po) => po.supplier_id === null);
          } else if (sql.includes('po.supplier_id =')) {
            state.filters.push((po) => po.supplier_id === params.supplierId);
          } else if (sql.includes('po.type =')) {
            state.filters.push((po) => po.type === params.poType);
          } else if (sql.includes('po.status !=')) {
            state.filters.push((po) => po.status !== params.excludedStatus);
          } else if (sql.includes('po.created_at >=')) {
            state.filters.push((po) => po.created_at.getTime() >= params.dateFrom.getTime());
          } else if (sql.includes('po.created_at <')) {
            state.filters.push((po) => po.created_at.getTime() < params.dateToExclusive.getTime());
          } else if (sql.includes('LIKE LOWER(:pq)')) {
            const pat = String(params.pq).toLowerCase();
            state.filters.push((po) => {
              const code = (po.po_code || '').toLowerCase();
              const sup = (po.supplier?.name || (po.note?.split('NCC: ')[1] ?? '')).toLowerCase();
              const cust = (po.pfo?.sales_order?.customer?.name || po.pfo?.sales_order?.customer_name || '').toLowerCase();
              const childCustMatch = rows.some((child) => {
                if (child.parent_po_id !== po.id) return false;
                const childCust = (child.pfo?.sales_order?.customer?.name || child.pfo?.sales_order?.customer_name || '').toLowerCase();
                return matchesLike(childCust, pat);
              });
              return matchesLike(code, pat) || matchesLike(sup, pat) || matchesLike(cust, pat) || childCustMatch;
            });
          } else if (sql.includes('po.id IN')) {
            state.pids = params.pids;
            state.filters.push((po) => params.pids.includes(po.id));
          }
          return qb;
        }),
        orderBy: jest.fn((field: string, dir: 'ASC' | 'DESC' = 'ASC') => {
          state.orders = [{ field, dir }];
          return qb;
        }),
        addOrderBy: jest.fn((field: string, dir: 'ASC' | 'DESC' = 'ASC') => {
          state.orders.push({ field, dir });
          return qb;
        }),
        select: jest.fn(() => qb),
        addSelect: jest.fn(() => qb),
        groupBy: jest.fn(() => {
          state.groupedBySupplier = true;
          return qb;
        }),
        addGroupBy: jest.fn(() => qb),
        subQuery: jest.fn(() => {
          const sq: any = {
            select: () => sq,
            from: () => sq,
            leftJoin: () => sq,
            where: () => sq,
            andWhere: () => sq,
            getQuery: () => '(SELECT 1 FROM child_po)',
          };
          return sq;
        }),
        offset: jest.fn((n: number) => {
          state.offsetVal = n;
          return qb;
        }),
        limit: jest.fn((n: number) => {
          state.limitVal = n;
          return qb;
        }),
        clone: jest.fn(() => {
          const cloned = makeQb();
          cloned._setState({
            filters: [...state.filters],
            orders: [...state.orders],
            offsetVal: state.offsetVal,
            limitVal: state.limitVal,
            joins: [...state.joins],
          });
          return cloned;
        }),
        _setState: (s: any) => Object.assign(state, s),
        getCount: jest.fn(async () => applyAll().length),
        getRawMany: jest.fn(async () => {
          const sorted = applyAll();
          if (state.groupedBySupplier) {
            const buckets = new Map<string, { supplier_id: number | null; name: string | null; count: number }>();
            for (const po of sorted) {
              const key = po.supplier_id == null ? 'none' : String(po.supplier_id);
              const prev = buckets.get(key);
              if (prev) {
                prev.count += 1;
              } else {
                buckets.set(key, {
                  supplier_id: po.supplier_id ?? null,
                  name: po.supplier?.name ?? null,
                  count: 1,
                });
              }
            }
            return Array.from(buckets.values());
          }
          const end = state.limitVal !== undefined ? state.offsetVal + state.limitVal : undefined;
          return sorted.slice(state.offsetVal, end).map((po) => ({ id: po.id }));
        }),
        getMany: jest.fn(async () => {
          qbCalls.push({ joins: [...state.joins], pids: state.pids });
          return applyAll();
        }),
      };
      return qb;
    };

    return {
      qbCalls,
      repo: {
        createQueryBuilder: jest.fn(() => makeQb()),
        find: jest.fn(async (opts: any = {}) => {
          let out = [...rows];
          if (opts.order?.created_at === 'DESC') {
            out.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
          }
          return out;
        }),
      },
    };
  }

  // Reference FE filter matching PurchasingPage.tsx filteredData logic
  function feFilterReference(
    fullRows: FakePO[],
    opts: {
      tab?: 'ALL' | POType;
      hideDelivered?: boolean;
      dateFrom?: string;
      dateTo?: string;
      q?: string;
      status?: POStatus[];
      supplierId?: number;
    },
  ) {
    const startMs = opts.dateFrom ? Date.parse(`${opts.dateFrom}T00:00:00+07:00`) : null;
    const endMs = opts.dateTo ? Date.parse(`${opts.dateTo}T00:00:00+07:00`) + 86400000 : null;
    return fullRows.filter((d) => {
      if (opts.tab && opts.tab !== 'ALL' && d.type !== opts.tab) return false;
      if (startMs !== null && d.created_at.getTime() < startMs) return false;
      if (endMs !== null && d.created_at.getTime() >= endMs) return false;
      if (opts.hideDelivered && d.status === POStatus.DELIVERED) return false;
      if (opts.status?.length && !opts.status.includes(d.status)) return false;
      if (opts.supplierId !== undefined && d.supplier_id !== opts.supplierId) return false;
      if (opts.q && opts.q.trim()) {
        const ql = opts.q.toLowerCase();
        const poMatch = d.po_code.toLowerCase().includes(ql);
        const supplierMatch = (d.supplier?.name || d.note?.split('NCC: ')[1] || '').toLowerCase().includes(ql);
        const customerName = d.pfo?.sales_order?.customer?.name || d.pfo?.sales_order?.customer_name || '';
        const customerMatch = customerName.toLowerCase().includes(ql);
        return poMatch || supplierMatch || customerMatch;
      }
      return true;
    });
  }

  const createService = (repo: any) =>
    new PurchasingService(
      repo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

  it('matches full getAllPOs items shape and produces stable deterministic pagination across pages', async () => {
    const { repo, qbCalls } = createInMemoryPoRepo(dataset);
    const service = createService(repo);

    const legacyFull = await service.getAllPOs();
    const p1 = await service.findPage({ page: 1, pageSize: 2, q: '', sort: 'created_at:desc', hideDelivered: false });
    const p2 = await service.findPage({ page: 2, pageSize: 2, q: '', sort: 'created_at:desc', hideDelivered: false });
    const p3 = await service.findPage({ page: 3, pageSize: 2, q: '', sort: 'created_at:desc', hideDelivered: false });
    const pEmpty = await service.findPage({ page: 99, pageSize: 2, q: '', sort: 'created_at:desc', hideDelivered: false });

    expect(p1.total).toBe(legacyFull.length);
    expect(p1.items.map((x) => x.id)).toEqual([106, 105]);
    expect(p2.items.map((x) => x.id)).toEqual([104, 103]); // tie on created_at broken by id DESC
    expect(p3.items.map((x) => x.id)).toEqual([102, 101]);
    expect(pEmpty).toEqual({ items: [], total: 6 });

    // Only loads full relations for the 2 IDs of each non-empty page; empty page skips relation query
    expect(qbCalls).toHaveLength(3);
    expect(qbCalls[0].pids).toEqual([106, 105]);
    expect(qbCalls[1].pids).toEqual([104, 103]);
    expect(qbCalls[2].pids).toEqual([102, 101]);
    expect(qbCalls[0].joins).toEqual(
      expect.arrayContaining([
        'leftJoinAndSelect:po.supplier',
        'leftJoinAndSelect:po.items',
        'leftJoinAndSelect:items.material',
        'leftJoinAndSelect:items.product',
        'leftJoinAndSelect:items.print_design',
        'leftJoinAndSelect:po.pfo',
        'leftJoinAndSelect:pfo.sales_order',
        'leftJoinAndSelect:sales_order.customer',
      ]),
    );
    // Item object matches full getAllPOs record
    expect(p3.items[1]).toEqual(legacyFull.find((x) => x.id === 101));
  });

  it('matches FE filters: type, hide_delivered, date_from/date_to (+07:00), q (po_code, supplier, note NCC, customer), status, supplier_id', async () => {
    const { repo } = createInMemoryPoRepo(dataset);
    const service = createService(repo);
    const full = await service.getAllPOs();

    // 1. type=MATERIAL + hide_delivered=true
    const matOpen = await service.findPage({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'created_at:desc',
      type: POType.MATERIAL,
      hideDelivered: true,
    });
    expect(matOpen.items.map((x) => x.id)).toEqual(
      feFilterReference(full as any, { tab: POType.MATERIAL, hideDelivered: true }).map((x) => x.id),
    );

    // 2. Date range around VN midnight boundary (2026-05-11 00:30 +07 = 2026-05-10T17:30Z)
    const may11Only = await service.findPage({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'id:asc',
      hideDelivered: false,
      dateFrom: '2026-05-11',
      dateTo: '2026-05-11',
    });
    expect(may11Only.items.map((x) => x.id)).toEqual([103, 104]);
    expect(may11Only.items.map((x) => x.id)).toEqual(
      feFilterReference(full as any, { dateFrom: '2026-05-11', dateTo: '2026-05-11' })
        .sort((a, b) => a.id - b.id)
        .map((x) => x.id),
    );

    // 3. Search q matching note 'NCC: ...' fallback, customer_name fallback, and LIKE special chars (%, _, \)
    const qNote = await service.findPage({ page: 1, pageSize: 20, q: 'Xưởng May Demo 03', sort: 'id:asc', hideDelivered: false });
    expect(qNote.items.map((x) => x.id)).toEqual([103]);

    const qCustName = await service.findPage({ page: 1, pageSize: 20, q: 'Khách Dự Án 02', sort: 'id:asc', hideDelivered: false });
    expect(qCustName.items.map((x) => x.id)).toEqual([102]);

    const qPercent = await service.findPage({ page: 1, pageSize: 20, q: '50%_', sort: 'id:asc', hideDelivered: false });
    expect(qPercent.items.map((x) => x.id)).toEqual([104, 105]);

    const qBackslash = await service.findPage({ page: 1, pageSize: 20, q: 'BS\\006', sort: 'id:asc', hideDelivered: false });
    expect(qBackslash.items.map((x) => x.id)).toEqual([106]);

    // 4. Blank q does not filter
    const qBlank = await service.findPage({ page: 1, pageSize: 20, q: '   ', sort: 'id:asc', hideDelivered: false });
    expect(qBlank.total).toBe(6);

    // 5. Status + supplier_id + sort total_amount:desc
    const combo = await service.findPage({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'total_amount:desc',
      statuses: [POStatus.DELIVERED, POStatus.ORDERED],
      supplierId: 20,
      hideDelivered: false,
    });
    expect(combo.items.map((x) => x.id)).toEqual([105, 104]);
  });

  it('escapes %, _ and backslash in PurchasingService.escapeLike', () => {
    expect(PurchasingService.escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });

  it('supports supplier_id=none, supplier_groups=1 (ignoring supplier_id), and child PO customer search in POOLED PO', async () => {
    const withChildRows: FakePO[] = dataset.map((po) =>
      po.id === 101 ? { ...po, parent_po_id: 105 } : { ...po },
    );
    const { repo } = createInMemoryPoRepo(withChildRows);
    const service = createService(repo);

    // 1. supplier_id=none filters supplier_id === null, while supplier_groups still includes all matching groups
    const nonePage = await service.findPage({
      page: 1,
      pageSize: 20,
      q: '',
      sort: 'id:asc',
      supplierId: null,
      hideDelivered: false,
      withSupplierGroups: true,
    });
    expect(nonePage.items.map((x) => x.id)).toEqual([103]);
    expect(nonePage.total).toBe(1);
    expect(nonePage.supplier_groups).toEqual([
      { supplier_id: 30, name: 'NCC Phụ Liệu Demo 04', count: 1 },
      { supplier_id: 10, name: 'NCC Vải Demo 01', count: 2 },
      { supplier_id: 20, name: 'Xưởng In 50%_Demo', count: 2 },
      { supplier_id: null, name: 'Chưa chỉ định NCC', count: 1 },
    ]);

    // 2. supplier_groups respects type & hideDelivered, ignores supplierId, and still returns groups when page is empty
    const matEmptyPage = await service.findPage({
      page: 9,
      pageSize: 20,
      q: '',
      sort: 'id:asc',
      type: POType.MATERIAL,
      hideDelivered: true,
      supplierId: 10,
      withSupplierGroups: true,
    });
    expect(matEmptyPage.items).toEqual([]);
    expect(matEmptyPage.total).toBe(1);
    expect(matEmptyPage.supplier_groups).toEqual([
      { supplier_id: 30, name: 'NCC Phụ Liệu Demo 04', count: 1 },
      { supplier_id: 10, name: 'NCC Vải Demo 01', count: 1 },
    ]);

    // 3. q matching customer of child PO 101 also returns parent POOLED PO 105
    const byChildCust = await service.findPage({
      page: 1,
      pageSize: 20,
      q: 'Khách hàng Demo 01',
      sort: 'id:asc',
      hideDelivered: false,
    });
    expect(byChildCust.items.map((x) => x.id)).toEqual([101, 105]);
  });
});
