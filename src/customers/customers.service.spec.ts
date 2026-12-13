import { CustomersService } from './customers.service';
import { SalesComment } from '../sales/sales-comment.entity';
import { NotFoundException } from '@nestjs/common';
import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';

const actor = { id: 12, groupId: 7 };
const scopeFor = (enabled: boolean) => new SalesOwnerScopeService(
    { getValue: async () => String(enabled) } as any,
    { hasAny: async () => false } as any,
);

describe('CustomersService.getComments', () => {
    it('loads order comments once and preserves fields and order for tied timestamps', async () => {
        const time = new Date('2026-01-01T00:00:00Z');
        const direct = { id: 1, created_at: time, content: 'Demo direct' };
        const senior = { id: 2, order_id: 10, created_at: time, sender_type: 'STAFF' };
        const junior = { id: 3, order_id: 20, created_at: time, sender_type: 'CUSTOMER' };
        const newer = { id: 4, order_id: 20, created_at: new Date('2026-01-02T00:00:00Z') };
        const query = {
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([newer, junior, senior]),
        };
        const orders = [{ id: 10, order_code: 'DEMO-10' }, { id: 20, order_code: 'DEMO-20' }];
        const customerRepo = { findOne: jest.fn().mockResolvedValue({ orders }) };
        const getRepository = jest.fn().mockReturnValue({ createQueryBuilder: jest.fn().mockReturnValue(query) });
        const comments = { find: jest.fn().mockResolvedValue([direct]), manager: { getRepository } };
        const service = new CustomersService(customerRepo as any, null, comments as any, null, null, null);

        expect(await service.getComments(7)).toEqual([
            { ...newer, source: 'SO', order_code: 'DEMO-20' },
            { ...direct, source: 'DIRECT', order_code: null },
            { ...senior, source: 'SO', order_code: 'DEMO-10' },
            { ...junior, source: 'SO', order_code: 'DEMO-20' },
        ]);
        expect(getRepository).toHaveBeenCalledWith(SalesComment);
        expect(query.getMany).toHaveBeenCalledTimes(1);
        expect(query.innerJoin).toHaveBeenCalledWith('comment.order', 'sales_order');
        expect(query.where).toHaveBeenCalledWith('sales_order.customer_id = :customerId', { customerId: 7 });
        expect(query.andWhere).toHaveBeenCalledWith('comment.deleted_at IS NULL');
        expect(query.orderBy).toHaveBeenCalledWith('comment.created_at', 'DESC');
    });

    it.each([false, true])('applies order and customer scope when enabled=%s', async enabled => {
        const created_at = new Date('2026-01-01');
        const orders = [{ id: 10, order_code: 'DEMO-10' }, { id: 20, order_code: 'DEMO-20' }];
        const rows = [{ order_id: 10, created_at }, { order_id: 20, created_at }];
        const andWhere = jest.fn().mockReturnThis();
        const query = {
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere,
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn(async () => andWhere.mock.calls.some(([, params]) =>
                params?.salesOwnerScopeActorId === actor.id) ? [rows[0]] : rows),
        };
        const findOne = jest.fn().mockResolvedValue({ orders, assigned_to_id: actor.id });
        const find = jest.fn().mockResolvedValue([{ created_at, content: 'Demo' }]);
        const comments = { find, manager: { getRepository: () => ({ createQueryBuilder: () => query }) } };
        const service = new CustomersService({ findOne } as any, null, comments as any, null, null, null,
            undefined, scopeFor(enabled));

        expect((await service.getComments(7, actor)).map(row => row.order_code)).toEqual(
            enabled ? [null, 'DEMO-10'] : [null, 'DEMO-10', 'DEMO-20'],
        );
        if (enabled) {
            expect(andWhere).toHaveBeenCalledWith(
                '"sales_order"."assigned_to_id" = :salesOwnerScopeActorId', { salesOwnerScopeActorId: actor.id },
            );
            findOne.mockResolvedValueOnce({ orders, assigned_to_id: 23 });
            await expect(service.getComments(7, actor)).rejects.toBeInstanceOf(NotFoundException);
            expect(find).toHaveBeenCalledTimes(1);
        } else {
            expect(andWhere).toHaveBeenCalledTimes(1);
        }
    });
});

describe('CustomersService.getCreditHistory', () => {
    it.each([false, true])('preserves customer credits and scopes linked orders when enabled=%s', async enabled => {
        const rows = [
            { id: 5, sales_order_id: null, reference_code: 'DEMO-CUSTOMER-CREDIT' },
            { id: 4, sales_order_id: 10 },
            { id: 3, sales_order_id: 20 },
            { id: 2, sales_order_id: null, reference_code: 'DEMO-10' },
            { id: 1, sales_order_id: null, reference_code: 'DEMO-20' },
        ];
        const andWhere = jest.fn().mockReturnThis();
        const query = {
            leftJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere,
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn(async () => andWhere.mock.calls[0]?.[1]?.salesOwnerScopeActorId === actor.id
                ? [rows[0], rows[1], rows[3]] : rows),
        };
        const creditRepo = {
            find: jest.fn().mockResolvedValue(rows),
            createQueryBuilder: jest.fn().mockReturnValue(query),
        };
        const service = new CustomersService(null, null, null, creditRepo as any, null, null,
            undefined, scopeFor(enabled));

        expect((await service.getCreditHistory(7, actor)).map(row => row.id)).toEqual(
            enabled ? [5, 4, 2] : [5, 4, 3, 2, 1],
        );
        if (enabled) {
            expect(query.leftJoin).toHaveBeenCalledWith('sales_orders', 'sales_order',
                expect.stringContaining('sales_order.order_code = credit.reference_code'));
            expect(query.andWhere).toHaveBeenCalledWith(
                '((credit.sales_order_id IS NULL AND sales_order.id IS NULL) OR ("sales_order"."assigned_to_id" = :salesOwnerScopeActorId))',
                { salesOwnerScopeActorId: actor.id },
            );
        } else {
            expect(creditRepo.createQueryBuilder).not.toHaveBeenCalled();
        }
    });
});
