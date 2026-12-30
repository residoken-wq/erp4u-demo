import * as ExcelJS from 'exceljs';
import { UploadService } from './upload.service';
import { customerImportManager } from './__tests__/customer-import.stub';

async function workbook(headers: string[], rows: ExcelJS.CellValue[][], date1904 = false) {
  const book = new ExcelJS.Workbook();
  book.properties.date1904 = date1904;
  const sheet = book.addWorksheet('Demo');
  sheet.addRow(headers);
  sheet.addRow([]);
  sheet.addRows(rows);
  sheet.getCell('A3').numFmt = '0000';
  sheet.getCell('C3').numFmt = '0000000000';
  return Buffer.from(await book.xlsx.writeBuffer());
}

function setup() {
  const save = jest.fn();
  const importRows = jest.fn().mockResolvedValue({ count: 0, errors: [], warnings: [] });
  const service: UploadService = Object.assign(Object.create(UploadService.prototype), {
    supplierRepo: { findOne: jest.fn(), save },
    configRepo: { findOne: jest.fn() },
    customerOpeningBalancesService: { importRows },
    productsService: { findOneBySku: jest.fn().mockResolvedValue({ is_active: true }) },
    customerRepo: { manager: customerImportManager(), findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01' }) },
    ownerScope: { predicate: jest.fn().mockResolvedValue(null) },
    salesService: { orderRepo: { find: jest.fn().mockResolvedValue([]) } },
  });
  return { service, save, importRows };
}

describe('Đọc ô Excel', () => {
  it('giữ mặt nạ mã và MST, chỉ thêm số 0 cho SĐT dạng số', async () => {
    const { service, save } = setup();
    await service.importSuppliers(await workbook(['Code', 'SĐT', 'MST'], [
      [12, 900000001, 2], [0, '900000001'], [13, 200000001],
    ]));
    expect(save.mock.calls.map(([r]) => [r.code, r.phone, r.tax_code])).toEqual([
      ['0012', '0900000001', '0000000002'], ['0', '900000001', null], ['13', '200000001', null],
    ]);
  });

  it('MST dạng số thiếu số 0 đầu được bù, mã định dạng #,##0 lấy nguyên số', async () => {
    const { service, save } = setup();
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Demo');
    sheet.addRows([['Code', 'SĐT', 'MST'], [1234, 912345678, 312345678]]);
    sheet.getCell('A2').numFmt = '#,##0';
    sheet.getCell('B2').numFmt = '_(* #,##0.00_)';
    await service.importSuppliers(Buffer.from(await book.xlsx.writeBuffer()));
    expect(save.mock.calls.map(([r]) => [r.code, r.phone, r.tax_code])).toEqual([['1234', '0912345678', '0312345678']]);
  });

  it('phân biệt số, ô trống và ô sai trước khi ghi', async () => {
    const { service, save } = setup();
    const cells = ['15 000 000', '15.000.000', '15,000,000', '-15.000.000', '1,5', '0,125',
      '1.234,56', '1,234.56', '1.500', '1,500', null, 'abc', '0.123.456', '1 23', false];
    const result = await service.importSuppliers(await workbook(['Code', 'Debt'],
      cells.map((v, i) => ['Demo' + i, v])));
    expect(result.errors.map(e => e.row)).toEqual([14, 15, 16, 17]);
    expect(save.mock.calls.map(([r]) => r.debt)).toEqual([
      15e6, 15e6, 15e6, -15e6, 1.5, 0.125, 1234.56, 1234.56, 1500, 1500, 0,
    ]);
  });

  it.each(['importMaterials', 'importProducts', 'importCustomers', 'importSuppliers',
    'importBoms', 'importCombos', 'previewSalesOrders'] as const)('%s báo đúng dòng thiếu mã', async method => {
    const { service } = setup();
    const result = await service[method](await workbook(['Name'], [['Demo'], [], ['   '], [0]]));
    expect(result.errors.map(e => e.row)).toEqual([3, 6]);
  });

  it('không cho áp dụng ngày mặc định khi ô ngày lỗi', async () => {
    const { service, importRows } = setup();
    const result = await service.importCustomerOpeningBalances(await workbook(['CustomerCode', 'Amount', 'AsOfDate'], [
      [12, 1, { error: '#VALUE!' }], ['Demo', 1, { formula: 'NA()', result: { error: '#N/A' } }],
      ['Demo2', 1, 46023.75],
    ]), { groupId: null });
    expect(importRows.mock.calls[0][0]).toEqual([expect.objectContaining({ row: 5, as_of_date: '2026-01-01' })]);
    expect(result.errors.map(e => e.row)).toEqual([3, 4]);
  });

  const headers = ['CustomerCode', 'OrderDate', 'ProductSKU', 'Quantity', 'UnitPrice'];
  it.each([[false, 46023.75, '2026-01-01'], [true, 0, '1904-01-01'],
    [false, new Date('2026-01-01T18:00:00Z'), '2026-01-01']] as const)(
    'giữ ngày Excel hệ 1904=%s serial %s', async (epoch, value, expected) => {
      const { service } = setup();
      const result = await service.previewSalesOrders(await workbook(headers, [[12, value, 2, '0,125', 100]], epoch));
      expect(result.orders[0]).toMatchObject({ customer_code: '0012', order_date: expected, total_quantity: 0.125 });
    });

  it('báo lỗi serial 0 hệ 1900 thay vì lấy ngày hiện tại', async () => {
    const { service } = setup();
    const result = await service.previewSalesOrders(await workbook(headers, [['Demo', 0, 'SP1', 1, 100]]));
    expect(result.errors).toEqual([expect.objectContaining({ row: 3, error: expect.stringContaining('Ngày đặt') })]);
    expect(result.orders).toHaveLength(0);
  });

  it('không nhập một phần đơn khi giá bị lỗi', async () => {
    const { service } = setup();
    const result = await service.previewSalesOrders(await workbook(headers, [
      ['Demo', 46023, 'SP1', 1, 100], ['Demo', 46023, 'SP2', 1, 'abc'],
    ]));
    expect(result.orders).toHaveLength(0);
    expect(result.errorRowCount).toBe(2);
  });

  it('mẫu dùng Text cho định danh và giữ định dạng số ở cột tiền', async () => {
    const { service } = setup();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await service.getTemplate('suppliers') as any);
    const sheet = book.worksheets[0];
    expect([1, 4, 7].map(i => sheet.getColumn(i).numFmt)).toEqual(['@', '@', '@']);
    expect(sheet.getColumn(10).numFmt).not.toBe('@');
  });
});
