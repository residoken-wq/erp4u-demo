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
