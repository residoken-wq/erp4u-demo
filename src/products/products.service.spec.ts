import { ProductsController } from './products.controller';
import { In } from 'typeorm';
import { ProductsService } from './products.service';

describe('ProductsService.populateComboDescriptions', () => {
    it('batches distinct parent IDs and preserves order, descriptions and stock calculations', async () => {
        const find = jest.fn().mockResolvedValue([
            { parent_product: 2, quantity: 2, child_product: { id: 5, name: 'Demo 05' } },
            {
                parent_product: 1, quantity: '2',
                child_product: { id: 6, name: 'Demo 06', quantity_in_stock: 8, booking_stock: 6, approved_booking_stock: 4 },
            },
            {
                parent_product: 1, quantity: 1,
                child_product: { id: 7, customer_description: 'Demo 07', quantity_in_stock: 9, booking_stock: 2, approved_booking_stock: 1 },
            },
        ]);
        const service = new ProductsService(
            null, null, { find } as any, null, null, null, null, null, null, null,
        );
        const first = { id: 1, product_type: 'COMBO' };
        const second = { id: 2, product_type: 'COMBO', customer_description: 'Existing demo' };
        const empty = { id: 3, product_type: 'COMBO', quantity_in_stock: 10 };
        const single = { id: 4, product_type: 'SINGLE' };
        await service.populateComboDescriptions([first, { product: second }, empty, single, first]);

        expect(find).toHaveBeenCalledTimes(1);
        expect(find).toHaveBeenCalledWith({
            where: { parent_product: { id: In([1, 2, 3]) } },
            relations: ['child_product'],
            loadRelationIds: { relations: ['parent_product'] },
            order: { sort_order: 'ASC' },
        });
        expect(first).toEqual({
            id: 1, product_type: 'COMBO', customer_description: 'Demo 06\n\nDemo 07',
            combo_components: [{ child_id: 6, quantity: '2' }, { child_id: 7, quantity: 1 }],
            quantity_in_stock: 4, booking_stock: 2, approved_booking_stock: 1,
        });
        expect(second).toEqual({
            id: 2, product_type: 'COMBO', customer_description: 'Existing demo',
            combo_components: [{ child_id: 5, quantity: 2 }],
            quantity_in_stock: 0, booking_stock: 0, approved_booking_stock: 0,
        });
        expect(empty).toEqual({
            id: 3, product_type: 'COMBO', combo_components: [],
            quantity_in_stock: 0, booking_stock: 0, approved_booking_stock: 0,
        });
        expect(single).toEqual({ id: 4, product_type: 'SINGLE' });
    });
});

describe('calculate-cost routes', () => {
    const sku = 'DEMO-COMBO';
    let repo: any;
    let controller: ProductsController;

    beforeEach(() => {
        repo = {
            findOne: jest.fn().mockResolvedValue({ id: 1, sku, product_type: 'COMBO' }),
            save: jest.fn(),
        };
        const components = {
            find: jest.fn().mockResolvedValue([{ child_product: { cost_price: 5000 }, quantity: 2 }]),
        };
        const service = new ProductsService(repo, null, components as any, null, null, null, null, null, null, null);
        controller = new ProductsController(service, { canViewCostPrice: jest.fn().mockResolvedValue(true) } as any);
    });

    it('GET calculates without saving the product', async () => {
        await expect(controller.calculateCost(sku)).resolves.toMatchObject({ new_cost_price: 10000 });
        expect(repo.save).not.toHaveBeenCalled();
    });

    it('POST saves the computed values', async () => {
        const result = await controller.saveCalculatedCost(sku, { user: {} });
        expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({
            cost_price: result.new_cost_price,
            base_price: result.new_base_price,
        }));
    });
});

