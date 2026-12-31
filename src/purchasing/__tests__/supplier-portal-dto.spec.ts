import { PurchasingService } from '../purchasing.service';
import { FilesService } from '../../files/files.service';
import { POStatus, POType } from '../entities/purchase-order.entity';
import { Not } from 'typeorm';
import {
  toSupplierPortalMaterial,
  toSupplierPortalOutsourcingMaterial,
  toSupplierPortalPo,
  toSupplierPortalProduct,
} from '../supplier-portal.dto';

const SENSITIVE_PRICE_FIELDS = [
  'staff_note',
  'internal_note', 'supplier_score', 'defect_items', 'inspector', 'private_data', 'bank_account',
  'base_price',
  'website_price',
  'website_sale_price',
  'cost_price',
  'cost_per_unit',
  'profit_margin',
  'total_cost',
] as const;

function expectNoSensitivePriceFields(obj: unknown) {
  const serialized = JSON.stringify(obj);
  expect(serialized).not.toContain('Demo staff only');
  for (const field of SENSITIVE_PRICE_FIELDS) {
    expect(serialized).not.toContain(`"${field}"`);
  }
}

describe('Supplier Portal Product/Material DTO whitelist', () => {
  let service: PurchasingService;
  let mockPoRepo: any;
  let mockPoItemRepo: any;
  let mockGrRepo: any;
  let mockPlanRepo: any;
  let mockProductsService: any;
  let mockManager: any;

  const fullProduct = {
    id: 101,
    name: 'Áo Demo 01',
    sku: 'SP-DEMO-01',
    unit: 'Cái',
    image_url: 'https://example.com/sp-01.png',
    attributes: { size: 'L', front_color: 'Trắng', back_color: 'Đen', Logo: 'Thêu ngực' },
    variant_attributes: { size: 'L' },
    category_link: {
      id: 5,
      name: 'Áo thun',
      outsourcing_category_name: 'May mặc',
      profit_margin: 35,
    },
    processing_description: 'May 2 kim viền cổ',
    base_price: 150000,
    website_price: 220000,
    website_sale_price: 199000,
    cost_price: 95000,
    profit_margin: 36,
    quantity_in_stock: 500,
    customer_description: 'Mô tả khách lẻ',
  };

  const fullMaterial = {
    id: 201,
    code: 'MAT-DEMO-01',
    sku: 'MAT-DEMO-01',
    name: 'Vải Cotton Demo',
    unit: 'm',
    image_url: 'https://example.com/mat-01.png',
    cost_per_unit: 45000,
    cost_price: 45000,
    base_price: 55000,
    website_price: 70000,
    website_sale_price: 65000,
    quantity_in_stock: 1200,
  };

  beforeEach(() => {
    mockPoItemRepo = {
      findBy: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (items) => items),
    };
    mockGrRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
    };
    mockPlanRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockManager = {
      connection: { options: { type: 'postgres' } },
      query: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn().mockReturnValue({}),
    };
    mockPoRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      manager: {
        ...mockManager,
        transaction: jest.fn(async (cb: any) => cb(mockManager)),
      },
    };
    mockManager.getRepository.mockReturnValue(mockPoRepo);
    mockPoRepo.update = jest.fn().mockResolvedValue({ affected: 1 });
    mockProductsService = {
      getBomByProductSku: jest.fn().mockResolvedValue([]),
    };

    service = new PurchasingService(
      mockPoRepo,
      mockPoItemRepo,
      mockGrRepo,
      {} as any,
      mockProductsService,
      {} as any,
      {} as any,
      mockPlanRepo,
      {} as any,
      {} as any,
      new FilesService({} as any, {} as any, { get: () => 'demo' } as any),
    );
  });

  it.each(['MATERIAL', 'POOLED'])('persists and clears the delivery day for %s', async type => {
    const order = { id: 1, type, items: [] };
    mockManager.getRepository.mockReturnValue({ findOne: async () => order, save: async (p: any) => p });
    for (const day of ['2028-02-29', null, '2027-01-01', '']) {
      expect(await service.updatePO(1, { expected_delivery_date: day })).toMatchObject({ expected_delivery_date: day || null });
    }
  });

  it.each(['2027-02-29', '01/02/2027', 123])('rejects bad delivery day %s', async day => {
    mockManager.getRepository.mockReturnValue({ findOne: async () => ({ id: 1, items: [] }), save: async (p: any) => p });
    await expect(service.updatePO(1, { expected_delivery_date: day })).rejects.toMatchObject({ status: 400 });
  });

  it('expires supplier and closed order links at 180 days, keeping active orders accessible', async () => {
    const issued = new Date('2026-01-01T00:00:00Z');
    const boundary = issued.getTime() + 180 * 86400000;
    jest.useFakeTimers().setSystemTime(boundary - 1);
    try {
      const order = { id: 10, status: 'DELIVERED', portal_issued_at: issued };
      mockManager.findOne.mockResolvedValue({ id: 1, portal_issued_at: issued });
      mockPoRepo.findOne.mockResolvedValue(order);
      await service.getByUuid('demo');
      await service.getSupplierPortalData('demo');
      jest.setSystemTime(boundary);
      const gone = { status: 410, response: { code: 'PORTAL_LINK_EXPIRED' } };
      await expect(service.getSupplierPortalData('demo')).rejects.toMatchObject(gone);
      await expect(service.getSupplierPortalOutsourcingMaterials('demo', 10)).rejects.toMatchObject(gone);
      for (const status of ['DELIVERED', 'COMPLETED', 'CANCELLED']) {
        order.status = status;
        await expect(service.getByUuid('demo')).rejects.toMatchObject(gone);
        await expect(service.supplierAction('demo', { action: 'CONFIRM' })).rejects.toMatchObject(gone);
      }
      jest.setSystemTime(boundary + 1);
      order.status = 'ORDERED';
      await expect(service.getByUuid('demo')).resolves.toMatchObject({ status: 'ORDERED' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('charges all selected lines atomically and honours one extra attempt', async () => {
    const items = [{ id: 11, quantity: 1 }, { id: 12, quantity: 1 }];
    const order = { id: 10, status: 'ORDERED', items };
    mockPoRepo.findOne.mockResolvedValue(order);
    mockPoRepo.update.mockImplementation(async (_id: number, patch: any) => {
      Object.assign(order, patch);
      return { affected: 1 };
    });
    const qc = { find: async () => [], create: (row: any) => row, save: jest.fn() };
    mockManager.getRepository.mockImplementation((entity: any) => {
      if (entity.name === 'PurchaseOrder') return mockPoRepo;
      if (entity.name === 'PurchaseOrderItem') return mockPoItemRepo;
      if (entity.name === 'GoodsReceipt') return mockGrRepo;
      return qc;
    });
    mockPoItemRepo.findBy.mockResolvedValue(items);
    mockGrRepo.find.mockResolvedValue([]);
    const action = { action: 'SUBMIT_QC' as const, inspected_quantity: 1, passed_quantity: 1, defect_quantity: 0 };
    for (let i = 0; i < 5; i++) await service.supplierAction('demo', { ...action, item_id: 12 });
    await expect(service.supplierAction('demo', action)).rejects.toMatchObject({ status: 400 });
    expect((await service.getByUuid('demo')).qc_remaining).toEqual({ 11: 5, 12: 0 });
    for (const count of [0, 1.5, 6]) await expect(service.addQcExtra(10, 12, count)).rejects.toMatchObject({ status: 400 });
    await expect(service.addQcExtra(10, 13, 1)).rejects.toMatchObject({ status: 400 });
    expect(await service.addQcExtra(10, 12, 1)).toEqual({ item_id: 12, qc_remaining: 1 });
    const dto = await service.supplierAction('demo', action);
    expect(dto.qc_remaining).toEqual({ 11: 4, 12: 0 });
    expect(dto.outsourcing_delivery_info).toEqual({});
    expect(order.status).toBe('ORDERED');
    await expect(service.supplierAction('demo', { ...action, item_id: 12 })).rejects.toMatchObject({ status: 400 });
    expect(qc.save).toHaveBeenCalledTimes(6);
  });

  function pooledOrder() {
    return { type: 'POOLED', items: [], child_pos: [100,120,100,900].map((unit_price, id) => ({
      status: id === 3 ? 'CANCELLED' : 'DRAFT',
      items: [{ id, unit_price, quantity: 1, subtotal: unit_price, material_id: 5, internal: 'hidden' }],
    })) };
  }

  it('serves active source IDs for UUID display and printing without internal fields', async () => {
    mockPoRepo.findOne.mockResolvedValue(pooledOrder());
    const result = await service.getByUuid('demo');
    expect(result.items.map((i: any) => i.id)).toEqual([0,1,2]);
    expect(result.items[0]).toEqual({ id: 0, unit_price: 100, quantity: 1, subtotal: 100 });
    expect(result).not.toHaveProperty('child_pos');
  });

  it('accepts QC by active source ID and excludes cancelled receipts from the parent total', async () => {
    const parent = { ...pooledOrder(), id: 10, status: 'ORDERED' };
    mockPoRepo.findOne.mockResolvedValue(parent);
    const qc = { find: async () => [], create: (row: any) => row, save: jest.fn() };
    mockManager.getRepository.mockImplementation((entity: any) => {
      if (entity.name === 'PurchaseOrder') return mockPoRepo;
      if (entity.name === 'PurchaseOrderItem') return mockPoItemRepo;
      if (entity.name === 'GoodsReceipt') return mockGrRepo;
      return qc;
    });
    mockPoItemRepo.findBy.mockResolvedValue([{ id: 1, quantity: 3 }]);
    mockGrRepo.find.mockResolvedValue([{ items: [{ po_item_id: 1, quantity: 2 }, { po_item_id: 3, quantity: 9 }] }]);
    const action = { action: 'SUBMIT_QC' as const, inspected_quantity: 2, passed_quantity: 2, defect_quantity: 0 };
    await service.supplierAction('demo', { ...action, item_id: 1 });
    await service.supplierAction('demo', action);
    expect(mockPoItemRepo.findBy).toHaveBeenCalledWith({
      purchase_order: { parent_po_id: 10, status: expect.objectContaining({ _type: 'not', _value: 'CANCELLED' }) },
    });
    expect(qc.save.mock.calls.map(([row]) => row.total_quantity)).toEqual([2, 2]);
    await expect(service.supplierAction('demo', { ...action, item_id: 3 })).rejects.toMatchObject({ status: 400 });
  });

  it('splits dashboard prices and sums only live lines', async () => {
    mockManager.findOne.mockResolvedValue({ id: 1 });
    mockPoRepo.find.mockResolvedValue([pooledOrder()]);
    expect((await service.getSupplierPortalData('demo')).pos[0].items).toEqual([
      { id: 0, unit_price: 100, quantity: 2, subtotal: 200 },
      { id: 1, unit_price: 120, quantity: 1, subtotal: 120 },
    ]);
  });

  it('signs only SALES layout images for a PO resolved by UUID', async () => {
    const sales = '/api/files/m.sales/layout.png';
    const publicUrl = 'https://example.com/layout.png';
    const items = [sales, publicUrl, '/api/files/m.hr/layout.png'].map(layout_image_url => ({
      print_design: { layout_image_url, tech_pack: sales },
      product: { image_url: sales },
    }));
    mockPoRepo.findOne.mockResolvedValue({ items });

    const dto = await service.getByUuid('demo-po');
    expect(dto.items[0].print_design.layout_image_url).toMatch(/^\/api\/files\/s\//);
    expect(dto.items[1].print_design.layout_image_url).toBe(publicUrl);
    expect(dto.items[2].print_design.layout_image_url).toBeNull();
    // Whitelist #640: tech_pack và ảnh sản phẩm không lộ ra ở trang chi tiết PO portal.
    expect(dto.items[0].print_design.tech_pack).toBeUndefined();
    expect(dto.items[0].product.image_url).toBeUndefined();
    expect(items[0].print_design.layout_image_url).toBe(sales);
    expect(toSupplierPortalPo({ items }).items[0].print_design.layout_image_url).toBeNull();
  });

  it('pure DTO mappers whitelist only display fields and drop price/internal fields', () => {
    const productDto = toSupplierPortalProduct(fullProduct);
    expect(productDto).toEqual({
      id: 101,
      name: 'Áo Demo 01',
      sku: 'SP-DEMO-01',
      unit: 'Cái',
      image_url: 'https://example.com/sp-01.png',
      attributes: fullProduct.attributes,
      variant_attributes: fullProduct.variant_attributes,
      category_link: {
        id: 5,
        name: 'Áo thun',
        outsourcing_category_name: 'May mặc',
      },
      processing_description: 'May 2 kim viền cổ',
    });
    expectNoSensitivePriceFields(productDto);
    expect(productDto).not.toHaveProperty('quantity_in_stock');
    expect(productDto).not.toHaveProperty('customer_description');

    const materialDto = toSupplierPortalMaterial(fullMaterial);
    expect(materialDto).toEqual({
      id: 201,
      name: 'Vải Cotton Demo',
      sku: 'MAT-DEMO-01',
      unit: 'm',
      image_url: 'https://example.com/mat-01.png',
    });
    expectNoSensitivePriceFields(materialDto);

    // Real Material entity uses `code` instead of `sku`
    const materialFromCode = toSupplierPortalMaterial({
      id: 202,
      code: 'MAT-CODE-02',
      name: 'Chỉ May Demo',
      unit: 'Cuộn',
      cost_price: 12000,
    });
    expect(materialFromCode).toEqual({
      id: 202,
      name: 'Chỉ May Demo',
      sku: 'MAT-CODE-02',
      unit: 'Cuộn',
    });
    expectNoSensitivePriceFields(materialFromCode);

    const poWithChildDto = toSupplierPortalPo({
      id: 1,
      items: [{ id: 10, product: fullProduct, material: fullMaterial }],
      child_pos: [{ id: 2, items: [{ id: 11, product: fullProduct }] }],
    });
    expectNoSensitivePriceFields(poWithChildDto);
    expect(poWithChildDto).not.toHaveProperty('child_pos');
  });

  it('getByUuid strips sensitive price fields while preserving name/sku/unit on items', async () => {
    mockPoRepo.findOne.mockResolvedValue({
      id: 10,
      uuid: 'po-uuid-10',
      po_code: 'PO-DEMO-10',
      type: POType.OUTSOURCING,
      internal_note: 'demo',
      supplier: { id: 1, name: 'NCC Demo 01', po_template: 'demo', bank_account: 'demo' },
      outsourcing_delivery_info: {
        private_data: 'demo',
        progress_updates: [{ completed_qty: 2, items: [{ item_id: 1001, completed_qty: 2, private_data: 'demo' }] }],
      },
      items: [
        {
          id: 1001, unit_price: 5, subtotal: 250, internal_note: 'demo', staff_note: 'Demo staff only',
          print_design: { name: 'Demo', type: 'PRINT', layout_image_url: 'demo', private_data: 'demo' },
          quantity: 50,
          description: 'May thân áo',
          product: { ...fullProduct },
          material: { ...fullMaterial },
        },
      ],
    });

    const result = await service.getByUuid('po-uuid-10');

    expectNoSensitivePriceFields(result);
    expect(result.items[0].product.name).toBe('Áo Demo 01');
    expect(result.items[0].product.sku).toBe('SP-DEMO-01');
    expect(result.items[0].product.unit).toBe('Cái');
    expect(result.items[0].product.processing_description).toBe('May 2 kim viền cổ');
    expect(result.supplier).toEqual({ name: 'NCC Demo 01', po_template: 'demo' });
    expect(result).not.toHaveProperty('uuid');
    expect(result.items[0]).toMatchObject({
      id: 1001, quantity: 50, unit_price: 5, subtotal: 250,
      print_design: { name: 'Demo', type: 'PRINT', layout_image_url: 'demo' },
    });
    expect(result.outsourcing_delivery_info.progress_updates[0].items).toEqual([{ item_id: 1001, completed_qty: 2 }]);
    expect(result.items[0].material.name).toBe('Vải Cotton Demo');
    expect(result.items[0].material.sku).toBe('MAT-DEMO-01');
    expect(result.items[0].material.unit).toBe('m');
  });

  it('getSupplierPortalData strips sensitive price fields on normal and POOLED aggregated items', async () => {
    mockManager.findOne.mockResolvedValueOnce({ id: 7, uuid: 'sup-uuid-7', name: 'NCC Demo 01', code: 'NCC01' });
    mockPoRepo.find.mockResolvedValueOnce([
      {
        id: 21, uuid: 'demo', internal_note: 'demo', note: 'demo',
        po_code: 'PO-MAT-21',
        type: POType.MATERIAL,
        items: [
          {
          id: 2101, internal_note: 'demo', unit_price: 5, subtotal: 50, staff_note: 'Demo staff only',
            product_id: 101,
            material_id: 201,
            quantity: 10,
            product: { ...fullProduct },
            material: { ...fullMaterial },
          },
        ],
        child_pos: [],
      },
      {
        id: 22,
        po_code: 'PO-POOL-22',
        type: POType.POOLED,
        items: [],
        child_pos: [
          {
            id: 221,
            items: [
              {
                id: 2211,
                product_id: 101,
                quantity: 15,
                description: 'Gia công: May',
                product: { ...fullProduct },
              },
            ],
          },
          {
            id: 222,
            items: [
              {
                id: 2221,
                product_id: 101,
                quantity: 25,
                description: 'Gia công: May',
                product: { ...fullProduct },
              },
              {
                id: 2222,
                material_id: 201,
                quantity: 40,
                description: 'Vải gộp',
                material: { ...fullMaterial },
              },
              {
                id: 2223,
                product_id: 102,
                quantity: 7,
                description: 'Gia công: May',
                product: { ...fullProduct, id: 102 },
              },
              {
                id: 2224,
                material_id: 202,
                quantity: 8,
                description: 'Vải gộp',
                material: { ...fullMaterial, id: 202 },
              },
              {
                id: 2225,
                product_id: 101,
                quantity: 9,
                description: 'Gia công: Thêu',
                product: { ...fullProduct },
              },
            ],
          },
        ],
      },
    ]);
    const summary = { id: 1, code: 'QC01', inspection_date: '2026-01-01', status: 'PASSED',
      total_quantity: 10, inspected_quantity: 10, passed_quantity: 10, defect_quantity: 0 };
    mockManager.find.mockResolvedValueOnce([{ ...summary, inspector: 'demo', note: 'demo', defect_items: [], supplier_score: 90 }]);

    const result = await service.getSupplierPortalData('sup-uuid-7');

    expectNoSensitivePriceFields(result);
    const stdItem = result.pos[0].items[0];
    expect(result.supplier).toEqual({ name: 'NCC Demo 01', code: 'NCC01' });
    expect(result.qcLogs).toEqual([summary]);
    expect(result.pos[0]).toMatchObject({ id: 21, uuid: 'demo', po_code: 'PO-MAT-21' });
    expect(result.pos[0]).not.toHaveProperty('note');
    expect(stdItem).toMatchObject({ id: 2101, unit_price: 5, subtotal: 50, quantity: 10 });
    expect(stdItem.product.category_link.outsourcing_category_name).toBeTruthy();
    expect(stdItem.product.attributes).toEqual({ size: 'L' });
    expect(stdItem.product.name).toBe('Áo Demo 01');
    expect(stdItem.product.sku).toBe('SP-DEMO-01');
    expect(stdItem.product.unit).toBe('Cái');
    expect(stdItem.material.name).toBe('Vải Cotton Demo');
    expect(stdItem.material.sku).toBe('MAT-DEMO-01');
    expect(stdItem.material.unit).toBe('m');

    const pooledItems = result.pos[1].items;
    expect(pooledItems).toMatchObject([
      { description: 'Gia công: May', quantity: 40 },
      { description: 'Vải gộp', quantity: 40 },
      { description: 'Gia công: May', quantity: 7 },
      { description: 'Vải gộp', quantity: 8 },
      { description: 'Gia công: Thêu', quantity: 9 },
    ]);
    expect(pooledItems[0].product.name).toBe('Áo Demo 01');
    expect(pooledItems[0].product.sku).toBe('SP-DEMO-01');
    expect(pooledItems[0].product.unit).toBe('Cái');
    expect(pooledItems[1].material.name).toBe('Vải Cotton Demo');
    expect(pooledItems[1].material.sku).toBe('MAT-DEMO-01');
    expect(pooledItems[1].material.unit).toBe('m');
    expect(result.pos[1].child_pos).toBeUndefined();
  });

  it('getSupplierPortalOutsourcingMaterials strips sensitive fields and preserves name/sku/unit without altering internal getOutsourcingMaterials', async () => {
    mockManager.findOne.mockResolvedValueOnce({ id: 7, uuid: 'sup-uuid-7', name: 'NCC Demo 01' });
    // 1st findOne: ownership check in getSupplierPortalOutsourcingMaterials
    // 2nd findOne: PO load inside getOutsourcingMaterials
    mockPoRepo.findOne
      .mockResolvedValueOnce({ id: 30, supplier_id: 7, type: POType.OUTSOURCING })
      .mockResolvedValueOnce({
        id: 30,
        supplier_id: 7,
        type: POType.OUTSOURCING,
        pfo_id: null,
        items: [
          {
            id: 3001,
            product_id: 101,
            quantity: 10,
            actual_quantity: 2,
            product: { ...fullProduct },
          },
        ],
      });

    mockProductsService.getBomByProductSku.mockResolvedValueOnce([
      {
        quantity: 2,
        waste_percent: 0,
        material: { ...fullMaterial },
      },
    ]);

    mockManager.find
      .mockResolvedValueOnce([
        {
          code: 'PXK-DEMO-01',
          issue_date: '2026-12-01',
          status: 'CONFIRMED',
          items: [
            { material_id: 201, quantity: 16 },
            { product_id: 102, quantity: 6 },
          ],
        },
      ]) // GoodsIssue
      .mockResolvedValueOnce([
        {
          quantity: 1,
          child_product: {
            ...fullProduct,
            id: 102,
            sku: 'BTP-DEMO-02',
            name: 'Thân trước BTP',
            unit: 'Cái',
            product_type: 'SEMI_FINISHED',
          },
        },
      ]); // ProductComponent

    const portalResult = await service.getSupplierPortalOutsourcingMaterials('sup-uuid-7', 30);

    expectNoSensitivePriceFields(portalResult);
    expect(portalResult).toMatchObject([
      {
        quantity: 20,
        delivered_quantity: 16,
        used_quantity: 4,
        pxks: [{ code: 'PXK-DEMO-01', date: '2026-12-01', qty: 16 }],
      },
      {
        quantity: 10,
        delivered_quantity: 6,
        used_quantity: 2,
        pxks: [{ code: 'PXK-DEMO-01', date: '2026-12-01', qty: 6 }],
      },
    ]);
    expect(portalResult[0].name).toBe('Vải Cotton Demo');
    expect(portalResult[0].sku).toBe('MAT-DEMO-01');
    expect(portalResult[0].unit).toBe('m');
    expect(portalResult[0].stock).toBeUndefined();
    expect(portalResult[1].name).toBe('Thân trước BTP');
    expect(portalResult[1].sku).toBe('BTP-DEMO-02');
    expect(portalResult[1].unit).toBe('Cái');

    // Internal method keeps its existing shape (including stock)
    mockPoRepo.findOne.mockResolvedValueOnce({
      id: 30,
      supplier_id: 7,
      type: POType.OUTSOURCING,
      pfo_id: null,
      items: [{ id: 3001, product_id: 101, quantity: 10, actual_quantity: 2, product: { ...fullProduct } }],
    });
    mockProductsService.getBomByProductSku.mockResolvedValueOnce([
      { quantity: 2, waste_percent: 0, material: { ...fullMaterial } },
    ]);
    mockManager.find.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const internalResult = await service.getOutsourcingMaterials(30);
    expect(internalResult[0].stock).toBe(1200);

    // Also verify outsourcing material DTO strips nested product/material prices if present
    const sanitizedNested = toSupplierPortalOutsourcingMaterial({
      name: 'NPL Nested',
      code: 'NPL-1',
      unit: 'Kg',
      base_price: 999,
      website_price: 1999,
      website_sale_price: 1599,
      cost_price: 500,
      product: fullProduct,
      material: fullMaterial,
    });
    expectNoSensitivePriceFields(sanitizedNested);
    expect(sanitizedNested.name).toBe('NPL Nested');
    expect(sanitizedNested.sku).toBe('NPL-1');
    expect(sanitizedNested.unit).toBe('Kg');
  });

  it('excludes DRAFT POs from supplier portal list while keeping direct DRAFT PO link behavior', async () => {
    const supplier = { id: 7, uuid: 'sup-uuid-7', name: 'NCC Demo', code: 'NCC-07' };
    const draftPo = {
      id: 41,
      uuid: 'po-draft-uuid',
      po_code: 'PO-DRAFT-01',
      status: POStatus.DRAFT,
      type: POType.MATERIAL,
      created_at: new Date('2026-12-01'),
      total_amount: 100000,
      items: [],
    };
    const sentPo = { ...draftPo, id: 42, uuid: 'po-sent-uuid', po_code: 'PO-SENT-01', status: POStatus.SENT };
    const confirmedPo = { ...draftPo, id: 43, uuid: 'po-conf-uuid', po_code: 'PO-CONF-01', status: POStatus.CONFIRMED };

    mockManager.findOne.mockResolvedValueOnce(supplier);
    mockManager.find.mockResolvedValueOnce([]);
    mockPoRepo.find.mockResolvedValueOnce([draftPo, sentPo, confirmedPo]);

    const dashboard = await service.getSupplierPortalData('sup-uuid-7');

    expect(mockPoRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          supplier_id: 7,
          status: Not(POStatus.DRAFT),
        }),
      }),
    );
    expect(dashboard.pos.map((po: any) => po.po_code)).toEqual(['PO-SENT-01', 'PO-CONF-01']);

    mockPoRepo.findOne.mockResolvedValue(draftPo);
    const direct = await service.getByUuid('po-draft-uuid');
    expect(direct).toMatchObject({ po_code: 'PO-DRAFT-01', status: POStatus.DRAFT });
  });

  it('supplierAction returns getByUuid DTO shape for regular PO without internal fields', async () => {
    const items = [
      {
        id: 301,
        description: 'Công đoạn may',
        quantity: 50,
        unit_price: 10000,
        subtotal: 500000,
        actual_quantity: 0,
        actual_subtotal: 0,
        note: 'Ghi chú dòng',
        internal_note: 'Giá vốn nội bộ',
        product: fullProduct,
      },
    ];
    const po: any = {
      id: 88,
      uuid: 'po-regular-uuid',
      po_code: 'PO-REG-88',
      status: POStatus.SENT,
      type: POType.MATERIAL,
      created_at: new Date('2026-12-10'),
      expected_delivery_date: '2026-12-25',
      total_amount: 500000,
      paid_amount: 100000,
      pfo_id: 19,
      supplier_id: 77,
      parent_po_id: 12,
      note: 'Ghi chú NCC',
      supplier: {
        id: 77,
        name: 'NCC Demo 01',
        legal_name: 'Công ty NCC Demo 01',
        po_template: '<div>{{poCode}}</div>',
        bank_account: '0123456789',
        phone: '0900000001',
      },
      items,
      outsourcing_delivery_info: null,
    };

    mockPoRepo.findOne.mockResolvedValue(po);
    mockPoRepo.update = jest.fn(async (_where: any, patch: any) => {
      Object.assign(po, patch);
      return { affected: 1 };
    });
    mockPoItemRepo.findBy.mockResolvedValue(items);
    (service as any).planningService = { checkAndUpdatePfoStatus: jest.fn().mockResolvedValue(undefined) };
    mockManager.getRepository.mockImplementation((entity: any) => {
      if (entity?.name === 'PurchaseOrder') return mockPoRepo;
      if (entity?.name === 'PurchaseOrderItem') return mockPoItemRepo;
      return {};
    });

    const res: any = await service.supplierAction('po-regular-uuid', {
      action: 'CONFIRM',
      note: 'Xác nhận cung cấp',
    });

    expect(res.po_code).toBe('PO-REG-88');
    expect(res.status).toBe(POStatus.CONFIRMED);
    expect(res.supplier).toEqual({
      name: 'NCC Demo 01',
      legal_name: 'Công ty NCC Demo 01',
      po_template: '<div>{{poCode}}</div>',
    });
    for (const field of ['id', 'uuid', 'paid_amount', 'pfo_id', 'supplier_id', 'parent_po_id']) {
      expect(res).not.toHaveProperty(field);
    }
    expect(res.supplier).not.toHaveProperty('bank_account');
    expect(res.supplier).not.toHaveProperty('phone');
    expectNoSensitivePriceFields(res);
  });
});
