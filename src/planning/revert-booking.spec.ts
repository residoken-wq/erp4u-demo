import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { BookingStatus, SalesOrderItem } from '../sales/sales-order-item.entity';
import { SalesOrder, SalesOrderStatus } from '../sales/sales-order.entity';
import { InventoryStock } from '../inventory/inventory-stock.entity';
import { InventoryService } from '../inventory/inventory.service';
import { In } from 'typeorm';
import { Product } from '../products/product.entity';
import { ProductionFulfillmentOrder } from './pfo.entity';
import { PlanningController } from './planning.controller';
import { PlanningService } from './planning.service';
import { PfoDemandService } from './pfo-demand.service';
import { PfoBomEngineService } from './pfo-bom-engine.service';
import { PfoSourcingService } from './pfo-sourcing.service';
import { PfoExecutionService } from './pfo-execution.service';

describe('Revert confirmed booking', () => {
    function setup(deliveries: unknown[]) {
        const update = jest.fn();
        const item = {
            id: 3, order_id: 4, sku: 'DEMO', booking_status: BookingStatus.CONFIRMED,
            booked_quantity: 2, product: { id: 5 }, order: { deliveries },
        };
        const items = { findOneBy: jest.fn().mockResolvedValue(item), findOne: jest.fn().mockResolvedValue(item), update };
        const orders = { findOneOrFail: jest.fn().mockResolvedValue({ id: 4 }) };
        const qb = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(), execute: jest.fn() };
        const products = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
        const repos = new Map<unknown, unknown>([[SalesOrderItem, items], [SalesOrder, orders], [Product, products]]);
        const manager = { getRepository: entity => repos.get(entity) };
        const service = { orderItemRepo: { manager: { transaction: callback => callback(manager) } } };
        return { run: () => PlanningService.prototype.revertBooking.call(service, 3), items, orders, qb };
    }

    it('checks exports inside the shared order lock and blocks an exported SKU', async () => {
        const { run, items, orders, qb } = setup([{ status: 'SHIPPED', items: [{ sku: 'DEMO', quantity: 1 }] }]);
        await expect(run()).rejects.toThrow('đã xuất kho');
        expect(orders.findOneOrFail).toHaveBeenCalledWith({ where: { id: 4 }, lock: { mode: 'pessimistic_write' } });
        expect(orders.findOneOrFail.mock.invocationCallOrder[0]).toBeLessThan(items.findOne.mock.invocationCallOrder[0]);
        expect(qb.execute).not.toHaveBeenCalled();
        expect(items.update).not.toHaveBeenCalled();
    });

    it('moves the booking back to temporary and releases its approved stock', async () => {
        const { run, items, qb } = setup([{ status: 'PENDING_EXPORT', items: [{ sku: 'DEMO', quantity: 1 }] }]);
        await run();
        expect(qb.where).toHaveBeenCalledWith('id = :id', { id: 5, quantity: 2 });
        expect(items.update).toHaveBeenCalledWith(3, {
            booking_status: BookingStatus.TEMPORARY, booking_expires_at: expect.any(Date),
        });
    });

    it.each([SalesOrderStatus.COMPLETED, SalesOrderStatus.CANCELLED])(
        'blocks revertBooking when SalesOrder is %s before mutating stock or items (N-04)',
        async (status) => {
            const { run, items, orders, qb } = setup([]);
            orders.findOneOrFail.mockResolvedValue({ id: 4, status });
            await expect(run()).rejects.toThrow('Không thể hoàn tác booking');
            expect(items.findOne).not.toHaveBeenCalled();
            expect(qb.execute).not.toHaveBeenCalled();
            expect(items.update).not.toHaveBeenCalled();
        },
    );
});

