import { PlanningService } from './planning.service';
import { PfoDemandService } from './pfo-demand.service';
import { GanttService } from './gantt.service';

function line(id: number, quantity = 10, sku = 'A') {
    return { id, quantity, sku, product: { id: sku === 'A' ? 1 : 2, sku } };
}

describe('Repeated sales order SKU', () => {
    it.each([
        ['B', 'WO-P-A-2', 'WO-P-A-3'],
        ['A-2', 'WO-P-A-3', 'WO-P-A-4'],
    ])('reserves %s, assigns codes in line order and skips a second initialization', async (sku, second, third) => {
        const saved: any[] = [];
        const items = [line(3, 30), line(1), line(2, 20), line(4, 5, sku)];
        const service = Object.assign(Object.create(PlanningService.prototype), {
            planRepo: { findOne: async () => ({ code: 'P', sales_order: { items } }) },
            productsService: { getRoutings: async () => [] },
            woRepo: {
                find: async () => saved,
                create: (wo: any) => wo,
                save: async (wo: any) => {
                    if (saved.some(row => row.code === wo.code)) throw new Error('duplicate WO code');
                    saved.push(wo);
                },
            },
        });
        await service.initProduction(1);
        await service.initProduction(1);
        expect(saved.map(w => [w.code, w.quantity])).toEqual([
            ['WO-P-A', 10], [second, 20], [third, 30], [`WO-P-${sku}`, 5],
        ]);
    });

    it('reports progress across both work orders', async () => {
        const service = Object.assign(Object.create(GanttService.prototype), {
            woRepo: { find: async () => ['COMPLETED', 'PENDING'].map(status => ({
                product_sku: 'A', status, steps: [{ step_name: 'Cut', status }],
            })) },
        });
        const products = [{ sku: 'A', steps: [{ step_name: 'Cut' }] }];
        expect(await service.enrichProductsWithProgress(products, 1)).toMatchObject([
            { progress: 50, wo_status: 'IN_PROGRESS', steps: [{ live_status: 'IN_PROGRESS' }] },
        ]);
    });

    describe.each([PlanningService, PfoDemandService])('%p', Service => {
        async function suggest(shipped: number, stock: number, items = [line(2), line(1)]) {
            const order = { items, deliveries: [
                { status: 'SHIPPED', items: [{ sku: 'A', quantity: shipped }] },
                { status: 'PENDING_EXPORT', items: [{ sku: 'A', quantity: 10 }] },
            ] };
            const service = Object.assign(Object.create(Service.prototype), {
                orderRepo: { find: async () => [order] },
                inventoryService: { getAllStocks: async () => [
                    { item_id: 1, item_type: 'PRODUCT', warehouse_code: 'KHO_TP', quantity: stock },
                ] },
            });
            return Service === PlanningService ? service.getSuggestion() : service.getDemandSuggestions();
        }

        it('uses exported quantity once', async () => {
            expect(await suggest(10, 10)).toMatchObject([
                { can_fulfill_stock: true, items: [{ id: 2, quantity: 10 }] },
            ]);
            expect(await suggest(20, 0)).toEqual([]);
            expect(await suggest(13, 7)).toMatchObject([
                { can_fulfill_stock: true, items: [{ id: 2, quantity: 7 }] },
            ]);
        });

        it('uses available stock once', async () => {
            expect(await suggest(0, 10)).toMatchObject([{
                can_fulfill_stock: false, items: [{ id: 1, available_stock: 10 }, { id: 2, available_stock: 0 }],
            }]);
        });

        it('keeps original quantity for a single partially shipped line', async () => {
            expect(await suggest(5, 5, [line(1)])).toMatchObject([
                { can_fulfill_stock: false, items: [{ quantity: 10 }] },
            ]);
        });
    });
});
