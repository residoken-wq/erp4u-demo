import { BadRequestException } from '@nestjs/common';
import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

function inboxController(all: boolean) {
    const orders = [
        ['QUOTATION', '2026-12-23'], ['SO_PENDING', '2026-12-24'],
        ['DEPOSITED', '2026-12-25'], ['PARTIAL_DELIVERY', '2026-12-26'],
        ['CANCELLED', '2026-12-23'], ['DELIVERED', '2026-12-23'],
        ['COMPLETED', '2026-12-23'], ['SO_PENDING', null],
        ['QUOTATION', null], ['SO_CONFIRMED', '2026-12-24'],
    ].map(([status, delivery_date], i) => ({
        id: i + 1, status, delivery_date, assigned_to_id: i < 8 ? 10 : 20,
        customer: { name: 'Demo', assigned_to_id: 20, phone: '0900000001' },
    }));
    const ownerScope = new SalesOwnerScopeService(
        { getValue: jest.fn().mockResolvedValue('true') } as any,
        { hasAny: jest.fn().mockResolvedValue(all) } as any,
    );
    const orderRepo = {
        createQueryBuilder() {
            let rows = orders;
            return {
                select: jest.fn().mockReturnThis(),
                addSelect: jest.fn().mockReturnThis(),
                leftJoin: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                addOrderBy: jest.fn().mockReturnThis(),
                andWhere(sql: string, params: any) {
                    if (sql === '"owner"."assigned_to_id" = :salesOwnerScopeActorId') {
                        rows = rows.filter(o => o.assigned_to_id === params.salesOwnerScopeActorId);
                    } else if (sql === "owner.status = 'QUOTATION'") {
                        rows = rows.filter(o => o.status === 'QUOTATION');
                    } else if (sql === 'owner.delivery_date < :today') {
                        rows = rows.filter(o => o.delivery_date && o.delivery_date < params.today);
                    } else if (sql === 'owner.status::text NOT IN (:...excluded)') {
                        rows = rows.filter(o => !params.excluded.includes(o.status));
                    } else {
                        throw new Error(sql);
                    }
                    return this;
                },
                getMany: async () => rows,
            };
        },
    };
    return new SalesController(Object.assign(Object.create(SalesService.prototype), { orderRepo, ownerScope }));
}

describe('GET /sales?view=inbox', () => {
    afterEach(() => { jest.useRealTimers(); });

    it.each([
        ['2026-12-25T16:59:59Z', '2026-12-25'],
        ['2026-12-25T17:00:00Z', '2026-12-26'],
    ])('matches lite TEAM filters at %s for restricted and unrestricted actors', async (instant, day) => {
        jest.useFakeTimers().setSystemTime(new Date(instant));
        const req = { user: { id: 10, groupId: 2 } };
        for (const all of [false, true]) {
            const controller = inboxController(all);
            const lite = await controller.findAll(req, '1') as any[];
            const inbox = await controller.findAll(req, undefined, undefined, { view: 'inbox' }) as any;
            const ids = (rows: any[]) => rows.map(row => row.id);
            expect(ids(inbox.quotations)).toEqual(all ? [1, 9] : [1]);
            expect(ids(inbox.quotations)).toEqual(ids(lite.filter(o => o.status === 'QUOTATION')));
            expect(ids(inbox.overdue)).toEqual(ids(lite.filter(o =>
                !['QUOTATION', 'DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status)
                && o.delivery_date && o.delivery_date < day)));
            expect(inbox.overdue[0].customer_name).toBe('Demo');
            expect(inbox.overdue[0]).not.toHaveProperty('customer');
        }
    });

    it('rejects unsupported views and mixed filters with 400', () => {
        const controller = inboxController(false);
        for (const query of [{ view: 'other' }, { view: 'inbox', lite: '1' },
            { view: 'inbox', status: 'QUOTATION' }, { view: 'inbox', page: '1' }]) {
            expect(() => controller.findAll({}, undefined, undefined, query)).toThrow(BadRequestException);
        }
    });
});
