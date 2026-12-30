import { SalesService } from './sales.service';
import { computeReplacementExcess, withFreeReplacementNote, FREE_REPLACEMENT_NOTE_PREFIX } from './free-replacement';

const order = [{ sku: 'SKU-A', quantity: 10 }];
const d = (qty: number, status = 'DELIVERED', sku = 'SKU-A') => ({ status, items: [{ sku, quantity: qty }] });

describe('SalesService.createDelivery với phiếu trả đã nhận', () => {
  function fixture() {
    const sale = { id: 1, items: [{ ...order[0], booking_status: 'CONFIRMED' }] };
    const received = { sales_order_id: sale.id, status: 'RECEIVED' };
    const returns = {
      count: jest.fn(({ where }) => Promise.resolve(Number(
        where.sales_order_id === received.sales_order_id && where.status.value.includes(received.status),
      ))),
    };
    const save = jest.fn(async delivery => delivery);
    const logAction = jest.fn();
    const manager = {
      getRepository: (entity: string | Function) => {
        if (entity === 'SalesReturn') return returns;
        if (typeof entity !== 'string' && entity.name === 'SalesOrder') return { findOne: async () => sale };
        return { find: async () => [{ id: 2, ...d(10) }], save };
      },
    };
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
      orderRepo: { findOne: async () => sale },
      inventoryService: { getAllStocks: async () => [] },
      deliveryRepo: { manager, findOne: async () => null, create: (data: unknown) => data, save },
      dataSource: { transaction: (run: (em: typeof manager) => unknown) => run(manager) },
      systemService: { logAction },
    });
    const payload = { code: 'PX-DEMO', note: 'Demo', items: d(2).items };
    return { service, payload, save, logAction, manager };
  }

  it('thiếu cờ trả 400 và không lưu', async () => {
    const { service, payload, save, logAction } = fixture();
    await expect(service.createDelivery(1, payload)).rejects.toMatchObject({
      status: 400, response: { code: 'FREE_REPLACEMENT_REQUIRED' },
    });
    expect(save).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
  });

  it('có cờ lưu ghi chú bảo hành và ghi log phần vượt trong giao dịch', async () => {
    const { service, payload, save, logAction, manager } = fixture();
    await service.createDelivery(1, { ...payload, is_free_replacement: true });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      note: `${FREE_REPLACEMENT_NOTE_PREFIX} Demo`, items: payload.items,
    }));
    expect(logAction).toHaveBeenCalledWith(
      'SALES_ORDERS', 'FREE_REPLACEMENT_DELIVERY', expect.any(String), undefined, undefined, '1',
      { new: { delivery: payload.code, excess: payload.items } }, undefined, undefined, manager,
    );
  });
});

describe('phiếu nháp bảo hành miễn phí', () => {
  const received = { count: async () => 1 };
  function fixture(note: string | null, status = 'DRAFT') {
    const slip = { id: 3, code: 'PX-NHAP', status, note, items: d(2).items,
      sales_order: { id: 1, order_code: 'SO-DEMO', status: 'DELIVERED', items: order } };
    const slips = { findOne: async () => slip, find: async () => [{ id: 2, ...d(10) }], save: async (x: unknown) => x };
    const manager = { getRepository: (e: string | Function) =>
      e === 'SalesReturn' ? received : typeof e !== 'string' && e.name === 'SalesOrderItem' ? { find: async () => order } : slips };
    const service: SalesService = Object.assign(Object.create(SalesService.prototype), {
      deliveryRepo: { manager: { transaction: (run: (em: typeof manager) => unknown) => run(manager) } },
      systemService: { logAction: jest.fn() },
    });
    return { service, slip };
  }

  it('nháp đã đánh dấu bảo hành thì duyệt được', async () => {
    const { service, slip } = fixture('[Bảo hành miễn phí] Demo');
    await service.approveDelivery(3);
    expect(slip.status).toBe('PENDING_EXPORT');
  });

  it('nháp chưa đánh dấu thì bị chặn; đánh dấu khi sửa rồi duyệt được', async () => {
    const { service, slip } = fixture(null);
    await expect(service.approveDelivery(3)).rejects.toMatchObject({ response: { code: 'FREE_REPLACEMENT_REQUIRED' } });
    await service.updateDelivery(3, { is_free_replacement: true });
    expect(slip.note).toBe(FREE_REPLACEMENT_NOTE_PREFIX);
    await service.approveDelivery(3);
    expect(slip.status).toBe('PENDING_EXPORT');
  });
});

describe('computeReplacementExcess', () => {
  it('giao du 10, tra het, xuat lai 10 -> vuot 10', () => {
    expect(computeReplacementExcess(order, [d(10)], [{ sku: 'SKU-A', quantity: 10 }])).toEqual([{ sku: 'SKU-A', quantity: 10 }]);
  });
  it('dat 10 giao 10 tra 4 xuat 2 -> vuot 2', () => {
    expect(computeReplacementExcess(order, [d(10)], [{ sku: 'SKU-A', quantity: 2 }])).toEqual([{ sku: 'SKU-A', quantity: 2 }]);
  });
  it('dat 10 giao 6 tra 2 roi giao 4 con lai -> khong vuot', () => {
    expect(computeReplacementExcess(order, [d(6)], [{ sku: 'SKU-A', quantity: 4 }])).toEqual([]);
  });
  it('phieu cho xuat tinh la da giao, phieu nhap va huy thi khong', () => {
    expect(computeReplacementExcess(order, [d(10, 'PENDING_EXPORT')], [{ sku: 'SKU-A', quantity: 1 }])).toHaveLength(1);
    expect(computeReplacementExcess(order, [d(10, 'DRAFT'), d(10, 'CANCELLED')], [{ sku: 'SKU-A', quantity: 10 }])).toEqual([]);
  });
  it('SKU khong co tren don la phan vuot', () => {
    expect(computeReplacementExcess(order, [], [{ sku: 'SKU-X', quantity: 3 }])).toEqual([{ sku: 'SKU-X', quantity: 3 }]);
  });
});

describe('withFreeReplacementNote', () => {
  it('khong lap tien to', () => {
    const once = withFreeReplacementNote('ghi chu');
    expect(once).toBe(`${FREE_REPLACEMENT_NOTE_PREFIX} ghi chu`);
    expect(withFreeReplacementNote(once)).toBe(once);
    expect(withFreeReplacementNote(null)).toBe(FREE_REPLACEMENT_NOTE_PREFIX);
  });
});
