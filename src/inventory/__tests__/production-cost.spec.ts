import { closedCost, distribute, reportOrders } from '../../common/cost-snapshot/settlement';
import { receiptCharges, settleProductionCost } from '../production-cost';
import { ProductionOrderReceiptAllocation } from '../entities/production-order-receipt-allocation.entity';

describe('COST-3306-A2', () => {
  it('phân bổ theo lượng và dồn phần lẻ vào dòng cuối', () => {
    expect(distribute(900, 90, [30, 60])).toEqual([300, 600]);
    expect(distribute(1, 3, [1, 1, 1])).toEqual([0.3333, 0.3333, 0.3334]);
    expect(distribute(900, 0, [])).toBeNull();
    expect(distribute(900, 91, [30, 60])).toBeNull();
  });

  it('không lấy giá PO hiện hành cho phiếu cũ thiếu giá và cước đã ghi', () => {
    const receipt = { purchase_order: { type: 'OUTSOURCING' }, shipping_fee: 1,
      items: [{ id: 7, quantity: 10, po_item: { unit_price: 100 } }] };
    expect(receiptCharges({ receipt, goods_receipt_item_id: 7, allocated_quantity: 10 } as any, 0))
      .toMatchObject([{ kind: 'OUTSOURCING', amount: null }, { kind: 'LOGISTICS', amount: null }]);
  });

  it('phiếu chung chia cước và gia công đúng một lần cho hai lệnh', async () => {
    const receipt = { purchase_order: { type: 'OUTSOURCING' }, shipping_fee: 10,
      items: [{ id: 7, quantity: 90, receipt_cost_snapshot: { unit_price: 10, shipping_fee: 10 } }] };
    const rows = [30, 60].map((qty, i) => ({ id: i + 1, production_order_id: i + 1, product_id: 20,
      goods_receipt_id: 5, goods_receipt_item_id: 7, receipt, allocated_quantity: qty, allocated_cost: null }));
    const repo = {
      find: async ({ where }) => rows.filter(r => !where.production_order_id || r.production_order_id === where.production_order_id),
      update: async (id, values) => Object.assign(rows[id - 1], values),
    };
    const manager: any = { getRepository: entity => entity === ProductionOrderReceiptAllocation ? repo : { find: async () => [] } };
    for (const row of rows) {
      const result = await settleProductionCost({ id: row.id, code: 'Demo-' + row.id, product_id: 20,
        actual_received_quantity: row.allocated_quantity, standard_cost_snapshot: { components: [] } as any }, { materials: [], returns: [] }, manager);
      expect(result.status).toBe('FINAL');
      expect(result.total).toBe(row.allocated_cost);
    }
    expect(rows.map(r => r.allocated_cost)).toEqual([303.3333, 606.6667]);
  });

  it('thiếu giá không mặc định bằng 0 và lệch lượng chờ đối soát', async () => {
    const manager: any = { getRepository: () => ({ find: async () => [] }) };
    const result = await settleProductionCost({ id: 1, code: 'Demo', product_id: 20, actual_received_quantity: 2, standard_cost_snapshot: { components: [] } as any },
      { materials: [{ material_id: 9, cost_source: 'MATERIAL_CURRENT', amount: 300 } as any], returns: [] }, manager);
    expect(result).toMatchObject({ status: 'PENDING_RECONCILE', total: null, estimates: ['MATERIAL:9'] });
  });

  it('PFO không bình quân khác phiên bản hoặc thiếu giá', () => {
    const o = { id: 1, pfo_id: 1, product_id: 20, actual_quantity: 10, actual_material_cost: 100,
      status: 'COMPLETED', cost_snapshot: { version: 2 } };
    const v3 = { ...o, id: 2, cost_snapshot: { version: 3, settlement: {
      status: 'FINAL', total: 300, documented_material: 100, charges: [], estimates: [],
    } as const } } as any;
    const partial = { ...v3, id: 3, cost_snapshot: { version: 3, settlement: {
      status: 'PROVISIONAL', total: 50, estimates: ['COMPONENT:7'],
    } } };
    expect(reportOrders([v3, partial])[0].pfo_sku_cost)
      .toMatchObject({ total: null, unit_cost: null, costed_qty: 10, total_qty: 20 });
    expect(reportOrders([o, v3])[0].pfo_sku_cost).toMatchObject({ unit_cost: null, costed_qty: 20, total_qty: 20 });
    expect(reportOrders([{ ...o, cost_snapshot: null }, v3])[0].pfo_sku_cost)
      .toMatchObject({ unit_cost: null, costed_qty: 10, total_qty: 20 });
  });

  it('PFO loại lệnh trùng, tách SKU, bình quân gia quyền và phân biệt bản cũ', () => {
    const o = { id: 1, pfo_id: 1, product_id: 20, actual_quantity: 2, actual_material_cost: 10,
      status: 'COMPLETED', cost_snapshot: { version: 2 } };
    const report = reportOrders([o, o, { ...o, id: 2, actual_quantity: 3, actual_material_cost: 30 },
      { ...o, id: 3, product_id: 21 }]);
    expect(report[0].pfo_sku_cost).toEqual({ quantity: 5, costed_qty: 5, total_qty: 5, total: 40, unit_cost: 8, label: 'chỉ vật liệu' });
    expect(closedCost({ ...o, cost_snapshot: null }).label).toBe('chưa chốt');
  });
});

describe('FIX-V0317 F2: lệnh thiếu định mức đã chốt', () => {
  const baseOrder = { id: 1, code: 'Demo', product_id: 20, actual_received_quantity: 2 };
  const manager = (routings: any[]): any => ({
    getRepository: (entity: any) => ({
      find: async (opts: any) => (entity === 'ProductRouting' ? routings : []),
    }),
  });

  it('thiếu standard_cost_snapshot → tạm tính, không FINAL', async () => {
    const m = manager([]);
    const histories = { id: 1 };
    void histories;
    const result = await settleProductionCost(baseOrder as any, { materials: [], returns: [] }, m);
    expect(result.estimates).toContain('STANDARD_SNAPSHOT');
    expect(result.status).not.toBe('FINAL');
  });

  it('snapshot không có công đoạn nhưng sản phẩm có công đoạn bắt buộc → không FINAL', async () => {
    const snap = { components: [{ type: 'MATERIAL', ref_id: 9 }] };
    const result = await settleProductionCost({ ...baseOrder, standard_cost_snapshot: snap } as any,
      { materials: [], returns: [] }, manager([{ id: 77 }]));
    expect(result.estimates).toContain('ROUTING:77');
    expect(result.status).not.toBe('FINAL');
  });
});
