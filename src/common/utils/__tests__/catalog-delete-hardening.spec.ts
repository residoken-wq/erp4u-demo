import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  assertCatalogActiveForNewDocument,
  assertCatalogIdsActiveForNewDocument,
  isForeignKeyViolation,
  removeCatalogRecord,
  setCatalogActive,
  stripCatalogActiveFlag,
} from '../catalog-delete.util';
import { MaterialsService } from '../../../materials/materials.service';
import { ProductsService } from '../../../products/products.service';
import { SuppliersService } from '../../../suppliers/suppliers.service';
import { CustomersService } from '../../../customers/customers.service';

function makeCatalogRepo(row: any, counts: Record<string, number> = {}) {
  const logRepo = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) };
  const countRepos: Record<string, { count: jest.Mock }> = {};
  const repo: any = {
    target: 'CatalogTarget',
    findOne: jest.fn().mockResolvedValue(row),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const manager: any = {
    getRepository: jest.fn((name: string) => {
      if (name === 'ActivityLog') return logRepo;
      if (name === 'CatalogTarget') return repo;
      if (name === 'CustomerOpeningBalance') return { findOne: jest.fn().mockResolvedValue(null) };
      if (!countRepos[name]) countRepos[name] = { count: jest.fn().mockResolvedValue(counts[name] ?? 0) };
      return countRepos[name];
    }),
  };
  manager.transaction = jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager));
  repo.manager = manager;
  return { repo, manager, logRepo, countRepos };
}

describe('catalog-delete.util hardening (DEL-SOFT review)', () => {
  const baseOpts = (repo: any) => ({
    repo,
    id: 5,
    module: 'TEST',
    notFoundMessage: 'Không tồn tại',
    subject: (r: any) => `Danh mục ${r.code}`,
    references: () => [],
  });

  it('khoá dòng (pessimistic_write) khi đọc bản ghi trong transaction', async () => {
    const { repo } = makeCatalogRepo({ id: 5, code: 'DM-TEST-01', is_active: true });
    await removeCatalogRecord(baseOpts(repo));
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 5 }, lock: { mode: 'pessimistic_write' } });
    await setCatalogActive({ ...baseOpts(repo), active: false });
    expect(repo.findOne).toHaveBeenLastCalledWith({ where: { id: 5 }, lock: { mode: 'pessimistic_write' } });
  });

  it('không có transaction (repo giả) thì đọc không khoá', async () => {
    const repo: any = {
      findOne: jest.fn().mockResolvedValue({ id: 5, code: 'DM-TEST-01' }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { getRepository: jest.fn(() => ({ count: jest.fn().mockResolvedValue(0), create: (x: any) => x, save: jest.fn() })) },
    };
    await removeCatalogRecord(baseOpts(repo));
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 5 } });
  });

  it.each([
    [{ code: '23503' }],
    [{ driverError: { code: '23503' } }],
  ])('lỗi khoá ngoại 23503 khi xoá chuyển thành 409 CATALOG_IN_USE', async (dbErr) => {
    const { repo } = makeCatalogRepo({ id: 5, code: 'DM-TEST-01' });
    repo.delete.mockRejectedValueOnce(Object.assign(new Error('violates foreign key constraint'), dbErr));
    const err: any = await removeCatalogRecord(baseOpts(repo)).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ statusCode: 409, code: 'CATALOG_IN_USE' });
    expect(err.message).toContain('Danh mục DM-TEST-01');
    expect(err.message).toContain('Ngừng sử dụng');
  });

  it('lỗi khác vẫn ném nguyên trạng', async () => {
    const { repo } = makeCatalogRepo({ id: 5, code: 'DM-TEST-01' });
    repo.delete.mockRejectedValueOnce(Object.assign(new Error('db down'), { code: '57P01' }));
    await expect(removeCatalogRecord(baseOpts(repo))).rejects.toThrow('db down');
    expect(isForeignKeyViolation({ code: '23505' })).toBe(false);
  });

  it('stripCatalogActiveFlag bỏ is_active, giữ trường khác', () => {
    expect(stripCatalogActiveFlag({ name: 'Tên Test', is_active: false })).toEqual({ name: 'Tên Test' });
    expect(stripCatalogActiveFlag(null as any)).toEqual({});
  });

  it('assertCatalogActiveForNewDocument chỉ chặn is_active === false', () => {
    expect(() => assertCatalogActiveForNewDocument({ is_active: false }, 'Khách hàng KH-TEST')).toThrow(BadRequestException);
    expect(() => assertCatalogActiveForNewDocument({ is_active: true }, 'x')).not.toThrow();
    expect(() => assertCatalogActiveForNewDocument({}, 'x')).not.toThrow();
    expect(() => assertCatalogActiveForNewDocument(null, 'x')).not.toThrow();
  });

  it('assertCatalogIdsActiveForNewDocument lọc id hợp lệ, bỏ qua entity thiếu metadata', async () => {
    const find = jest.fn().mockResolvedValue([{ id: 2, code: 'NPL-TEST-02', is_active: false }]);
    const manager: any = { getRepository: jest.fn(() => ({ find })) };
    await expect(
      assertCatalogIdsActiveForNewDocument(manager, 'Material', [2, '2', null, 0, undefined], (m) => `NPL ${m.code}`),
    ).rejects.toThrow('NPL NPL-TEST-02 đã ngừng sử dụng');
    expect(find).toHaveBeenCalledTimes(1);

    const missing = Object.assign(new Error('No metadata for "Ghost"'), { name: 'EntityMetadataNotFoundError' });
    const ghost: any = { getRepository: jest.fn(() => { throw missing; }) };
    await expect(assertCatalogIdsActiveForNewDocument(ghost, 'Ghost', [1], () => 'x')).resolves.toBeUndefined();
    await expect(assertCatalogIdsActiveForNewDocument(undefined, 'Material', [1], () => 'x')).resolves.toBeUndefined();
    await expect(assertCatalogIdsActiveForNewDocument(manager, 'Material', [], () => 'x')).resolves.toBeUndefined();
  });
});

