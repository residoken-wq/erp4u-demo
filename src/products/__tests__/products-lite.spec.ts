import { ProductsController } from '../products.controller';
import { ProductsService } from '../products.service';

describe('GET /products?lite=1 (PRODLIST)', () => {
  const LITE_SELECT = [
    'id',
    'sku',
    'name',
    'category_id',
    'product_type',
    'unit',
    'image_url',
    'base_price',
    'is_active',
    'min_stock',
  ];

  function createServiceHarness() {
    const productRepo: any = {
      find: jest.fn().mockResolvedValue([]),
    };
    const componentRepo: any = {
      find: jest.fn().mockResolvedValue([]),
    };
    const service = new ProductsService(
      productRepo,
      null as any,
      componentRepo,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
    );
    return { service, productRepo, componentRepo };
  }

  it('service.findAll({ lite: true, activeOnly: true }) queries only lite columns in a single query without combo relations', async () => {
    const { service, productRepo, componentRepo } = createServiceHarness();
    const liteRow = {
      id: 1,
      sku: 'DEMO-01',
      name: 'Sản phẩm Demo 01',
      category_id: 3,
      product_type: 'COMBO',
      unit: 'Bộ',
      image_url: 'https://example.com/demo.png',
      base_price: 250000,
      is_active: true,
    };
    productRepo.find.mockResolvedValueOnce([liteRow]);

    const res = await service.findAll({ activeOnly: true, lite: true });

    expect(productRepo.find).toHaveBeenCalledTimes(1);
    expect(productRepo.find).toHaveBeenCalledWith({
      where: { is_active: true },
      select: LITE_SELECT,
      order: { id: 'DESC' },
    });
    expect(componentRepo.find).not.toHaveBeenCalled();
    expect(res).toEqual([liteRow]);
    expect(res[0]).not.toHaveProperty('cost_price');
    expect(res[0]).not.toHaveProperty('components');
    expect(res[0]).not.toHaveProperty('combo_components');
    expect(res[0]).not.toHaveProperty('customer_description');
  });

  it('service.findAll({ lite: true, activeOnly: false }) includes inactive products', async () => {
    const { service, productRepo } = createServiceHarness();
    productRepo.find.mockResolvedValueOnce([
      { id: 2, sku: 'DEMO-02', name: 'Ngừng dùng', is_active: false },
    ]);

    const res = await service.findAll({ activeOnly: false, lite: true });

    expect(productRepo.find).toHaveBeenCalledWith({
      select: LITE_SELECT,
      order: { id: 'DESC' },
    });
    expect(res).toHaveLength(1);
    expect(res[0].is_active).toBe(false);
  });

  it('service.findAll() without lite preserves full select, category_link relation, and combo hydration', async () => {
    const { service, productRepo, componentRepo } = createServiceHarness();
    productRepo.find.mockResolvedValueOnce([
      { id: 10, sku: 'DEMO-COMBO', name: 'Combo Demo', product_type: 'COMBO', cost_price: 100000 },
    ]);
    componentRepo.find.mockResolvedValueOnce([
      { parent_product: 10, quantity: 2, child_product: { id: 11, name: 'Con Demo', quantity_in_stock: 6 } },
    ]);

    const res = await service.findAll({ activeOnly: true });

    const callArg = productRepo.find.mock.calls[0][0];
    expect(callArg.where).toEqual({ is_active: true });
    expect(callArg.relations).toEqual(['category_link']);
    expect(callArg.select).toContain('cost_price');
    expect(callArg.select).toContain('customer_description');
    expect(componentRepo.find).toHaveBeenCalledTimes(1);
    expect(res[0]).toHaveProperty('combo_components');
    expect(res[0].quantity_in_stock).toBe(3);
  });

  it('controller.findAll handles lite=1, include_inactive, and full mode cost stripping', async () => {
    const liteItems = [
      {
        id: 1,
        sku: 'DEMO-01',
        name: 'SP Lite',
        category: null,
        product_type: 'STANDARD',
        unit: 'Cái',
        image_url: null,
        base_price: 120000,
        is_active: true,
      },
    ];
    const fullItems = [
      {
        id: 1,
        sku: 'DEMO-01',
        name: 'SP Full',
        cost_price: 50000,
        profit_margin: 30,
        base_price: 120000,
        combo_components: [],
      },
    ];

    const service: any = {
      findAll: jest.fn().mockResolvedValue(liteItems),
    };
    const permCache: any = {
      canViewCostPrice: jest.fn().mockResolvedValue(false),
    };
    const controller = new ProductsController(service, permCache);
    const req = { user: { id: 1 } };

    const resLiteActive = await controller.findAll(req, undefined, '1');
    expect(service.findAll).toHaveBeenCalledWith({ activeOnly: true, lite: true });
    expect(permCache.canViewCostPrice).not.toHaveBeenCalled();
    expect(resLiteActive).toEqual(liteItems);
    expect(resLiteActive[0]).not.toHaveProperty('cost_price');
    expect(resLiteActive[0]).not.toHaveProperty('components');

    await controller.findAll(req, 'true', '1');
    expect(service.findAll).toHaveBeenCalledWith({ activeOnly: false, lite: true });

    service.findAll.mockResolvedValueOnce(fullItems.map((x) => ({ ...x })));
    const resFullStripped = await controller.findAll(req, undefined, undefined);
    expect(service.findAll).toHaveBeenCalledWith({ activeOnly: true });
    expect(permCache.canViewCostPrice).toHaveBeenCalledTimes(1);
    expect(resFullStripped[0]).not.toHaveProperty('cost_price');
    expect(resFullStripped[0]).toHaveProperty('combo_components');
  });
});
