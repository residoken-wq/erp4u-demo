import { freezeStandardCost } from './freeze-standard';
import { recalculateProductionOrderStatus } from '../utils/production-order-status.util';

// F2 (FIX-V0317): tự chuyển PLANNED → IN_PROGRESS phải chốt định mức.
function harness(order: any) {
  const repos: Record<string, any> = {
    ProductionOrder: { findOne: async () => order, find: async () => [], save: jest.fn(async (o: any) => o) },
    ProductionConsumptionItem: { find: async () => [] },
    ProductionConsumption: { find: async () => [] },
    ProductionOrderReceiptAllocation: { find: async () => [{ goods_receipt_item_id: 1, allocated_quantity: 5 }] },
    GoodsReceipt: { find: async () => [] },
    BOM: { find: async () => [{ product_id: 20, material_id: 9, quantity: 2, waste_percent: 0 }] },
    Material: { find: async () => [{ id: 9, cost_price: 10, cost_per_unit: 10 }] },
    ProductRouting: { find: async () => [{ id: 5, product_id: 20, cost: 7, is_required: true }] },
    ProductLogistics: { find: async () => [] },
    ProductionFulfillmentOrder: { findOne: async () => null },
  };
  return { repos, manager: { getRepository: (n: string) => repos[n] ?? { find: async () => [], findOne: async () => null } } as any };
}

describe('freezeStandardCost / auto transition', () => {
  it('nhập thành phẩm trước khi Bắt đầu → lệnh có snapshot có công đoạn', async () => {
    const order: any = { id: 1, product_id: 20, quantity: 10, status: 'PLANNED', bom_snapshot: null, standard_cost_snapshot: null };
    const { manager, repos } = harness(order);
    await recalculateProductionOrderStatus(1, manager);
    expect(order.status).toBe('IN_PROGRESS');
    expect(order.bom_snapshot).toHaveLength(1);
    expect(order.standard_cost_snapshot.components.map((c: any) => c.type)).toEqual(expect.arrayContaining(['MATERIAL', 'ROUTING']));
    expect(repos.ProductionOrder.save).toHaveBeenCalled();
  });

  it('idempotent: không ghi đè snapshot đã có', async () => {
    const existing = { components: [] };
    const order: any = { id: 1, product_id: 20, quantity: 1, bom_snapshot: [], standard_cost_snapshot: existing };
    const { manager } = harness(order);
    await expect(freezeStandardCost(order, manager)).resolves.toBe(false);
    expect(order.standard_cost_snapshot).toBe(existing);
  });
});
