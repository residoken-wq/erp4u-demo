jest.mock('../../inventory/inventory-lock.helper', () =>
  require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries(),
);

import { snapshot, costPart } from '../../common/cost-snapshot/snapshot';
import { closedCost } from '../../common/cost-snapshot/settlement';
import { ConflictException } from '@nestjs/common';
import { GoodsIssueType } from '../../inventory/entities/goods-issue.entity';
import { COST_VISIBLE_METADATA, CostVisibleOptions, stripCostFields } from '../../auth/cost-visibility';
import { ProductionController } from '../production.controller';
import { buildFix12Harness } from './production-flow-harness';
import * as costApply from '../../inventory/cost-formula/cost-formula-apply.helper';

async function issueAndStart(h: ReturnType<typeof buildFix12Harness>, quantity = 20) {
  const gi = await h.invService.createGoodsIssue({
    type: GoodsIssueType.PRODUCTION,
    pfo_id: 10,
    production_order_id: 1,
    client_request_id: `pxk-fix18-${quantity}`,
    items: [{ material_id: 50, quantity }],
  });
  await h.invService.confirmGoodsIssue(gi.id, 'Kho Demo');
  h.state.orders[0].status = 'IN_PROGRESS';
  // Mô phỏng bấm "Bắt đầu": đã chốt định mức (lệnh thiếu snapshot bị đánh dấu tạm tính — FIX-V0317 F2).
  h.state.orders[0].standard_cost_snapshot ??= { components: [] } as any;
  return gi;
}

