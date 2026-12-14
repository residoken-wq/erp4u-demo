import { ProductsController } from '../products.controller';

/** DEL-SOFT: PUT /products/:id không ghi is_active trực tiếp; đổi trạng thái đi qua setActive (có nhật ký). */
describe('ProductsController.update với is_active (DEL-SOFT)', () => {
  function build(current: { id: number; is_active: boolean }) {
    const service: any = {
      update: jest.fn(async (_id: number, _body: any) => ({ ...current, name: 'Sản phẩm Test 01' })),
      setActive: jest.fn(async () => ({})),
    };
    const perm: any = { canViewCostPrice: jest.fn().mockResolvedValue(true) };
    return { service, controller: new ProductsController(service, perm) };
  }
  const req = { user: { id: 3, username: 'user.test03' } };

  it('bỏ is_active khỏi payload và gọi setActive khi trạng thái đổi', async () => {
    const { service, controller } = build({ id: 7, is_active: true });
    const res = await controller.update(7, { name: 'Sản phẩm Test 01', is_active: false }, req);
    expect(service.update).toHaveBeenCalledWith(7, { name: 'Sản phẩm Test 01' });
    expect(service.setActive).toHaveBeenCalledWith(7, false, expect.objectContaining({ id: 3 }), null);
    expect(res).toMatchObject({ is_active: false });
  });

  it('không gọi setActive khi trạng thái giữ nguyên hoặc không gửi', async () => {
    const { service, controller } = build({ id: 7, is_active: true });
    await controller.update(7, { name: 'A', is_active: true }, req);
    await controller.update(7, { name: 'B' }, req);
    expect(service.setActive).not.toHaveBeenCalled();
  });
});
