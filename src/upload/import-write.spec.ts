import { customerImportManager } from './__tests__/customer-import.stub';
import * as ExcelJS from 'exceljs';
import { UploadService } from './upload.service';
import { customerPhoneHash } from '../customers/customer-phone-hash';

async function sheet(...rows: ExcelJS.CellValue[][]) {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Demo').addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer());
}

function catalog(field = 'code') {
  const records = new Map<string, any>();
  const lookup = (code: string) => records.get(code);
  return {
    lookup, update: jest.fn(),
    findOne: ({ where }: any) => lookup(where[field]),
    save: jest.fn(data => {
      const saved = { id: records.size + 1, ...data };
      records.set(data[field], saved);
      return saved;
    }),
    createQueryBuilder: () => ({ where: () => ({ getOne: jest.fn() }) }),
  };
}

function setup() {
  const material = catalog(), product = catalog('sku'), customer = catalog(), supplier = catalog();
  const createOrder = jest.fn().mockResolvedValue({ id: 1 });
  const service: UploadService = Object.assign(Object.create(UploadService.prototype), {
    materialsService: { materialRepo: material, findOneByCode: material.lookup },
    productsService: { findOneBySku: product.lookup }, productRepo: product,
    customerRepo: Object.assign(customer, { manager: customerImportManager() }), supplierRepo: supplier, configRepo: { findOne: jest.fn() },
    componentRepo: { findOne: jest.fn(), save: jest.fn() },
    bomRepo: { findOne: jest.fn(), save: jest.fn() },
    customerOpeningBalancesService: {
      importRows: (rows: any[]) => ({
        count: rows.filter(r => customer.lookup(r.customer_code)?.type === 'CUSTOMER').length,
        errors: rows.filter(r => !customer.lookup(r.customer_code)),
      }),
    },
    ownerScope: { predicate: jest.fn() },
    salesService: { createOrder, orderRepo: { find: jest.fn().mockResolvedValue([]) } },
  });
  return { service, material, product, customer, supplier, createOrder };
}

it('nhập lần lượt tất cả dòng của bảy file mẫu từ danh mục trống', async () => {
  const { service } = setup();
  const steps = [
    ['materials', 'importMaterials'], ['products', 'importProducts'], ['boms', 'importBoms'],
    ['combos', 'importCombos'], ['customers', 'importCustomers'],
    ['customer-opening-balances', 'importCustomerOpeningBalances'], ['sales', 'importSalesOrders'],
  ] as const;
  for (const [type, method] of steps) {
    const file = await service.getTemplate(type);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file as any);
    if (method === 'importSalesOrders') {
      const result = await service.importSalesOrders(file);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      expect(result.created.flatMap(o => o.rows)).toEqual([2, 3]);
      continue;
    }
    const result = method === 'importCustomerOpeningBalances'
      ? await service[method](file, { groupId: null }) : await service[method](file);
    expect(result.errors).toEqual([]);
    expect(result.count).toBe(book.worksheets[0].actualRowCount - 1);
  }
}, 30_000);

describe.each([
  ['materials', 'importMaterials', 'material', 'code', 'Code', 50],
  ['products', 'importProducts', 'product', 'sku', 'SKU', 5],
] as const)('%s - mức tồn tối thiểu', (type, method, repoName, field, header, sample) => {
  it('nhập lại MinStock từ mẫu kể cả khi ẩn giá vốn', async () => {
    const ctx = setup();
    const file = await ctx.service.getTemplate(type, { canViewCost: false, canViewPurchaseCost: false });
    const result = await ctx.service[method](file, false);
    expect(result.errors).toEqual([]);
    expect(ctx[repoName].save.mock.calls[0][0].min_stock).toBe(sample);
  });

  it.each(['MinStock', 'min_stock', 'Tồn tối thiểu', 'Mức tồn tối thiểu', 'Tồn kho tối thiểu'])(
    'đọc %s độc lập với số lượng tồn', async column => {
      const ctx = setup();
      const repo = ctx[repoName];
      repo.save({ [field]: 'OLD', min_stock: 9, quantity_in_stock: 7 });
      const result = await ctx.service[method](await sheet([header, column, 'Tồn kho'],
        ['NEW', '1.234,56'], ['ZERO', 0], ['OLD', 0, 7], ['OLD', '2,25', 7], ['OLD', ' ', 8], ['EMPTY', null, 0]));
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([expect.objectContaining({ row: 6, code: 'OLD' })]);
      expect(repo.lookup('NEW')).toMatchObject({ min_stock: 1234.56, quantity_in_stock: 0 });
      expect(repo.lookup('ZERO').min_stock).toBe(0);
      expect(repo.lookup('EMPTY').min_stock).toBeNull();
      expect(repo.update.mock.calls).toEqual([
        [1, { [field]: 'OLD', min_stock: 0 }], [1, { [field]: 'OLD', min_stock: 2.25 }], [1, { [field]: 'OLD' }],
      ]);
    });

  it('thiếu cột thì giữ mức cũ và tạo mới với NULL', async () => {
    const ctx = setup();
    const repo = ctx[repoName];
    repo.save({ [field]: 'OLD', min_stock: 5 });
    const result = await ctx.service[method](await sheet([header, 'Qty'], ['OLD', 0], ['NEW', 0]));
    expect(result.errors).toEqual([]);
    expect(repo.update).toHaveBeenCalledWith(1, { [field]: 'OLD' });
    expect(repo.lookup('NEW').min_stock).toBeNull();
  });

  it('bỏ toàn bộ dòng sai và tiếp tục nhập đúng số dòng Excel', async () => {
    const ctx = setup();
    const repo = ctx[repoName];
    repo.save({ [field]: 'OLD' });
    repo.save.mockClear();
    const result = await ctx.service[method](await sheet([header, 'MinStock', 'Name'],
      ['A', 1], ['OLD', -1, 'Demo'], ['B', 'abc'], ['C', 1.234], ['D', '0,123'], ['E', 2]));
    expect(result.errors.map(e => e.row)).toEqual([3, 4, 5, 6]);
    expect(result.count).toBe(2);
    expect(repo.update).not.toHaveBeenCalled();
    expect(repo.save.mock.calls.map(([data]) => data[field])).toEqual(['A', 'E']);
  });
});

