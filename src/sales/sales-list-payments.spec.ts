import { BadRequestException } from '@nestjs/common';
import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

function listRepo(rows: unknown[]) {
    const query = {
        setFindOptions: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(rows),
    };
    return { createQueryBuilder: () => query, query };
}

describe('SalesService.findAll', () => {
    it('preserves order, customer fallbacks and payment summaries with one batch', async () => {
        const orders = [
            { total_amount: 10, order_code: 'DEMO-03', customer_name: 'Old name', customer: { name: 'Demo 03' } },
            { total_amount: 10, order_code: 'DEMO-02', customer_name: 'Demo 02' },
            { total_amount: 25, order_code: 'DEMO-01' },
        ];
        const orderRepo = listRepo(orders);
        const transRepo = { find: jest.fn().mockResolvedValue([
            { reference_code: 'DEMO-01', date: '2026-01-01', amount: '15.50' },
            { reference_code: 'DEMO-03', date: '2026-01-02', amount: '5.50' },
            { reference_code: 'DEMO-01', date: '2026-01-03', amount: '2.50' },
            { reference_code: 'BULK', date: '2026-01-04', amount: 20,
                allocations: [{ refCode: 'DEMO-03', amount: 5 }, { refCode: 'DEMO-01', amount: 7 }] },
            { reference_code: 'DEMO-01', date: '2026-01-05', amount: 8, reference_type: 'CUSTOMER_CREDIT_OFFSET' },
            { reference_code: 'DEMO-01', date: '2026-01-06', amount: -8, reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL' },
        ]) };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;

        expect(await service.findAll()).toEqual([
            { ...orders[0], customer_name: 'Demo 03', paid_amount: 10.5, remaining_amount: 0, payment_status: 'PAID', deposit_date: '2026-01-02' },
            { ...orders[1], paid_amount: 0, remaining_amount: 10, payment_status: 'UNPAID', deposit_date: null },
            { ...orders[2], customer_name: null, paid_amount: 25, remaining_amount: 0, payment_status: 'PAID', deposit_date: '2026-01-01' },
        ]);
        expect(orderRepo.query.orderBy).toHaveBeenCalledWith(expect.stringMatching(/^CAST\(owner\.order_date \+ INTERVAL '-?\d+ minutes' AS date\)$/), 'DESC');
        expect(orderRepo.query.addOrderBy).toHaveBeenCalledWith('owner.id', 'DESC');
        expect(orderRepo.query.setFindOptions).toHaveBeenCalledWith({
            relations: ['customer', 'customer.assigned_to', 'assigned_to'],
        });
        expect(transRepo.find).toHaveBeenCalledTimes(2);
        expect(transRepo.find).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.arrayContaining([
                expect.objectContaining({ type: 'INCOME', status: 'COMPLETED', reference_code: expect.anything() }),
                expect.objectContaining({ type: 'INCOME', status: 'COMPLETED', allocations: expect.anything() }),
                expect.objectContaining({ type: 'EXPENSE', status: 'COMPLETED', reference_type: expect.anything(), reference_code: expect.anything() }),
                expect.objectContaining({ type: 'EXPENSE', status: 'COMPLETED', reference_type: expect.anything(), allocations: expect.anything() }),
            ]),
        }));
    });

    it('customer.assigned_to (join mới) chỉ trả id/tên; order.assigned_to giữ nguyên như trước (thông báo giao hàng cần SĐT nhân viên)', async () => {
        const orders = [
            {
                total_amount: 100,
                order_code: 'DEMO-OWNER-1',
                assigned_to_id: 2,
                assigned_to: { id: 2, full_name: '', username: 'staff02', email: 'staff02@example.com', phone: '0900000002', ip_address: '127.0.0.1' },
                customer: {
                    name: 'Khách hàng Demo 01',
                    assigned_to_id: 3,
                    assigned_to: { id: 3, full_name: 'Nhân viên Demo 03', username: 'staff03', email: 'staff03@example.com' },
                },
            },
            {
                total_amount: 200,
                order_code: 'DEMO-OWNER-2',
                assigned_to_id: null,
                assigned_to: null,
                customer: {
                    name: 'Khách hàng Demo 02',
                    assigned_to_id: 4,
                    assigned_to: { id: 4, full_name: 'Nhân viên Demo 04', username: 'staff04', email: 'staff04@example.com', password: 'secret' },
                },
            },
        ];
        const orderRepo = listRepo(orders);
        const transRepo = { find: jest.fn().mockResolvedValue([]) };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;

        const result = (await service.findAll()) as any[];

        expect(result[0].assigned_to).toEqual(expect.objectContaining({ id: 2, username: 'staff02' }));
        expect(result[0].customer?.assigned_to).toEqual({ id: 3, full_name: 'Nhân viên Demo 03', username: 'staff03' });
        expect(result[1].assigned_to).toBeNull();
        expect(result[1].customer?.assigned_to).toEqual({ id: 4, full_name: 'Nhân viên Demo 04', username: 'staff04' });
        expect(result[1].customer?.assigned_to).not.toHaveProperty('email');
        expect(result[1].customer?.assigned_to).not.toHaveProperty('password');
    });

    it('full mode without params calls payment & return progress computation; lite=1 skips both and drops customer.assigned_to', async () => {
        const orders = [
            {
                id: 11, uuid: 'demo-11', customer_id: 101, assigned_to_id: 2, status: 'DEPOSITED',
                order_date: new Date('2026-02-01'), delivery_date: '2026-02-04',
                total_amount: 500,
                order_code: 'SO-DEMO-11',
                customer_name: 'Old Demo',
                customer: { id: 101, name: 'Khách hàng Demo 11', phone: '0900000001' },
                assigned_to: { id: 2, full_name: 'Nhân viên Demo 02', username: 'staff02' },
            },
        ];
        const orderRepo = listRepo(orders);
        const transRepo = { find: jest.fn().mockResolvedValue([]) };
        const getOrderReturnProgressMap = jest.fn().mockResolvedValue(new Map());
        const service = Object.assign(Object.create(SalesService.prototype), {
            orderRepo,
            transRepo,
            salesReturnSourceService: { getOrderReturnProgressMap },
        }) as SalesService;

        // Bản đủ (không tham số) vẫn tính công nợ & tiến độ trả hàng
        const fullRows = await service.findAll() as any[];
        expect(transRepo.find).toHaveBeenCalledTimes(2);
        expect(getOrderReturnProgressMap).toHaveBeenCalledWith([11]);
        expect(fullRows[0]).toMatchObject({ paid_amount: 0, payment_status: 'UNPAID', return_progress_status: 'NONE' });

        transRepo.find.mockClear();
        getOrderReturnProgressMap.mockClear();

        // Bản nhẹ (lite=1) bỏ tính công nợ & tiến độ trả hàng, chỉ join customer & assigned_to
        orderRepo.query.getMany.mockResolvedValueOnce([{
            ...orders[0], internal_note: 'demo', payment_status: 'UNPAID',
            customer: { ...orders[0].customer, assigned_to_id: 2, address: 'Demo' },
            assigned_to: { ...orders[0].assigned_to, email: 'demo@example.com' },
        }]);
        const liteRows = await service.findAll(undefined, { lite: true }) as any[];
        expect(orderRepo.query.select).toHaveBeenCalledWith([
            'owner.id', 'owner.uuid', 'owner.order_code', 'owner.status', 'owner.order_date', 'owner.delivery_date',
            'owner.total_amount', 'owner.customer_id', 'owner.customer_name', 'owner.assigned_to_id',
            'customer.id', 'customer.name', 'customer.phone', 'customer.assigned_to_id',
            'seller.id', 'seller.full_name', 'seller.username',
        ]);
        expect(transRepo.find).not.toHaveBeenCalled();
        expect(getOrderReturnProgressMap).not.toHaveBeenCalled();
        expect(liteRows).toEqual([
            {
                ...orders[0],
                customer_name: 'Khách hàng Demo 11',
            },
        ]);
        expect(liteRows[0]).not.toHaveProperty('payment_status');
        expect(liteRows[0]).not.toHaveProperty('return_progress_status');
    });

    it('lite=1 enforces seller owner scope so seller A cannot see seller B orders', async () => {
        const allOrders = [
            {
                id: 1,
                order_code: 'SO-DEMO-A',
                assigned_to_id: 10,
                customer_id: 101,
                customer: { id: 101, name: 'Khách hàng Demo A', assigned_to_id: 10 },
                assigned_to: { id: 10, full_name: 'Nhân viên Demo A', username: 'sales_a' },
            },
            {
                id: 2,
                order_code: 'SO-DEMO-B',
                assigned_to_id: 20,
                customer_id: 102,
                customer: { id: 102, name: 'Khách hàng Demo B', assigned_to_id: 10, phone: '0900000002' },
                assigned_to: { id: 20, full_name: 'Nhân viên Demo B', username: 'sales_b' },
            },
        ];
        const ownerScope = new SalesOwnerScopeService(
            { getValue: jest.fn().mockResolvedValue('true') } as any,
            { hasAny: jest.fn().mockResolvedValue(false) } as any,
        );
        const createQueryBuilder = jest.fn(() => {
            let scopedActorId: number | undefined;
            const qb: any = {
                ...listRepo([]).query,
                andWhere: jest.fn((_sql: string, params: Record<string, any>) => {
                    scopedActorId = params?.salesOwnerScopeActorId;
                    return qb;
                }),
                getMany: jest.fn(async () =>
                    allOrders.filter((o) => scopedActorId !== undefined && o.assigned_to_id === scopedActorId),
                ),
            };
            return qb;
        });
        const transRepo = { find: jest.fn() };
        const service = Object.assign(Object.create(SalesService.prototype), {
            ownerScope,
            orderRepo: { createQueryBuilder },
            transRepo,
        }) as SalesService;

        const sellerA = { id: 10, groupId: 2 };
        const rowsA = await service.findAll(sellerA, { lite: true }) as any[];
        expect(rowsA.map((r) => r.order_code)).toEqual(['SO-DEMO-A']);
        expect(transRepo.find).not.toHaveBeenCalled();

        const sellerB = { id: 20, groupId: 2 };
        const rowsB = await service.findAll(sellerB, { lite: true }) as any[];
        expect(rowsB.map((r) => r.order_code)).toEqual(['SO-DEMO-B']);
        expect(rowsB[0].customer).toEqual({ name: 'Khách hàng Demo B' });
        expect(rowsB[0]).not.toHaveProperty('customer_id');
    });

    it('filters valid status list in SQL and throws 400 BadRequestException on invalid status', async () => {
        const orderRepo = listRepo([]);
        const transRepo = { find: jest.fn() };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo, transRepo }) as SalesService;
        const controller = new SalesController(service);

        await controller.findAll({ user: { id: 1, groupId: 1 } }, '1', 'QUOTATION, SO_PENDING');
        expect(orderRepo.query.andWhere).toHaveBeenCalledWith(
            'CAST(owner.status AS text) IN (:...statuses)', { statuses: ['QUOTATION', 'SO_PENDING'] },
        );
        await controller.findAll({ user: null }, undefined, 'MANUFACTURING_COMPLETED');
        expect(orderRepo.query.andWhere).toHaveBeenLastCalledWith(
            'CAST(owner.status AS text) IN (:...statuses)', { statuses: ['MANUFACTURING_COMPLETED'] },
        );
        expect(transRepo.find).not.toHaveBeenCalled();

        await expect(controller.findAll({ user: null }, '1', 'QUOTATION,INVALID_STATUS')).rejects.toThrow(
            BadRequestException,
        );
        await expect(service.findAll(undefined, { status: ['NOPE'] })).rejects.toThrow(/không hợp lệ/);
    });
});
