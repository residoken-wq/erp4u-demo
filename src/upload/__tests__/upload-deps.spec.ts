const sharp = require('sharp');
import * as ExcelJS from 'exceljs';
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
  });
});