describe('Confirm bookings transaction and partial booking consistency (F-02)', () => {
    function setupConfirm(opts: {
        orderItems: any[];
        productsMap: Map<number, any>;
        stocks: Array<{ item_type: string; warehouse_code: string; item_id: number; quantity: number }>;
        exports?: { items: { sku: string; quantity: number }[] }[];
    }) {
        const callOrder: string[] = [];
        const pfoRepo = {
            findOne: jest.fn().mockResolvedValue({ id: 10, sales_order_id: 4 }),
        };
        const ordersRepo = {
            findOneOrFail: jest.fn(async (): Promise<{ id: number; status?: SalesOrderStatus }> => {
                callOrder.push('lockOrder');
                return { id: 4 };
            }),
        };
        const itemsRepo = {
            find: jest.fn(async () => {
                callOrder.push('findItems');
                return opts.orderItems;
            }),
            update: jest.fn(async (id, changes) => {
                const target = opts.orderItems.find(i => i.id === id);
                if (target) Object.assign(target, changes);
            }),
        };
        const productRepo = {
            findOne: jest.fn(async ({ where: { id } }) => {
                callOrder.push(`lockProduct:${id}`);
                const prod = opts.productsMap.get(id);
                return prod ? { ...prod } : null;
            }),
            createQueryBuilder: jest.fn(() => {
                let setSpec: Record<string, any> = {};
                let whereParams: Record<string, any> = {};
                const qb: any = {
                    update: jest.fn().mockReturnThis(),
                    set: jest.fn((fields) => {
                        setSpec = fields;
                        return qb;
                    }),
                    where: jest.fn((_sql, params) => {
                        whereParams = params;
                        return qb;
                    }),
                    execute: jest.fn(async () => {
                        callOrder.push(`atomicUpdate:${whereParams.id}`);
                        const prod = opts.productsMap.get(whereParams.id);
                        if (prod) {
                            if (typeof setSpec.approved_booking_stock === 'function') {
                                prod.approved_booking_stock = Number(prod.approved_booking_stock || 0) + Number(whereParams.approvedDelta || 0);
                            }
                            if (typeof setSpec.booking_stock === 'function') {
                                if (whereParams.bookingDelta !== undefined) {
                                    prod.booking_stock = Number(prod.booking_stock || 0) + Number(whereParams.bookingDelta);
                                } else if (whereParams.bookingRelease !== undefined) {
                                    prod.booking_stock = Math.max(0, Number(prod.booking_stock || 0) - Number(whereParams.bookingRelease));
                                }
                            }
                        }
                    }),
                };
                return qb;
            }),
        };
        const stockRepo = { find: jest.fn().mockResolvedValue(opts.stocks) };
        const repos = new Map<unknown, unknown>([
            [ProductionFulfillmentOrder, pfoRepo],
            [SalesOrder, ordersRepo],
            [SalesOrderItem, itemsRepo],
            [Product, productRepo],
            [InventoryStock, stockRepo],
            ['SalesDelivery', { find: jest.fn().mockResolvedValue(opts.exports ?? []) }],
        ]);
        const manager = { getRepository: (entity: unknown) => repos.get(entity) };
        const service = {
            orderItemRepo: { manager: { transaction: (cb: any) => cb(manager) } },
            inventoryService: { getProductStocks: InventoryService.prototype.getProductStocks },
            productsService: { update: jest.fn(), getComboComponents: jest.fn().mockResolvedValue([]) },
            invalidateAnalysisCache: jest.fn(),
            applyAtomicBookingApproval: (PlanningService.prototype as any).applyAtomicBookingApproval,
        };
        return {
            run: (itemIds?: number[]) => PlanningService.prototype.confirmBookings.call(service, 10, itemIds),
            callOrder,
            ordersRepo,
            productRepo,
            itemsRepo,
            service,
            stockRepo,
        };
    }

    it('queries stock through the transaction manager for only the locked products', async () => {
        const product = { id: 5, sku: 'A', booking_stock: 4, approved_booking_stock: 0 };
        const { run, stockRepo } = setupConfirm({
            orderItems: [{ id: 1, sku: 'A', product, quantity: 8, booked_quantity: 4, booking_status: BookingStatus.TEMPORARY }],
            productsMap: new Map([[5, product]]),
            stocks: [],
        });
        await run();
        expect(stockRepo.find).toHaveBeenCalledWith({ where: { item_type: 'PRODUCT', item_id: In([5]) } });
    });

    it('caps approval at the quantity still to ship after an earlier export', async () => {
        const product = { id: 5, sku: 'A', booking_stock: 4, approved_booking_stock: 0 };
        const { run, itemsRepo } = setupConfirm({
            orderItems: [{ id: 1, sku: 'A', product, quantity: 8, booked_quantity: 4, booking_status: BookingStatus.TEMPORARY }],
            productsMap: new Map([[5, product]]),
            stocks: [{ item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 5, quantity: 10 }],
            exports: [{ items: [{ sku: 'A', quantity: 6 }] }],
        });
        await run();
        expect(itemsRepo.update).toHaveBeenCalledWith(1, expect.objectContaining({ booked_quantity: 2 }));
        expect(product).toMatchObject({ booking_stock: 2, approved_booking_stock: 2 });
    });

    it('approves reopened quantities using the same return-aware calculation as stock export', async () => {
        const product = { id: 5, sku: 'A', booking_stock: 4, approved_booking_stock: 0 };
        const line = { id: 1, sku: 'A', product, quantity: 8, booked_quantity: 4, booking_status: BookingStatus.TEMPORARY };
        const exports = [{ items: [{ sku: 'A', quantity: 8 }] }];
        const { run, itemsRepo, service } = setupConfirm({
            orderItems: [line],
            productsMap: new Map([[5, product]]),
            stocks: [{ item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 5, quantity: 10 }],
            exports,
        });
        const source = { getOpenDeliveryQuantities: jest.fn().mockResolvedValue(new Map([[line, 2]])) };
        Object.assign(service.inventoryService, {
            getOpenDeliveryQuantities: InventoryService.prototype.getOpenDeliveryQuantities,
            salesReturnSourceService: source,
        });

        await run();

        expect(source.getOpenDeliveryQuantities).toHaveBeenCalledWith(expect.anything(), 4, [line], exports);
        expect(itemsRepo.update).toHaveBeenCalledWith(1, expect.objectContaining({ booked_quantity: 2 }));
    });

    it('locks SalesOrder then Products in ascending ID order and updates approved_booking_stock atomically', async () => {
        const productsMap = new Map<number, any>([
            [20, { id: 20, sku: 'P-20', product_type: 'STANDARD', booking_stock: 5, approved_booking_stock: 10 }],
            [10, { id: 10, sku: 'P-10', product_type: 'STANDARD', booking_stock: 3, approved_booking_stock: 0 }],
        ]);
        const orderItems = [
            { id: 1, order_id: 4, sku: 'P-20', quantity: 5, booked_quantity: 5, booking_status: BookingStatus.TEMPORARY, product: productsMap.get(20) },
            { id: 2, order_id: 4, sku: 'P-10', quantity: 3, booked_quantity: 3, booking_status: BookingStatus.TEMPORARY, product: productsMap.get(10) },
        ];
        const { run, callOrder, ordersRepo, productRepo, service } = setupConfirm({
            orderItems,
            productsMap,
            stocks: [
                { item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 20, quantity: 20 },
                { item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 10, quantity: 10 },
            ],
        });

        await run();

        expect(ordersRepo.findOneOrFail).toHaveBeenCalledWith({ where: { id: 4 }, lock: { mode: 'pessimistic_write' } });
        expect(productRepo.findOne).toHaveBeenCalledWith({ where: { id: 10 }, lock: { mode: 'pessimistic_write' } });
        expect(productRepo.findOne).toHaveBeenCalledWith({ where: { id: 20 }, lock: { mode: 'pessimistic_write' } });
        expect(callOrder.slice(0, 4)).toEqual(['lockOrder', 'findItems', 'lockProduct:10', 'lockProduct:20']);
        expect(service.productsService.update).not.toHaveBeenCalled();
        expect(productsMap.get(20).approved_booking_stock).toBe(15);
        expect(productsMap.get(10).approved_booking_stock).toBe(3);
    });

    it('re-confirming a reverted partial booking caps at booked_quantity and never exceeds booking_stock', async () => {
        const product = { id: 5, sku: 'PARTIAL', product_type: 'STANDARD', booking_stock: 4, approved_booking_stock: 0 };
        const productsMap = new Map([[5, product]]);
        const orderItems = [
            { id: 7, order_id: 4, sku: 'PARTIAL', quantity: 10, booked_quantity: 4, booking_status: BookingStatus.TEMPORARY, product },
        ];
        const { run, itemsRepo } = setupConfirm({
            orderItems,
            productsMap,
            stocks: [{ item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 5, quantity: 10 }],
        });

        await run();

        expect(product.approved_booking_stock).toBe(4);
        expect(product.booking_stock).toBe(4);
        expect(product.approved_booking_stock).toBeLessThanOrEqual(product.booking_stock);
        expect(itemsRepo.update).toHaveBeenCalledWith(7, {
            booking_status: BookingStatus.CONFIRMED,
            booking_expires_at: null,
            booked_quantity: 4,
        });
    });

    it('releases excess booking_stock atomically if available stock dropped since partial booking', async () => {
        const product = { id: 5, sku: 'DROP', product_type: 'STANDARD', booking_stock: 4, approved_booking_stock: 0 };
        const productsMap = new Map([[5, product]]);
        const orderItems = [
            { id: 8, order_id: 4, sku: 'DROP', quantity: 10, booked_quantity: 4, booking_status: BookingStatus.TEMPORARY, product },
        ];
        const { run, itemsRepo } = setupConfirm({
            orderItems,
            productsMap,
            stocks: [{ item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 5, quantity: 2 }],
        });

        await run();

        expect(product.approved_booking_stock).toBe(2);
        expect(product.booking_stock).toBe(2);
        expect(itemsRepo.update).toHaveBeenCalledWith(8, {
            booking_status: BookingStatus.CONFIRMED,
            booking_expires_at: null,
            booked_quantity: 2,
        });
    });

    it.each([SalesOrderStatus.COMPLETED, SalesOrderStatus.CANCELLED])(
        'blocks confirmBookings when SalesOrder is %s before locking products or mutating stock (N-04)',
        async (status) => {
            const product = { id: 5, sku: 'A', product_type: 'STANDARD', booking_stock: 4, approved_booking_stock: 0 };
            const { run, ordersRepo, productRepo, itemsRepo } = setupConfirm({
                orderItems: [{ id: 1, sku: 'A', product, quantity: 4, booked_quantity: 4, booking_status: BookingStatus.TEMPORARY }],
                productsMap: new Map([[5, product]]),
                stocks: [{ item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 5, quantity: 10 }],
            });
            ordersRepo.findOneOrFail.mockResolvedValue({ id: 4, status });

            await expect(run()).rejects.toThrow('Không thể duyệt giữ hàng');
            expect(itemsRepo.find).not.toHaveBeenCalled();
            expect(productRepo.findOne).not.toHaveBeenCalled();
            expect(itemsRepo.update).not.toHaveBeenCalled();
        },
    );
});

describe('PlanningController revertBooking route param validation (F-06)', () => {
    let app: INestApplication;
    const mockPlanningSvc = { revertBooking: jest.fn().mockResolvedValue({ message: 'ok' }) };

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [PlanningController],
            providers: [
                { provide: PlanningService, useValue: mockPlanningSvc },
                { provide: PfoDemandService, useValue: {} },
                { provide: PfoBomEngineService, useValue: {} },
                { provide: PfoSourcingService, useValue: {} },
                { provide: PfoExecutionService, useValue: {} },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalPipes(new ValidationPipe());
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        mockPlanningSvc.revertBooking.mockClear();
    });

    it('returns 400 Bad Request for non-integer itemId and accepts integer itemId', async () => {
        const badRes = await request(app.getHttpServer()).post('/planning/bookings/abc/revert');
        expect(badRes.status).toBe(400);
        expect(mockPlanningSvc.revertBooking).not.toHaveBeenCalled();

        const okRes = await request(app.getHttpServer()).post('/planning/bookings/42/revert');
        expect([200, 201]).toContain(okRes.status);
        expect(mockPlanningSvc.revertBooking).toHaveBeenCalledWith(42);
    });
});
