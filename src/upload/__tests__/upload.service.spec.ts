import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { UploadService, getImportMaxRows, DEFAULT_IMPORT_MAX_ROWS } from '../upload.service';
import { SupplierType } from '../../suppliers/supplier.entity';
import { TenantContext } from '../../common/tenancy/tenant-context';

describe('UploadService unit tests (TEST-COV15)', () => {
  const originalMaxRows = process.env.IMPORT_MAX_ROWS;

  afterEach(() => {
    if (originalMaxRows === undefined) {
      delete process.env.IMPORT_MAX_ROWS;
    } else {
      process.env.IMPORT_MAX_ROWS = originalMaxRows;
    }
  });

  function createHarness() {
    const materialsService: any = {
      findOneByCode: jest.fn().mockResolvedValue(null),
      materialRepo: {
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        save: jest.fn(async (d) => ({ id: 1, ...d })),
      },
    };
    const productsService: any = {
      findOneBySku: jest.fn().mockResolvedValue(null),
    };
    const salesService: any = {
      createOrder: jest.fn(async (d) => ({ id: 100, ...d })),
    };
    const productRepo: any = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn(async (d) => ({ id: 2, ...d })),
    };
    const bomRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (d) => d),
    };
    const componentRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (d) => d),
    };
    const customerRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    const supplierRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn(async (d) => ({ id: 3, ...d })),
    };
    const configRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (d) => d),
    };
    const fileStorage: any = {
      list: jest.fn().mockResolvedValue([]),
      exists: jest.fn().mockResolvedValue(false),
      put: jest.fn(async (key: string) => ({ key, url: `/api/upload/${key}` })),
      get: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue(false),
    };

    const service = new UploadService(
      materialsService,
      productsService,
      salesService,
      productRepo,
      bomRepo,
      componentRepo,
      customerRepo,
      supplierRepo,
      configRepo,
      fileStorage,
    );

    return {
      service,
      materialsService,
      productsService,
      salesService,
      productRepo,
      bomRepo,
      componentRepo,
      customerRepo,
      supplierRepo,
      configRepo,
      fileStorage,
    };
  }

  async function buildWorkbookBuffer(headers: string[], rows: any[][]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(headers);
    for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  function createMockRes() {
    const headers: Record<string, any> = {};
    const res: any = {
      headers,
      statusCode: 200,
      body: null as any,
      set: jest.fn((k: string, v: any) => {
        headers[k] = v;
      }),
      status: jest.fn((code: number) => {
        res.statusCode = code;
        return res;
      }),
      send: jest.fn((b: any) => {
        res.body = b;
        return res;
      }),
      end: jest.fn(),
      on: jest.fn(),
      once: jest.fn(),
      emit: jest.fn(),
      write: jest.fn(),
    };
    return res;
  }

  it('getImportMaxRows reads positive env override and falls back on invalid values', () => {
    delete process.env.IMPORT_MAX_ROWS;
    expect(getImportMaxRows()).toBe(DEFAULT_IMPORT_MAX_ROWS);

    process.env.IMPORT_MAX_ROWS = '250';
    expect(getImportMaxRows()).toBe(250);

    process.env.IMPORT_MAX_ROWS = '-5';
    expect(getImportMaxRows()).toBe(DEFAULT_IMPORT_MAX_ROWS);

    process.env.IMPORT_MAX_ROWS = 'abc';
    expect(getImportMaxRows()).toBe(DEFAULT_IMPORT_MAX_ROWS);
  });

  it('listFiles filters image extensions, hides erp_ files for cms, and sorts descending', async () => {
    const { service, fileStorage } = createHarness();
    fileStorage.list.mockResolvedValueOnce([
      { name: 'doc.pdf', url: '/doc.pdf', size: 10, modified: '2026-01-01T00:00:00Z' },
      { name: 'erp_internal.png', url: '/erp_internal.png', size: 20, modified: '2026-01-03T00:00:00Z' },
      { name: 'banner.jpg', url: '/banner.jpg', size: 30, modified: '2026-01-02T00:00:00Z' },
      { name: 'hero.webp', url: '/hero.webp', size: 40, modified: '2026-01-04T00:00:00Z' },
    ]);

    const cmsList = await service.listFiles('cms');
    expect(cmsList.map((i) => i.name)).toEqual(['hero.webp', 'banner.jpg']);

    fileStorage.list.mockResolvedValueOnce(undefined);
    expect(await service.listFiles()).toEqual([]);
  });

  it('uploadFile and uploadImage sanitize filenames, handle collisions, and skip watermark for non-images', async () => {
    const { service, fileStorage } = createHarness();
    fileStorage.exists.mockResolvedValueOnce(true);

    const docRes = await service.uploadFile(
      {
        originalname: 'Bao Gia: Demo?.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('pdf-bytes'),
      } as Express.Multer.File,
      'erp',
    );
    expect(docRes.key).toMatch(/^erp_Bao_Gia_Demo_\d+\.pdf$/);
    expect(fileStorage.put).toHaveBeenCalledTimes(1);

    fileStorage.put.mockClear();
    fileStorage.exists.mockResolvedValueOnce(false);
    const imgRes = await service.uploadImage(
      {
        originalname: 'anh mau.png',
        mimetype: 'image/png',
        buffer: Buffer.from('small-png'),
      } as Express.Multer.File,
      'cms',
    );
    expect(imgRes.key).toBe('anh_mau.png');
    expect(fileStorage.put).toHaveBeenCalledWith('_originals/anh_mau.png', expect.any(Buffer), expect.any(Object));
    expect(fileStorage.put).toHaveBeenCalledWith('anh_mau.png', expect.any(Buffer), expect.any(Object));
    expect(fileStorage.put).toHaveBeenCalledWith('_b2b/anh_mau.png', expect.any(Buffer), expect.any(Object));
  });

  it('serveFile, serveOriginalFile, serveB2BFile and deleteFile handle stored, fallback, and 404 branches', async () => {
    const { service, fileStorage } = createHarness();

    const makeStream = () => {
      const s: any = new Readable({ read() {} });
      s.pipe = jest.fn((dest) => dest);
      return s;
    };

    fileStorage.get.mockResolvedValueOnce({
      contentType: 'application/pdf',
      size: 123,
      stream: makeStream(),
    });
    const resDoc = createMockRes();
    await service.serveFile('../secret/test.pdf', resDoc);
    expect(resDoc.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(resDoc.headers['Content-Disposition']).toBe('attachment; filename="test.pdf"');

    fileStorage.get.mockResolvedValueOnce({
      contentType: 'image/png',
      size: 50,
      stream: makeStream(),
    });
    const resOrig = createMockRes();
    await service.serveOriginalFile('photo.png', resOrig);
    expect(fileStorage.get).toHaveBeenCalledWith('_originals/photo.png');

    fileStorage.get.mockResolvedValueOnce(null).mockResolvedValueOnce({
      contentType: 'image/png',
      stream: makeStream(),
    });
    const resB2bFallback = createMockRes();
    await service.serveB2BFile('photo.png', resB2bFallback);
    expect(resB2bFallback.headers['Content-Disposition']).toBe('inline');

    await TenantContext.run({ tenantId: 'tenant-demo-01', schema: 'tenant_demo_01' }, async () => {
      fileStorage.get.mockResolvedValueOnce(null);
      const res404 = createMockRes();
      await service.serveFile('missing.png', res404);
      expect(res404.statusCode).toBe(404);

      fileStorage.delete.mockResolvedValueOnce(false);
      expect(await service.deleteFile('missing.png')).toEqual({
        success: true,
        message: 'File not found, already deleted',
      });
    });

    fileStorage.delete.mockResolvedValueOnce(true);
    expect(await service.deleteFile('ok.png')).toEqual({ success: true, message: 'File deleted' });
  });

  it('watermark config methods read defaults, handle corrupt JSON, save and set image', async () => {
    const { service, configRepo, fileStorage } = createHarness();

    expect(await service.getWatermarkConfig()).toEqual({
      enabled: false,
      position: 'southeast',
      opacity: 0.4,
      sizeRatio: 0.25,
      imageFile: '',
    });

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    configRepo.findOne.mockResolvedValueOnce({ key: 'watermark_config', value: '{bad-json' });
    const fallback = await service.getWatermarkConfig();
    expect(fallback.enabled).toBe(false);
    warnSpy.mockRestore();

    configRepo.findOne.mockResolvedValueOnce({ key: 'watermark_config', value: '{"enabled":true}' });
    await service.saveWatermarkConfig({ enabled: false });
    expect(configRepo.save).toHaveBeenCalledWith(expect.objectContaining({ value: '{"enabled":false}' }));

    configRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const wmRes = await service.setWatermarkImage(
      { originalname: 'logo.png', mimetype: 'image/png', buffer: Buffer.from('wm') } as Express.Multer.File,
      'watermark_b2b_config',
    );
    expect(wmRes.key).toBe('_watermark_b2b.png');
    expect(fileStorage.put).toHaveBeenCalledWith('_watermark_b2b.png', expect.any(Buffer), expect.any(Object));
  });

  describe('Excel parsing & validation guards', () => {
    it('rejects non-xlsx buffers and corrupted zip buffers', async () => {
      const { service } = createHarness();
      await expect(service.importMaterials(Buffer.from('not-xlsx'))).rejects.toThrow(BadRequestException);

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const fakeZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01]);
      await expect(service.importProducts(fakeZip)).rejects.toThrow(BadRequestException);
      errSpy.mockRestore();
    });

    it('rejects workbooks exceeding IMPORT_MAX_ROWS and handles empty workbook', async () => {
      const { service } = createHarness();
      process.env.IMPORT_MAX_ROWS = '1';
      const overBuf = await buildWorkbookBuffer(['Code', 'Name'], [
        ['M1', 'Mat 1'],
        ['M2', 'Mat 2'],
      ]);
      await expect(service.importMaterials(overBuf)).rejects.toThrow(BadRequestException);

      const emptyWb = new ExcelJS.Workbook();
      const emptyBuf = Buffer.from(await emptyWb.xlsx.writeBuffer());
      expect(await service.importMaterials(emptyBuf)).toMatchObject({ count: 0, errors: [] });
    });
  });

  it('importMaterials and importProducts handle insert/update, Vietnamese numbers, canWriteCost=false, and row errors', async () => {
    const { service, materialsService, productsService, productRepo } = createHarness();

    materialsService.findOneByCode
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 9, code: 'NL-02' });
    materialsService.materialRepo.save.mockRejectedValueOnce(new Error('DB write failed'));

    const matBuf = await buildWorkbookBuffer(
      ['Code', 'Name', 'CostPerUnit', 'Qty'],
      [
        ['', 'Skip empty code', 100, 1],
        ['NL-01', 'Vai Demo 01', '1.200.000,5', '50'],
        ['NL-02', 'Vai Demo 02', '50,5', '10'],
      ],
    );
    const matRes = await service.importMaterials(matBuf, false);
    expect(matRes.count).toBe(1);
    expect(matRes.errors).toHaveLength(1);
    expect(materialsService.materialRepo.update).toHaveBeenCalledWith(
      9,
      expect.not.objectContaining({ cost_per_unit: expect.anything() }),
    );

    productsService.findOneBySku
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 5, sku: 'SP-02' });
    const prodBuf = await buildWorkbookBuffer(
      ['SKU', 'Name', 'BasePrice', 'CostPrice', 'ProfitMargin', 'Tags'],
      [
        ['SP-01', 'San pham Demo 01', '1,500,000', 800000, 25, 'moi, hot'],
        ['SP-02', 'San pham Demo 02', 200000, 100000, 0, 'sale'],
      ],
    );
    const prodRes = await service.importProducts(prodBuf, true);
    expect(prodRes.count).toBe(2);
    expect(productRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ sku: 'SP-01', tags: ['moi', 'hot'], cost_price: 800000, profit_margin: 25 }),
    );
    expect(productRepo.update).toHaveBeenCalledWith(5, expect.objectContaining({ sku: 'SP-02', profit_margin: null }));
  });

  it('importBoms and importCombos validate missing SKUs/records and upsert valid rows', async () => {
    const { service, productsService, materialsService, bomRepo, componentRepo } = createHarness();

    productsService.findOneBySku
      .mockResolvedValueOnce(null) // SP-MISS
      .mockResolvedValueOnce({ id: 1, sku: 'SP-01' }) // SP-01 (missing material)
      .mockResolvedValueOnce({ id: 1, sku: 'SP-01' }) // SP-01 (new BOM)
      .mockResolvedValueOnce({ id: 1, sku: 'SP-01' }); // SP-01 (existing BOM)
    materialsService.findOneByCode
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 10, code: 'NL-01' })
      .mockResolvedValueOnce({ id: 11, code: 'NL-02' });
    bomRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 77, product_id: 1, material_id: 11 });

    const bomBuf = await buildWorkbookBuffer(
      ['ProductSKU', 'MaterialCode', 'Quantity', 'Waste', 'Note'],
      [
        ['', 'NL-01', 1, 0, ''],
        ['SP-MISS', 'NL-01', 1, 0, ''],
        ['SP-01', 'NL-MISS', 1, 0, ''],
        ['SP-01', 'NL-01', 2, 5, 'New'],
        ['SP-01', 'NL-02', 3, 2, 'Update'],
      ],
    );
    const bomRes = await service.importBoms(bomBuf);
    expect(bomRes.count).toBe(2);
    expect(bomRes.errors).toHaveLength(3);

    productsService.findOneBySku
      .mockResolvedValueOnce(null) // P-MISS
      .mockResolvedValueOnce({ id: 1, sku: 'CMB-1' }) // C-MISS parent
      .mockResolvedValueOnce(null) // C-MISS child
      .mockResolvedValueOnce({ id: 1, sku: 'CMB-1' }) // valid parent
      .mockResolvedValueOnce({ id: 2, sku: 'SP-1' }) // valid child
      .mockResolvedValueOnce({ id: 1, sku: 'CMB-1' }) // update parent
      .mockResolvedValueOnce({ id: 3, sku: 'SP-2' }); // update child
    componentRepo.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 88, quantity: 1 });

    const comboBuf = await buildWorkbookBuffer(
      ['ParentSKU', 'ChildSKU', 'Quantity', 'SortOrder'],
      [
        ['', 'SP-1', 1, 1],
        ['P-MISS', 'SP-1', 1, 1],
        ['CMB-1', 'C-MISS', 1, 1],
        ['CMB-1', 'SP-1', 2, 1],
        ['CMB-1', 'SP-2', 4, 2],
      ],
    );
    const comboRes = await service.importCombos(comboBuf);
    expect(comboRes.count).toBe(2);
    expect(comboRes.errors).toHaveLength(3);
  });

  it('importSuppliers maps supplier types and upserts rows', async () => {
    const { service, supplierRepo } = createHarness();
    supplierRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 4, code: 'NCC-2' });

    const supBuf = await buildWorkbookBuffer(
      ['Code', 'Name', 'Type', 'Phone', 'Debt'],
      [
        ['', 'Skip', 'MATERIAL', '', 0],
        ['NCC-1', 'Xuong Gia Cong Demo', 'GIA CONG', '0900000001', 1000],
        ['NCC-2', 'Van Chuyen Demo', 'LOGISTICS', '0900000002', 0],
      ],
    );
    const res = await service.importSuppliers(supBuf);
    expect(res.count).toBe(2);
    expect(supplierRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'NCC-1', type: SupplierType.PROCESSING, debt: 1000 }),
    );
    expect(supplierRepo.update).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ code: 'NCC-2', type: SupplierType.LOGISTICS }),
    );
  });

  it('importSalesOrders validates qty/sku, groups items, checks customer existence, and creates orders', async () => {
    const { service, customerRepo, salesService } = createHarness();
    customerRepo.findOne
      .mockResolvedValueOnce(null) // KH-MISS
      .mockResolvedValueOnce({ id: 10, code: 'KH-01', name: 'Khách hàng Test 01', phone: '0900000001', address: '123 Duong Demo' });

    const orderBuf = await buildWorkbookBuffer(
      ['CustomerCode', 'OrderDate', 'DeliveryDate', 'ProductSKU', 'Quantity', 'UnitPrice', 'OrderNote'],
      [
        ['', '2026-08-25', '', 'SP-1', 1, 1000, ''],
        ['KH-01', '2026-08-25', '', 'SP-BAD', 0, 1000, ''], // qty <= 0
        ['KH-MISS', '25/08/2026', '01/09/2026', 'SP-1', 2, 50000, 'Ghi chu'],
        ['KH-01', '2026-08-25', '2026-09-01', 'SP-1', 2, 50000, 'Don 1'],
        ['KH-01', '2026-08-25', '2026-09-01', 'SP-2', 3, 20000, 'Don 1'],
      ],
    );

    const res = await service.importSalesOrders(orderBuf);
    expect(res.count).toBe(1);
    expect(res.errors).toHaveLength(2);
    expect(salesService.createOrder).toHaveBeenCalledTimes(1);
    expect(salesService.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: 10,
        receiver_name: 'Khách hàng Test 01',
        receiver_phone: '0900000001',
        items: expect.arrayContaining([
          expect.objectContaining({ sku: 'SP-1', quantity: 2 }),
          expect.objectContaining({ sku: 'SP-2', quantity: 3 }),
        ]),
      }),
    );
  });

  it('getTemplate builds buffers for all valid template types and throws on unknown type', async () => {
    const { service } = createHarness();
    for (const type of ['materials', 'products', 'boms', 'combos', 'customers', 'suppliers', 'sales']) {
      const buf = await service.getTemplate(type, { canViewCost: false, canViewPurchaseCost: false });
      expect(Buffer.isBuffer(buf)).toBe(true);
      expect(buf.length).toBeGreaterThan(100);
    }

    await expect(service.getTemplate('invalid_type')).rejects.toThrow(BadRequestException);
  });
});
