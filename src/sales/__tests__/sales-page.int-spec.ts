import { DataSource } from 'typeorm';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../../database/data-source';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { SalesService } from '../sales.service';
import { parseSalesPageQuery } from '../sales-page';
import { salesPageFrontend } from './sales-page-frontend';

// Chỉ chạy trên PostgreSQL riêng của CI.
describe('GET /sales?page SQL vs SalesPage', () => {
    jest.setTimeout(120_000);
    const schema = `sales_page_${process.pid}_${Date.now()}`;
    let ds: DataSource;
    let created = false;
    let service: SalesService;
    let actor: { id: number; groupId: number };

    beforeAll(async () => {
        ds = new DataSource(buildDataSourceOptions(process.env, {
            schema, synchronize: false, migrationsRun: false,
            extra: { options: `-c search_path=${schema},public` },
        }));
        await ds.initialize();
        await ds.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
        await ds.query(`CREATE SCHEMA "${schema}"`);
        created = true;
        await TenantContext.run({ tenantId: schema, schema }, () => ds.runMigrations());
        const [mine, other] = await ds.getRepository('User').save([1, 2].map(n => ({
            username: `demo${n}`, full_name: `Nhân viên Demo 0${n}`, password: 'demo',
        })));
        actor = { id: mine.id, groupId: 7 };
        const buyer = await ds.getRepository('Customer').save({
            code: 'DEMO-01', name: 'Khách hàng Demo 01', assigned_to_id: other.id,
        });
        const orderRepo = ds.getRepository('SalesOrder');
        const order = (code: string, status: string, time = '2026-01-31T17:00:00Z') => ({
            order_code: code, status, order_date: new Date(time), order_source: 'WEBSITE',
            customer_id: buyer.id, customer_name: 'Demo cũ', assigned_to_id: mine.id,
            total_amount: 100.25, paid_amount: 30.5,
        });
        await orderRepo.save([
            order('DEMO-1', 'COMPLETED', '2026-01-31T16:59:59.999Z'),
            order('DEMO-2', 'SO_PENDING'), order('DEMO-3', 'DEPOSITED'),
            { ...order('DEMO-4', 'PLANNED'), order_source: 'ERP' },
            order('DEMO-5', 'CANCELLED'), order('DEMO-6', 'QUOTATION'),
            { ...order('DEMO-%_\\', 'PARTIAL_DELIVERY'), customer_id: null, customer_name: 'Demo lẻ' },
            order('DEMO-7', 'DELIVERED', '2026-02-01T16:59:59.999Z'),
            order('DEMO-8', 'SO_CONFIRMED', '2026-02-01T17:00:00Z'),
            { ...order('DEMO-9', 'SO_PENDING'), assigned_to_id: other.id, total_amount: 90000 },
        ]);
        service = Object.assign(Object.create(SalesService.prototype), {
            orderRepo, transRepo: ds.getRepository('Transaction'),
            ownerScope: new SalesOwnerScopeService({ getValue: async () => 'true' } as any,
                { hasAny: async () => false } as any),
        });
    });

    afterAll(async () => {
        if (!ds?.isInitialized) return;
        try {
            if (created) await ds.query(`DROP SCHEMA "${schema}" CASCADE`);
        } finally {
            await ds.destroy();
        }
    });

    it.each([
        {}, { page: '2' }, { page: '99' }, { sort: 'order_date:asc', page: '2' },
        { q: 'DEMO CŨ' }, { q: 'demo lẻ' }, { q: '%_\\' }, { q: 'demo-9' },
        { q: 'khách', from: '2026-02-01', to: '2026-02-01', group: 'PROCESSING', source: 'WEBSITE' },
        { from: '2026-02-01', to: '2026-02-01', group: 'DELIVERED' },
        { status: 'QUOTATION,CANCELLED' }, { status: 'SO_PENDING,MANUFACTURING_COMPLETED', group: 'PROCESSING' },
    ])('matches scoped findAll and FE for %j', async raw => {
        const filter = parseSalesPageQuery({ page: '1', page_size: '2', ...raw });
        const legacy = await service.findAll(actor);
        expect(legacy).toHaveLength(9);
        const dir = filter.sort.endsWith(':asc') ? 1 : -1;
        legacy.sort((a, b) => dir * (a.order_date.getTime() - b.order_date.getTime() || a.id - b.id));
        const { ids, ...expected } = salesPageFrontend(legacy, filter);
        const start = (filter.page - 1) * filter.pageSize;
        const items = ids.slice(start, start + filter.pageSize).map(id => legacy.find(o => o.id === id));
        expect(await service.findPage(filter, actor)).toEqual({ ...expected, items });
    });
});
