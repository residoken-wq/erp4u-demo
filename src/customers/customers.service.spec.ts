import { CustomersService } from './customers.service';
import { SalesComment } from '../sales/sales-comment.entity';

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
});
