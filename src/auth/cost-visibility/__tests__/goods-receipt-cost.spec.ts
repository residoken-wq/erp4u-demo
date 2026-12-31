import { Reflector } from '@nestjs/core';
import { of, lastValueFrom } from 'rxjs';
import { CostVisibilityInterceptor, COST_VISIBLE_METADATA } from '../index';
import { InventoryController } from '../../../inventory/inventory.controller';

// F1 (FIX-V0317): phản hồi SAU interceptor của API phiếu nhập theo PO.
describe('InventoryController goods-receipt cost visibility', () => {
  const poItem = () => ({
    id: 4, quantity: 5, unit_price: 120, subtotal: 600, actual_quantity: 2, actual_subtotal: 240,
  });
  const receipt = () => ({
    id: 1,
    items: [{
      id: 1, quantity: 5, product_id: 3,
      po_item: poItem(),
      return_snapshot: { unit_price: 120, vat_rate: 8, product_id: 3, child_payable_amount: 1296 },
      receipt_cost_snapshot: { unit_price: 120, shipping_fee: 2 },
    }],
    purchase_order: { id: 9, total_amount: 600, items: [poItem()] },
  });

  async function run(handlerName: keyof InventoryController, perms: { cost: boolean; purchase: boolean }) {
    const proto: any = InventoryController.prototype;
    const handler = proto[handlerName];
    const interceptor = new CostVisibilityInterceptor(new Reflector(), {
      canViewCostPrice: async () => perms.cost,
      canViewPurchaseCost: async () => perms.purchase,
    } as any);
    expect(Reflect.getMetadata(COST_VISIBLE_METADATA, handler)).toBeDefined();
    const ctx: any = {
      getHandler: () => handler,
      getClass: () => InventoryController,
      switchToHttp: () => ({ getRequest: () => ({ method: 'GET', user: { id: 1 } }) }),
    };
    const out$ = await interceptor.intercept(ctx, { handle: () => of({ message: 'ok', receipt: receipt() }) } as any);
    return lastValueFrom(out$);
  }

  it.each(['getReceiptsByPo', 'confirm', 'getPendingGoodsReceipts', 'createDraft'] as const)(
    '%s: người chỉ có INVENTORY:view không thấy đơn giá mua',
    async (name) => {
      const res: any = await run(name, { cost: false, purchase: false });
      for (const line of [res.receipt.items[0].po_item, res.receipt.purchase_order.items[0]]) {
        expect(line.actual_quantity).toBe(2);
        expect(line).not.toHaveProperty('actual_subtotal');
      }
      const json = JSON.stringify(res);
      expect(json).not.toContain('unit_price');
      expect(json).not.toContain('subtotal');
      expect(json).not.toContain('total_amount');
      expect(res.receipt.items[0].return_snapshot.vat_rate).toBe(8);
      expect(res.receipt.items[0].return_snapshot.child_payable_amount).toBeUndefined();
      expect(res.receipt.items[0].receipt_cost_snapshot).toBeUndefined();
    },
  );

  it.each(['getReceiptsByPo', 'confirm', 'getPendingGoodsReceipts'] as const)('%s: người có quyền giá mua thấy đơn giá', async (name) => {
    const res: any = await run(name, { cost: false, purchase: true });
    expect(res.receipt.items[0].return_snapshot.unit_price).toBe(120);
    expect(res.receipt.purchase_order.items[0].unit_price).toBe(120);
    expect(res.receipt.items[0].po_item.actual_subtotal).toBe(240);
    expect(res.receipt.purchase_order.items[0].actual_subtotal).toBe(240);
  });

  it.each([
    { label: 'mảng không phân trang', makePayload: () => [receipt()], extract: (r: any) => r[0] },
    { label: 'đối tượng phân trang { items, total }', makePayload: () => ({ items: [receipt()], total: 1 }), extract: (r: any) => r.items[0] },
  ])('getPendingGoodsReceipts ($label): ẩn giá vốn/giá mua khi thiếu quyền và giữ nguyên khi có quyền', async ({ makePayload, extract }) => {
    const runPayload = async (perms: { cost: boolean; purchase: boolean }) => {
      const handler = InventoryController.prototype.getPendingGoodsReceipts;
      const interceptor = new CostVisibilityInterceptor(new Reflector(), {
        canViewCostPrice: async () => perms.cost,
        canViewPurchaseCost: async () => perms.purchase,
      } as any);
      const ctx: any = {
        getHandler: () => handler,
        getClass: () => InventoryController,
        switchToHttp: () => ({ getRequest: () => ({ method: 'GET', user: { id: 1 } }) }),
      };
      return lastValueFrom(await interceptor.intercept(ctx, { handle: () => of(makePayload()) } as any));
    };

    const hidden: any = await runPayload({ cost: false, purchase: false });
    const hiddenJson = JSON.stringify(hidden);
    expect(hiddenJson).not.toContain('unit_price');
    expect(hiddenJson).not.toContain('subtotal');
    expect(hiddenJson).not.toContain('actual_subtotal');
    expect(hiddenJson).not.toContain('total_amount');
    expect(hiddenJson).not.toContain('child_payable_amount');
    expect(hiddenJson).not.toContain('receipt_cost_snapshot');
    const hiddenItem = extract(hidden);
    expect(hiddenItem.items[0].po_item.actual_quantity).toBe(2);
    expect(hiddenItem.items[0].return_snapshot.vat_rate).toBe(8);
    if (!Array.isArray(hidden)) expect(hidden.total).toBe(1);

    const allowed: any = await runPayload({ cost: true, purchase: true });
    const allowedItem = extract(allowed);
    expect(allowedItem.items[0].return_snapshot.unit_price).toBe(120);
    expect(allowedItem.purchase_order.items[0].unit_price).toBe(120);
    expect(allowedItem.items[0].receipt_cost_snapshot).toEqual({ unit_price: 120, shipping_fee: 2 });
  });
});
