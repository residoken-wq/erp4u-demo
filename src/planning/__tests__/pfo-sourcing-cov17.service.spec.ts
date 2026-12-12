import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PfoSourcingService } from '../pfo-sourcing.service';
import { PfoStatus } from '../pfo.entity';
import { SupplyMethod } from '../pfo-material-requirement.entity';
import { PfoMilestoneType } from '../pfo-milestone.entity';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { GoodsIssueStatus, GoodsIssueType } from '../../inventory/entities/goods-issue.entity';

describe('PfoSourcingService (TEST-COV17)', () => {
    let service: PfoSourcingService;
    let pfoRepo: any;
    let poRepo: any;
    let poItemRepo: any;
    let materialReqRepo: any;
    let milestoneRepo: any;
    let goodsIssueRepo: any;
    let goodsIssueItemRepo: any;
    let designsService: any;

    const makeQb = () => ({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
    });

    beforeEach(() => {
        let poIdSeq = 200;
        let giIdSeq = 600;
        pfoRepo = {
            findOne: jest.fn(),
            save: jest.fn(async (data) => data),
        };
        poRepo = {
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (data) => {
                if (!data.id) data.id = ++poIdSeq;
                return data;
            }),
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        poItemRepo = {
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (items) => items),
            createQueryBuilder: jest.fn(makeQb),
        };
        materialReqRepo = {};
        milestoneRepo = {
            remove: jest.fn().mockResolvedValue(undefined),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (items) => items),
        };
        goodsIssueRepo = {
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (data) => {
                if (!data.id) data.id = ++giIdSeq;
                return data;
            }),
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
            createQueryBuilder: jest.fn(makeQb),
        };
        goodsIssueItemRepo = {
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (items) => items),
            createQueryBuilder: jest.fn(makeQb),
        };
        designsService = {
            createDesignOrder: jest.fn().mockResolvedValue({ id: 888 }),
        };

        service = new PfoSourcingService(
            pfoRepo,
            poRepo,
            poItemRepo,
            materialReqRepo,
            milestoneRepo,
            goodsIssueRepo,
            goodsIssueItemRepo,
            designsService,
        );
    });

    describe('assignVendor', () => {
        it('throws NotFoundException when PFO is missing', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.assignVendor(99, 5)).rejects.toThrow(NotFoundException);
        });

        it('assigns vendor_id and updates status to WAITING_VENDOR', async () => {
            const pfo = { id: 10, vendor_id: null, status: PfoStatus.DRAFT };
            pfoRepo.findOne.mockResolvedValue(pfo);

            const res = await service.assignVendor(10, 42);

            expect(res.vendor_id).toBe(42);
            expect(res.status).toBe(PfoStatus.WAITING_VENDOR);
            expect(pfoRepo.save).toHaveBeenCalledWith(pfo);
        });
    });

    describe('updateProcessRouting', () => {
        it('throws NotFoundException when PFO is missing', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.updateProcessRouting(99, [])).rejects.toThrow(NotFoundException);
        });

        it('replaces existing milestones, computes total_cost, and handles non-array input', async () => {
            const oldMilestones = [{ id: 1 }];
            const pfo = { id: 15, quantity: 10, milestones: oldMilestones, status: PfoStatus.DRAFT };
            pfoRepo.findOne.mockResolvedValue(pfo);

            const res = await service.updateProcessRouting(15, [
                {
                    step_name: 'May',
                    vendor_id: '25',
                    vendor_name: 'Xưởng Demo 01',
                    unit_price: 15000,
                    product_id: '7',
                    product_name: 'Áo Demo',
                },
                {
                    milestone_type: 'DONG_GOI',
                    unit_price: 2000,
                    planned_quantity: 20,
                },
            ]);

            expect(milestoneRepo.remove).toHaveBeenCalledWith(oldMilestones);
            expect(milestoneRepo.save).toHaveBeenCalledWith([
                expect.objectContaining({
                    pfo_id: 15,
                    milestone_type: 'May',
                    vendor_id: 25,
                    product_id: 7,
                    planned_quantity: 10,
                    total_cost: 150000,
                }),
                expect.objectContaining({
                    pfo_id: 15,
                    step_name: 'DONG_GOI',
                    vendor_id: null,
                    planned_quantity: 20,
                    total_cost: 40000,
                }),
            ]);
            expect(pfo.status).toBe(PfoStatus.WAITING_VENDOR);
            expect(res.milestones).toHaveLength(2);

            // Non-array routingData
            pfoRepo.findOne.mockResolvedValue({ id: 16, quantity: 5, milestones: [], status: PfoStatus.DRAFT });
            const emptyRes = await service.updateProcessRouting(16, null as any);
            expect(emptyRes.milestones).toEqual([]);
        });
    });

    describe('generatePos extra branches', () => {
        it('cleans old DRAFT goods issues, falls back to pfo.vendor_id when no milestone vendors exist, and handles unlink warning', async () => {
            pfoRepo.findOne.mockResolvedValue({
                id: 30,
                code: 'PFO-30',
                quantity: 10,
                vendor_id: 55,
                status: PfoStatus.PENDING_APPROVAL,
                sales_order: {
                    items: [
                        {
                            quantity: 10,
                            internal_note: 'Ghi chú chung',
                            product: {
                                id: 77,
                                sku: 'SP-77',
                                name: 'Áo khoác Demo',
                                attributes: { front_color: 'Xanh', back_color: 'Đen' },
                            },
                        },
                    ],
                },
                material_requirements: [],
                milestones: [{ vendor_id: null }],
            });

            poRepo.find.mockResolvedValueOnce([
                {
                    id: 700,
                    type: POType.OUTSOURCING,
                    supplier_id: 55,
                    parent_po_id: 950,
                    semi_finished_products: [{ product_id: 77 }],
                    status: POStatus.DRAFT,
                },
            ]).mockResolvedValueOnce([
                {
                    id: 201,
                    po_code: 'PO-GC-1',
                    total_amount: 100000,
                    packing_list_details: [
                        { material_id: null, material_name: '   ' }, // ignored empty key
                        {
                            material_id: null,
                            material_name: 'Bao bì',
                            quantity: 10,
                            n1: '1',
                            n2: '2',
                            c1: '3',
                            c2: '4',
                            g1: '5',
                            g2: '6',
                            odd: '1',
                            border: '2',
                            note: 'Ghi chú A',
                        },
                    ],
                },
                {
                    id: 202,
                    po_code: 'PO-GC-2',
                    total_amount: 50000,
                    packing_list_details: [
                        {
                            material_id: null,
                            material_name: 'Bao bì',
                            quantity: 5,
                            n1: '2',
                            n2: '3',
                            c1: '1',
                            c2: '1',
                            g1: '2',
                            g2: '2',
                            odd: '3',
                            border: '4',
                            note: 'Ghi chú B',
                        },
                    ],
                },
            ]);

            goodsIssueRepo.createQueryBuilder.mockReturnValue({
                update: jest.fn().mockReturnThis(),
                set: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                execute: jest.fn().mockRejectedValue(new Error('unlink failed')),
            });
            goodsIssueRepo.find.mockResolvedValueOnce([{ id: 301, status: GoodsIssueStatus.DRAFT }]);

            const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
            const res = await service.generatePos(30);
            warnSpy.mockRestore();

            expect(goodsIssueRepo.delete).toHaveBeenCalledWith([301]);
            expect(res.pos).toHaveLength(1);
            expect(poItemRepo.save).toHaveBeenCalledWith([
                expect.objectContaining({
                    product_id: 77,
                    front_color: 'Xanh',
                    back_color: 'Đen',
                    quantity: 10,
                    subtotal: 0,
                }),
            ]);
            expect(poRepo.update).toHaveBeenCalledWith(
                950,
                expect.objectContaining({
                    total_amount: 150000,
                    packing_list_details: [
                        expect.objectContaining({
                            material_name: 'Bao bì',
                            quantity: 15,
                            n1: '3',
                            n2: '5',
                            c1: '4',
                            c2: '5',
                            g1: '7',
                            g2: '8',
                            odd: '4',
                            border: '6',
                            note: 'Ghi chú A; Ghi chú B',
                        }),
                    ],
                }),
            );
        });

        it('skips zero-qty materials, handles missing designsService and design error, and wraps DB failures in BadRequestException', async () => {
            // 1. Missing designsService + zero-qty material
            const serviceNoDesign = new PfoSourcingService(
                pfoRepo,
                poRepo,
                poItemRepo,
                materialReqRepo,
                milestoneRepo,
                goodsIssueRepo,
                goodsIssueItemRepo,
                undefined,
            );
            pfoRepo.findOne.mockResolvedValue({
                id: 31,
                code: 'PFO-31',
                quantity: 5,
                status: PfoStatus.DRAFT,
                material_requirements: [
                    {
                        material_id: 1,
                        supply_method: SupplyMethod.COMPANY_SUPPLIED,
                        planned_quantity: 0,
                    },
                ],
                milestones: [
                    {
                        vendor_id: 80,
                        milestone_type: PfoMilestoneType.PRINTING,
                        planned_quantity: 5,
                        unit_price: 1000,
                    },
                ],
            });

            const res1 = await serviceNoDesign.generatePos(31);
            expect(res1.pos).toHaveLength(1);

            // 2. designsService throws error -> caught without aborting PO generation
            designsService.createDesignOrder.mockRejectedValueOnce(new Error('Design error'));
            const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
            const res2 = await service.generatePos(31);
            expect(res2.pos).toHaveLength(1);

            // 3. Unexpected failure in poRepo.find -> wrapped as BadRequestException
            poRepo.find.mockRejectedValueOnce(new Error('DB connection lost'));
            await expect(service.generatePos(31)).rejects.toThrow(BadRequestException);
            errSpy.mockRestore();
        });
    });

    describe('getPos & getPxks', () => {
        it('splits POs into pos_npl and pos_gc', async () => {
            poRepo.find.mockResolvedValue([
                { id: 1, type: POType.MATERIAL },
                { id: 2, type: POType.OUTSOURCING },
            ]);

            const res = await service.getPos(10);

            expect(res.pos_npl).toHaveLength(1);
            expect(res.pos_gc).toHaveLength(1);
        });

        it('splits PXKs into pxk_npl and pxk_gc with and without linked POs', async () => {
            poRepo.find.mockResolvedValueOnce([{ id: 101 }, { id: 102 }]);
            goodsIssueRepo.find.mockResolvedValueOnce([
                { id: 1, type: GoodsIssueType.PRODUCTION },
                { id: 2, type: null },
                { id: 3, type: GoodsIssueType.OUTSOURCING },
            ]);

            const res1 = await service.getPxks(10);
            expect(res1.pxk_npl).toHaveLength(2);
            expect(res1.pxk_gc).toHaveLength(1);

            poRepo.find.mockResolvedValueOnce([]);
            goodsIssueRepo.find.mockResolvedValueOnce([]);
            const res2 = await service.getPxks(11);
            expect(res2).toEqual({ pxk_npl: [], pxk_gc: [] });
        });
    });
});