describe('Danh sách bảng tham chiếu đầy đủ theo FK thực tế (DEL-SOFT review)', () => {
  async function expectBlocks(service: { remove: (id: number) => Promise<any> }, h: any, entity: string, where: any) {
    const err: any = await service.remove(5).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(h.countRepos[entity].count).toHaveBeenCalledWith({ where });
    expect(h.repo.delete).not.toHaveBeenCalled();
  }

  it.each([
    ['SupplierTransaction', { material_id: 5 }],
    ['SupplierStock', { material_id: 5 }],
    ['PfoMaterialRequirement', { material_id: 5 }],
    ['PurchaseReturnItem', { material_id: 5 }],
    ['ProductionConsumptionItem', { material_id: 5 }],
    ['SupplierMaterial', { material: { id: 5 } }],
  ])('Nguyên phụ liệu: chặn xoá khi có %s', async (entity, where) => {
    const h = makeCatalogRepo({ id: 5, code: 'NPL-TEST-01' }, { [entity]: 1 });
    await expectBlocks(new MaterialsService(h.repo), h, entity, where);
  });

  it.each([
    ['SampleTransactionItem', { product_id: 5 }],
    ['PfoMaterialRequirement', { product_id: 5 }],
    ['ProductWebsiteConfig', { product_id: 5 }],
    ['SocialProductMapping', { product_id: 5 }],
    ['DesignOrder', { product_id: 5 }],
    ['PrintDesign', { product_id: 5 }],
    ['ProductionOrderReceiptAllocation', { product_id: 5 }],
    ['ProductionFulfillmentOrder', { product_id: 5 }],
    ['SalesIssueAllocation', { component_product_id: 5 }],
    ['SalesReturnStockLine', { product_id: 5 }],
  ])('Sản phẩm: chặn xoá khi có %s', async (entity, where) => {
    const h = makeCatalogRepo({ id: 5, sku: 'SP-TEST-01' }, { [entity]: 1 });
    const service = Object.create(ProductsService.prototype);
    service.productRepo = h.repo;
    await expectBlocks(service, h, entity, where);
  });

  it.each([
    ['QualityInspection', { supplier_id: 5 }],
    ['PfoMilestone', { vendor_id: 5 }],
    ['GoodsIssueItem', { supplier_id: 5 }],
    ['PrintSample', { supplier_id: 5 }],
    ['ProductionFulfillmentOrder', { vendor_id: 5 }],
    ['WorkOrderStep', { supplier_id: 5 }],
    ['ProductRouting', { supplier_id: 5 }],
  ])('Nhà cung cấp: chặn xoá khi có %s', async (entity, where) => {
    const h = makeCatalogRepo({ id: 5, code: 'NCC-TEST-01' }, { [entity]: 1 });
    const service = Object.create(SuppliersService.prototype);
    service.supplierRepo = h.repo;
    await expectBlocks(service, h, entity, where);
  });

  it.each([
    ['PrintDesign', { customer_id: 5 }],
    ['CustomerLogo', { customer_id: 5 }],
    ['ChatbotConversation', { customer_id: 5 }],
    ['ChatbotRequest', { customer_id: 5 }],
    ['PortalSession', { customer_id: 5 }],
  ])('Khách hàng: chặn xoá khi có %s', async (entity, where) => {
    const h = makeCatalogRepo({ id: 5, code: 'KH-TEST-01' }, { [entity]: 1 });
    const service = Object.create(CustomersService.prototype);
    service.customerRepo = h.repo;
    await expectBlocks(service, h, entity, where);
  });
});

describe('PUT cập nhật không đổi is_active (DEL-SOFT review)', () => {
  it('MaterialsService.update bỏ is_active khỏi payload', async () => {
    const repo: any = { update: jest.fn(), findOne: jest.fn().mockResolvedValue({ id: 5 }) };
    await new MaterialsService(repo).update(5, { name: 'NPL Test', is_active: false } as any);
    expect(repo.update).toHaveBeenCalledWith(5, { name: 'NPL Test' });
    repo.update.mockClear();
    await new MaterialsService(repo).update(5, { is_active: false } as any);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('SuppliersService.update bỏ is_active khỏi payload', async () => {
    const service = Object.create(SuppliersService.prototype);
    service.supplierRepo = { update: jest.fn(), findOne: jest.fn().mockResolvedValue({ id: 5 }) };
    service.purchaseReturns = { getSupplierPurchaseBalances: jest.fn().mockResolvedValue([]) };
    await service.update(5, { name: 'NCC Test', is_active: false });
    expect(service.supplierRepo.update).toHaveBeenCalledWith(5, { name: 'NCC Test' });
  });
});
