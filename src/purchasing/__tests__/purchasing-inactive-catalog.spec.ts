import { BadRequestException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';

/** DEL-SOFT: tạo PO mới bị chặn khi NCC / NPL / sản phẩm đã ngừng sử dụng. */
describe('PurchasingService createPO với danh mục ngừng sử dụng (DEL-SOFT)', () => {
  function build(rowsByEntity: Record<string, any[]>) {
    const finds: Record<string, jest.Mock> = {};
    const manager: any = {
      getRepository: jest.fn((name: string) => {
        if (!finds[name]) finds[name] = jest.fn().mockResolvedValue(rowsByEntity[name] ?? []);
        return { find: finds[name] };
      }),
    };
    const poRepo: any = {
      manager,
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => ({ id: 1, ...x })),
    };
    const systemService = { getValue: jest.fn().mockResolvedValue(null) } as any;
    const service = new PurchasingService(
      poRepo, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, systemService, undefined,
    );
    return { service, poRepo, finds };
  }

  const items = [{ material_id: 10, quantity: 1, unit_price: 1000 }, { product_id: 20, quantity: 1, unit_price: 1000 }];

  it('cho tạo khi mọi danh mục đang hoạt động', async () => {
    const { service, poRepo, finds } = build({
      Supplier: [{ id: 1, code: 'NCC-TEST-01', is_active: true }],
      Material: [{ id: 10, code: 'NPL-TEST-01', is_active: true }],
      Product: [{ id: 20, sku: 'SP-TEST-01', is_active: true }],
    });
    await expect(service.createPO({ po_code: 'PO-TEST-01', supplier_id: 1, items })).resolves.toMatchObject({ id: 1 });
    expect(poRepo.save).toHaveBeenCalled();
    expect(finds.Supplier).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Supplier', { id: 1, code: 'NCC-TEST-01', is_active: false }, 'Nhà cung cấp NCC-TEST-01'],
    ['Material', { id: 10, code: 'NPL-TEST-01', is_active: false }, 'Nguyên phụ liệu NPL-TEST-01'],
    ['Product', { id: 20, sku: 'SP-TEST-01', is_active: false }, 'Sản phẩm SP-TEST-01'],
  ])('trả 400 khi %s đã ngừng sử dụng', async (entity, row, subject) => {
    const { service, poRepo } = build({ [entity]: [row] });
    const err: any = await service.createPO({ po_code: 'PO-TEST-02', supplier_id: 1, items }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toContain(`${subject} đã ngừng sử dụng`);
    expect(poRepo.save).not.toHaveBeenCalled();
  });
});
