import { UploadService } from '../upload.service';
import * as ExcelJS from 'exceljs';
import { customerPhoneHash } from '../../customers/customer-phone-hash';

describe('Customer Import Duplicate Policy (TASK SALES-R1-r2)', () => {
  let service: UploadService;
  let mockCustomerRepo: any;
  let mockConfigRepo: any;

  beforeEach(() => {
    mockCustomerRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (c) => ({ id: 1, ...c })),
      update: jest.fn(async () => ({ affected: 1 })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };

    mockConfigRepo = {
      findOne: jest.fn().mockResolvedValue({ key: 'CUSTOMER_DUPLICATE_POLICY', value: 'warn' }),
    };

    service = new UploadService(
      {} as any, // materialsService
      {} as any, // productsService
      {} as any, // salesService
      {} as any, // productRepo
      {} as any, // bomRepo
      {} as any, // componentRepo
      mockCustomerRepo, // customerRepo
      {} as any, // supplierRepo
      mockConfigRepo, // configRepo
      {} as any, // fileStorage
      {} as any, // ownerScope
    );
  });

  async function createWorkbookBuffer(rows: any[]): Promise<Buffer> {
    const headers: string[] = [];
    for (const row of rows) for (const key of Object.keys(row)) if (!headers.includes(key)) headers.push(key);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Customers');
    ws.addRow(headers);
    for (const row of rows) ws.addRow(headers.map((h) => row[h] ?? null));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  it('normalizes phone and email and imports with warnings in warn mode', async () => {
    mockConfigRepo.findOne.mockResolvedValueOnce({ key: 'CUSTOMER_DUPLICATE_POLICY', value: 'warn' });

    // Mock duplicate phone found for row 1
    const phoneLookup = {
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValueOnce({ id: 99, code: 'KH-EXISTING' }),
    };
    mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(phoneLookup);

    const rows = [
      {
        Code: 'KH-IMPORT-01',
        Name: 'Khách Import 01',
        Phone: '+84 90 123 4567',
        Email: '  Khach01@Example.COM  ',
      },
    ];

    const buf = await createWorkbookBuffer(rows);
    const result = await service.importCustomers(buf);

    expect(result.count).toBe(1);
    expect(result.errors.length).toBe(0);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0].warning).toContain('KH-EXISTING');
    const phoneHash = customerPhoneHash('0901234567');
    expect(phoneLookup.where).toHaveBeenCalledWith('c.phone_hash = :phoneHash AND c.code != :code', {
      phoneHash,
      code: 'KH-IMPORT-01',
    });
    expect(mockCustomerRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'KH-IMPORT-01',
        phone: '0901234567',
        phone_hash: phoneHash,
        email: 'khach01@example.com',
      }),
    );
  });

  it('reports row error in block mode without failing entire batch', async () => {
    mockConfigRepo.findOne.mockResolvedValueOnce({ key: 'CUSTOMER_DUPLICATE_POLICY', value: 'block' });

    // Row 1 matches duplicate phone
    const qbPhoneDup = {
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValueOnce({ id: 88, code: 'KH-DUP' }),
    };
    // Row 2 has no duplicate
    const qbClean1 = {
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValueOnce(null),
    };
    const qbClean2 = {
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValueOnce(null),
    };

    mockCustomerRepo.createQueryBuilder
      .mockReturnValueOnce(qbPhoneDup) // Row 1 phone check
      .mockReturnValueOnce(qbClean1)   // Row 2 phone check
      .mockReturnValueOnce(qbClean2);  // Row 2 email check

    const rows = [
      {
        Code: 'KH-DUP-ROW',
        Name: 'Khách Trùng',
        Phone: '0901111222',
        Email: 'dup@example.com',
      },
      {
        Code: 'KH-VALID-ROW',
        Name: 'Khách Hợp Lệ',
        Phone: '0909999888',
        Email: 'valid@example.com',
      },
    ];

    const buf = await createWorkbookBuffer(rows);
    const result = await service.importCustomers(buf);

    // Row 1 should be skipped with error reported, Row 2 should be imported successfully
    expect(result.count).toBe(1);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0].code).toBe('KH-DUP-ROW');
    expect(result.errors[0].error).toContain('KH-DUP');
    expect(mockCustomerRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'KH-VALID-ROW',
      }),
    );
  });
});
