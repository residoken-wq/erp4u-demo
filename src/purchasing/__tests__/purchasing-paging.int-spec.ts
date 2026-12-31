import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { dayBoundsVN, shiftBusinessDate } from '../../common/business-date';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { GoodsReceipt } from '../../inventory/entities/goods-receipt.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { Customer } from '../../customers/customer.entity';
import { SalesOrder } from '../../sales/sales-order.entity';

// CI chạy trên Postgres thật; không chạy ở máy local theo giao thức.
describe('Purchasing paging SQL (PURCH-PAGE-FIX)', () => {
  jest.setTimeout(120_000);

  const schema = `purch_pg_${process.pid}_${Date.now()}`;
  let ds: DataSource;
  let created = false;
  let service: PurchasingService;

  const idsByCode: Record<string, number> = {};
  let sup1Id: number;
  let sup2Id: number;
  let sup3Id: number;

  function feFilterReference(
    fullRows: PurchaseOrder[],
    opts: {
      type?: POType;
      hideDelivered?: boolean;
      dateFrom?: string;
      dateTo?: string;
      q?: string;
      statuses?: POStatus[];
      supplierId?: number;
    },
  ): PurchaseOrder[] {
    const startMs = opts.dateFrom ? dayBoundsVN(opts.dateFrom).start.getTime() : null;
    const endMs = opts.dateTo
      ? (opts.dateTo === '9999-12-31'
          ? dayBoundsVN(opts.dateTo).end.getTime() + 1
          : dayBoundsVN(shiftBusinessDate(opts.dateTo, 1)).start.getTime())
      : null;

    return fullRows.filter((d) => {
      if (opts.type && d.type !== opts.type) return false;
      const ts = new Date(d.created_at).getTime();
      if (startMs !== null && ts < startMs) return false;
      if (endMs !== null && ts >= endMs) return false;
      if (opts.hideDelivered && d.status === POStatus.DELIVERED) return false;
      if (opts.statuses?.length && !opts.statuses.includes(d.status)) return false;
      if (opts.supplierId !== undefined && d.supplier_id !== opts.supplierId) return false;
      if (opts.q && opts.q.trim()) {
        const ql = opts.q.toLowerCase();
        const poMatch = (d.po_code || '').toLowerCase().includes(ql);
        const supplierName = d.supplier?.name || d.note?.split('NCC: ')[1] || '';
        const supplierMatch = supplierName.toLowerCase().includes(ql);
        const customerName = d.pfo?.sales_order?.customer?.name || d.pfo?.sales_order?.customer_name || '';
        const customerMatch = customerName.toLowerCase().includes(ql);
        return poMatch || supplierMatch || customerMatch;
      }
      return true;
    });
  }

  beforeAll(async () => {
    ds = new DataSource(
      buildDataSourceOptions(process.env, {
        schema,
        synchronize: false,
        migrationsRun: false,
        extra: { options: `-c search_path=${schema},public` },
      }),
    );
    await ds.initialize();
    await ds.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
    await ds.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    await TenantContext.run({ tenantId: schema, schema }, () => ds.runMigrations());

    const poRepo = ds.getRepository(PurchaseOrder);
    const poItemRepo = ds.getRepository(PurchaseOrderItem);
    service = new PurchasingService(
      poRepo,
      poItemRepo,
      ds.getRepository(GoodsReceipt),
      null as any,
      null as any,
      null as any,
      null as any,
      ds.getRepository(ProductionFulfillmentOrder),
    );

    const [sup1, sup2, sup3] = await ds.getRepository(Supplier).save([
      { code: 'NCC-DEMO-01', name: 'NCC Vải Demo 01' },
      { code: 'NCC-DEMO-02', name: 'Xưởng In 50%_Demo' },
      { code: 'NCC-DEMO-03', name: 'Đặng Xưởng Demo' },
    ] as Partial<Supplier>[]);
    sup1Id = sup1.id;
    sup2Id = sup2.id;
    sup3Id = sup3.id;

    const cust = await ds.getRepository(Customer).save({
      code: 'KH-PO-DEMO-01',
      name: 'Đặng Demo Tiếng Việt',
    } as Partial<Customer>);

    const [so1, so2] = await ds.getRepository(SalesOrder).save([
      { order_code: 'SO-PO-DEMO-01', customer_id: cust.id, customer_name: 'Tên Phụ Demo', status: 'COMPLETED', total_amount: 1000, paid_amount: 0 },
      { order_code: 'SO-PO-DEMO-02', customer_id: null, customer_name: 'Khách Dự Án 02', status: 'COMPLETED', total_amount: 1000, paid_amount: 0 },
    ] as any[]);

    const [pfo1, pfo2] = await ds.getRepository(ProductionFulfillmentOrder).save([
      { code: 'PFO-PO-DEMO-01', sales_order_id: so1.id },
      { code: 'PFO-PO-DEMO-02', sales_order_id: so2.id },
    ] as Partial<ProductionFulfillmentOrder>[]);

    const [mat1, mat2] = await ds.getRepository(Material).save([
      { code: 'MAT-PO-DEMO-01', name: 'Vải Demo 01', unit: 'm' },
      { code: 'MAT-PO-DEMO-02', name: 'Chỉ Demo 02', unit: 'cuộn' },
    ] as Partial<Material>[]);

    const prod1 = await ds.getRepository(Product).save({
      sku: 'SP-PO-DEMO-01',
      name: 'Áo Demo 01',
      cost_price: 50000,
    } as Partial<Product>);

    const defs: Array<{
      po_code: string;
      type: POType;
      status: POStatus;
      supplier_id?: number | null;
      pfo_id?: number | null;
      note?: string | null;
      total_amount: number;
      created_at: Date;
    }> = [
      {
        po_code: 'PO-DEMO-01',
        type: POType.MATERIAL,
        status: POStatus.DRAFT,
        supplier_id: sup1Id,
        pfo_id: pfo1.id,
        total_amount: 500000,
        // 2026-05-10 23:59:59 giờ VN
        created_at: new Date('2026-05-10T16:59:59.000Z'),
      },
      {
        po_code: 'PO-DEMO-02',
        type: POType.MATERIAL,
        status: POStatus.DELIVERED,
        supplier_id: sup1Id,
        pfo_id: pfo2.id,
        total_amount: 800000,
        // 2026-05-11 00:00:00 giờ VN
        created_at: new Date('2026-05-10T17:00:00.000Z'),
      },
      {
        po_code: 'PO-DEMO-03',
        type: POType.OUTSOURCING,
        status: POStatus.SENT,
        supplier_id: null,
        note: 'Tạo nhanh - NCC: Xưởng May Demo 03',
        total_amount: 1200000,
        // 2026-05-11 23:59:59 giờ VN
        created_at: new Date('2026-05-11T16:59:59.000Z'),
      },
      {
        po_code: 'PO-DEMO-04',
        type: POType.OUTSOURCING,
        status: POStatus.DELIVERED,
        supplier_id: sup2Id,
        total_amount: 300000,
        // 2026-05-12 00:00:00 giờ VN
        created_at: new Date('2026-05-11T17:00:00.000Z'),
      },
      {
        po_code: 'PO-DEMO-05',
        type: POType.POOLED,
        status: POStatus.ORDERED,
        supplier_id: sup2Id,
        total_amount: 2000000,
        created_at: new Date('2026-05-15T09:00:00.000Z'),
      },
      {
        po_code: 'PO-DEMO-06',
        type: POType.MATERIAL,
        status: POStatus.COMPLETED,
        supplier_id: sup3Id,
        // Có supplier_id nên tìm NCC từ note không được khớp chuỗi trong note
        note: 'NCC: Chuỗi Bỏ Qua Khi Có Supplier',
        total_amount: 450000,
        // Trùng created_at với PO-DEMO-05 để kiểm phá hoà theo id
        created_at: new Date('2026-05-15T09:00:00.000Z'),
      },
      {
        po_code: 'PO-BS\\07',
        type: POType.MATERIAL,
        status: POStatus.PARTIAL_DELIVERED,
        supplier_id: sup1Id,
        // Trùng total_amount với PO-DEMO-06 để kiểm phá hoà theo id
        total_amount: 450000,
        created_at: new Date('2026-05-20T02:00:00.000Z'),
      },
    ];

    for (const def of defs) {
      const saved = await poRepo.save({
        po_code: def.po_code,
        type: def.type,
        status: def.status,
        supplier_id: def.supplier_id ?? null,
        pfo_id: def.pfo_id ?? null,
        note: def.note ?? null,
        total_amount: def.total_amount,
      } as Partial<PurchaseOrder>);
      await poRepo.update(saved.id, { created_at: def.created_at });
      idsByCode[def.po_code] = saved.id;
    }

    // PO-DEMO-01 có 4 dòng hàng để chắc chắn JOIN items không làm nhân bản dòng hoặc sai total
    await poItemRepo.save([
      { purchase_order: { id: idsByCode['PO-DEMO-01'] }, material_id: mat1.id, description: 'Dòng 1', quantity: 2, unit_price: 50000, subtotal: 100000 },
      { purchase_order: { id: idsByCode['PO-DEMO-01'] }, material_id: mat2.id, description: 'Dòng 2', quantity: 4, unit_price: 25000, subtotal: 100000 },
      { purchase_order: { id: idsByCode['PO-DEMO-01'] }, material_id: mat1.id, description: 'Dòng 3', quantity: 2, unit_price: 50000, subtotal: 100000 },
      { purchase_order: { id: idsByCode['PO-DEMO-01'] }, product_id: prod1.id, description: 'Dòng 4', quantity: 4, unit_price: 50000, subtotal: 200000 },
    ] as any[]);
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    try {
      if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await ds.destroy();
    }
  });

  const codesOf = (rows: PurchaseOrder[]) => rows.map((r) => r.po_code);

  it('concatenated pages match getAllPOs without duplicating multi-item PO; last and empty pages preserve total', async () => {
    const legacy = await service.getAllPOs();
    const got: PurchaseOrder[] = [];
    let total = -1;
    for (let page = 1; page <= 3; page++) {
      const res = await service.findPage({ page, pageSize: 3, q: '', sort: 'created_at:desc', hideDelivered: false });
      total = res.total;
      got.push(...res.items);
    }

    expect(total).toBe(legacy.length);
    expect(total).toBe(7);
    expect(got).toHaveLength(7);
    expect(new Set(got.map((x) => x.id)).size).toBe(7);

    // Kiểm tra quan hệ đầy đủ của PO nhiều dòng hàng khớp với getAllPOs
    const multiFromPage = got.find((x) => x.po_code === 'PO-DEMO-01')!;
    const multiFromLegacy = legacy.find((x) => x.po_code === 'PO-DEMO-01')!;
    expect(multiFromPage.items).toHaveLength(4);
    expect(multiFromPage.items.length).toBe(multiFromLegacy.items.length);
    expect(multiFromPage.supplier?.name).toBe('NCC Vải Demo 01');
    expect(multiFromPage.pfo?.sales_order?.customer?.name).toBe('Đặng Demo Tiếng Việt');

    const lastPage = await service.findPage({ page: 3, pageSize: 3, q: '', sort: 'created_at:desc', hideDelivered: false });
    expect(lastPage.total).toBe(7);
    expect(lastPage.items).toHaveLength(1);
    expect(lastPage.items[0].po_code).toBe('PO-DEMO-01');

    const emptyPage = await service.findPage({ page: 99, pageSize: 3, q: '', sort: 'created_at:desc', hideDelivered: false });
    expect(emptyPage).toEqual({ items: [], total: 7 });
  });

  it('filters q literally (Vietnamese diacritics, %, _, backslash, note NCC fallback, customer_name) matching FE', async () => {
    const legacy = await service.getAllPOs();

    const cases: Array<{ q: string; expectedCodes: string[] }> = [
      { q: 'ĐẶNG', expectedCodes: ['PO-DEMO-01', 'PO-DEMO-06'] },
      { q: 'đặng', expectedCodes: ['PO-DEMO-01', 'PO-DEMO-06'] },
      { q: '%', expectedCodes: ['PO-DEMO-04', 'PO-DEMO-05'] },
      { q: '_', expectedCodes: ['PO-DEMO-04', 'PO-DEMO-05'] },
      { q: '50%_', expectedCodes: ['PO-DEMO-04', 'PO-DEMO-05'] },
      { q: 'BS\\07', expectedCodes: ['PO-BS\\07'] },
      { q: 'Xưởng May Demo 03', expectedCodes: ['PO-DEMO-03'] },
      { q: 'Chuỗi Bỏ Qua', expectedCodes: [] },
      { q: 'Khách Dự Án 02', expectedCodes: ['PO-DEMO-02'] },
      { q: "x' OR 1=1 --", expectedCodes: [] },
    ];

    for (const c of cases) {
      const res = await service.findPage({ page: 1, pageSize: 50, q: c.q, sort: 'id:asc', hideDelivered: false });
      const feCodes = codesOf(
        feFilterReference(legacy, { q: c.q }).sort((a, b) => a.id - b.id),
      );
      expect(res.total).toBe(c.expectedCodes.length);
      expect(codesOf(res.items)).toEqual(c.expectedCodes);
      expect(codesOf(res.items)).toEqual(feCodes);
    }
  });

  it('filters type, hide_delivered, status, supplier_id and VN day boundaries (00:00 / 23:59) matching FE', async () => {
    const legacy = await service.getAllPOs();

    // type + hide_delivered
    for (const poType of [POType.MATERIAL, POType.OUTSOURCING, POType.POOLED]) {
      for (const hideDelivered of [false, true]) {
        const res = await service.findPage({
          page: 1,
          pageSize: 50,
          q: '',
          sort: 'id:asc',
          type: poType,
          hideDelivered,
        });
        const expected = feFilterReference(legacy, { type: poType, hideDelivered }).sort((a, b) => a.id - b.id);
        expect(res.total).toBe(expected.length);
        expect(codesOf(res.items)).toEqual(codesOf(expected));
      }
    }

    // Biên ngày giờ VN 2026-05-11: gồm 00:00:00 và 23:59:59 ngày 11, loại 23:59:59 ngày 10 và 00:00:00 ngày 12
    const day11 = await service.findPage({
      page: 1,
      pageSize: 50,
      q: '',
      sort: 'id:asc',
      hideDelivered: false,
      dateFrom: '2026-05-11',
      dateTo: '2026-05-11',
    });
    expect(day11.total).toBe(2);
    expect(codesOf(day11.items)).toEqual(['PO-DEMO-02', 'PO-DEMO-03']);
    expect(codesOf(day11.items)).toEqual(
      codesOf(feFilterReference(legacy, { dateFrom: '2026-05-11', dateTo: '2026-05-11' }).sort((a, b) => a.id - b.id)),
    );

    // Chỉ dateFrom hoặc chỉ dateTo
    const from15 = await service.findPage({
      page: 1,
      pageSize: 50,
      q: '',
      sort: 'id:asc',
      hideDelivered: false,
      dateFrom: '2026-05-15',
    });
    expect(codesOf(from15.items)).toEqual(['PO-DEMO-05', 'PO-DEMO-06', 'PO-BS\\07']);

    const to10 = await service.findPage({
      page: 1,
      pageSize: 50,
      q: '',
      sort: 'id:asc',
      hideDelivered: false,
      dateTo: '2026-05-10',
    });
    expect(codesOf(to10.items)).toEqual(['PO-DEMO-01']);

    // status + supplier_id
    const filtered = await service.findPage({
      page: 1,
      pageSize: 50,
      q: '',
      sort: 'id:asc',
      statuses: [POStatus.DRAFT, POStatus.PARTIAL_DELIVERED],
      supplierId: sup1Id,
      hideDelivered: false,
    });
    expect(codesOf(filtered.items)).toEqual(['PO-DEMO-01', 'PO-BS\\07']);
  });

  it('sorts both directions for created_at, id, po_code, total_amount with deterministic tie-breakers across pages', async () => {
    const collectAll = async (sort: Parameters<PurchasingService['findPage']>[0]['sort']) => {
      const out: PurchaseOrder[] = [];
      for (let page = 1; page <= 4; page++) {
        const res = await service.findPage({ page, pageSize: 2, q: '', sort, hideDelivered: false });
        out.push(...res.items);
      }
      return out;
    };

    // created_at asc & desc (PO-DEMO-05 & PO-DEMO-06 trùng created_at, phá hoà theo id)
    const cAsc = await collectAll('created_at:asc');
    const cDesc = await collectAll('created_at:desc');
    expect(codesOf(cAsc)).toEqual([
      'PO-DEMO-01',
      'PO-DEMO-02',
      'PO-DEMO-03',
      'PO-DEMO-04',
      'PO-DEMO-05',
      'PO-DEMO-06',
      'PO-BS\\07',
    ]);
    expect(codesOf(cDesc)).toEqual([...codesOf(cAsc)].reverse());

    // id asc & desc
    const idAsc = await collectAll('id:asc');
    const idDesc = await collectAll('id:desc');
    expect(idAsc.map((x) => x.id)).toEqual([...idAsc.map((x) => x.id)].sort((a, b) => a - b));
    expect(idDesc.map((x) => x.id)).toEqual([...idAsc.map((x) => x.id)].reverse());

    // total_amount asc & desc (PO-DEMO-06 & PO-BS\07 trùng total_amount=450000, phá hoà theo id)
    const tAsc = await collectAll('total_amount:asc');
    const tDesc = await collectAll('total_amount:desc');
    expect(codesOf(tAsc)).toEqual([
      'PO-DEMO-04',
      'PO-DEMO-06',
      'PO-BS\\07',
      'PO-DEMO-01',
      'PO-DEMO-02',
      'PO-DEMO-03',
      'PO-DEMO-05',
    ]);
    expect(codesOf(tDesc)).toEqual([...codesOf(tAsc)].reverse());

    // po_code asc & desc (ổn định qua phân trang và đảo ngược chính xác)
    const pAsc = await collectAll('po_code:asc');
    const pDesc = await collectAll('po_code:desc');
    const pFullAsc = await service.findPage({ page: 1, pageSize: 50, q: '', sort: 'po_code:asc', hideDelivered: false });
    expect(codesOf(pAsc)).toEqual(codesOf(pFullAsc.items));
    expect(codesOf(pDesc)).toEqual([...codesOf(pAsc)].reverse());

    const demoOnlyAsc = await service.findPage({
      page: 1,
      pageSize: 50,
      q: 'PO-DEMO-',
      sort: 'po_code:asc',
      hideDelivered: false,
    });
    expect(codesOf(demoOnlyAsc.items)).toEqual([
      'PO-DEMO-01',
      'PO-DEMO-02',
      'PO-DEMO-03',
      'PO-DEMO-04',
      'PO-DEMO-05',
      'PO-DEMO-06',
    ]);
  });

  it('supports supplier_id=none, supplier_groups=1 ignoring supplier_id, and child PO customer search on POOLED PO', async () => {
    const poRepo = ds.getRepository(PurchaseOrder);
    const pooledId = idsByCode['PO-DEMO-05'];
    const childId = idsByCode['PO-DEMO-02'];
    await poRepo.update(childId, { parent_po_id: pooledId });

    try {
      // 1. supplier_id=none + supplier_groups=1 (computed on same filters without supplier_id)
      const noneRes = await service.findPage({
        page: 1,
        pageSize: 20,
        q: '',
        sort: 'id:asc',
        supplierId: null,
        hideDelivered: false,
        withSupplierGroups: true,
      });
      expect(noneRes.total).toBe(1);
      expect(codesOf(noneRes.items)).toEqual(['PO-DEMO-03']);
      expect(noneRes.supplier_groups).toEqual([
        { supplier_id: sup3Id, name: 'Đặng Xưởng Demo', count: 1 },
        { supplier_id: sup1Id, name: 'NCC Vải Demo 01', count: 3 },
        { supplier_id: sup2Id, name: 'Xưởng In 50%_Demo', count: 2 },
        { supplier_id: null, name: 'Chưa chỉ định NCC', count: 1 },
      ]);

      // 2. type + hideDelivered + supplierId still computes supplier_groups across all suppliers of that tab
      const outRes = await service.findPage({
        page: 1,
        pageSize: 20,
        q: '',
        sort: 'id:asc',
        type: POType.OUTSOURCING,
        hideDelivered: true,
        supplierId: sup2Id,
        withSupplierGroups: true,
      });
      expect(outRes.total).toBe(0);
      expect(outRes.items).toEqual([]);
      expect(outRes.supplier_groups).toEqual([
        { supplier_id: null, name: 'Chưa chỉ định NCC', count: 1 },
      ]);

      // 3. q matching customer_name of child PO (PO-DEMO-02: 'Khách Dự Án 02') also matches parent POOLED PO (PO-DEMO-05)
      const byChildCustomer = await service.findPage({
        page: 1,
        pageSize: 20,
        q: 'Khách Dự Án 02',
        sort: 'id:asc',
        hideDelivered: false,
      });
      expect(codesOf(byChildCustomer.items)).toEqual(['PO-DEMO-02', 'PO-DEMO-05']);
      const pooledRow = byChildCustomer.items.find((x) => x.po_code === 'PO-DEMO-05');
      expect(pooledRow?.child_pos?.some((c) => c.pfo?.sales_order?.customer_name === 'Khách Dự Án 02')).toBe(true);
    } finally {
      await poRepo.update(childId, { parent_po_id: null as any });
    }
  });
});
