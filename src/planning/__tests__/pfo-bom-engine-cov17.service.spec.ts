import { NotFoundException } from '@nestjs/common';
import { PfoBomEngineService } from '../pfo-bom-engine.service';

describe('PfoBomEngineService (TEST-COV17)', () => {
    let service: PfoBomEngineService;
    let pfoRepo: any;
    let materialReqRepo: any;
    let productRepo: any;
    let bomRepo: any;
    let componentRepo: any;
    let routingRepo: any;
    let milestoneRepo: any;
    let materialRepo: any;

    beforeEach(() => {
        pfoRepo = {
            findOne: jest.fn(),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            manager: {
                findOne: jest.fn(),
                query: jest.fn().mockResolvedValue([{ total: 0 }]),
            },
        };
        materialReqRepo = {
            remove: jest.fn().mockResolvedValue(undefined),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (items) => items),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        productRepo = {
            findOne: jest.fn(),
        };
        bomRepo = {
            find: jest.fn().mockResolvedValue([]),
        };
        componentRepo = {
            find: jest.fn().mockResolvedValue([]),
        };
        routingRepo = {
            find: jest.fn().mockResolvedValue([]),
        };
        milestoneRepo = {
            find: jest.fn().mockResolvedValue([]),
            remove: jest.fn().mockResolvedValue(undefined),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (items) => items),
        };
        materialRepo = {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn(),
        };

        service = new PfoBomEngineService(
            pfoRepo,
            materialReqRepo,
            productRepo,
            bomRepo,
            componentRepo,
            routingRepo,
            milestoneRepo,
            materialRepo,
        );
    });

    describe('calculateMaterialRequirements edge branches & milestones', () => {
        it('resolves product by sku, aggregates duplicate materials & BTPs, and updates/removes/creates milestones', async () => {
            const combo = { id: 1, sku: 'COMBO-01', name: 'Bộ Test', product_type: 'COMBO' };
            const btp = { id: 2, sku: 'BTP-01', name: 'BTP Test', product_type: 'SEMI_FINISHED', cost_price: 30000 };
            const leaf = { id: 3, sku: 'SP-01', name: 'Áo Test', product_type: null };
            const fabric = { id: 10, code: 'MAT-01', name: 'Vải', cost_price: 20000, quantity_in_stock: 50 };

            pfoRepo.findOne.mockResolvedValue({
                id: 10,
                code: 'PFO-10',
                quantity: 5,
                material_requirements: [],
                sales_order: {
                    items: [
                        // Missing product -> resolved by sku
                        { sku: 'SP-01', quantity: 2, product: null },
                        // Unresolvable sku -> skipped
                        { sku: 'SKU-UNKNOWN', quantity: 1, product: null },
                        // Combo containing duplicate BTP + leaf
                        { sku: 'COMBO-01', quantity: 3, product: combo },
                    ],
                },
            });

            productRepo.findOne.mockImplementation(async ({ where }: any) => {
                if (where?.sku === 'SP-01') return leaf;
                if (where?.id === 1) return combo;
                if (where?.id === 2) return btp;
                if (where?.id === 3) return leaf;
                return null;
            });

            componentRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.parent_product?.id === 1) {
                    return [
                        { child_product: btp, quantity: 1 },
                        { child_product: btp, quantity: 2 }, // second entry triggers existingProd accumulation
                        { child_product: leaf, quantity: 1 },
                    ];
                }
                return [];
            });

            bomRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.product_id === 3) {
                    return [
                        { material_id: null, quantity: 5 }, // skipped
                        { material_id: 10, material: fabric, quantity: 1.5, waste_percent: 0 },
                    ];
                }
                return [];
            });

            materialRepo.findOne.mockResolvedValue({
                ...fabric,
                supplier_prices: [{ supplier_id: 88, is_preferred: true }],
            });

            milestoneRepo.find.mockResolvedValue([
                { id: 500, pfo_id: 10, product_id: 999, planned_quantity: 1 }, // obsolete -> removed
                { id: 501, pfo_id: 10, product_id: 3, planned_quantity: 1 }, // existing -> updated
            ]);

            routingRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.product_id === 1) {
                    return [
                        { step_name: '', supplier_id: 77, supplier: null, cost: 5000 },
                    ];
                }
                return [];
            });

            const res = await service.calculateMaterialRequirements(10);

            expect(milestoneRepo.remove).toHaveBeenCalledWith([
                expect.objectContaining({ id: 500, product_id: 999 }),
            ]);
            expect(milestoneRepo.save).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({ id: 501, product_id: 3, planned_quantity: 5 }), // 2 + 3
                    expect.objectContaining({
                        pfo_id: 10,
                        product_id: 1,
                        milestone_type: 'GIA_CONG',
                        vendor_id: 77,
                        vendor_name: '',
                        planned_quantity: 3,
                    }),
                ]),
            );

            const matReq = res.requirements.find((r: any) => r.material_id === 10);
            expect(matReq).toMatchObject({
                planned_quantity: 7.5, // (2 + 3) * 1.5
                supplier_id: 88,
            });
            const btpReq = res.requirements.find((r: any) => r.product_id === 2);
            expect(btpReq).toMatchObject({
                planned_quantity: 9, // 3*1 + 3*2
            });
        });

        it('looks up material by id when materialId < 100 and data.material is absent', async () => {
            const leaf = { id: 4, sku: 'SP-04', name: 'Sản phẩm 04', product_type: 'STANDARD' };
            pfoRepo.findOne.mockResolvedValue({
                id: 11,
                code: 'PFO-11',
                quantity: 2,
                material_requirements: [],
                sales_order: { items: [{ sku: 'SP-04', quantity: 2, product: leaf }] },
            });
            productRepo.findOne.mockResolvedValue(leaf);
            bomRepo.find.mockResolvedValue([
                { material_id: 42, material: null, quantity: 3, waste_percent: 0 },
            ]);
            materialRepo.findOne.mockResolvedValue({
                id: 42,
                code: 'MAT-42',
                name: 'Cúc áo',
                cost_price: 1000,
                quantity_in_stock: 100,
                supplier_prices: [{ supplier_id: 90, is_preferred: false }],
            });

            const res = await service.calculateMaterialRequirements(11);

            expect(materialRepo.findOne).toHaveBeenCalledWith({
                where: { id: 42 },
                relations: ['supplier_prices'],
            });
            expect(res.requirements[0]).toMatchObject({
                material_id: 42,
                material_code: 'MAT-42',
                planned_quantity: 6,
                supplier_id: 90,
            });
        });
    });

    describe('saveMaterialRequirements', () => {
        it('returns undefined when input is not an array', async () => {
            expect(await service.saveMaterialRequirements(1, null as any)).toBeUndefined();
            expect(materialReqRepo.update).not.toHaveBeenCalled();
        });

        it('updates rows with id and skips rows without id', async () => {
            const res = await service.saveMaterialRequirements(1, [
                { planned_quantity: 10 }, // no id -> skipped
                {
                    id: 51,
                    planned_quantity: 12,
                    supply_method: 'COMPANY_SUPPLIED',
                    supplier_id: 7,
                    use_inventory: true,
                    inventory_used_quantity: 3,
                    unit_price: 15000,
                },
                {
                    id: 52,
                    planned_quantity: 12,
                    actual_order_quantity: 8,
                    supply_method: 'VENDOR_SUPPLIED',
                    supplier_id: null,
                    use_inventory: 0,
                },
            ]);

            expect(materialReqRepo.update).toHaveBeenCalledTimes(2);
            expect(materialReqRepo.update).toHaveBeenNthCalledWith(1, 51, {
                actual_order_quantity: 12,
                supply_method: 'COMPANY_SUPPLIED',
                supplier_id: 7,
                use_inventory: true,
                inventory_used_quantity: 3,
                unit_price: 15000,
            });
            expect(materialReqRepo.update).toHaveBeenNthCalledWith(2, 52, {
                actual_order_quantity: 8,
                supply_method: 'VENDOR_SUPPLIED',
                supplier_id: null,
                use_inventory: false,
                inventory_used_quantity: 0,
                unit_price: 0,
            });
            expect(res).toEqual({ message: 'Đã lưu cấu hình vật tư' });
        });
    });

    describe('previewBtpRequirements', () => {
        it('throws NotFoundException when PFO does not exist', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.previewBtpRequirements(999)).rejects.toThrow(NotFoundException);
        });

        it('auto-heals sales_order, applies custom_quantities & usePfoQty, and enriches KHO_BTP stock & btp_name', async () => {
            const combo = { id: 1, sku: 'COMBO-1', name: 'Combo 1', product_type: 'COMBO' };
            const btp = { id: 2, sku: 'BTP-2', name: 'BTP Mặc Định', product_type: 'SEMI_FINISHED' };

            pfoRepo.findOne.mockResolvedValue({
                id: 20,
                code: 'PFO-SO-20',
                quantity: 10,
                custom_quantities: { '2': 7 },
                sales_order: null,
            });
            pfoRepo.manager.findOne.mockResolvedValue({
                id: 200,
                order_code: 'SO-20',
                items: [
                    { sku: 'MISSING', quantity: 1, product: null },
                    { sku: 'COMBO-1', quantity: 4, product: null },
                ],
            });
            productRepo.findOne.mockImplementation(async ({ where }: any) => {
                if (where?.sku === 'COMBO-1') return combo;
                if (where?.id === 1) return combo;
                if (where?.id === 2) return btp;
                return null;
            });
            componentRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.parent_product?.id === 1) {
                    return [
                        { child_product: btp, quantity: 1 },
                        { child_product: btp, quantity: 1 },
                    ];
                }
                return [];
            });
            pfoRepo.manager.query
                .mockResolvedValueOnce([{ total: '18' }])
                .mockResolvedValueOnce([
                    {
                        semi_finished_products: JSON.stringify([
                            { product_id: 2, btp_name: 'Thân áo BTP (Tên PO)' },
                        ]),
                    },
                ]);

            const result = await service.previewBtpRequirements(20, true);

            expect(result).toEqual([
                {
                    product_id: 2,
                    sku: 'BTP-2',
                    name: 'Thân áo BTP (Tên PO)',
                    required_qty: 14, // custom_quantities[2]=7 twice
                    available_stock: 18,
                },
            ]);
        });

        it('ignores PO btp_name lookup errors and falls back to product.name', async () => {
            const combo = { id: 1, sku: 'COMBO-1', name: 'Combo 1', product_type: 'COMBO' };
            const btp = { id: 2, sku: 'BTP-2', name: 'BTP Gốc', product_type: 'SEMI_FINISHED' };

            pfoRepo.findOne.mockResolvedValue({
                id: 21,
                code: 'OTHER-21',
                quantity: 5,
                sales_order: {
                    items: [{ sku: 'COMBO-1', quantity: 3, product: combo }],
                },
            });
            productRepo.findOne.mockImplementation(async ({ where }: any) => {
                if (where?.id === 1) return combo;
                if (where?.id === 2) return btp;
                return null;
            });
            componentRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.parent_product?.id === 1) {
                    return [{ child_product: btp, quantity: 2 }];
                }
                return [];
            });
            pfoRepo.manager.query
                .mockResolvedValueOnce([{ total: null }])
                .mockRejectedValueOnce(new Error('DB query ignored'));

            const result = await service.previewBtpRequirements(21, false);

            expect(result).toEqual([
                {
                    product_id: 2,
                    sku: 'BTP-2',
                    name: 'BTP Gốc',
                    required_qty: 6,
                    available_stock: 0,
                },
            ]);
        });
    });
});
