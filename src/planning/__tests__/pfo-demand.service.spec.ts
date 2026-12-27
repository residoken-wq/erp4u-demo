import { BadRequestException } from '@nestjs/common';
import { PfoDemandService } from '../pfo-demand.service';
import { PfoStatus } from '../pfo.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('PfoDemandService', () => {
    let service: PfoDemandService;
    let pfoRepo: any;
    let orderRepo: any;
    let orderItemRepo: any;
    let inventoryService: any;
    let productsService: any;

    beforeEach(() => {
        pfoRepo = {
            findOne: jest.fn(),
            find: jest.fn(),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (data) => ({ id: 100, ...data })),
            update: jest.fn(),
            remove: jest.fn(),
            manager: {
                findOne: jest.fn(),
                count: jest.fn(),
                delete: jest.fn(),
                find: jest.fn(),
            },
        };
        orderRepo = {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn(),
            save: jest.fn(async (data) => data),
        };
        orderItemRepo = {};
        inventoryService = {
            getAllStocks: jest.fn().mockResolvedValue([]),
        };
        productsService = {
            getComboComponents: jest.fn().mockResolvedValue([]),
        };

        service = new PfoDemandService(
            pfoRepo,
            orderRepo,
            orderItemRepo,
            inventoryService,
            productsService,
        );
    });

    describe('getDemandSuggestions', () => {
        it('filters out orders that already have PFOs or are fully delivered', async () => {
            orderRepo.find.mockResolvedValue([
                {
                    id: 1,
                    order_code: 'SO-TEST-01',
                    pfos: [{ id: 10 }],
                    items: [{ sku: 'SKU-1', quantity: 5, product: { id: 11, sku: 'SKU-1' } }],
                    deliveries: [],
                },
                {
                    id: 2,
                    order_code: 'SO-TEST-02',
                    pfos: [],
                    items: [{ sku: 'SKU-1', quantity: 5, product: { id: 11, sku: 'SKU-1' } }],
                    deliveries: [
                        { status: 'DELIVERED', items: [{ sku: 'SKU-1', quantity: 3 }] },
                        { status: 'SHIPPED', items: [{ sku: 'SKU-1', quantity: 2 }] },
                        { status: 'DRAFT', items: [{ sku: 'SKU-1', quantity: 99 }] },
                    ],
                },
                {
                    id: 3,
                    order_code: 'SO-TEST-03',
                    pfos: [],
                    customer: { name: 'Khách hàng Test 01' },
                    items: [{ sku: 'SKU-1', quantity: 5, product: { id: 11, sku: 'SKU-1', approved_booking_stock: 0 } }],
                    deliveries: [{ status: 'PENDING_EXPORT', items: [{ sku: 'SKU-1', quantity: 5 }] }],
                },
            ]);
            inventoryService.getAllStocks.mockResolvedValue([
                { item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 5 },
            ]);

            const result = await service.getDemandSuggestions();

            expect(result).toHaveLength(1);
            expect(result[0]).toMatchObject({
                id: 3,
                customer_name: 'Khách hàng Test 01',
                can_fulfill_stock: true,
                has_pending_export: true,
            });
        });

        it('excludes KHO_MAU, clamps negative available stock to 0, and sets can_fulfill_stock false on zero stock or empty items', async () => {
            orderRepo.find.mockResolvedValue([
                {
                    id: 10,
                    order_code: 'SO-TEST-10',
                    customer_name: 'Khách hàng Test 02',
                    pfos: [],
                    items: [
                        {
                            sku: 'SKU-LOW',
                            quantity: 4,
                            product: { id: 21, sku: 'SKU-LOW', approved_booking_stock: 15, booking_stock: 20 },
                        },
                    ],
                    deliveries: [],
                },
                {
                    id: 11,
                    order_code: 'SO-TEST-11',
                    customer_name: 'Khách hàng Test 03',
                    pfos: [],
                    items: [],
                    deliveries: [],
                },
            ]);
            inventoryService.getAllStocks.mockResolvedValue([
                { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_MAU', quantity: 100 },
                { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_TP', quantity: 6 },
                { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_PHU', quantity: 4 },
                { item_type: 'MATERIAL', item_id: 21, warehouse_code: 'KHO_TP', quantity: 999 },
            ]);

            const result = await service.getDemandSuggestions();

            expect(result).toHaveLength(2);
            expect(result[0].can_fulfill_stock).toBe(false);
            expect(result[0].items[0]).toMatchObject({
                available_stock_tp: 6,
                total_stock: 10,
                approved_booking_stock: 15,
                booking_stock: 20,
                available_stock: 0,
            });
            expect(result[1].can_fulfill_stock).toBe(false);
        });

        it('computes COMBO stock availability from component bottleneck using Math.floor', async () => {
            orderRepo.find.mockResolvedValue([
                {
                    id: 20,
                    order_code: 'SO-COMBO-01',
                    customer_name: 'Khách hàng Test 04',
                    pfos: [],
                    items: [
                        {
                            sku: 'COMBO-01',
                            quantity: 3,
                            product: { id: 30, sku: 'COMBO-01', product_type: 'COMBO' },
                        },
                    ],
                    deliveries: [],
                },
            ]);
            inventoryService.getAllStocks.mockResolvedValue([
                { item_type: 'PRODUCT', item_id: 31, warehouse_code: 'KHO_TP', quantity: 10 },
                { item_type: 'PRODUCT', item_id: 32, warehouse_code: 'KHO_TP', quantity: 7 },
                { item_type: 'PRODUCT', item_id: 32, warehouse_code: 'KHO_B', quantity: 2 },
            ]);
            productsService.getComboComponents.mockResolvedValue([
                { quantity: 2, child_product: { id: 31, approved_booking_stock: 2 } }, // avail 8 / 2 = 4
                { quantity: 2, child_product: { id: 32, approved_booking_stock: 3 } }, // avail 6 / 2 = 3; tp 7 / 2 = 3
            ]);

            const result = await service.getDemandSuggestions();

            expect(result).toHaveLength(1);
            expect(result[0].can_fulfill_stock).toBe(true);
            expect(result[0].items[0]).toMatchObject({
                available_stock_tp: 3,
                total_stock: 4,
                available_stock: 3,
            });
        });

        it('returns 0 combo stock when combo has no components', async () => {
            orderRepo.find.mockResolvedValue([
                {
                    id: 21,
                    order_code: 'SO-COMBO-EMPTY',
                    customer_name: 'Khách hàng Test 05',
                    pfos: [],
                    items: [
                        {
                            sku: 'COMBO-EMPTY',
                            quantity: 1,
                            product: { id: 33, sku: 'COMBO-EMPTY', product_type: 'COMBO' },
                        },
                    ],
                    deliveries: [],
                },
            ]);
            productsService.getComboComponents.mockResolvedValue([]);

            const result = await service.getDemandSuggestions();

            expect(result[0].can_fulfill_stock).toBe(false);
            expect(result[0].items[0]).toMatchObject({
                available_stock_tp: 0,
                total_stock: 0,
                available_stock: 0,
            });
        });
    });

    describe('generatePfo', () => {
        it('throws BadRequestException when SalesOrder is missing', async () => {
            orderRepo.findOne.mockResolvedValue(null);

            await expect(
                service.generatePfo({ orderCode: 'SO-MISSING', code: 'PFO-MISSING' }),
            ).rejects.toThrow(BadRequestException);
            expect(pfoRepo.save).not.toHaveBeenCalled();
        });

        it.each([
            SalesOrderStatus.SO_PENDING,
            SalesOrderStatus.SO_CONFIRMED,
            SalesOrderStatus.SAMPLE_APPROVED,
            SalesOrderStatus.DEPOSITED,
        ])('creates DRAFT PFO and transitions order from %s to PLANNED', async (initialStatus) => {
            const order = { id: 50, order_code: 'SO-TEST-50', status: initialStatus };
            orderRepo.findOne.mockResolvedValue(order);

            const saved = await service.generatePfo({
                orderCode: 'SO-TEST-50',
                code: 'PFO-SO-TEST-50',
                start_date: '2026-12-01',
                end_date: '2026-12-10',
            });

            expect(saved).toMatchObject({
                code: 'PFO-SO-TEST-50',
                sales_order_id: 50,
                status: PfoStatus.DRAFT,
                progress: 0,
            });
            expect(order.status).toBe(SalesOrderStatus.PLANNED);
            expect(orderRepo.save).toHaveBeenCalledWith(order);
        });

        it('keeps order status unchanged when order is already beyond early stage', async () => {
            const order = { id: 51, order_code: 'SO-TEST-51', status: SalesOrderStatus.IN_PRODUCTION };
            orderRepo.findOne.mockResolvedValue(order);

            await service.generatePfo({ orderCode: 'SO-TEST-51', code: 'PFO-SO-TEST-51' });

            expect(order.status).toBe(SalesOrderStatus.IN_PRODUCTION);
            expect(orderRepo.save).not.toHaveBeenCalled();
        });
    });
});
