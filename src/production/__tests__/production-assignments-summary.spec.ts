import { ProductionController } from '../production.controller';
import { ProductionService } from '../production.service';
import { AssignmentStatus } from '../entities/outsourcing-assignment.entity';

describe('ProductionAssignments summary mode (GET /production/assignments?summary=1)', () => {
  const buildDataset = () => {
    const baseTime = new Date('2026-12-01T00:00:00.000Z').getTime();
    return Array.from({ length: 25 }, (_, idx) => {
      const id = idx + 1;
      const statuses = [
        AssignmentStatus.PLANNED,
        AssignmentStatus.ASSIGNED,
        AssignmentStatus.IN_PROGRESS,
        AssignmentStatus.COMPLETED,
        AssignmentStatus.CANCELLED,
      ];
      const status = statuses[idx % statuses.length];
      return {
        id,
        code: `GC-261201-${String(id).padStart(3, '0')}`,
        pfo_id: idx < 15 ? 10 : 20,
        supplier_id: idx % 2 === 0 ? 100 : 200,
        step_id: idx < 10 ? 1 : 2,
        assigned_quantity: 10 + idx,
        completed_quantity: status === AssignmentStatus.COMPLETED ? 10 + idx : idx % 5,
        defect_quantity: 0,
        unit_price: 15000,
        status,
        created_at: new Date(baseTime + idx * 60_000),
        supplier: { id: idx % 2 === 0 ? 100 : 200, name: idx % 2 === 0 ? 'Xưởng Demo A' : 'Xưởng Demo B' },
        production_order: { id: 500 + id, code: `LSX-${id}` },
        step: { id: idx < 10 ? 1 : 2, step_name: idx < 10 ? 'May' : 'Ủi' },
      };
    });
  };

  const createHarness = (dataset: any[]) => {
    const makeQb = () => {
      const filters: Record<string, any> = {};
      let takeLimit: number | undefined;
      let orderDir: 'ASC' | 'DESC' = 'ASC';
      const joinedRelations: string[] = [];

      const applyFilters = (rows: any[]) =>
        rows.filter((row) => {
          if (filters.pfo_id !== undefined && row.pfo_id !== filters.pfo_id) return false;
          if (filters.supplier_id !== undefined && row.supplier_id !== filters.supplier_id) return false;
          if (filters.step_id !== undefined && row.step_id !== filters.step_id) return false;
          return true;
        });

      const qb: any = {
        filters,
        joinedRelations,
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        setParameters: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn((rel: string) => {
          joinedRelations.push(rel);
          return qb;
        }),
        andWhere: jest.fn((_sql: string, params: Record<string, any>) => {
          Object.assign(filters, params);
          return qb;
        }),
        orderBy: jest.fn((_col: string, dir: 'ASC' | 'DESC') => {
          orderDir = dir;
          return qb;
        }),
        take: jest.fn((n: number) => {
          takeLimit = n;
          return qb;
        }),
        getRawOne: jest.fn(async () => {
          const rows = applyFilters(dataset);
          return {
            total_count: String(rows.length),
            active_count: String(
              rows.filter((r) => [AssignmentStatus.ASSIGNED, AssignmentStatus.IN_PROGRESS].includes(r.status)).length,
            ),
            completed_count: String(rows.filter((r) => r.status === AssignmentStatus.COMPLETED).length),
            total_assigned_qty: String(rows.reduce((s, r) => s + Number(r.assigned_quantity || 0), 0)),
            total_completed_qty: String(rows.reduce((s, r) => s + Number(r.completed_quantity || 0), 0)),
          };
        }),
        getMany: jest.fn(async () => {
          const rows = applyFilters(dataset).sort((a, b) =>
            orderDir === 'DESC'
              ? b.created_at.getTime() - a.created_at.getTime()
              : a.created_at.getTime() - b.created_at.getTime(),
          );
          return takeLimit !== undefined ? rows.slice(0, takeLimit) : rows;
        }),
      };
      return qb;
    };

    const qbs: any[] = [];
    const assignRepo: any = {
      find: jest.fn(async (opts?: any) => {
        const where = opts?.where || {};
        return dataset
          .filter((row) => {
            if (where.pfo_id !== undefined && row.pfo_id !== where.pfo_id) return false;
            if (where.supplier_id !== undefined && row.supplier_id !== where.supplier_id) return false;
            if (where.step_id !== undefined && row.step_id !== where.step_id) return false;
            return true;
          })
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
      }),
      createQueryBuilder: jest.fn(() => {
        const qb = makeQb();
        qbs.push(qb);
        return qb;
      }),
    };

    const service: ProductionService = Object.assign(Object.create(ProductionService.prototype), {
      assignRepo,
    });
    const controller = new ProductionController(service);
    return { service, controller, assignRepo, qbs };
  };

  it('keeps legacy array response when summary is omitted', async () => {
    const dataset = buildDataset();
    const { controller, assignRepo } = createHarness(dataset);

    const res = await controller.getAssignments(undefined, undefined, undefined, undefined);

    expect(Array.isArray(res)).toBe(true);
    expect(res).toHaveLength(25);
    expect(res[0].id).toBe(25);
    expect(assignRepo.find).toHaveBeenCalledWith({
      where: {},
      relations: ['supplier', 'production_order', 'step'],
      order: { created_at: 'DESC' },
    });
    expect(assignRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('returns SQL-aggregated counts/totals as numbers and top 20 recent rows when summary=1', async () => {
    const dataset = buildDataset();
    const { controller, assignRepo, qbs } = createHarness(dataset);

    const res: any = await controller.getAssignments(undefined, undefined, undefined, '1');

    expect(assignRepo.find).not.toHaveBeenCalled();
    expect(qbs).toHaveLength(2);
    expect(res).toEqual({
      active_count: 10,
      completed_count: 5,
      total_count: 25,
      total_assigned_qty: 550,
      total_completed_qty: 150,
      recent: expect.any(Array),
    });
    expect(typeof res.active_count).toBe('number');
    expect(typeof res.completed_count).toBe('number');
    expect(typeof res.total_count).toBe('number');
    expect(typeof res.total_assigned_qty).toBe('number');
    expect(typeof res.total_completed_qty).toBe('number');
    expect(res.recent).toHaveLength(20);
    expect(res.recent[0].id).toBe(25);
    expect(res.recent[19].id).toBe(6);
    expect(qbs[1].joinedRelations).toEqual(['a.supplier', 'a.production_order', 'a.step']);
  });

  it('applies identical scope filters to both aggregate and recent queries', async () => {
    const dataset = buildDataset();
    const { controller, qbs } = createHarness(dataset);

    const res: any = await controller.getAssignments('10', '100', '1', '1');
    const expectedSubset = dataset
      .filter((r) => r.pfo_id === 10 && r.supplier_id === 100 && r.step_id === 1)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());

    expect(qbs).toHaveLength(2);
    expect(qbs[0].filters).toEqual({ pfo_id: 10, supplier_id: 100, step_id: 1 });
    expect(qbs[1].filters).toEqual({ pfo_id: 10, supplier_id: 100, step_id: 1 });
    expect(res.total_count).toBe(expectedSubset.length);
    expect(res.active_count).toBe(
      expectedSubset.filter((r) => [AssignmentStatus.ASSIGNED, AssignmentStatus.IN_PROGRESS].includes(r.status)).length,
    );
    expect(res.completed_count).toBe(expectedSubset.filter((r) => r.status === AssignmentStatus.COMPLETED).length);
    expect(res.total_assigned_qty).toBe(expectedSubset.reduce((s, r) => s + r.assigned_quantity, 0));
    expect(res.total_completed_qty).toBe(expectedSubset.reduce((s, r) => s + r.completed_quantity, 0));
    expect(res.recent.map((r: any) => r.id)).toEqual(expectedSubset.map((r) => r.id));
  });

  it('returns zeroed numeric summary and empty recent when no rows match', async () => {
    const { service } = createHarness([]);
    const res: any = await service.getAssignments({ pfo_id: 999, summary: true });

    expect(res).toEqual({
      active_count: 0,
      completed_count: 0,
      total_count: 0,
      total_assigned_qty: 0,
      total_completed_qty: 0,
      recent: [],
    });
  });
});
