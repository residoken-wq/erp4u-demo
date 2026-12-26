const sharp = require('sharp');
import * as ExcelJS from 'exceljs';
import { BadRequestException } from '@nestjs/common';
import { UploadService } from '../upload.service';

describe('DEPS2 - Dependency Verification Tests', () => {
  describe('sharp (Image Processing)', () => {
    it('should resize an in-memory generated PNG buffer correctly', async () => {
      // Sinh buffer PNG 100x100 tai cho
      const initialBuffer = await sharp({
        create: {
          width: 100,
          height: 100,
          channels: 4,
          background: { r: 255, g: 0, b: 0, alpha: 1 },
        },
      })
        .png()
        .toBuffer();

      const initialMeta = await sharp(initialBuffer).metadata();
      expect(initialMeta.width).toBe(100);
      expect(initialMeta.height).toBe(100);
      expect(initialMeta.format).toBe('png');

      // Resize xuong 50x50
      const resizedBuffer = await sharp(initialBuffer)
        .resize(50, 50, { fit: 'inside' })
        .png()
        .toBuffer();

      const resizedMeta = await sharp(resizedBuffer).metadata();
      expect(resizedMeta.width).toBe(50);
      expect(resizedMeta.height).toBe(50);
    });

    it('should handle metadata extraction and compression', async () => {
      const buffer = await sharp({
        create: {
          width: 200,
          height: 150,
          channels: 3,
          background: { r: 0, g: 128, b: 255 },
        },
      })
        .jpeg({ quality: 80 })
        .toBuffer();

      const meta = await sharp(buffer).metadata();
      expect(meta.width).toBe(200);
      expect(meta.height).toBe(150);
      expect(meta.format).toBe('jpeg');
    });
  });

  describe('exceljs & UploadService (Excel Processing)', () => {
    let uploadService: UploadService;
    let mockMaterialsService: any;
    let mockProductsService: any;
    let mockSalesService: any;
    let mockProductRepo: any;
    let mockBomRepo: any;
    let mockComponentRepo: any;
    let mockCustomerRepo: any;
    let mockSupplierRepo: any;
    let mockConfigRepo: any;
    let mockFileStorage: any;

    beforeEach(() => {
      mockMaterialsService = {};
      mockProductsService = {};
      mockSalesService = {};
      mockProductRepo = {};
      mockBomRepo = {};
      mockComponentRepo = {};
      mockCustomerRepo = {};
      mockSupplierRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        save: jest.fn().mockImplementation((val) => Promise.resolve({ id: 1, ...val })),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      mockConfigRepo = {};
      mockFileStorage = {
        put: jest.fn().mockResolvedValue(undefined),
        get: jest.fn().mockResolvedValue(Buffer.from('mock')),
      };

      uploadService = new UploadService(
        mockMaterialsService,
        mockProductsService,
        mockSalesService,
        mockProductRepo,
        mockBomRepo,
        mockComponentRepo,
        mockCustomerRepo,
        mockSupplierRepo,
        mockConfigRepo,
        mockFileStorage,
        {} as any, // ownerScope
      );
    });

    it('should generate template using exceljs and be loadable by ExcelJS', async () => {
      const buffer = await uploadService.getTemplate('materials');
      expect(buffer).toBeDefined();
      expect(Buffer.isBuffer(buffer)).toBe(true);

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as any);
      const sheet = workbook.worksheets[0];
      expect(sheet).toBeDefined();
      expect(sheet.name).toBe('Sheet1');

      const headers: string[] = [];
      sheet.getRow(1).eachCell((cell) => {
        headers.push(String(cell.value));
      });
      expect(headers).toContain('Code');
      expect(headers).toContain('Name');
      expect(headers).toContain('Category');
      expect(headers).toContain('Qty');
    });

    it('should parse an in-memory generated xlsx file correctly via UploadService.importSuppliers', async () => {
      // Tao file xlsx in-memory bang exceljs
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Sheet1');
      sheet.addRow(['Code', 'Name', 'Type', 'Phone', 'Email', 'Address']);
      sheet.addRow(['NCC_01', 'Nhà cung cấp Demo 01', 'MATERIAL', '0900000001', 'ncc01@example.com', '123 Đường Test']);
      sheet.addRow(['NCC_02', 'Nhà cung cấp Demo 02', 'SERVICE', '0900000002', 'ncc02@example.com', '456 Đường Test']);

      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

      const result = await uploadService.importSuppliers(buffer);
      expect(result.count).toBe(2);
      expect(result.errors).toHaveLength(0);
      expect(mockSupplierRepo.save).toHaveBeenCalledTimes(2);
      expect(mockSupplierRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'NCC_01',
          name: 'Nhà cung cấp Demo 01',
          phone: '0900000001',
          email: 'ncc01@example.com',
        }),
      );
    });

    it('should throw 400 when buffer is not ZIP (e.g. OLE compound file) and not call ExcelJS', async () => {
      const workbookSpy = jest.spyOn(ExcelJS, 'Workbook');
      workbookSpy.mockClear();

      const oleBuffer = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

      await expect(uploadService.importSuppliers(oleBuffer)).rejects.toThrow(BadRequestException);
      await expect(uploadService.importSuppliers(oleBuffer)).rejects.toThrow(
        'Chỉ hỗ trợ .xlsx (Excel 2007+). File .xls hãy mở và Lưu thành .xlsx',
      );

      expect(workbookSpy).not.toHaveBeenCalled();
      workbookSpy.mockRestore();
    });

    it('should ignore cell error values such as { error: "#N/A" } and treat them as empty', async () => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Sheet1');
      sheet.addRow(['Code', 'Name', 'Type', 'Phone', 'Email', 'Address']);

      const row2 = sheet.addRow(['NCC_ERR_1', 'Nhà cung cấp Demo Lỗi', 'MATERIAL', '', 'err@example.com', '123 Đường Test']);
      row2.getCell(4).value = { error: '#N/A' } as any;

      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

      const result = await uploadService.importSuppliers(buffer);
      expect(result.count).toBe(1);
      expect(result.errors).toHaveLength(0);
      expect(mockSupplierRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'NCC_ERR_1',
          name: 'Nhà cung cấp Demo Lỗi',
          phone: null,
          email: 'err@example.com',
        }),
      );
    });

    it('should reject file when data rows exceed default IMPORT_MAX_ROWS (5000) with 400', async () => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Sheet1');
      sheet.addRow(['Code', 'Name', 'Type', 'Phone', 'Email', 'Address']);

      for (let i = 0; i < 5001; i++) {
        sheet.addRow([`NCC_${i}`, `Nhà cung cấp ${i}`, 'MATERIAL', '0900000000', 'test@example.com', 'Địa chỉ']);
      }

      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

      await expect(uploadService.importSuppliers(buffer)).rejects.toThrow(BadRequestException);
      await expect(uploadService.importSuppliers(buffer)).rejects.toThrow(
        'Số dòng vượt quá giới hạn cho phép (5000 dòng).',
      );
    });

    it('should respect custom IMPORT_MAX_ROWS environment variable', async () => {
      const originalEnv = process.env.IMPORT_MAX_ROWS;
      process.env.IMPORT_MAX_ROWS = '10';
      try {
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Sheet1');
        sheet.addRow(['Code', 'Name', 'Type']);
        for (let i = 0; i < 11; i++) {
          sheet.addRow([`NCC_${i}`, `Nhà cung cấp ${i}`, 'MATERIAL']);
        }
        const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

        await expect(uploadService.importSuppliers(buffer)).rejects.toThrow(BadRequestException);
        await expect(uploadService.importSuppliers(buffer)).rejects.toThrow(
          'Số dòng vượt quá giới hạn cho phép (10 dòng).',
        );
      } finally {
        if (originalEnv !== undefined) {
          process.env.IMPORT_MAX_ROWS = originalEnv;
        } else {
          delete process.env.IMPORT_MAX_ROWS;
        }
      }
    });
  });
});
