import { BadRequestException } from '@nestjs/common';
import {
    PORTAL_ACTIVE_ORDER_STATUSES,
    PORTAL_ORDERS_PAGE_SIZE,
    PortalController,
} from '../portal.controller';

describe('PortalController.getDashboard totals and paging', () => {
    function makeDataset() {
        const customerAOrders = Array.from({ length: 25 }, (_, index) => {
            const id = 100 - index;
            const status = index === 0
                ? 'CANCELLED'
                : index <= 3
                    ? 'IN_PRODUCTION'
                    : index === 4
                        ? 'SO_PENDING'
                        : 'COMPLETED';
            return {
                id,
                uuid: `u-${id}`,
                order_code: `SO-${id}`,
                customer_id: 1,
                status,
                total_amount: 1000,
                order_date: new Date(Date.UTC(2026, 11, 25 - Math.floor(index / 2))),
                items: [],
            };
        });
        const customerBOrders = [
            {
                id: 999,
                uuid: 'u-999',
                order_code: 'SO-OTHER',
                customer_id: 2,
                status: 'IN_PRODUCTION',
                total_amount: 999999,
                order_date: new Date(Date.UTC(2026, 11, 30)),
                items: [],
            },
        ];
        return [...customerAOrders, ...customerBOrders];
    }

    function makeController(allOrders: any[]) {
        const findSpy = jest.fn(async (opts: any) => {
            const cid = opts?.where?.customer_id;
            const filtered = allOrders
                .filter((o) => o.customer_id === cid)
                .sort((a, b) => (b.order_date.getTime() - a.order_date.getTime()) || (b.id - a.id));
            const skip = opts?.skip ?? 0;
            const take = opts?.take ?? filtered.length;
            return filtered.slice(skip, skip + take);
        });

        const qbSpy = jest.fn(() => {
            let filterCustomerId: number | undefined;
            const params: Record<string, any> = {};
            const q: any = {
                select: jest.fn(() => q),
                addSelect: jest.fn(() => q),
                where: jest.fn((_sql: string, p: Record<string, any>) => {
                    filterCustomerId = p.customerId;
                    return q;
                }),
                setParameters: jest.fn((p: Record<string, any>) => {
                    Object.assign(params, p);
                    return q;
                }),
                getRawOne: jest.fn(async () => {
                    const rows = allOrders.filter((o) => o.customer_id === filterCustomerId);
                    const total_orders = rows.length;
                    const total_revenue = rows
                        .filter((o) => o.status !== params.cancelledStatus)
                        .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
                    const active_orders = rows
                        .filter((o) => params.activeStatuses.includes(o.status))
                        .length;
                    return { total_orders, total_revenue, active_orders };
                }),
            };
            return q;
        });

        const salesService = {
            getActivePromotionsForCustomer: jest.fn(async () => []),
            getOrderReceivableDetailsMap: jest.fn(async (orders: any[]) =>
                new Map(
                    orders.map((o) => [
                        o,
                        {
                            netAmount: o.total_amount,
                            returnedAmount: 0,
                            paidAmount: 0,
                            basePaidAmount: 0,
                            remaining: o.total_amount,
                        },
                    ]),
                ),
            ),
        };

        const controller = Object.assign(Object.create(PortalController.prototype), {
            validateSession: jest.fn(async () => ({ slug: 'demo-1', customer_id: 1 })),
            customerRepo: {
                findOne: jest.fn(async ({ where }: any) => ({
                    id: where.id,
                    name: 'Khách hàng Demo 01',
                    code: 'KH-01',
                    email: 'demo@example.com',
                    phone: '0900000001',
                    address: 'Demo',
                })),
            },
            salesOrderRepo: {
                find: findSpy,
                createQueryBuilder: qbSpy,
            },
            configRepo: { findOne: jest.fn(async () => null) },
            salesService,
        }) as PortalController;

        return { controller, findSpy };
    }

    it('computes aggregate stats over all orders of session customer without mixing other customers', async () => {
        const { controller, findSpy } = makeController(makeDataset());

        const firstPage: any = await controller.getDashboard('demo-1', 'Bearer tok');

        expect(firstPage.stats).toEqual({
            total_orders: 25,
            total_revenue: 24000, // 25 orders * 1000 minus 1 CANCELLED, excluding customer 2
            active_orders: 4,     // 3 IN_PRODUCTION + 1 SO_PENDING, excluding customer 2
        });
        expect(PORTAL_ACTIVE_ORDER_STATUSES).toEqual([
            'SO_PENDING',
            'SO_CONFIRMED',
            'DEPOSITED',
            'SAMPLE_APPROVED',
            'IN_PRODUCTION',
            'PLANNED',
            'MANUFACTURING_COMPLETED',
        ]);
        expect(firstPage.orders).toHaveLength(PORTAL_ORDERS_PAGE_SIZE);
        expect(firstPage.orders_has_more).toBe(true);
        expect(firstPage.orders.every((o: any) => o.order_code !== 'SO-OTHER')).toBe(true);
        expect(findSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { customer_id: 1 },
                order: { order_date: 'DESC', id: 'DESC' },
                skip: 0,
                take: 21,
            }),
        );
    });

    it('supports orders_offset paging and returns orders_has_more=false on the last page', async () => {
        const { controller, findSpy } = makeController(makeDataset());

        const secondPage: any = await controller.getDashboard('demo-1', 'Bearer tok', '20');

        expect(secondPage.stats).toEqual({
            total_orders: 25,
            total_revenue: 24000,
            active_orders: 4,
        });
        expect(secondPage.orders).toHaveLength(5);
        expect(secondPage.orders_has_more).toBe(false);
        expect(findSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                skip: 20,
                take: 21,
            }),
        );
    });

    it('rejects invalid orders_offset with 400 BadRequestException', async () => {
        const { controller } = makeController(makeDataset());

        for (const bad of ['-1', '1.5', 'abc', '']) {
            await expect(controller.getDashboard('demo-1', 'Bearer tok', bad)).rejects.toBeInstanceOf(BadRequestException);
        }
    });
});