describe('ProductsService.create/update combo cost calculation', () => {
    const buildService = (opts?: {
        existingById?: Record<number, any>;
        bySku?: Record<string, any>;
        componentsByParent?: Record<number, any[]>;
    }) => {
        const store = { ...(opts?.existingById || {}) };
        const bySku = { ...(opts?.bySku || {}) };
        const componentsByParent = { ...(opts?.componentsByParent || {}) };
        let nextId = 100;

        const productRepo = {
            save: jest.fn().mockImplementation(async (data: any) => {
                const id = data.id ?? nextId++;
                const saved = { ...data, id };
                store[id] = saved;
                if (saved.sku) bySku[saved.sku] = saved;
                return { ...saved };
            }),
            update: jest.fn().mockImplementation(async (id: number, partial: any) => {
                const defined: Record<string, any> = {};
                for (const [k, v] of Object.entries(partial || {})) {
                    if (v !== undefined) defined[k] = v;
                }
                if (store[id]) {
                    store[id] = { ...store[id], ...defined };
                }
                return { affected: store[id] ? 1 : 0 };
            }),
            findOne: jest.fn().mockImplementation(async ({ where }: any) => {
                if (where?.id !== undefined) return store[where.id] ? { ...store[where.id] } : null;
                if (where?.sku !== undefined) return bySku[where.sku] ? { ...bySku[where.sku] } : null;
                return null;
            }),
        };

        const componentRepo = {
            delete: jest.fn().mockImplementation(async ({ parent_product }: any) => {
                const pId = parent_product?.id;
                if (pId !== undefined) componentsByParent[pId] = [];
            }),
            create: jest.fn().mockImplementation((data: any) => data),
            save: jest.fn().mockImplementation(async (comp: any) => {
                const pId = comp.parent_product?.id;
                if (pId !== undefined) {
                    componentsByParent[pId] = componentsByParent[pId] || [];
                    componentsByParent[pId].push(comp);
                }
                return comp;
            }),
            find: jest.fn().mockImplementation(async ({ where }: any) => {
                const pId = where?.parent_product?.id;
                return componentsByParent[pId] || [];
            }),
        };

        const service = new ProductsService(
            productRepo as any,
            null,
            componentRepo as any,
            null, null, null, null, null, null, null,
        );
        return { service, productRepo, componentRepo, store };
    };

    it('create combo with wrong client cost_price ignores client cost_price and computes from components (excluding SEMI_FINISHED, rounded)', async () => {
        const { service, productRepo } = buildService({
            bySku: {
                'DEMO-SP-1': { id: 10, sku: 'DEMO-SP-1', product_type: 'STANDARD', cost_price: 12000.4 },
                'DEMO-SP-2': { id: 11, sku: 'DEMO-SP-2', product_type: 'STANDARD', cost_price: 5000 },
                'DEMO-BTP': { id: 12, sku: 'DEMO-BTP', product_type: 'SEMI_FINISHED', cost_price: 90000 },
            },
        });

        const created = await service.create({
            sku: 'DEMO-COMBO-01',
            name: 'Combo Demo 01',
            product_type: 'COMBO',
            base_price: 150000,
            cost_price: 999999,
            components: [
                { sku: 'DEMO-SP-1', quantity: 2 },
                { sku: 'DEMO-SP-2', quantity: 1 },
                { sku: 'DEMO-BTP', quantity: 1 },
            ],
        } as any);

        // 12000.4 * 2 + 5000 * 1 = 29000.8 -> Math.round = 29001; SEMI_FINISHED excluded
        expect(created.cost_price).toBe(29001);
        expect(created.base_price).toBe(150000);
        expect(productRepo.save).toHaveBeenCalledWith(expect.objectContaining({ cost_price: 0 }));
        expect(productRepo.update).toHaveBeenCalledWith(created.id, { cost_price: 29001 });
    });

    it('create combo without components resets cost_price to 0 even when client sends cost_price', async () => {
        const { service } = buildService();

        const created = await service.create({
            sku: 'DEMO-COMBO-EMPTY',
            name: 'Combo Demo Empty',
            product_type: 'COMBO',
            base_price: 80000,
            cost_price: 555555,
        });

        expect(created.cost_price).toBe(0);
        expect(created.base_price).toBe(80000);
    });

    it('update combo ignores client cost_price and recalculates from components (and returns 0 when empty)', async () => {
        const { service, store } = buildService({
            existingById: {
                20: { id: 20, sku: 'DEMO-COMBO-20', name: 'Old', product_type: 'COMBO', base_price: 200000, cost_price: 10000 },
            },
            bySku: {
                'DEMO-CHILD': { id: 21, sku: 'DEMO-CHILD', product_type: 'STANDARD', cost_price: 15000 },
            },
            componentsByParent: {
                20: [{ child_product: { id: 21, sku: 'DEMO-CHILD', product_type: 'STANDARD', cost_price: 15000 }, quantity: 3 }],
            },
        });

        // Update without components in payload: recalculates from existing components (15000 * 3 = 45000)
        const updatedExisting = await service.update(20, {
            name: 'Updated Name',
            cost_price: 888888,
        });
        expect(updatedExisting?.cost_price).toBe(45000);
        expect(store[20].cost_price).toBe(45000);
        expect(store[20].name).toBe('Updated Name');

        // Update clearing components: recalculates to 0
        const updatedEmpty = await service.update(20, {
            cost_price: 777777,
            components: [],
        } as any);
        expect(updatedEmpty?.cost_price).toBe(0);
        expect(store[20].cost_price).toBe(0);
    });

    it('create and update STANDARD product preserve existing behavior and keep payload cost_price', async () => {
        const { service, componentRepo, store } = buildService({
            existingById: {
                30: { id: 30, sku: 'DEMO-STD-30', name: 'Std', product_type: 'STANDARD', cost_price: 10000 },
            },
        });

        const created = await service.create({
            sku: 'DEMO-STD-NEW',
            name: 'Standard Product',
            product_type: 'STANDARD',
            cost_price: 42000,
        });
        expect(created.cost_price).toBe(42000);
        expect(componentRepo.find).not.toHaveBeenCalled();

        const updated = await service.update(30, { cost_price: 51000 });
        expect(updated?.cost_price).toBe(51000);
        expect(store[30].cost_price).toBe(51000);
        expect(componentRepo.find).not.toHaveBeenCalled();
    });
});
