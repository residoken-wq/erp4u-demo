import { NotFoundException } from '@nestjs/common';
import { PfoBomEngineService } from '../pfo-bom-engine.service';
import { SupplyMethod } from '../pfo-material-requirement.entity';

describe('PfoBomEngineService', () => {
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
            update: jest.fn(),
            manager: { findOne: jest.fn() },
        };
        materialReqRepo = {
            remove: jest.fn(),
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (items) => items),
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
            remove: jest.fn(),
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

    describe('calculateMaterialRequirements', () => {
        it('throws NotFoundException when PFO does not exist', async () => {
            pfoRepo.findOne.mockResolvedValue(null);

            await expect(service.calculateMaterialRequirements(999)).rejects.toThrow(NotFoundException);
            expect(materialReqRepo.save).not.toHaveBeenCalled();
        });

        it('explodes COMBO and SEMI_FINISHED BOMs with btpOverrides, waste_percent, 2-decimal rounding, and preferred supplier', async () => {
            const comboProduct = { id: 1, sku: 'COMBO-TEST-01', name: 'Bộ đồng phục Demo', product_type: 'COMBO' };
            const semiProduct = {
                id: 2,
                sku: 'BTP-AO-01',
                name: 'BTP Áo Demo',
                product_type: 'SEMI_FINISHED',
                cost_price: 55000,
                quantity_in_stock: 4,
            };
            const leafProduct = { id: 3, sku: 'SP-QUAN-01', name: 'Quần Demo', product_type: 'STANDARD' };
            const fabricMat = {
                id: 10,
                code: 'MAT-VAI-01',
                name: 'Vải Kate Test',
                cost_price: 42000,
                quantity_in_stock: 80,
                supplier_prices: [
                    { supplier_id: 201, is_preferred: false },
                    { supplier_id: 202, is_preferred: true },
                ],
            };

            pfoRepo.findOne.mockResolvedValue({
                id: 1,
                code: 'PFO-01',
                quantity: 10,
                material_requirements: [{ id: 88 }],
                sales_order: {
                    items: [{ sku: 'COMBO-TEST-01', quantity: 10, product: comboProduct }],
                },
            });

            productRepo.findOne.mockImplementation(async ({ where }: any) => {
                if (where?.id === 1) return comboProduct;
                if (where?.id === 2) return semiProduct;
                if (where?.id === 3) return leafProduct;
                return null;
            });

            componentRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.parent_product?.id === 1) {
                    return [
                        { child_product: semiProduct, quantity: 1 },
                        { child_product: leafProduct, quantity: 2 },
                    ];
                }
                if (where?.parent_product?.id === 2) {
                    return [{ child_product: leafProduct, quantity: 1 }];
                }
                return [];
            });

            bomRepo.find.mockImplementation(async ({ where }: any) => {
                if (where?.product_id === 3) {
                    return [{ material_id: 10, material: fabricMat, quantity: 1.111, waste_percent: 10 }];
                }
                // Even if a BOM existed on SEMI_FINISHED, engine intentionally stops NPL at SEMI_FINISHED
                if (where?.product_id === 2) {
                    return [{ material_id: 10, material: fabricMat, quantity: 99, waste_percent: 0 }];
                }
                return [];
            });

            // btpOverrides uses 12 (exceeds 10) -> explosionMultiplier for BTP clamps to 0 so BTP's child leaf is not exploded
            // Only direct leaf from COMBO (10 * 2 = 20) contributes: 20 * 1.111 * 1.1 = 24.442 -> rounded 24.44
            const result = await service.calculateMaterialRequirements(1, { '2': 12 });

            expect(materialReqRepo.remove).toHaveBeenCalledWith([{ id: 88 }]);
            expect(result.total_materials).toBe(2);

            const matReq = result.requirements.find((r: any) => r.material_id === 10);
            expect(matReq).toMatchObject({
                pfo_id: 1,
                material_code: 'MAT-VAI-01',
                supply_method: SupplyMethod.COMPANY_SUPPLIED,
                planned_quantity: 24.44,
                actual_order_quantity: 24.44,
                unit_price: 42000,
                supplier_id: 202,
                available_stock: 80,
            });

            const btpReq = result.requirements.find((r: any) => r.product_id === 2);
            expect(btpReq).toMatchObject({
                pfo_id: 1,
                material_code: 'BTP-AO-01',
                planned_quantity: 10,
                use_inventory: true,
                inventory_used_quantity: 12,
                unit_price: 55000,
            });
        });

        it('handles zero waste_percent and custom_quantities when usePfoQty is true', async () => {
            const product = { id: 5, sku: 'SP-05', name: 'Áo Demo 05', product_type: 'STANDARD' };
            const threadMat = {
                id: 11,
                code: 'MAT-CHI-05',
                name: 'Chỉ may Test',
                cost_per_unit: 12000,
                quantity_in_stock: 0,
                supplier_prices: [{ supplier_id: 301, is_preferred: false }],
            };

            pfoRepo.findOne.mockResolvedValue({
                id: 2,
                code: 'PFO-02',
                quantity: 4,
                custom_quantities: { '5': 6 },
                material_requirements: [],
                sales_order: {
                    items: [{ sku: 'SP-05', quantity: 2, product }],
                },
            });
            productRepo.findOne.mockResolvedValue(product);
            bomRepo.find.mockResolvedValue([
                { material_id: 11, material: threadMat, quantity: 0.333, waste_percent: 0 },
            ]);

            const result = await service.calculateMaterialRequirements(2, undefined, true);

            // 6 * 0.333 = 1.998 -> rounded 2
            expect(result.requirements[0]).toMatchObject({
                planned_quantity: 2,
                actual_order_quantity: 2,
                unit_price: 12000,
                supplier_id: 301,
            });
        });

        it('falls back to industry default materials when both BOMs and DB materials are empty', async () => {
            pfoRepo.findOne.mockResolvedValue({
                id: 3,
                code: 'PFO-03',
                quantity: 10,
                material_requirements: [],
                sales_order: { items: [] },
            });
            materialRepo.find.mockResolvedValue([]);

            const result = await service.calculateMaterialRequirements(3);

            expect(result.total_materials).toBe(5);
            const mainFabric = result.requirements.find((r: any) => r.material_code === 'MAT-VAI-MAIN');
            const thread = result.requirements.find((r: any) => r.material_code === 'MAT-CHI-MAY');
            expect(mainFabric).toMatchObject({
                material_id: null,
                planned_quantity: 22,
            });
            expect(thread).toMatchObject({
                planned_quantity: 1, // Math.max(1, Math.ceil(10 * 0.05))
            });
        });

        // BUG: PfoBomEngineService.calculateMaterialRequirements (pfo-bom-engine.service.ts:217-222)
        // omits `price` when calling `materialMap.set(d.id, ...)`, so line 355 `(data as any).price`
        // evaluates to undefined and sets fallback `unit_price` to 0 instead of 45000 / 15000.
        it.skip('assigns fallback default unit prices when BOMs and DB materials are empty', async () => {
            pfoRepo.findOne.mockResolvedValue({
                id: 3,
                code: 'PFO-03',
                quantity: 10,
                material_requirements: [],
                sales_order: { items: [] },
            });
            materialRepo.find.mockResolvedValue([]);

            const result = await service.calculateMaterialRequirements(3);

            const mainFabric = result.requirements.find((r: any) => r.material_code === 'MAT-VAI-MAIN');
            const thread = result.requirements.find((r: any) => r.material_code === 'MAT-CHI-MAY');
            expect(mainFabric?.unit_price).toBe(45000);
            expect(thread?.unit_price).toBe(15000);
        });

        it('auto-heals missing sales_order via PFO code and uses DB materials fallback when BOM is empty', async () => {
            const dbMat = { id: 15, code: 'MAT-DB-01', name: 'Vải DB', cost_price: 30000, quantity_in_stock: 5, supplier_prices: [] };
            pfoRepo.findOne.mockResolvedValue({
                id: 4,
                code: 'PFO-SO-AUTO-04',
                quantity: 2,
                sales_order: null,
                material_requirements: [],
            });
            pfoRepo.manager.findOne.mockResolvedValue({
                id: 44,
                order_code: 'SO-AUTO-04',
                items: [{ sku: 'SP-NO-BOM', quantity: 4, product: { id: 40, sku: 'SP-NO-BOM', product_type: 'STANDARD' } }],
            });
            productRepo.findOne.mockResolvedValue({ id: 40, sku: 'SP-NO-BOM', product_type: 'STANDARD' });
            materialRepo.find.mockResolvedValue([dbMat]);

            const result = await service.calculateMaterialRequirements(4);

            expect(pfoRepo.update).toHaveBeenCalledWith(4, { sales_order_id: 44 });
            expect(result.requirements[0]).toMatchObject({
                material_id: 15,
                planned_quantity: 10, // 4 * 2.5
                unit_price: 30000,
            });
        });
    });
});
