import { QCController } from '../qc.controller';
import { QCService } from '../qc.service';
import { QCStatus, QCType } from '../quality-inspection.entity';

describe('QCService & QCController limit_mode (GET /qc?limit_mode=1)', () => {
  const makeInspections = (count: number, sameTimestamp = false) => {
    const base = new Date('2026-12-01T00:00:00.000Z').getTime();
    return Array.from({ length: count }, (_, idx) => {
      const id = idx + 1;
      return {
        id,
        code: `QC-261201-${String(id).padStart(4, '0')}`,
        type: id % 2 === 0 ? QCType.INCOMING : QCType.OUTSOURCING,
        status: id % 3 === 0 ? QCStatus.PASSED : QCStatus.PENDING,
        supplier_id: id % 2 === 0 ? 10 : 20,
        po_id: id === 501 ? 99 : 88,
        total_quantity: 100,
        inspected_quantity: 100,
        passed_quantity: 95,
        defect_quantity: 0,
        defect_rate: 0,
        note: null,
        created_at: new Date(sameTimestamp ? base : base + idx * 1000),
        defect_items: [],
      };
    });
  };

  const createHarness = (dataset: any[]) => {
    const qcRepo: any = {
      find: jest.fn(async (opts?: any) => {
        const where = opts?.where || {};
        let rows = dataset.filter((row) => {
          if (where.type !== undefined && row.type !== where.type) return false;
          if (where.status !== undefined) {
            const st = where.status;
            if (st && typeof st === 'object' && st.type === 'in') {
              if (!st.value.includes(row.status)) return false;
            } else if (st && typeof st === 'object' && st.type === 'not') {
              const inner = st.child ?? st.value;
              const excluded = Array.isArray(inner) ? inner : inner?.value;
              if (Array.isArray(excluded) && excluded.includes(row.status)) return false;
            } else if (row.status !== st) return false;
          }
          if (where.supplier_id !== undefined && row.supplier_id !== where.supplier_id) return false;
          if (where.po_id !== undefined && row.po_id !== where.po_id) return false;
          return true;
        });

        if (opts?.order) {
          rows = [...rows].sort((a, b) => {
            const timeDiff = b.created_at.getTime() - a.created_at.getTime();
            if (timeDiff !== 0) return timeDiff;
            if (opts.order.id === 'DESC') return b.id - a.id;
            return 0;
          });
        }

        if (opts?.take !== undefined) {
          rows = rows.slice(0, opts.take);
        }
        return rows;
      }),
    };

    const service = new QCService(qcRepo);
    const controller = new QCController(service, {} as any);
    return { service, controller, qcRepo };
  };

  it('returns plain array when limit_mode is omitted', async () => {
    const dataset = makeInspections(5);
    const { controller, qcRepo } = createHarness(dataset);

    const res = await controller.getAll(undefined, undefined, undefined, undefined, undefined);

    expect(Array.isArray(res)).toBe(true);
    expect(res).toHaveLength(5);
    expect(qcRepo.find).toHaveBeenCalledWith({
      where: {},
      relations: ['supplier', 'purchase_order', 'defect_items'],
      order: { created_at: 'DESC' },
    });
  });

  it('returns truncated=false when total records <= 500 in limit_mode=1, open inspections first', async () => {
    const dataset = makeInspections(500);
    const { controller } = createHarness(dataset);

    const res: any = await controller.getAll(undefined, undefined, undefined, undefined, '1');

    expect(res.limit).toBe(500);
    expect(res.truncated).toBe(false);
    expect(res.items).toHaveLength(500);
    const firstDone = res.items.findIndex((r: any) => r.status === QCStatus.PASSED);
    expect(res.items.slice(0, firstDone).every((r: any) => r.status === QCStatus.PENDING)).toBe(true);
    expect(res.items.slice(firstDone).every((r: any) => r.status === QCStatus.PASSED)).toBe(true);
    expect(res.items[0].id).toBe(500);
  });

  it('returns truncated=true and 500 items when 501 records exist', async () => {
    const dataset = makeInspections(501, true);
    const { controller } = createHarness(dataset);

    const res: any = await controller.getAll(undefined, undefined, undefined, undefined, '1');

    expect(res.limit).toBe(500);
    expect(res.truncated).toBe(true);
    expect(res.items).toHaveLength(500);
  });

  it('keeps an old PENDING inspection behind 500 newer completed ones', async () => {
    const dataset = makeInspections(501).map((r) => ({ ...r, status: QCStatus.PASSED }));
    dataset[0] = { ...dataset[0], status: QCStatus.PENDING }; // id 1 = cũ nhất
    const { controller } = createHarness(dataset);

    const res: any = await controller.getAll(undefined, undefined, undefined, undefined, '1');

    expect(res.truncated).toBe(true);
    expect(res.items).toHaveLength(500);
    expect(res.items[0].id).toBe(1);
    expect(res.items[0].status).toBe(QCStatus.PENDING);
  });

  it('applies filters and showSupplierDefectMetrics in limit_mode', async () => {
    const dataset = [
      {
        id: 1,
        code: 'QC-SUP-001',
        type: QCType.OUTSOURCING,
        status: QCStatus.IN_PROGRESS,
        supplier_id: 20,
        po_id: 88,
        total_quantity: 100,
        inspected_quantity: 100,
        passed_quantity: 95,
        defect_quantity: 1,
        defect_rate: 1,
        note: '[NGC tự kiểm] Lo 01',
        created_at: new Date('2026-12-01T00:00:00.000Z'),
        defect_items: [{ quantity: 4 }],
      },
      ...makeInspections(3),
    ];
    const { controller } = createHarness(dataset);

    const res: any = await controller.getAll(QCType.OUTSOURCING, QCStatus.IN_PROGRESS, '20', '88', '1');

    expect(res.truncated).toBe(false);
    expect(res.limit).toBe(500);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].defect_quantity).toBe(4);
    expect(res.items[0].defect_rate).toBe(4);
  });
});