it('bỏ MinStock cho COMBO theo loại trong tệp hoặc đã lưu, chỉ cảnh báo khi có điền', async () => {
  const { service, product } = setup();
  product.save({ sku: 'OLD', product_type: 'COMBO' });
  product.save({ sku: 'CHANGE', product_type: 'Finished' });
  const result = await service.importProducts(await sheet(['SKU', 'Type', 'MinStock'],
    ['NEW', 'COMBO', 0], ['OLD', 'Finished', 2], ['CHANGE', 'COMBO', 3], ['EMPTY', 'COMBO', ' ']));
  expect(result.errors).toEqual([]);
  expect(result.warnings.map(w => w.row)).toEqual([2, 3, 4]);
  expect(product.lookup('NEW')).not.toHaveProperty('min_stock');
  expect(product.update.mock.calls).toEqual([
    [1, { sku: 'OLD', product_type: 'Finished' }], [2, { sku: 'CHANGE', product_type: 'COMBO' }],
  ]);
});

it('chỉ cập nhật giá NVL được nhập và giữ giá vốn 0', async () => {
  const { service, material } = setup();
  material.save({ code: 'NL' });
  await service.importMaterials(await sheet(['Code', 'CostPerUnit', 'CostPrice', 'Name'],
    ['NL', 100, 0, '  '], ['NL', 0]));
  expect(material.update.mock.calls).toEqual([
    [1, { code: 'NL', cost_per_unit: 100, cost_price: 0 }], [1, { code: 'NL', cost_per_unit: 0 }],
  ]);
});

it('giữ trạng thái, tags và các thuộc tính SP khác', async () => {
  const { service, product } = setup();
  product.save({ sku: 'SP', is_active: false, attributes: { size: 'M', color: 'Đỏ' } });
  await service.importProducts(await sheet(['SKU', 'Color', 'BasePrice', 'CostPrice', 'Tags'],
    ['SP', 'Cam', 0, 100, ' ']), false);
  expect(product.update.mock.calls).toEqual([[1, { sku: 'SP', attributes: { size: 'M', color: 'Cam' }, base_price: 0 }]]);
});

it('giữ SĐT và hash, loại, hạn mức và nợ khi bỏ trống', async () => {
  const { service, customer, supplier } = setup();
  customer.save({ code: 'KH' });
  supplier.save({ code: 'NCC' });
  await service.importCustomers(await sheet(['Code', 'Name', 'Phone', 'Type', 'CreditLimit'],
    ['KH', 'Demo', '  '], ['KH', null, null, 'Khách hàng', 0]));
  await service.importSuppliers(await sheet(['Code', 'Name', 'Debt'], ['NCC', 'Demo'], ['NCC', null, 0]));
  expect(customer.update.mock.calls).toEqual([[1, { code: 'KH', name: 'Demo' }], [1, { code: 'KH', type: 'CUSTOMER', credit_limit: 0 }]]);
  expect(supplier.update.mock.calls).toEqual([[1, { code: 'NCC', name: 'Demo' }], [1, { code: 'NCC' }]]);
});

it('cập nhật đồng thời SĐT và hash', async () => {
  const { service, customer } = setup();
  customer.save({ code: 'KH' });
  await service.importCustomers(await sheet(['Code', 'Phone'], ['KH', '+84900000001']));
  expect(customer.update.mock.calls).toEqual([[1, {
    code: 'KH', phone: '0900000001', phone_hash: customerPhoneHash('0900000001'),
  }]]);
});

