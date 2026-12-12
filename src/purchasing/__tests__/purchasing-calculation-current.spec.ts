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

  it('createPO cộng tổng header làm tròn theo đồng trong khi từng dòng lưu tích thô', async () => {
    // Hai dòng 0,01 x 100,49 -> tích thô mỗi dòng 1,0049, tổng header làm tròn theo đồng = 2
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

    expect(po.items[0].subtotal).toBeCloseTo(1.0049, 6);
    expect(dbRoundedLineSum).toBe(2.0);
    expect(po.total_amount).toBe(2);
  });

  it('updatePO tính VAT vào total_amount theo mặc định POST_VAT và không cộng VAT khi PRE_VAT', async () => {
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

    const updatedPostVat = await service.updatePO(10, {
      vat_rate: 10,
      items: [{ id: 101, quantity: 10, unit_price: 100000 }],
    });

    expect(updatedPostVat.vat_rate).toBe(10);
    expect(updatedPostVat.total_amount).toBe(1100000);

    // Với thuế suất cũ bằng 0, tổng tiền không phân biệt được hai cơ sở.
    expect(updatedPostVat.vat_basis).toBe('POST_VAT');

    (service as any).systemService = {
      getValue: jest.fn().mockResolvedValue('POST_VAT'),
    };
    mockPoRepo.findOne.mockResolvedValueOnce({
      ...existingPo,
      vat_basis: null,
      vat_rate: 10,
      total_amount: 1000000,
      items: [{ id: 101, quantity: 10, unit_price: 100000, subtotal: 1000000 }],
    });

    const updatedPreVat = await service.updatePO(10, {
      vat_rate: 10,
      items: [{ id: 101, quantity: 10, unit_price: 100000 }],
    });
    expect(updatedPreVat.total_amount).toBe(1000000);
    expect(updatedPreVat.vat_basis).toBe('PRE_VAT');

    // PO đã chốt POST_VAT không bị tính lại theo cài đặt mới
    (service as any).systemService.getValue.mockResolvedValue('PRE_VAT');
    mockPoRepo.findOne.mockResolvedValueOnce({ ...existingPo, vat_basis: 'POST_VAT', items: [{ id: 101, quantity: 10, unit_price: 100000, subtotal: 1000000 }] });
    const updatedLocked = await service.updatePO(10, {
      vat_rate: 10,
      items: [{ id: 101, quantity: 10, unit_price: 100000 }],
    });
    expect(updatedLocked.total_amount).toBe(1100000);
  });

  it.skip('BUG: createPO/updatePO phải từ chối số lượng âm/0 hoặc thiếu đơn giá', async () => {
    await expect(
      service.createPO({
        po_code: 'PO-NEG-02',
        supplier_id: 1,
        items: [{ description: 'Vật tư lỗi', quantity: -1, unit_price: 100 }],
      }),
    ).rejects.toThrow();
  });
});
