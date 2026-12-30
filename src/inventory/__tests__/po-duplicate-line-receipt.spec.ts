import { BadRequestException } from '@nestjs/common';
import { validatePoReceiptItems } from '../inventory.service';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';

describe('PO trùng mã nguyên liệu/sản phẩm khi nhận kho (DUP-PO)', () => {
  const makePo = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 10,
      po_code: 'PO-DUP-01',
      type: POType.MATERIAL,
      status: POStatus.CONFIRMED,
      ...overrides,
    }) as any;

  const dupMaterialItems = [
    {
      id: 101,
      material_id: 5,
      material: { id: 5, code: 'NPL-01', name: 'Vải A' },
      quantity: 50,
      unit_price: 10000,
    },
    {
      id: 102,
      material_id: 5,
      material: { id: 5, code: 'NPL-01', name: 'Vải A' },
      quantity: 50,
      unit_price: 12000,
    },
  ] as any[];

  it('báo lỗi rõ mã hàng và yêu cầu chọn dòng khi thiếu po_item_id trên PO có nhiều dòng cùng mã NPL', () => {
    expect(() =>
      validatePoReceiptItems(
        makePo(),
        dupMaterialItems,
        [],
        [{ material_id: 5, quantity: 30 }],
      ),
    ).toThrow(new BadRequestException('Đơn mua có nhiều dòng cùng mã NPL-01, vui lòng chọn dòng cần nhận'));
  });

  it('báo lỗi rõ mã hàng khi thiếu po_item_id trên PO có nhiều dòng cùng mã SP', () => {
    const dupProductItems = [
      { id: 201, product_id: 77, product: { id: 77, sku: 'SP-01' }, quantity: 20, unit_price: 50000 },
      { id: 202, product_id: 77, product: { id: 77, sku: 'SP-01' }, quantity: 30, unit_price: 55000 },
    ] as any[];

    expect(() =>
      validatePoReceiptItems(
        makePo({ type: POType.OUTSOURCING }),
        dupProductItems,
        [],
        [{ product_id: 77, quantity: 10 }],
      ),
    ).toThrow(new BadRequestException('Đơn mua có nhiều dòng cùng mã SP-01, vui lòng chọn dòng cần nhận'));
  });

  it('nhận đúng từng dòng theo po_item_id khi PO có 2 dòng cùng mã khác giá', () => {
    const existingReceipts = [
      {
        id: 1,
        po_id: 10,
        status: 'COMPLETED',
        items: [{ po_item_id: 101, material_id: 5, quantity: 50 }],
      },
    ] as any[];

    const result = validatePoReceiptItems(
      makePo(),
      dupMaterialItems,
      existingReceipts,
      [{ po_item_id: 102, material_id: 5, quantity: 50 }],
    );

    expect(result).toEqual([
      {
        po_item_id: 102,
        material_id: 5,
        product_id: undefined,
        quantity: 50,
        packing_data: null,
      },
    ]);
  });

  it('giữ nguyên lỗi không khớp dòng và luồng PO không trùng mã', () => {
    expect(() =>
      validatePoReceiptItems(
        makePo(),
        dupMaterialItems,
        [],
        [{ material_id: 999, quantity: 10 }],
      ),
    ).toThrow(new BadRequestException('Dòng hàng phải khớp với một dòng trên đơn mua'));

    const singleItem = [dupMaterialItems[0]];
    const singleResult = validatePoReceiptItems(
      makePo(),
      singleItem,
      [],
      [{ material_id: 5, quantity: 25 }],
    );
    expect(singleResult[0].po_item_id).toBe(101);
    expect(singleResult[0].quantity).toBe(25);
  });
});
