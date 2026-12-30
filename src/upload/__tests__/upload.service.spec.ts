import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { UploadService, getImportMaxRows, DEFAULT_IMPORT_MAX_ROWS } from '../upload.service';
import { SupplierType } from '../../suppliers/supplier.entity';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { WarehouseType } from '../../inventory/entities/warehouse.entity';

describe('UploadService unit tests (TEST-COV15)', () => {
  const originalMaxRows = process.env.IMPORT_MAX_ROWS;

  afterEach(() => {
    if (originalMaxRows === undefined) {
      delete process.env.IMPORT_MAX_ROWS;
    } else {
      process.env.IMPORT_MAX_ROWS = originalMaxRows;
    }
  });

  function createHarness(openingBalances?: any, enabled = false) {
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
      new SalesOwnerScopeService(
        { getValue: async () => String(enabled) } as any,
        { hasAny: async (groupId: number) => groupId === 3 } as any,
      ),
      undefined,
      undefined,
      openingBalances,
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

  it('imports 1904 Excel dates and preserves original row numbers and incomplete rows', async () => {
    const openingBalances = { importRows: jest.fn() };
    const { service } = createHarness(openingBalances);
    const workbook = new ExcelJS.Workbook();
    workbook.properties.date1904 = true;
    const sheet = workbook.addWorksheet('Opening');
    sheet.addRow(['CustomerCode', 'Amount', 'AsOfDate', 'Document', 'ConfirmNoOverlap']);
    const date = new Date('2026-12-01T00:00:00Z');
    const serial = date.getTime() / 86_400_000 + 24107;
    sheet.getRow(3).values = ['KH-TEST-01', '1.234,56', serial];
    sheet.getRow(4).values = [null, null, '30/02/2026', 'BB-TEST'];
    sheet.getRow(5).values = ['KH-TEST-02', '1,005', date];
    sheet.getRow(6).values = ['KH-TEST-03', 1.005, '2026-02-30'];
    sheet.getRow(7).values = ['KH-TEST-04', '1.234', '1/12/2026'];
    sheet.getCell('F9').value = 'BB-TEST-02';
    sheet.getRow(10).values = ['KH-TEST-05', '-2.000.000', null, 'BB-TEST-03', 'YES'];

    await service.importCustomerOpeningBalances(Buffer.from(await workbook.xlsx.writeBuffer()), { groupId: 1 });
    expect(openingBalances.importRows).toHaveBeenCalledWith([
      expect.objectContaining({ row: 3, customer_code: 'KH-TEST-01', amount: 1234.56, as_of_date: '2026-12-01' }),
      expect.objectContaining({ row: 4, customer_code: '', amount: NaN, as_of_date: '30/02/2026', document: 'BB-TEST' }),
      expect.objectContaining({ row: 5, amount: 1005, as_of_date: '2026-12-01' }),
      expect.objectContaining({ row: 6, amount: 1.005, as_of_date: '2026-02-30' }),
      expect.objectContaining({ row: 7, amount: 1234, as_of_date: '2026-12-01' }),
      expect.objectContaining({ row: 9, customer_code: '', amount: NaN, as_of_date: null }),
      expect.objectContaining({ row: 10, amount: -2000000, as_of_date: null, confirm_no_overlap: 'YES' }),
    ], expect.objectContaining({ groupId: 1 }));
  });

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

  it('listFiles keeps the full list without limit and supports limit/offset/q', async () => {
    const { service, fileStorage } = createHarness();
    const many = Array.from({ length: 130 }, (_, i) => ({
      name: `img${i}.png`, url: `/img${i}.png`, size: 1, modified: new Date(2026, 0, 1, 0, i).toISOString(),
    }));
    fileStorage.list.mockResolvedValue(many);
    expect(await service.listFiles()).toHaveLength(130);
    const first = await service.listFiles(undefined, 100);
    expect(first).toHaveLength(100);
    expect(first[0].name).toBe('img129.png');
    const rest = await service.listFiles(undefined, 100, 100);
    expect(rest.map((i) => i.name)).toEqual(many.slice(0, 30).reverse().map((i) => i.name));
    expect(await service.listFiles(undefined, 5, 2)).toHaveLength(5);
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

  it('serveFile, serveB2BFile and deleteFile handle stored, fallback, and 404 branches', async () => {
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
    await service.serveFile('test.pdf', resDoc);
    expect(resDoc.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(resDoc.headers['Content-Disposition']).toBe('attachment; filename="test.pdf"');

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
        ['', 'Demo thiếu mã', 100, 1],
        ['NL-01', 'Vai Demo 01', '1.200.000,5', '50'],
        ['NL-02', 'Vai Demo 02', '50,5', '10'],
      ],
    );
    const matRes = await service.importMaterials(matBuf, false);
    expect(matRes.count).toBe(1);
    expect(matRes.errors.map(e => e.row)).toEqual([2, 3]);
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
    expect(productRepo.update).toHaveBeenCalledWith(5, expect.objectContaining({ sku: 'SP-02', profit_margin: 0 }));
  });

  describe('FIX-INV4: catalog import does not overwrite existing stock', () => {
    function createInventoryHarness() {
      const txManager: any = {};
      const materialsStore: any[] = [];
      const productsStore: any[] = [];
      const stockHistoryCalls: any[] = [];

      const txMaterialRepo = {
        save: jest.fn(async (d) => {
          const saved = { id: 100 + materialsStore.length + 1, ...d };
          materialsStore.push(saved);
          return saved;
        }),
      };
      const txProductRepo = {
        save: jest.fn(async (d) => {
          const saved = { id: 200 + productsStore.length + 1, ...d };
          productsStore.push(saved);
          return saved;
        }),
      };

      txManager.getRepository = jest.fn((entity) => {
        if (entity === Material) return txMaterialRepo;
        if (entity === Product) return txProductRepo;
        return {};
      });

      const runTx = jest.fn(async (cb: (m: any) => Promise<any>) => cb(txManager));

      const materialsService: any = {
        findOneByCode: jest.fn().mockResolvedValue(null),
        materialRepo: {
          update: jest.fn().mockResolvedValue({ affected: 1 }),
          save: txMaterialRepo.save,
          manager: { transaction: runTx },
        },
      };
      const productsService: any = {
        findOneBySku: jest.fn().mockResolvedValue(null),
      };
      const productRepo: any = {
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        save: txProductRepo.save,
        manager: { transaction: runTx },
      };

      const warehousesMap: Record<string, any> = {
        KHO_NPL: {
          code: 'KHO_NPL',
          name: 'Kho NPL',
          type: WarehouseType.RAW_MATERIAL,
          allowed_types: ['MATERIAL'],
          is_active: true,
        },
        KHO_TP: {
          code: 'KHO_TP',
          name: 'Kho TP',
          type: WarehouseType.FINISHED_GOODS,
          allowed_types: ['PRODUCT'],
          is_active: true,
        },
        KHO_BTP: {
          code: 'KHO_BTP',
          name: 'Kho BTP',
          type: WarehouseType.SEMI_FINISHED,
          allowed_types: ['PRODUCT'],
          is_active: true,
        },
      };

      const warehousesService: any = {
        findByCode: jest.fn(async (code: string) => warehousesMap[code] ?? null),
        list: jest.fn(async () => Object.values(warehousesMap).filter((w) => w.is_active)),
      };

      const inventoryService: any = {
        adjustStock: jest.fn(
          async (
            type: string,
            itemType: string,
            itemId: number,
            quantity: number,
            refCode: string,
            note: string,
            warehouse: string,
            updatedBy: string,
            manager: any,
          ) => {
            const history = {
              id: stockHistoryCalls.length + 1,
              type,
              item_type: itemType,
              item_id: itemId,
              quantity,
              balance_after: quantity,
              warehouse,
              reference_code: refCode,
              note,
              updated_by: updatedBy,
            };
            stockHistoryCalls.push({ history, manager });
            return history;
          },
        ),
      };

      const service = new UploadService(
        materialsService,
        productsService,
        {} as any,
        productRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any, // ownerScope
        inventoryService,
        warehousesService,
      );

      return {
        service,
        materialsService,
        productsService,
        productRepo,
        txManager,
        txMaterialRepo,
        txProductRepo,
        runTx,
        warehousesMap,
        warehousesService,
        inventoryService,
        stockHistoryCalls,
      };
    }

    it('keeps existing material stock unchanged when Qty differs (emits warning) and when Qty column is missing', async () => {
      const { service, materialsService, inventoryService } = createInventoryHarness();

      materialsService.findOneByCode
        .mockResolvedValueOnce({ id: 11, code: 'NL-OLD-1', quantity_in_stock: 25 })
        .mockResolvedValueOnce({ id: 12, code: 'NL-OLD-2', quantity_in_stock: 40 })
        .mockResolvedValueOnce({ id: 13, code: 'NL-OLD-3', quantity_in_stock: 15 });

      const matBufDiff = await buildWorkbookBuffer(
        ['Code', 'Name', 'Qty'],
        [
          ['NL-OLD-1', 'Vai Ton Cu', 99],
          ['NL-OLD-2', 'Vai Giong Ton', 40],
        ],
      );
      const resDiff = await service.importMaterials(matBufDiff, true);

      expect(resDiff.count).toBe(2);
      expect(resDiff.errors).toEqual([]);
      expect(resDiff.warnings).toEqual([
        {
          row: 2,
          code: 'NL-OLD-1',
          warning: 'Bỏ qua tồn kho của mã NL-OLD-1 — dùng phiếu kiểm kê/điều chỉnh để đổi tồn',
        },
      ]);
      expect(materialsService.materialRepo.update).toHaveBeenNthCalledWith(
        1,
        11,
        expect.not.objectContaining({ quantity_in_stock: expect.anything() }),
      );
      expect(materialsService.materialRepo.update).toHaveBeenNthCalledWith(
        2,
        12,
        expect.not.objectContaining({ quantity_in_stock: expect.anything() }),
      );
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();

      const matBufNoCol = await buildWorkbookBuffer(['Code', 'Name'], [['NL-OLD-3', 'Vai Thieu Cot Ton']]);
      const resNoCol = await service.importMaterials(matBufNoCol, true);

      expect(resNoCol.count).toBe(1);
      expect(resNoCol.warnings).toEqual([]);
      expect(materialsService.materialRepo.update).toHaveBeenNthCalledWith(
        3,
        13,
        expect.not.objectContaining({ quantity_in_stock: expect.anything() }),
      );
    });

    it('keeps existing product stock unchanged when Qty differs (emits warning) and when Qty column is missing', async () => {
      const { service, productsService, productRepo, inventoryService } = createInventoryHarness();

      productsService.findOneBySku
        .mockResolvedValueOnce({ id: 21, sku: 'SP-OLD-1', quantity_in_stock: 30 })
        .mockResolvedValueOnce({ id: 22, sku: 'SP-OLD-2', quantity_in_stock: 12 });

      const prodBufDiff = await buildWorkbookBuffer(['SKU', 'Name', 'Qty'], [['SP-OLD-1', 'Goi Demo 1', 0]]);
      const resDiff = await service.importProducts(prodBufDiff, true);

      expect(resDiff.count).toBe(1);
      expect(resDiff.warnings).toEqual([
        {
          row: 2,
          code: 'SP-OLD-1',
          warning: 'Bỏ qua tồn kho của mã SP-OLD-1 — dùng phiếu kiểm kê/điều chỉnh để đổi tồn',
        },
      ]);
      expect(productRepo.update).toHaveBeenNthCalledWith(
        1,
        21,
        expect.not.objectContaining({ quantity_in_stock: expect.anything() }),
      );
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();

      const prodBufNoCol = await buildWorkbookBuffer(['SKU', 'Name'], [['SP-OLD-2', 'Goi Demo 2']]);
      const resNoCol = await service.importProducts(prodBufNoCol, true);

      expect(resNoCol.count).toBe(1);
      expect(resNoCol.warnings).toEqual([]);
      expect(productRepo.update).toHaveBeenNthCalledWith(
        2,
        22,
        expect.not.objectContaining({ quantity_in_stock: expect.anything() }),
      );
    });

    it('records opening stock for new material and new products via adjustStock in transaction with StockHistory', async () => {
      const {
        service,
        txManager,
        txMaterialRepo,
        txProductRepo,
        runTx,
        inventoryService,
        stockHistoryCalls,
      } = createInventoryHarness();

      const matBuf = await buildWorkbookBuffer(['Code', 'Name', 'Qty'], [['NL-NEW-1', 'Vai Moi 01', 75]]);
      const matRes = await service.importMaterials(matBuf, true);

      expect(matRes.count).toBe(1);
      expect(matRes.errors).toEqual([]);
      expect(matRes.warnings).toEqual([]);
      expect(runTx).toHaveBeenCalledTimes(1);
      expect(txMaterialRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'NL-NEW-1', quantity_in_stock: 0 }),
      );
      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        'OPENING',
        'MATERIAL',
        101,
        75,
        'IMPORT-EXCEL-NL-NEW-1',
        expect.stringContaining('Tồn đầu kỳ'),
        'KHO_NPL',
        'Import Excel',
        txManager,
      );
      expect(stockHistoryCalls[0].history).toMatchObject({
        type: 'OPENING',
        item_type: 'MATERIAL',
        item_id: 101,
        quantity: 75,
        warehouse: 'KHO_NPL',
      });

      const prodBuf = await buildWorkbookBuffer(
        ['SKU', 'Name', 'Type', 'Qty'],
        [
          ['SP-NEW-1', 'Thanh Pham Moi', 'Finished', 20],
          ['BTP-NEW-1', 'Ban Thanh Pham Moi', 'SEMI_FINISHED', 35],
        ],
      );
      const prodRes = await service.importProducts(prodBuf, true);

      expect(prodRes.count).toBe(2);
      expect(prodRes.errors).toEqual([]);
      expect(prodRes.warnings).toEqual([]);
      expect(txProductRepo.save).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ sku: 'SP-NEW-1', quantity_in_stock: 0 }),
      );
      expect(txProductRepo.save).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ sku: 'BTP-NEW-1', quantity_in_stock: 0 }),
      );
      expect(inventoryService.adjustStock).toHaveBeenNthCalledWith(
        2,
        'OPENING',
        'PRODUCT',
        201,
        20,
        'IMPORT-EXCEL-SP-NEW-1',
        expect.stringContaining('Tồn đầu kỳ'),
        'KHO_TP',
        'Import Excel',
        txManager,
      );
      expect(inventoryService.adjustStock).toHaveBeenNthCalledWith(
        3,
        'OPENING',
        'PRODUCT',
        202,
        35,
        'IMPORT-EXCEL-BTP-NEW-1',
        expect.stringContaining('Tồn đầu kỳ'),
        'KHO_BTP',
        'Import Excel',
        txManager,
      );
      expect(stockHistoryCalls).toHaveLength(3);
    });

    it('creates new item with stock 0 and emits warning when default warehouse cannot be resolved', async () => {
      const { service, warehousesMap, txMaterialRepo, inventoryService } = createInventoryHarness();
      warehousesMap.KHO_NPL.is_active = false;

      const matBuf = await buildWorkbookBuffer(['Code', 'Name', 'Qty'], [['NL-NO-WH', 'Vai Khong Kho', 50]]);
      const res = await service.importMaterials(matBuf, true);

      expect(res.count).toBe(1);
      expect(res.errors).toEqual([]);
      expect(txMaterialRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'NL-NO-WH', quantity_in_stock: 0 }),
      );
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(res.warnings).toEqual([
        {
          row: 2,
          code: 'NL-NO-WH',
          warning:
            'Không xác định được kho mặc định cho mã NL-NO-WH — đã tạo với tồn 0, vui lòng nhập tồn đầu kỳ qua phiếu kho',
        },
      ]);
    });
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
    const { service, customerRepo, salesService, productsService } = createHarness();
    productsService.findOneBySku.mockImplementation(async (sku: string) => ({ id: 1, sku }));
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
    expect(res.errors).toHaveLength(3);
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
      null,
    );
  });

  it('importSalesOrders báo lỗi và bỏ qua đơn của khách hàng đã ngừng sử dụng (DEL-SOFT)', async () => {
    const { service, customerRepo, salesService, productsService } = createHarness();
    productsService.findOneBySku.mockImplementation(async (sku: string) => ({ id: 1, sku }));
    customerRepo.findOne.mockResolvedValueOnce({ id: 11, code: 'KH-OFF', name: 'Khách hàng Test 02', is_active: false });
    const orderBuf = await buildWorkbookBuffer(
      ['CustomerCode', 'OrderDate', 'DeliveryDate', 'ProductSKU', 'Quantity', 'UnitPrice', 'OrderNote'],
      [['KH-OFF', '2026-08-25', '', 'SP-1', 1, 1000, '']],
    );
    const res = await service.importSalesOrders(orderBuf);
    expect(res.count).toBe(0);
    expect(res.errors).toEqual([expect.objectContaining({ error: expect.stringContaining('đã ngừng sử dụng') })]);
    expect(salesService.createOrder).not.toHaveBeenCalled();
  });

  describe('P16 nhập đơn hàng có xem trước (dryRun)', () => {
    const SALES_HEADERS = ['CustomerCode', 'OrderDate', 'DeliveryDate', 'ProductSKU', 'Quantity', 'UnitPrice', 'OrderNote'];

    function salesHarness(enabled = false) {
      const h = createHarness(undefined, enabled);
      h.productsService.findOneBySku.mockImplementation(async (sku: string) =>
        sku.startsWith('TEST-') ? { id: 1, sku, is_active: sku !== 'TEST-OFF' } : null,
      );
      h.customerRepo.findOne.mockImplementation(async ({ where }: any) =>
        where.code === 'KH-TEST-01' ? { id: 10, code: 'KH-TEST-01', name: 'Khách Test 01', phone: '0900000001', address: 'Địa chỉ Test' } : null,
      );
      const orderRepo = { find: jest.fn().mockResolvedValue([]) };
      h.salesService.orderRepo = orderRepo;
      return { ...h, orderRepo };
    }

    const actorA = { id: 11, groupId: 2 };
    const actorB = { id: 12, groupId: 2 };

    async function scopedSales(enabled = true) {
      const h = salesHarness(enabled);
      const customer = { id: 10, name: 'Khách hàng Demo 01', assigned_to_id: actorA.id };
      const orders = [
        { order_code: 'SO-DEMO-B', assigned_to_id: actorB.id },
        { order_code: 'SO-DEMO-A', assigned_to_id: actorA.id },
      ];
      h.customerRepo.findOne.mockImplementation(async ({ where }: any) =>
        where.code === 'KH-X' && (where.assigned_to_id === undefined || where.assigned_to_id === customer.assigned_to_id)
          ? customer : null,
      );
      h.orderRepo.find.mockImplementation(async ({ where, take }: any) =>
        orders.filter(o => where.assigned_to_id === undefined || where.assigned_to_id === o.assigned_to_id).slice(0, take),
      );
      const buf = await buildWorkbookBuffer(SALES_HEADERS, [['KH-X', '2026-08-25', '', 'TEST-001', 1, 1000, '']]);
      return { ...h, buf, customer };
    }

    it('B không thấy tên khách hoặc mã đơn của khách A phụ trách khi xem trước và nhập', async () => {
      const { service, buf, salesService, orderRepo, customer } = await scopedSales();
      for (const result of [await service.previewSalesOrders(buf, actorB), await service.importSalesOrders(buf, actorB)]) {
        expect(result.errors).toEqual([expect.objectContaining({
          rows: [2], error: 'Không tìm thấy khách hàng hoặc bạn không phụ trách khách hàng này',
        })]);
        expect(JSON.stringify(result)).not.toContain(customer.name);
        expect(JSON.stringify(result)).not.toContain('SO-DEMO');
      }
      expect(orderRepo.find).not.toHaveBeenCalled();
      expect(salesService.createOrder).not.toHaveBeenCalled();
    });

    it.each([
      ['A', true, actorA, ['SO-DEMO-A']],
      ['tắt phạm vi', false, actorB, ['SO-DEMO-B', 'SO-DEMO-A']],
      ['xem toàn bộ', true, { ...actorB, groupId: 3 }, ['SO-DEMO-B', 'SO-DEMO-A']],
    ] as const)('%s thấy đúng đơn trùng và truyền actor khi ghi', async (_, enabled, actor, codes) => {
      const { service, buf, salesService, customer } = await scopedSales(enabled);
      const preview = await service.previewSalesOrders(buf, actor);
      expect(preview.orders[0]).toMatchObject({ customer_name: customer.name, existing_order_codes: codes });
      const result = await service.importSalesOrders(buf, actor);
      expect(result.warnings).toEqual([expect.objectContaining({ order_codes: codes })]);
      expect(result.warnings).toEqual(preview.warnings);
      expect(salesService.createOrder).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 10 }), actor);
    });

    it('kiểm tra lại khách đổi phụ trách sau khi xem trước', async () => {
      const { service, buf, customer, salesService } = await scopedSales();
      expect((await service.previewSalesOrders(buf, actorA)).validOrderCount).toBe(1);
      customer.assigned_to_id = actorB.id;
      expect((await service.importSalesOrders(buf, actorA)).errorRowCount).toBe(1);
      expect(salesService.createOrder).not.toHaveBeenCalled();
    });

    it('dryRun không gọi createOrder/save và trả danh sách đơn + tổng tạm tính', async () => {
      const { service, salesService, productRepo, supplierRepo, configRepo } = salesHarness();
      const buf = await buildWorkbookBuffer(SALES_HEADERS, [
        ['KH-TEST-01', '2026-08-25', '2026-09-01', 'TEST-001', 2, 50000, 'Don 1'],
        ['KH-TEST-01', '2026-08-25', '2026-09-01', 'TEST-002', 3, 20000, 'Don 1'],
      ]);
      const res = await service.previewSalesOrders(buf);
      expect(salesService.createOrder).not.toHaveBeenCalled();
      expect(productRepo.save).not.toHaveBeenCalled();
      expect(supplierRepo.save).not.toHaveBeenCalled();
      expect(configRepo.save).not.toHaveBeenCalled();
      expect(res.dryRun).toBe(true);
      expect(res.validOrderCount).toBe(1);
      expect(res.errors).toEqual([]);
      expect(res.orders[0]).toEqual(expect.objectContaining({
        customer_code: 'KH-TEST-01',
        customer_name: 'Khách Test 01',
        rows: [2, 3],
        line_count: 2,
        total_quantity: 5,
        estimated_total: 160000,
      }));
      expect(res.orders[0]).not.toHaveProperty('payload');
    });

    it('báo đúng số dòng Excel (kể cả khi có dòng trống), SKU lạ chỉ cảnh báo, đơn có dòng lỗi không được tạo', async () => {
      const { service, salesService } = salesHarness();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Sheet1');
      ws.addRow(SALES_HEADERS);
      ws.getRow(2).values = ['KH-TEST-01', '2026-08-25', '', 'TEST-001', 1, 1000, 'Don A'];
      // dòng 3 để trống
      ws.getRow(4).values = ['KH-TEST-01', '2026-08-25', '', 'KHONG-CO', 1, 1000, 'Don A'];
      ws.getRow(5).values = ['KH-TEST-01', '2026-08-26', '', 'TEST-OFF', 1, 1000, 'Don B'];
      ws.getRow(6).values = ['KH-TEST-01', '2026-08-26', '', 'TEST-001', 1, 1000, 'Don B'];
      ws.getRow(7).values = ['KH-TEST-01', '31/02/2026', '', 'TEST-001', 1, 1000, 'Don C'];
      const buf = Buffer.from(await wb.xlsx.writeBuffer());

      const preview = await service.previewSalesOrders(buf);
      expect(preview.validOrderCount).toBe(1);
      expect(preview.orders[0]).toEqual(expect.objectContaining({ rows: [2, 4], line_count: 2 }));
      expect(preview.warnings).toEqual(expect.arrayContaining([
        expect.objectContaining({
          type: 'unknown_sku',
          rows: [4],
          message: 'Dòng 4: SKU KHONG-CO chưa có trong danh mục — sẽ tạo dòng không gắn sản phẩm',
        }),
      ]));
      expect(preview.errors).toHaveLength(3);
      expect(preview.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ row: 5, error: expect.stringContaining('Dòng 5: Sản phẩm TEST-OFF đã ngừng kinh doanh') }),
        expect.objectContaining({ row: 7, error: expect.stringContaining('Ngày đặt') }),
        expect.objectContaining({ rows: [6], error: expect.stringContaining('dòng 5') }),
      ]));
      expect(preview.errorRowCount).toBe(3);

      const res = await service.importSalesOrders(buf);
      expect(salesService.createOrder).toHaveBeenCalledTimes(1);
      expect(salesService.createOrder).toHaveBeenCalledWith(expect.objectContaining({
        items: [expect.objectContaining({ sku: 'TEST-001' }), expect.objectContaining({ sku: 'KHONG-CO' })],
      }), null);
      expect(res.count).toBe(1);
      expect(res.errors).toEqual(preview.errors);
      expect(res.warnings).toEqual(preview.warnings);
    });

    it('cảnh báo dòng trùng y hệt trong file và đơn đã tồn tại cùng khách + ngày + tổng', async () => {
      const { service, orderRepo } = salesHarness();
      orderRepo.find.mockResolvedValueOnce([{ id: 7, order_code: 'SO-TEST-0007' }]);
      const buf = await buildWorkbookBuffer(SALES_HEADERS, [
        ['KH-TEST-01', '2026-08-25', '', 'TEST-001', 2, 1000, 'Don 1'],
        ['KH-TEST-01', '2026-08-25', '', 'TEST-002', 1, 500, 'Don 1'],
        ['KH-TEST-01', '2026-08-25', '', 'TEST-001', 2, 1000, 'Don 1'],
      ]);
      const res = await service.previewSalesOrders(buf);
      expect(res.validOrderCount).toBe(1);
      expect(res.warnings).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'duplicate_row', rows: [2, 4] }),
        expect.objectContaining({ type: 'existing_order', rows: [2, 3, 4], order_codes: ['SO-TEST-0007'] }),
      ]));
      expect(orderRepo.find).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ customer: { id: 10 }, total_amount: 4500 }),
      }));
      expect(res.orders[0].existing_order_codes).toEqual(['SO-TEST-0007']);
    });

    it('nhập thật dùng cùng kết quả kiểm tra, giữ message/count/errors và thêm created', async () => {
      const { service, salesService } = salesHarness();
      salesService.createOrder.mockImplementation(async (d: any) => ({ id: 55, order_code: 'SO-TEST-0055', ...d }));
      const buf = await buildWorkbookBuffer(SALES_HEADERS, [
        ['KH-TEST-01', '2026-08-25', '', 'TEST-001', 1, 1000, ''],
        ['KH-KHONG-CO', '2026-08-25', '', 'TEST-001', 1, 1000, ''],
        ['', '2026-08-25', '', 'TEST-001', 1, 1000, ''],
      ]);
      const res = await service.importSalesOrders(buf);
      expect(res.message).toBe('Đã tạo thành công 1 đơn hàng');
      expect(res.count).toBe(1);
      expect(res.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ row: 4, error: expect.stringContaining('Thiếu mã khách hàng') }),
        expect.objectContaining({ rows: [3], error: expect.stringContaining('KH-KHONG-CO') }),
      ]));
      expect(res.created).toEqual([{ id: 55, order_code: 'SO-TEST-0055', rows: [2] }]);
      expect(res.warnings).toEqual([]);
      expect(salesService.createOrder).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 10, items: [expect.objectContaining({ sku: 'TEST-001' })] }), null);
    });
  });

  it('getTemplate builds buffers for all valid template types and throws on unknown type', async () => {
    const { service } = createHarness();
    for (const type of ['materials', 'products', 'boms', 'combos', 'customers', 'suppliers', 'sales', 'customer-opening-balances']) {
      const buf = await service.getTemplate(type, { canViewCost: false, canViewPurchaseCost: false });
      expect(Buffer.isBuffer(buf)).toBe(true);
      expect(buf.length).toBeGreaterThan(100);
    }

    await expect(service.getTemplate('invalid_type')).rejects.toThrow(BadRequestException);
  });

  it('reads opening balance amounts typed as Vietnamese or US formatted text', async () => {
    const openingBalances = { importRows: jest.fn() };
    const { service } = createHarness(openingBalances);
    const cases: Array<[string, number]> = [
      ['15,000,000', 15000000],
      ['15.000.000', 15000000],
      ['-2,000,000', -2000000],
      ['1,234,567.89', 1234567.89],
      ['1.234.567,89', 1234567.89],
      ['15 000 000', 15000000],
      ['15 000 000,5', 15000000.5],
      [' 2500 ', 2500],
      ['1 5', NaN],
      ['1 234 5', NaN],
      ['1,5', 1.5],
      ['1.5', 1.5],
      ['1,234', 1234],
      ['1.234', 1234],
      ['2500000', 2500000],
      ['1,234,5', NaN],
      ['1.234.5', NaN],
      ['1,234.567', NaN],
      ['15,00,000', NaN],
      ['abc', NaN],
    ];
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['CustomerCode', 'Amount']);
    cases.forEach(([text], i) => ws.addRow([`KH-TEST-${i + 1}`, text]));
    await service.importCustomerOpeningBalances(Buffer.from(await wb.xlsx.writeBuffer()), { groupId: 1 });
    const rows = (openingBalances.importRows as jest.Mock).mock.calls[0][0];
    expect(rows.map((r: any) => r.amount)).toEqual(cases.map(([, amount]) => amount));
  });

  it('round-trips the customer opening balance template through the importer', async () => {
    const openingBalances = { importRows: jest.fn(async () => ({ count: 2, errors: [] })) };
    const { service } = createHarness(openingBalances);
    const template = await service.getTemplate('customer-opening-balances', { canViewCost: false, canViewPurchaseCost: false });
    await service.importCustomerOpeningBalances(template, { groupId: 1 });
    expect(openingBalances.importRows).toHaveBeenCalledWith([
      expect.objectContaining({ row: 2, customer_code: 'KH001', amount: 15000000, as_of_date: null, operation: 'create', confirm_no_overlap: 'YES' }),
      expect.objectContaining({ row: 3, customer_code: 'KH002', amount: -2000000, as_of_date: null, operation: 'create' }),
    ], expect.objectContaining({ groupId: 1 }));
  });

  it('importSuppliers only sets debt on create, keeps debt on existing, warns when debt differs, and treats duplicate code in same file as existing', async () => {
    const { service, supplierRepo } = createHarness();
    const existingRecord = { id: 10, code: 'NCC-OLD', name: 'Cũ', debt: 500000 };
    const createdRecords = new Map<string, any>();
    supplierRepo.findOne.mockImplementation(async ({ where }: any) => {
      if (where.code === 'NCC-OLD') return existingRecord;
      return createdRecords.get(where.code) ?? null;
    });
    supplierRepo.save.mockImplementation(async (d: any) => {
      const saved = { id: 20 + createdRecords.size, ...d };
      createdRecords.set(d.code, saved);
      return saved;
    });

    const buf = await buildWorkbookBuffer(
      ['Code', 'Name', 'Phone', 'Debt'],
      [
        ['NCC-OLD', 'Mới 1', '0900000011', 800000],
        ['NCC-OLD', 'Mới 2', '0900000012', 500000],
        ['NCC-OLD', 'Mới 3', '0900000013', ''],
        ['NCC-NEW', 'Tạo mới', '0900000021', 100000],
        ['NCC-NEW', 'Trùng mã trong file', '0900000022', 200000],
      ],
    );

    const res: any = await service.importSuppliers(buf);
    expect(res.count).toBe(5);
    expect(res.errors).toEqual([]);
    expect(supplierRepo.save).toHaveBeenCalledTimes(1);
    expect(supplierRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'NCC-NEW', debt: 100000 }),
    );
    expect(supplierRepo.update).toHaveBeenCalledTimes(4);
    for (const [, updatePayload] of supplierRepo.update.mock.calls) {
      expect(updatePayload).not.toHaveProperty('debt');
    }
    expect(supplierRepo.update.mock.calls[0]).toEqual([
      10,
      expect.objectContaining({ code: 'NCC-OLD', name: 'Mới 1', phone: '0900000011' }),
    ]);
    expect(supplierRepo.update.mock.calls[3]).toEqual([
      20,
      expect.objectContaining({ code: 'NCC-NEW', name: 'Trùng mã trong file', phone: '0900000022' }),
    ]);
    expect(res.warnings).toEqual([
      { row: 2, code: 'NCC-OLD', warning: 'Nhà cung cấp đã có, bỏ qua cột công nợ' },
      { row: 6, code: 'NCC-NEW', warning: 'Nhà cung cấp đã có, bỏ qua cột công nợ' },
    ]);
  });
});
