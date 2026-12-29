import { BadRequestException, NotFoundException } from '@nestjs/common';

jest.mock('../../inventory/inventory.service', () => ({
    InventoryService: class {},
}));

import { PfoDemandService } from '../pfo-demand.service';
import { PfoStatus } from '../pfo.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('PfoDemandService (TEST-COV17)', () => {
    let service: PfoDemandService;
    let pfoRepo: any;
    let orderRepo: any;
    let orderItemRepo: any;
    let inventoryService: any;
    let productsService: any;

    beforeEach(() => {
        pfoRepo = {
            findOne: jest.fn(),
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (data) => ({ id: 100, ...data })),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            remove: jest.fn().mockResolvedValue(undefined),
            manager: {
                findOne: jest.fn(),
                count: jest.fn().mockResolvedValue(0),
                delete: jest.fn().mockResolvedValue({ affected: 1 }),
                find: jest.fn().mockResolvedValue([]),
                createQueryBuilder: jest.fn(),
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

    describe('getPfoDetails', () => {
        it('throws NotFoundException when PFO does not exist', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.getPfoDetails(999)).rejects.toThrow(NotFoundException);
        });

        it('hydrates sales_order.items when PFO already links a SalesOrder', async () => {
            const pfo: any = {
                id: 1,
                code: 'PFO-SO-001',
                sales_order: { id: 10, items: [] },
            };
            const hydratedItems = [{ id: 101, sku: 'SKU-01', quantity: 5 }];
            pfoRepo.findOne.mockResolvedValue(pfo);
            pfoRepo.manager.findOne.mockResolvedValue({ id: 10, items: hydratedItems });

            const res = await service.getPfoDetails(1);

            expect(res.sales_order.items).toEqual(hydratedItems);
            expect(pfoRepo.update).not.toHaveBeenCalled();
        });

        it('keeps PFO as-is when sales_order lookup returns null', async () => {
            const pfo: any = {
                id: 2,
                code: 'PFO-SO-002',
                sales_order: { id: 11, items: [{ id: 1 }] },
            };
            pfoRepo.findOne.mockResolvedValue(pfo);
            pfoRepo.manager.findOne.mockResolvedValue(null);

            const res = await service.getPfoDetails(2);

            expect(res.sales_order.items).toEqual([{ id: 1 }]);
        });

        it('auto-heals missing sales_order from PFO- code prefix', async () => {
            const pfo: any = {
                id: 3,
                code: 'PFO-SO-HEAL-01',
                sales_order: null,
            };
            const healedSo = { id: 25, order_code: 'SO-HEAL-01', items: [{ id: 201 }] };
            pfoRepo.findOne.mockResolvedValue(pfo);
            pfoRepo.manager.findOne.mockResolvedValue(healedSo);

            const res = await service.getPfoDetails(3);

            expect(pfoRepo.manager.findOne).toHaveBeenCalledWith(
                'SalesOrder',
                expect.objectContaining({ where: { order_code: 'SO-HEAL-01' } }),
            );
            expect(pfoRepo.update).toHaveBeenCalledWith(3, { sales_order_id: 25 });
            expect(res.sales_order).toEqual(healedSo);
            expect(res.sales_order_id).toBe(25);
        });

        it('skips auto-heal when PFO code does not start with PFO- or SO is missing', async () => {
            const pfoCustom: any = { id: 4, code: 'CUSTOM-04', sales_order: null };
            pfoRepo.findOne.mockResolvedValue(pfoCustom);

            const res1 = await service.getPfoDetails(4);
            expect(res1.sales_order).toBeNull();
            expect(pfoRepo.manager.findOne).not.toHaveBeenCalled();

            const pfoMissingSo: any = { id: 5, code: 'PFO-SO-NONE', sales_order: null };
            pfoRepo.findOne.mockResolvedValue(pfoMissingSo);
            pfoRepo.manager.findOne.mockResolvedValue(null);

            const res2 = await service.getPfoDetails(5);
            expect(res2.sales_order).toBeNull();
            expect(pfoRepo.update).not.toHaveBeenCalled();
        });
    });

    describe('deletePfo', () => {
        it('throws NotFoundException when PFO does not exist', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.deletePfo(404)).rejects.toThrow(NotFoundException);
        });

        it('rejects deletion when PurchaseOrders exist for the PFO', async () => {
            pfoRepo.findOne.mockResolvedValue({ id: 10, sales_order: null });
            pfoRepo.manager.count.mockResolvedValueOnce(2);

            await expect(service.deletePfo(10)).rejects.toThrow(BadRequestException);
            expect(pfoRepo.remove).not.toHaveBeenCalled();
        });

        it('rejects deletion when GoodsIssues exist for the PFO', async () => {
            pfoRepo.findOne.mockResolvedValue({ id: 11, sales_order: null });
            pfoRepo.manager.count
                .mockResolvedValueOnce(0) // PurchaseOrder
                .mockResolvedValueOnce(1); // GoodsIssue

            await expect(service.deletePfo(11)).rejects.toThrow(BadRequestException);
            expect(pfoRepo.remove).not.toHaveBeenCalled();
        });

        it('rejects deletion when an IN_PROGRESS ProductionOrder exists for the PFO', async () => {
            pfoRepo.findOne.mockResolvedValue({ id: 14, sales_order: null });
            pfoRepo.manager.count
                .mockResolvedValueOnce(0) // PurchaseOrder
                .mockResolvedValueOnce(0) // GoodsIssue
                .mockResolvedValueOnce(1); // ProductionOrder IN_PROGRESS

            await expect(service.deletePfo(14)).rejects.toThrow(/IN_PROGRESS/);
            expect(pfoRepo.remove).not.toHaveBeenCalled();
        });

        it('reverts linked SalesOrder to SO_PENDING, cleans child tables, and removes PFO', async () => {
            const so = { id: 30, status: SalesOrderStatus.PLANNED };
            const pfo = { id: 12, sales_order: so };
            pfoRepo.findOne.mockResolvedValue(pfo);
            pfoRepo.manager.count.mockResolvedValue(0);

            const res = await service.deletePfo(12);

            expect(so.status).toBe(SalesOrderStatus.SO_PENDING);
            expect(orderRepo.save).toHaveBeenCalledWith(so);
            expect(pfoRepo.manager.delete).toHaveBeenCalledWith('PfoMaterialRequirement', { pfo_id: 12 });
            expect(pfoRepo.manager.delete).toHaveBeenCalledWith('PfoMilestone', { pfo_id: 12 });
            expect(pfoRepo.manager.delete).toHaveBeenCalledWith('PfoQcRecord', { pfo_id: 12 });
            expect(pfoRepo.remove).toHaveBeenCalledWith(pfo);
            expect(res).toEqual({ message: 'Đã xóa Lệnh SX thành công' });
        });

        it('reverts linked SalesOrder to SO_CONFIRMED when confirmed_at is set', async () => {
            const so = { id: 31, status: SalesOrderStatus.PLANNED, confirmed_at: new Date('2026-12-20T00:00:00Z') };
            const pfo = { id: 15, sales_order: so };
            pfoRepo.findOne.mockResolvedValue(pfo);
            pfoRepo.manager.count.mockResolvedValue(0);

            const res = await service.deletePfo(15);

            expect(so.status).toBe(SalesOrderStatus.SO_CONFIRMED);
            expect(orderRepo.save).toHaveBeenCalledWith(so);
            expect(pfoRepo.remove).toHaveBeenCalledWith(pfo);
            expect(res).toEqual({ message: 'Đã xóa Lệnh SX thành công' });
        });

        it('deletes PFO cleanly when sales_order is null', async () => {
            const pfo = { id: 13, sales_order: null };
            pfoRepo.findOne.mockResolvedValue(pfo);
            pfoRepo.manager.count.mockResolvedValue(0);

            await service.deletePfo(13);

            expect(orderRepo.save).not.toHaveBeenCalled();
            expect(pfoRepo.remove).toHaveBeenCalledWith(pfo);
        });
    });

    // PO/GI sums are SQL aggregates: first getRawMany = PO rows, second = GI rows
    const mockSums = (po: any[], gi: any[]) => {
        const rows = [po, gi];
        pfoRepo.manager.createQueryBuilder.mockImplementation(() => {
            const qb: any = {};
            for (const m of ['innerJoin', 'select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy', 'setParameter']) {
                qb[m] = jest.fn().mockReturnValue(qb);
            }
            qb.getRawMany = jest.fn().mockResolvedValue(rows.shift() || []);
            return qb;
        });
    };

    describe('getNplDemandDashboard', () => {
        it('aggregates planned requirements, draft POs, and confirmed/delivered goods issues', async () => {
            pfoRepo.manager.find
                .mockResolvedValueOnce([
                    {
                        material_id: 1,
                        material: { code: 'MAT-01', name: 'Vải Cotton', unit: 'm' },
                        planned_quantity: 100,
                        unit_price: 50000,
                        pfo: {
                            id: 10,
                            code: 'PFO-01',
                            sales_order: {
                                id: 100,
                                order_code: 'SO-01',
                                customer_name: null,
                                customer: { name: 'Khách hàng Test 01' },
                            },
                        },
                    },
                    {
                        material_id: 1,
                        material: { code: 'MAT-01', name: 'Vải Cotton', unit: 'm' },
                        planned_quantity: 50,
                        unit_price: 40000,
                        pfo: {
                            id: 11,
                            code: 'PFO-02',
                            sales_order: {
                                id: 101,
                                order_code: 'SO-02',
                                customer_name: 'Khách hàng Test 02',
                            },
                        },
                    },
                    {
                        material_id: 2,
                        material: null,
                        planned_quantity: null,
                        unit_price: null,
                        pfo: null,
                    },
                ])
                ;
            mockSums(
                [{ id: '1', qty: '30' }],
                [
                    { id: '1', type: 'OUTSOURCING', qty: '25' },
                    { id: '1', type: 'PRODUCTION', qty: '15' },
                    { id: '1', type: null, qty: '5' }, // falsy type treated as inventory_used
                ],
            );

            const result = await service.getNplDemandDashboard();

            expect(result).toHaveLength(2);
            expect(result[0]).toMatchObject({
                material_id: 1,
                material_code: 'MAT-01',
                total_planned: 150,
                total_amount: 7000000,
                po_draft: 30,
                ngc_delivered: 25,
                inventory_used: 20,
            });
            expect(result[0].details).toHaveLength(2);
            expect(result[0].details[0].customer_name).toBe('Khách hàng Test 01');
            expect(result[0].details[1].customer_name).toBe('Khách hàng Test 02');
            expect(result[1]).toMatchObject({
                material_id: 2,
                total_planned: 0,
                total_amount: 0,
            });
        });
    });

    describe('getGcDemandDashboard', () => {
        it('aggregates SO products, deduplicated BTP requirements, PO drafts, and GI usage', async () => {
            pfoRepo.find.mockResolvedValue([
                {
                    id: 20,
                    code: 'PFO-20',
                    quantity: 5,
                    status: PfoStatus.IN_PRODUCTION,
                    sales_order: {
                        id: 200,
                        order_code: 'SO-200',
                        customer_name: null,
                        customer: null,
                        items: [
                            { product: null, quantity: 3 }, // skipped
                            {
                                quantity: 10,
                                unit_price: 80000,
                                product: {
                                    id: 50,
                                    sku: 'SP-50',
                                    name: 'Áo đồng phục Test',
                                    unit: 'Cái',
                                    category_id: 5,
                                    category_link: { id: 5, name: 'Đồng phục' },
                                    product_type: 'STANDARD',
                                    cost_price: 60000,
                                },
                            },
                        ],
                    },
                    material_requirements: [
                        // Same pfo_id + same product_id=50 -> deduplicated in details
                        {
                            product_id: 50,
                            planned_quantity: 10,
                            unit_price: 60000,
                            product: { id: 50, sku: 'SP-50', name: 'Áo đồng phục Test' },
                        },
                        // New BTP product_id=51
                        {
                            product_id: 51,
                            planned_quantity: 20,
                            unit_price: 0,
                            product: {
                                id: 51,
                                sku: 'BTP-51',
                                name: 'Thân áo BTP',
                                unit: null,
                                category_id: null,
                                category_link: null,
                                category: null,
                                product_type: null,
                                cost_price: 0,
                                base_price: 25000,
                            },
                        },
                    ],
                },
                {
                    id: 21,
                    code: 'PFO-21',
                    quantity: 2,
                    status: PfoStatus.DRAFT,
                    sales_order: {
                        id: 201,
                        order_code: 'SO-201',
                        customer_name: 'Khách hàng Test 03',
                        items: [
                            {
                                quantity: 0, // falls back to pfo.quantity=2
                                price: 45000,
                                product: {
                                    id: 50,
                                    sku: 'SP-50',
                                    name: 'Áo đồng phục Test',
                                    cost_price: 0,
                                    base_price: 0,
                                },
                            },
                        ],
                    },
                    material_requirements: [
                        {
                            product_id: 51,
                            planned_quantity: 4,
                            unit_price: 25000,
                            product: { id: 51, sku: 'BTP-51', name: 'Thân áo BTP' },
                        },
                    ],
                },
            ]);

            mockSums(
                [{ id: '50', qty: '6' }, { id: '51', qty: '12' }],
                [
                    { id: '50', type: 'OUTSOURCING', qty: '4' },
                    { id: '50', type: 'PRODUCTION', qty: '2' },
                    { id: '51', type: null, qty: '5' },
                ],
            );

            const result = await service.getGcDemandDashboard();

            expect(result).toHaveLength(2);
            const sp50 = result.find((r) => r.product_id === 50);
            expect(sp50).toMatchObject({
                product_id: 50,
                category_name: 'Đồng phục',
                total_planned: 12,
                total_amount: 690000, // 10*60000 + 2*45000
                po_draft: 6,
                ngc_delivered: 4,
                inventory_used: 2,
            });
            expect(sp50.details).toHaveLength(2);
            expect(sp50.details[0].customer_name).toBe('Khách vãng lai');
            expect(sp50.details[1].customer_name).toBe('Khách hàng Test 03');

            const btp51 = result.find((r) => r.product_id === 51);
            expect(btp51).toMatchObject({
                product_id: 51,
                product_unit: 'Cái',
                category_name: 'Bán thành phẩm',
                product_type: 'SEMI_FINISHED',
                total_planned: 24,
                total_amount: 600000, // 20*25000 + 4*25000
                po_draft: 12,
                inventory_used: 5,
            });
        });
    });
});