describe('GOLIVE-FIX18: giá thành thực tế theo lệnh sản xuất', () => {
  it.each([100, null])('định mức theo lượng phát lệnh, giá %s, công đoạn thiếu chứng từ', async price => {
    const h = buildFix12Harness();
    h.state.orders[0].standard_cost_snapshot = snapshot('ORDER_BOM_SNAPSHOT', new Date(), 20, 12, 0, null,
      [costPart('MATERIAL', 50, 1, price), costPart('ROUTING', 7, 1, 50)]);
    h.state.materials[0].cost_price = 100;
    await issueAndStart(h, 10);
    h.state.materials[0].cost_price = 160;
    await h.prodService.finishProduction(1, { received_quantity: 10, warehouse_code: 'KHO_TP',
      idempotency_key: 'fix1-a' }, { id: 1, name: 'Demo' });
    const order = h.state.orders[0];
    expect(order.cost_snapshot.standard_material_unit_cost).toBe(price);
    expect(order.cost_snapshot.settlement).toMatchObject({ total: 1000, status: 'PROVISIONAL', estimates: ['ROUTING:7'] });
    expect(closedCost(order).label).not.toContain('theo chứng từ');
  });

  it.each([null, 0])('phân biệt thiếu giá xuất và giá 0 thực (%s)', async price => {
    const h = buildFix12Harness();
    h.state.materials[0].cost_price = price;
    const gi = await issueAndStart(h);
    const row = h.state.histories.find(x => x.reference_code === gi.code);
    expect(!!row.cost_inputs_snapshot.missing_material_price).toBe(price == null);
    await h.prodService.finishProduction(1, { received_quantity: 10, warehouse_code: 'KHO_TP',
      idempotency_key: 'fix1-b' }, { id: 1, name: 'Demo' });
    expect(h.state.orders[0].cost_snapshot.settlement).toMatchObject(price == null
      ? { status: 'PROVISIONAL', total: null, estimates: ['MATERIAL:50'] }
      : { status: 'FINAL', total: 0, estimates: [] });
  });

  it('không dùng lại lịch sử A cho dòng B cùng NPL, kể cả khi bỏ ID', async () => {
    const h = buildFix12Harness();
    const gi = await issueAndStart(h, 1);
    const row = h.state.histories.find(x => x.reference_code === gi.code);
    const a = row.cost_inputs_snapshot.goods_issue_item_id;
    const items = [a, a + 1].map(id => ({ id, material_id: 50, quantity: 1 }));
    jest.spyOn(h.invService, 'getProductionOrderAllocatedIssues').mockResolvedValue([{ ...gi, items }] as any);
    const read = () => h.invService.getProductionOrderActualMaterialCost({ id: 1, code: 'Demo' }, h.manager);
    row.unit_cost = 100;
    h.state.histories.push({ ...row, id: 999, unit_cost: null, cost_inputs_snapshot: { goods_issue_item_id: a + 1 } });
    expect((await read()).materials.map(m => m.cost_source)).toEqual(['STOCK_HISTORY', 'MATERIAL_CURRENT']);
    h.state.histories.pop();
    row.cost_inputs_snapshot = null;
    expect((await read()).materials.every(m => m.cost_source === 'MATERIAL_CURRENT')).toBe(true);
    items.pop();
    expect((await read()).materials[0].cost_source).toBe('STOCK_HISTORY');
  });

  it('đối soát hai phiếu có sẵn không tạo thêm nhập trực tiếp', async () => {
    const h = buildFix12Harness();
    await issueAndStart(h);
    for (const id of [41, 42]) {
      h.state.receipts.push({ id, code: 'PNK-DEMO-' + id, status: 'COMPLETED', pfo_id: 10, production_order_id: 1 });
      h.state.receiptItems.push({ id: id * 10, receipt_id: id, product_id: 20, production_order_id: 1,
        quantity: id === 41 ? 3 : 7, allocated_quantity: 0 });
    }
    await h.prodService.finishProduction(1, { receipt_ids: [42, 41], reconcile_only: true }, { id: 1, name: 'Kho Demo' });
    expect(h.state.receiptAllocs.map(r => r.allocated_cost)).toEqual([60000, 140000]);
    expect(h.state.histories.filter(r => r.item_type === 'PRODUCT')).toHaveLength(0);
  });

  it('nhập hai lần, đóng thiếu, gọi lại và trả sau đóng giữ nguyên phân bổ', async () => {
    const h = buildFix12Harness();
    await issueAndStart(h);
    const actor = { id: 1, name: 'Sản xuất Demo' };
    await h.prodService.finishProduction(1, {
      received_quantity: 3, warehouse_code: 'KHO_TP', idempotency_key: 'demo-a',
    }, actor);
    const imports = () => h.state.histories.filter(r => r.item_type === 'PRODUCT');
    expect(imports()[0].production_cost_snapshot.cost_status).toBe('PROVISIONAL');
    const dto = { received_quantity: 6, warehouse_code: 'KHO_TP', close_short: true,
      close_short_reason: 'Thiếu hàng Demo', idempotency_key: 'demo-b' };
    await h.prodService.finishProduction(1, dto, actor);
    const before = structuredClone(imports());
    expect(before.map(r => r.production_cost_snapshot.allocated_cost)).toEqual([66666.6667, 133333.3333]);
    expect(h.state.orders[0].cost_snapshot.settlement.total).toBe(200000);
    await h.prodService.finishProduction(1, dto, actor);
    await h.invService.adjustStock('IMPORT', 'MATERIAL', 50, 1, 'LSX-DEMO-01', 'Trả Demo', 'KHO_NPL', 'Kho Demo', h.manager);
    expect(h.state.histories.at(-1).production_cost_snapshot).toMatchObject({
      kind: 'RETURN_ADJUSTMENT', production_order_id: 1, quantity: -1, amount: -10000, estimated: true,
    });
    expect(imports()).toEqual(before);
  });

  it('chốt giá thành thực tế đúng số khi hoàn tất, theo đơn giá đã ghi lúc xuất NPL', async () => {
    const h = buildFix12Harness();
    await issueAndStart(h, 20);

    const finished: any = await h.prodService.finishProduction(
      1,
      { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-18a' },
      { id: 1, name: 'Sản xuất Demo' },
    );

    expect(finished.status).toBe('COMPLETED');
    const order = h.state.orders[0];
    expect(Number(order.actual_material_cost)).toBe(200000);
    expect(Number(order.actual_quantity)).toBe(10);
    expect(Number(order.actual_unit_cost)).toBe(20000);
    expect(order.cost_snapshot).toMatchObject({
      version: 3,
      product_id: 20,
      standard_unit_cost: 50000,
      standard_material_unit_cost: 20000,
      standard_material_source: 'ORDER_BOM_SNAPSHOT',
      issued_material_cost: 200000,
      returned_material_cost: 0,
    });
    expect(order.cost_snapshot.materials).toEqual([
      expect.objectContaining({ material_id: 50, qty: 20, unit_cost: 10000, amount: 200000, cost_source: 'STOCK_HISTORY' }),
    ]);
    // Không đổi giá định mức của thành phẩm
    expect(h.state.products[0].cost_price).toBe(50000);
  });

  it('đổi BOM hoặc cost_price sau khi hoàn tất không làm đổi số của lệnh cũ', async () => {
    const h = buildFix12Harness();
    await issueAndStart(h, 20);
    await h.prodService.finishProduction(
      1,
      { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-18b' },
      { id: 1, name: 'Sản xuất Demo' },
    );
    const before = JSON.parse(JSON.stringify(h.state.orders[0]));

    h.state.products[0].cost_price = 77000;
    h.state.materials[0].cost_price = 99000;
    h.state.orders[0].bom_snapshot = [{ material_id: 50, quantity: 5, waste_percent: 10 }];

    const detail: any = await h.prodService.getOrderById(1);
    expect(Number(detail.actual_material_cost)).toBe(Number(before.actual_material_cost));
    expect(Number(detail.actual_unit_cost)).toBe(Number(before.actual_unit_cost));
    expect(detail.cost_snapshot).toEqual(before.cost_snapshot);
    expect(detail.cost_snapshot.standard_unit_cost).toBe(50000);
  });

  it('gọi hoàn tất 2 lần không nhân đôi snapshot', async () => {
    const h = buildFix12Harness();
    await issueAndStart(h, 20);
    const actor = { id: 1, name: 'Sản xuất Demo' };
    await h.prodService.finishProduction(1, { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-18c' }, actor);
    const snapshot = JSON.parse(JSON.stringify(h.state.orders[0].cost_snapshot));

    const replay: any = await h.prodService.finishProduction(
      1, { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-18c' }, actor,
    );
    expect(replay.idempotent).toBe(true);
    await expect(
      h.prodService.finishProduction(1, { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-18d' }, actor),
    ).rejects.toThrow(ConflictException);

    // Gọi trực tiếp hàm chốt lần nữa cũng giữ nguyên
    const order = { ...h.state.orders[0] };
    await (h.prodService as any).applyActualCostSnapshot(order, h.manager);
    expect(order.cost_snapshot).toEqual(snapshot);
    expect(h.state.orders[0].cost_snapshot).toEqual(snapshot);
    expect(Number(h.state.orders[0].actual_material_cost)).toBe(200000);
  });

  it('trừ NPL nhập trả theo mã lệnh và dùng giá NPL hiện tại khi thiếu giá lúc xuất', async () => {
    const h = buildFix12Harness();
    const gi = await issueAndStart(h, 20);
    // Dữ liệu cũ: dòng xuất không có unit_cost
    for (const row of h.state.histories) {
      if (row.reference_code === gi.code) {
        row.unit_cost = null;
        row.cost_inputs_snapshot = null;
      }
    }
    h.state.materials[0].cost_price = 12000;
    h.state.histories.push({
      id: 9001,
      type: 'IMPORT',
      item_type: 'MATERIAL',
      item_id: 50,
      warehouse: 'KHO_NPL',
      quantity: 5,
      reference_code: 'LSX-DEMO-01',
      unit_cost: 10000,
      cost_inputs_snapshot: null,
    });

    const cost = await h.invService.getProductionOrderActualMaterialCost(
      { id: 1, code: 'LSX-DEMO-01', pfo_id: 10 }, h.manager,
    );
    expect(cost.materials).toEqual([
      expect.objectContaining({ qty: 20, unit_cost: 12000, amount: 240000, cost_source: 'MATERIAL_CURRENT' }),
    ]);
    expect(cost.returns).toEqual([
      expect.objectContaining({ qty: 5, unit_cost: 10000, amount: 50000, cost_source: 'STOCK_HISTORY' }),
    ]);
    expect(cost.actual_material_cost).toBe(190000);
  });

  it('người không có can_view_cost không nhận các trường giá thành của lệnh', () => {
    const meta: CostVisibleOptions = Reflect.getMetadata(COST_VISIBLE_METADATA, ProductionController);
    const build = () => ({
      id: 1,
      code: 'LSX-DEMO-01',
      product_id: 20,
      status: 'COMPLETED',
      actual_quantity: 10,
      closed_cost: {}, pfo_sku_cost: {}, confirmed_estimate: {},
      production_cost_snapshot: {}, standard_cost_snapshot: {}, expected_cost_snapshot: {}, allocated_cost: 10,
      actual_material_cost: 200000,
      actual_unit_cost: 20000,
      cost_snapshot: { standard_unit_cost: 50000, materials: [] },
    });
    const opts = { costKeys: meta.keys, purchaseKeys: meta.purchaseKeys, productCostDetector: meta.productCostDetector };

    const hidden: any = stripCostFields([build()], { ...opts, canViewCost: false, canViewPurchaseCost: true });
    expect(hidden[0]).not.toHaveProperty('actual_material_cost');
    expect(hidden[0]).not.toHaveProperty('actual_unit_cost');
    for (const key of ['cost_snapshot', 'production_cost_snapshot', 'closed_cost', 'pfo_sku_cost',
      'confirmed_estimate', 'standard_cost_snapshot', 'expected_cost_snapshot', 'allocated_cost']) {
      expect(hidden[0]).not.toHaveProperty(key);
    }
    expect(hidden[0].actual_quantity).toBe(10);

    const shown: any = stripCostFields(build(), { ...opts, canViewCost: true, canViewPurchaseCost: true });
    expect(shown.actual_unit_cost).toBe(20000);
    expect(shown.cost_snapshot.standard_unit_cost).toBe(50000);
  });

  describe('GOLIVE-COST-REVIEW-FIX: so sánh cùng loại, định mức chốt trước khi cập nhật giá', () => {
    afterEach(() => jest.restoreAllMocks());

    it('NPL 20k + gia công 30k: chênh lệch tính theo định mức vật tư (≈0), không so với 50k', async () => {
      const h = buildFix12Harness();
      // cost_price 50.000 = BOM 20.000 (2 x 10.000) + gia công 30.000
      await issueAndStart(h, 20);
      await h.prodService.finishProduction(
        1, { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-cr-1' }, { id: 1, name: 'Sản xuất Demo' },
      );
      const order = h.state.orders[0];
      const snap = order.cost_snapshot;
      expect(snap.version).toBe(3);
      expect(snap.standard_unit_cost).toBe(50000);
      expect(snap.standard_material_unit_cost).toBe(20000);
      expect(Number(order.actual_unit_cost)).toBe(20000);
      const variance = Number(order.actual_unit_cost) - snap.standard_material_unit_cost;
      expect(variance).toBe(0);
      expect(Number(order.actual_unit_cost) - snap.standard_unit_cost).toBe(-30000); // so sánh cũ (sai)
    });

    it('chốt giá định mức trước khi công thức giá thành cập nhật cost_price', async () => {
      const h = buildFix12Harness();
      await issueAndStart(h, 20);
      (h.prodService as any).costFormulasService = {
        resolveCategoryIdForItem: jest.fn(async () => null),
        resolveEffectiveVersion: jest.fn(async () => ({ id: 1 })),
      };
      jest.spyOn(costApply, 'computeGoodStockBefore').mockResolvedValue({ rawStockBefore: 0, stockBefore: 0 } as any);
      const evalSpy = jest.spyOn(costApply, 'evaluateVersionForItem').mockReturnValue({ costAfter: 61000 } as any);
      jest.spyOn(costApply, 'recordCostOnStockHistory').mockResolvedValue(undefined as any);

      await h.prodService.finishProduction(
        1, { received_quantity: 10, warehouse_code: 'KHO_TP', idempotency_key: 'fin-cr-2' }, { id: 1, name: 'Sản xuất Demo' },
      );
      expect(evalSpy).toHaveBeenCalled();
      expect(h.state.products[0].cost_price).toBe(61000);
      expect(h.state.orders[0].cost_snapshot.standard_unit_cost).toBe(50000);
      expect(h.state.orders[0].cost_snapshot.standard_material_unit_cost).toBe(20000);
    });

    it('lệnh không có bom_snapshot dùng BOM hiện hành; thiếu NPL thì định mức vật tư = null', async () => {
      const h = buildFix12Harness();
      h.state.orders[0].bom_snapshot = null;
      const order: any = { ...h.state.orders[0], actual_received_quantity: 10, cost_snapshot: null };
      await (h.prodService as any).applyActualCostSnapshot(order, h.manager, { standardUnitCost: 50000 });
      expect(order.cost_snapshot.standard_material_unit_cost).toBe(20000);
      expect(order.cost_snapshot.standard_material_source).toBe('PRODUCT_BOM');

      h.state.materials.splice(0, 1);
      const missing: any = { ...h.state.orders[0], actual_received_quantity: 10, cost_snapshot: null };
      await (h.prodService as any).applyActualCostSnapshot(missing, h.manager, { standardUnitCost: 50000 });
      expect(missing.cost_snapshot.standard_material_unit_cost).toBeNull();
      expect(missing.cost_snapshot.standard_material_source).toBeNull();
      expect(missing.cost_snapshot.standard_unit_cost).toBe(50000);
    });
  });
});
