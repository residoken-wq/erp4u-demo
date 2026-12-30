import { NotFoundException } from '@nestjs/common';
import { PfoSourcingService } from '../pfo-sourcing.service';
import { PfoStatus } from '../pfo.entity';
import { SupplyMethod } from '../pfo-material-requirement.entity';
import { PfoMilestoneType } from '../pfo-milestone.entity';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { GoodsIssueStatus, GoodsIssueType } from '../../inventory/entities/goods-issue.entity';

describe('PfoSourcingService', () => {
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
        let poIdSeq = 100;
        let giIdSeq = 500;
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
        milestoneRepo = {};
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
            createDesignOrder: jest.fn().mockResolvedValue({ id: 777 }),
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
            { getValue: jest.fn().mockResolvedValue('PRE_VAT') } as any,
        );
    });

    describe('generatePos', () => {
        it('throws NotFoundException when PFO does not exist', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.generatePos(999)).rejects.toThrow(NotFoundException);
            expect(poRepo.save).not.toHaveBeenCalled();
        });

        it('computes unissued inventory delta, groups POs by supplier/vendor with totals, and transitions PFO to MATERIAL_PREP', async () => {
            pfoRepo.findOne.mockResolvedValue({
                id: 10,
                code: 'PFO-TEST-10',
                quantity: 50,
                status: PfoStatus.WAITING_VENDOR,
                sales_order_id: 20,
                sales_order: {
                    customer_id: 30,
                    customer: { name: 'Khách hàng Test 01' },
                    items: [
                        {
                            product: {
                                id: 40,
                                sku: 'SP-01',
                                attributes: JSON.stringify({ front_color: 'Đỏ', back_color: 'Trắng' }),
                                category: 'Áo thun',
                            },
                            internal_note: 'Ghi chú mẫu',
                        },
                    ],
                },
                material_requirements: [
                    // Needs 100 from stock; 40 already confirmed -> should issue remaining 60
                    {
                        material_id: 1,
                        material_code: 'MAT-01',
                        material_name: 'Vải chính',
                        supply_method: SupplyMethod.COMPANY_SUPPLIED,
                        use_inventory: true,
                        inventory_used_quantity: 100,
                        actual_order_quantity: 20,
                        unit_price: 50000,
                        supplier_id: 200,
                    },
                    // Needs 30 from stock; 35 already confirmed -> clamps to 0 (no PXK line); also 0 order qty -> no PO line
                    {
                        material_id: 2,
                        material_code: 'MAT-02',
                        material_name: 'Chỉ may',
                        supply_method: SupplyMethod.COMPANY_SUPPLIED,
                        use_inventory: true,
                        inventory_used_quantity: 30,
                        actual_order_quantity: 0,
                        unit_price: 10000,
                        supplier_id: 200,
                    },
                    // Vendor supplied -> excluded from PO-NPL
                    {
                        material_id: 3,
                        material_code: 'MAT-03',
                        material_name: 'Phụ liệu xưởng tự cấp',
                        supply_method: SupplyMethod.VENDOR_SUPPLIED,
                        actual_order_quantity: 50,
                        unit_price: 5000,
                        supplier_id: 200,
                    },
                    // BTP item (has product_id) -> excluded from PO-NPL
                    {
                        product_id: 99,
                        material_code: 'BTP-01',
                        material_name: 'BTP',
                        supply_method: SupplyMethod.COMPANY_SUPPLIED,
                        actual_order_quantity: 10,
                        unit_price: 20000,
                    },
                ],
                milestones: [
                    {
                        vendor_id: 300,
                        step_name: 'In lụa',
                        milestone_type: PfoMilestoneType.PRINTING,
                        product_id: 40,
                        product_name: 'Áo Demo',
                        planned_quantity: 50,
                        unit_price: 12000,
                    },
                    {
                        vendor_id: 300,
                        step_name: 'May hoàn thiện',
                        milestone_type: PfoMilestoneType.SEWING,
                        product_id: 40,
                        product_name: 'Áo Demo',
                        planned_quantity: 50,
                        unit_price: 25000,
                    },
                ],
            });

            // Confirmed GI already issued 40 of mat 1 and 35 of mat 2
            goodsIssueRepo.find
                .mockResolvedValueOnce([]) // existing DRAFT issues
                .mockResolvedValueOnce([
                    {
                        id: 1,
                        status: GoodsIssueStatus.CONFIRMED,
                        items: [
                            { material_id: 1, quantity: 40 },
                            { material_id: 2, quantity: 35 },
                        ],
                    },
                ]);

            const result = await service.generatePos(10);

            expect(result.pos).toHaveLength(2);
            expect(goodsIssueItemRepo.save).toHaveBeenCalledWith([
                expect.objectContaining({ material_id: 1, quantity: 60 }),
            ]);

            const matPoSaved = poRepo.save.mock.calls
                .map((c: any[]) => c[0])
                .find((p: any) => p.type === POType.MATERIAL && p.total_amount !== undefined);
            expect(matPoSaved).toMatchObject({
                type: POType.MATERIAL,
                supplier_id: 200,
                status: POStatus.DRAFT,
                vat_basis: 'PRE_VAT',
                total_amount: 1000000, // 20 * 50000
            });

            const gcPoSaved = poRepo.save.mock.calls
                .map((c: any[]) => c[0])
                .find((p: any) => p.type === POType.OUTSOURCING && p.total_amount !== undefined);
            expect(gcPoSaved).toMatchObject({
                type: POType.OUTSOURCING,
                supplier_id: 300,
                status: POStatus.DRAFT,
                vat_basis: 'PRE_VAT',
                total_amount: 1850000, // 50*12000 + 50*25000
            });

            expect(designsService.createDesignOrder).toHaveBeenCalledTimes(1);
            expect(pfoRepo.save).toHaveBeenCalledWith(
                expect.objectContaining({ status: PfoStatus.MATERIAL_PREP }),
            );
        });

        it('replaces existing DRAFT POs, preserves parent_po_id, and recalculates pooled parent PO totals', async () => {
            pfoRepo.findOne.mockResolvedValue({
                id: 11,
                code: 'PFO-POOL-11',
                quantity: 10,
                status: PfoStatus.DRAFT,
                material_requirements: [
                    {
                        material_id: 5,
                        material_code: 'MAT-05',
                        material_name: 'Nút áo',
                        supply_method: SupplyMethod.COMPANY_SUPPLIED,
                        planned_quantity: 100,
                        unit_price: 500,
                        supplier_id: null,
                    },
                ],
                milestones: [],
            });

            poRepo.find
                .mockResolvedValueOnce([
                    {
                        id: 70,
                        type: POType.MATERIAL,
                        supplier_id: null,
                        parent_po_id: 900,
                        status: POStatus.DRAFT,
                    },
                ])
                .mockResolvedValueOnce([
                    {
                        id: 100, status: POStatus.CANCELLED, total_amount: 999,
                        packing_list_details: [{ material_id: 5, quantity: 999 }],
                    },
                    {
                        id: 101,
                        po_code: 'PO-NPL-1',
                        total_amount: 50000,
                        packing_list_details: [{ material_id: 5, material_name: 'Nút áo', quantity: 100, n1: '2' }],
                    },
                    {
                        id: 102,
                        po_code: 'PO-NPL-2',
                        total_amount: 25000,
                        packing_list_details: [{ material_id: 5, material_name: 'Nút áo', quantity: 50, n1: '3' }],
                    },
                ]);

            await service.generatePos(11);

            expect(poRepo.delete).toHaveBeenCalledWith([70]);
            expect(poRepo.update).toHaveBeenCalledWith(
                900,
                expect.objectContaining({
                    total_amount: 75000,
                    packing_list_details: [
                        expect.objectContaining({
                            material_id: 5,
                            quantity: 150,
                            n1: '5',
                        }),
                    ],
                }),
            );
        });
    });
});
