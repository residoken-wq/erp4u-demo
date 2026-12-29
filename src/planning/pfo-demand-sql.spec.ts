import { Not } from 'typeorm';
import { PfoDemandService } from './pfo-demand.service';
import { PfoStatus } from './pfo.entity';

type Raw = Record<string, unknown>;

function makeQb(rows: Raw[], calls: any[]) {
    const qb: any = {};
    for (const m of ['innerJoin', 'select', 'addSelect', 'where', 'groupBy', 'addGroupBy', 'setParameter']) qb[m] = jest.fn().mockReturnValue(qb);
    qb.andWhere = jest.fn((arg: any, params: any) => {
        if (typeof arg === 'function') {
            const sub: any = {};
            for (const m of ['select', 'from', 'where']) sub[m] = jest.fn().mockReturnValue(sub);
            sub.getQuery = () => '(SUB)';
            qb.subQuery = () => sub;
            qb.gcSql.push(arg(qb));
        } else calls.push(params);
        return qb;
    });
    qb.gcSql = [] as string[];
    qb.getRawMany = jest.fn().mockResolvedValue(rows);
    return qb;
}

function build(opts: { mapRows: any[]; po: Raw[]; gi: Raw[]; kind: 'npl' | 'gc' }) {
    const poCalls: any[] = [];
    const giCalls: any[] = [];
    const qbs: Record<string, any> = {
        PurchaseOrderItem: makeQb(opts.po, poCalls),
        GoodsIssueItem: makeQb(opts.gi, giCalls),
    };
    const manager = {
        find: jest.fn().mockResolvedValue(opts.kind === 'npl' ? opts.mapRows : []),
        createQueryBuilder: jest.fn((entity: string) => qbs[entity]),
    };
    const pfoRepo = { manager, find: jest.fn().mockResolvedValue(opts.kind === 'gc' ? opts.mapRows : []) };
    const service: any = new (PfoDemandService as any)(pfoRepo);
    service.pfoRepo = pfoRepo;
    return { service, manager, poCalls, giCalls, qbs };
}

const pmr = (material_id: number, qty: number) => ({
    material_id, planned_quantity: qty, unit_price: 10,
    material: { code: `NPL${material_id}`, name: `Vật tư Demo ${material_id}`, unit: 'm' },
    pfo: { id: 1, code: 'PFO-DEMO', sales_order: { id: 1, order_code: 'SO-DEMO', customer_name: 'Khách hàng Demo 01' } },
});
const pfoWith = (productIds: number[]) => ({
    id: 1, code: 'PFO-DEMO', quantity: 1, material_requirements: [],
    sales_order: {
        id: 1, order_code: 'SO-DEMO', customer_name: 'Khách hàng Demo 01',
        items: productIds.map(id => ({ quantity: 2, product: { id, sku: `SP${id}`, name: `Sản phẩm Demo ${id}`, cost_price: 5 } })),
    },
});

describe('PfoDemandService PO/GI sums in SQL', () => {
    it('NPL: sums only the ids in the map and classifies by issue type', async () => {
        const { service, poCalls, giCalls } = build({
            kind: 'npl', mapRows: [pmr(1, 4), pmr(2, 6)],
            po: [{ id: '1', qty: '3.1' }, { id: '2', qty: '0.2' }, { id: '99', qty: '50' }],
            gi: [
                { id: '1', type: 'OUTSOURCING', qty: '2.5' }, { id: '1', type: 'PRODUCTION', qty: '1' },
                { id: '1', type: null, qty: '0.5' }, { id: '1', type: 'OTHER', qty: '100' },
                { id: '2', type: 'OUTSOURCING', qty: '7' }, { id: '99', type: 'PRODUCTION', qty: '9' },
            ],
        });
        const res = await service.getNplDemandDashboard();
        expect(poCalls).toEqual([{ ids: [1, 2] }]);
        expect(giCalls).toEqual([{ ids: [1, 2] }]);
        expect(res.map((r: any) => [r.material_id, r.po_draft, r.ngc_delivered, r.inventory_used, r.total_planned])).toEqual([
            [1, 3.1, 2.5, 1.5, 4], [2, 0.2, 7, 0, 6],
        ]);
    });

    it('NPL: empty map runs no PO/GI query', async () => {
        const { service, manager } = build({ kind: 'npl', mapRows: [], po: [], gi: [] });
        expect(await service.getNplDemandDashboard()).toEqual([]);
        expect(manager.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('GC: sums only the ids in the map and classifies by issue type', async () => {
        const { service, poCalls, giCalls } = build({
            kind: 'gc', mapRows: [pfoWith([10, 20])],
            po: [{ id: '10', qty: '5' }, { id: '20', qty: '1.5' }, { id: '77', qty: '8' }],
            gi: [
                { id: '10', type: 'OUTSOURCING', qty: '4' }, { id: '10', type: 'PRODUCTION', qty: '2' },
                { id: '20', type: null, qty: '3' }, { id: '77', type: 'OUTSOURCING', qty: '6' },
            ],
        });
        const res = await service.getGcDemandDashboard();
        expect(poCalls).toEqual([{ ids: [10, 20] }]);
        expect(giCalls).toEqual([{ ids: [10, 20] }]);
        expect(res.map((r: any) => [r.product_id, r.po_draft, r.ngc_delivered, r.inventory_used])).toEqual([
            [10, 5, 4, 2], [20, 1.5, 0, 3],
        ]);
    });

    it('GC: empty map runs no PO/GI query', async () => {
        const { service, manager } = build({ kind: 'gc', mapRows: [], po: [], gi: [] });
        expect(await service.getGcDemandDashboard()).toEqual([]);
        expect(manager.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('chunks ids by 1000', async () => {
        const rows = Array.from({ length: 1500 }, (_, i) => pmr(i + 1, 1));
        const { service, poCalls } = build({ kind: 'npl', mapRows: rows, po: [], gi: [] });
        await service.getNplDemandDashboard();
        expect(poCalls.map(c => c.ids.length)).toEqual([1000, 500]);
    });

    it('NPL: only requirements of non-CLOSED PFOs are queried', async () => {
        const { service, manager } = build({ kind: 'npl', mapRows: [], po: [], gi: [] });
        await service.getNplDemandDashboard();
        const where = manager.find.mock.calls[0][1].where;
        expect(where.pfo.status).toEqual(Not(PfoStatus.CLOSED));
    });

    it('GI sums are restricted to open PFOs (closed/old-period issues excluded)', async () => {
        const { service, qbs } = build({ kind: 'npl', mapRows: [pmr(1, 4)], po: [], gi: [] });
        await service.getNplDemandDashboard();
        expect(qbs.GoodsIssueItem.gcSql).toEqual(['gi.pfo_id IN (SUB)']);
        expect(qbs.GoodsIssueItem.setParameter).toHaveBeenCalledWith('closedPfo', PfoStatus.CLOSED);
        expect(qbs.PurchaseOrderItem.gcSql).toEqual([]);
    });

    it('GC: issue sums are NOT restricted by PFO status (DEMANDAUDIT Q2 chỉ áp cho NPL)', async () => {
        const { service, qbs } = build({ kind: 'gc', mapRows: [pfoWith([10])], po: [], gi: [] });
        await service.getGcDemandDashboard();
        expect(qbs.GoodsIssueItem.gcSql).toEqual([]);
        expect(qbs.GoodsIssueItem.setParameter).not.toHaveBeenCalledWith('closedPfo', expect.anything());
    });
});