it('nhận loại NCC có dấu và báo loại lạ', async () => {
  const { service, supplier } = setup();
  const result = await service.importSuppliers(await sheet(['Code', 'Type'],
    ['A', 'Gia công'], ['B', 'Vận chuyển'], ['C', 'Dịch vụ'], ['D', 'Khác'], ['E', 'Lạ'], ['F']));
  expect(result.errors).toEqual([expect.objectContaining({ row: 6, error: expect.stringContaining('Gia công') })]);
  expect(supplier.save.mock.calls.map(([s]) => s.type)).toEqual(['PROCESSING', 'LOGISTICS', 'SERVICE', 'OTHER', 'MATERIAL']);
});

it('không ghi lượng combo sai, thiếu hoặc không dương', async () => {
  const { service, product } = setup();
  product.save({ sku: 'A' });
  product.save({ sku: 'B' });
  const result = await service.importCombos(await sheet(['ParentSKU', 'ChildSKU', 'Quantity'],
    ['A', 'B', 0], ['A', 'B', -1], ['A', 'B', 'abc'], ['A', 'B']));
  expect(result.errors.map(e => e.row)).toEqual([2, 3, 4, 5]);
  expect(result.count).toBe(0);
});

it('gộp ngày giao cùng ngày và bổ sung mức thuế khi dòng đầu trống', async () => {
  const { service, customer, product, createOrder } = setup();
  customer.save({ code: 'KH' });
  product.save({ sku: 'SP', is_active: true });
  const result = await service.importSalesOrders(await sheet(
    ['CustomerCode', 'SKU', 'Quantity', 'DeliveryDate', 'VatRate'],
    ['KH', 'SP', 1, '2026-08-11'], ['KH', 'SP', 2, '11/08/2026', 8],
  ));
  expect(result.created.map(o => o.rows)).toEqual([[2, 3]]);
  expect(createOrder.mock.calls[0][0].vat_rate).toBe(8);
});

it.each([
  ['ReceiverName', 'Demo 02'], ['ReceiverPhone', '0900000002'], ['DeliveryDate', '2026-08-12'],
  ['DiscountRate', 0], ['VatRate', 0],
] as const)('tách khi đổi %s và kế thừa ô trống theo đơn gần nhất', async (field, value) => {
  const { service, customer, product, createOrder } = setup();
  customer.save({ code: 'KH' });
  product.save({ sku: 'SP', is_active: true });
  const headers = ['CustomerCode', 'SKU', 'Quantity', 'ReceiverName', 'ReceiverPhone', 'DeliveryDate', 'DiscountRate', 'VatRate'];
  const changed: ExcelJS.CellValue[] = ['KH', 'SP', 2];
  changed[headers.indexOf(field)] = value;
  const result = await service.importSalesOrders(await sheet(headers,
    ['KH', 'SP', 1, 'Demo 01', '0900000001', '2026-08-11', 5, 8], changed, ['KH', 'SP', 3]));
  expect(result.created.map(o => o.rows)).toEqual([[2], [3, 4]]);
  // Người nhận mới không lấy SĐT của người nhận trước.
  if (field === 'ReceiverName') expect(createOrder.mock.calls[1][0].receiver_phone).not.toBe('0900000001');
  else expect(createOrder.mock.calls[1][0].receiver_phone).toBe(field === 'ReceiverPhone' ? value : '0900000001');
  expect(createOrder.mock.calls[1][0]).toMatchObject({
    receiver_name: field === 'ReceiverName' ? value : 'Demo 01',
    discount_rate: field === 'DiscountRate' ? 0 : 5, vat_rate: field === 'VatRate' ? 0 : 8,
  });
});

it('dòng ghi xen kẽ hai người nhận vẫn về đúng đơn', async () => {
  const { service, customer, product } = setup();
  customer.save({ code: 'KH' });
  product.save({ sku: 'SP', is_active: true });
  const result = await service.importSalesOrders(await sheet(['CustomerCode', 'SKU', 'Quantity', 'ReceiverName'],
    ['KH', 'SP', 1, 'Demo 01'], ['KH', 'SP', 2, 'Demo 02'], ['KH', 'SP', 3, 'Demo 01'], ['KH', 'SP', 4, 'Demo 02']));
  expect(result.created.map(o => o.rows)).toEqual([[2, 4], [3, 5]]);
});

it('khách tiềm năng không thành khách hàng; loại NCC có kèm chữ khác vẫn nhận', async () => {
  const { service, customer, supplier } = setup();
  await service.importCustomers(await sheet(['Code', 'Type'], ['A', 'Khách tiềm năng'], ['B', 'Khách hàng'], ['C', 'LEAD']));
  await service.importSuppliers(await sheet(['Code', 'Type'], ['A', 'Gia công in'], ['B', 'Nguyên phụ liệu']));
  expect(customer.save.mock.calls.map(([r]) => r.type)).toEqual(['LEAD', 'CUSTOMER', 'LEAD']);
  expect(supplier.save.mock.calls.map(([r]) => r.type)).toEqual(['PROCESSING', 'MATERIAL']);
});
