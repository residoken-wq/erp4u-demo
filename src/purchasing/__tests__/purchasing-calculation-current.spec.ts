jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';

describe('Purchasing Calculation Current Behavior (TEST-COV12)', () => {
  let service: PurchasingService;
  let mockPoRepo: any;
  let mockPoItemRepo: any;

  beforeEach(() => {
    mockPoItemRepo = {
      save: jest.fn(async (items) => items),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return mockPoRepo;
        if (entity === PurchaseOrderItem) return mockPoItemRepo;
        return {};
      }),
    };

    mockPoRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (po) => ({ id: po.id ?? 1, ...po })),
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        ...manager,
        transaction: jest.fn(async (cb: any) => cb(manager)),
      },
    };

    service = new PurchasingService(
      mockPoRepo,
      mockPoItemRepo,
      { find: jest.fn().mockResolvedValue([]), update: jest.fn() } as any,
      {} as any,
      { findOneBySku: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      { syncPoPrices: jest.fn(), checkAndUpdatePfoStatus: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() } as any,
      { getValue: jest.fn().mockResolvedValue('false') } as any,
      undefined,
    );
  });

  it('createPO nhận số lượng âm hoặc số lượng 0 và cộng thẳng tích JS Number vào total_amount', async () => {
    // Ví dụ GAP-CHECK11: SL -1 x 100 tạo -100; SL 0 tạo 0
    const negPo = await service.createPO({
      po_code: 'PO-NEG-01',
      supplier_id: 1,
      items: [{ description: 'Vật tư Test 01', quantity: -1, unit_price: 100 }],
    });
    expect(negPo.items[0].subtotal).toBe(-100);
    expect(negPo.total_amount).toBe(-100);

    const zeroPo = await service.createPO({
      po_code: 'PO-ZERO-01',
      supplier_id: 1,
      items: [{ description: 'Vật tư Test 02', quantity: 0, unit_price: 100 }],
    });
    expect(zeroPo.items[0].subtotal).toBe(0);
    expect(zeroPo.total_amount).toBe(0);
  });

  it('createPO cộng tổng header từ tích thô chưa làm tròn trong khi từng dòng lưu DB decimal(15,2) làm tròn độc lập', async () => {
    // Ví dụ GAP-CHECK11: hai dòng 0,01 x 100,49 -> tích thô mỗi dòng 1,0049 (lưu dòng 1,00 -> tổng 2,00), tổng header thô 2,0098 (lưu 2,01)
    const po = await service.createPO({
      po_code: 'PO-ROUND-01',
      supplier_id: 1,
      items: [
        { description: 'Vật tư A', quantity: 0.01, unit_price: 100.49 },
        { description: 'Vật tư B', quantity: 0.01, unit_price: 100.49 },
      ],
    });

    const dbRoundedLineSum = po.items.reduce(
      (sum: number, item: PurchaseOrderItem) => sum + Number(Number(item.subtotal).toFixed(2)),
      0,
    );
    const dbRoundedHeader = Number(Number(po.total_amount).toFixed(2));

    expect(po.items[0].subtotal).toBeCloseTo(1.0049, 6);
    expect(dbRoundedLineSum).toBe(2.0);
    expect(po.total_amount).toBeCloseTo(2.0098, 6);
    expect(dbRoundedHeader).toBe(2.01);
  });

  it('updatePO lưu vat_rate mới nhưng total_amount vẫn cộng từ subtotal chưa thuế của các dòng', async () => {
    // Ví dụ GAP-CHECK11: PO 10 x 100.000, VAT 10% -> vat_rate = 10 nhưng total_amount vẫn 1.000.000
    const existingPo: any = {
      id: 10,
      po_code: 'PO-VAT-01',
      status: POStatus.DRAFT,
      vat_rate: 0,
      total_amount: 1000000,
      items: [
        { id: 101, quantity: 10, unit_price: 100000, subtotal: 1000000 },
      ],
    };
    mockPoRepo.findOne.mockResolvedValueOnce(existingPo);

    const updated = await service.updatePO(10, {
      vat_rate: 10,
      items: [{ id: 101, quantity: 10, unit_price: 100000 }],
    });

    expect(updated.vat_rate).toBe(10);
    expect(updated.total_amount).toBe(1000000);
  });

  it.skip('BUG: createPO/updatePO phải từ chối số lượng âm/0 hoặc thiếu đơn giá và làm tròn nhất quán giữa dòng với header', async () => {
    await expect(
      service.createPO({
        po_code: 'PO-NEG-02',
        supplier_id: 1,
        items: [{ description: 'Vật tư lỗi', quantity: -1, unit_price: 100 }],
      }),
    ).rejects.toThrow();
  });

  it.skip('BUG: updatePO phải tính VAT vào tổng tiền PO hoặc tách rõ subtotal/VAT/total thay vì lưu total_amount chưa thuế', async () => {
    const existingPo: any = {
      id: 11,
      po_code: 'PO-VAT-02',
      status: POStatus.DRAFT,
      vat_rate: 0,
      total_amount: 1000000,
      items: [{ id: 102, quantity: 10, unit_price: 100000, subtotal: 1000000 }],
    };
    mockPoRepo.findOne.mockResolvedValueOnce(existingPo);

    const updated = await service.updatePO(11, {
      vat_rate: 10,
      items: [{ id: 102, quantity: 10, unit_price: 100000 }],
    });
    expect(updated.total_amount).toBe(1100000);
  });
});
