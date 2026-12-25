import { LookupsService } from '../lookups.service';

function createMockQb(rows: any[] = []) {
  const qb: any = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
    getRawMany: jest.fn().mockResolvedValue(rows),
  };
  return qb;
}

function buildService(overrides: Record<string, any> = {}, includeCashAccount = true) {
  const mkRepo = (rows: any[] = []) => ({
    createQueryBuilder: jest.fn().mockReturnValue(createMockQb(rows)),
  });
  const repos = {
    userRepo: mkRepo(),
    productRepo: mkRepo(),
    customerRepo: mkRepo(),
    supplierRepo: mkRepo(),
    employeeRepo: mkRepo(),
    categoryRepo: mkRepo(),
    materialRepo: mkRepo(),
    projectRepo: mkRepo(),
    taskRepo: mkRepo(),
    warehouseRepo: mkRepo(),
    salesOrderRepo: mkRepo(),
    userGroupRepo: mkRepo(),
    purchaseOrderRepo: mkRepo(),
    processRepo: mkRepo(),
    pfoRepo: mkRepo(),
    ...(includeCashAccount ? { cashAccountRepo: mkRepo() } : {}),
    ...overrides,
  };
  const service = new LookupsService(
    repos.userRepo as any,
    repos.productRepo as any,
    repos.customerRepo as any,
    repos.supplierRepo as any,
    repos.employeeRepo as any,
    repos.categoryRepo as any,
    repos.materialRepo as any,
    repos.projectRepo as any,
    repos.taskRepo as any,
    repos.warehouseRepo as any,
    repos.salesOrderRepo as any,
    repos.userGroupRepo as any,
    repos.purchaseOrderRepo as any,
    repos.processRepo as any,
    repos.pfoRepo as any,
    (repos as any).cashAccountRepo,
  );
  return { service, repos };
}

describe('LookupsService (cov18 branch & filter coverage)', () => {
  it('getUsers applies query filter, clamps limit when q is set, and falls back to username', async () => {
    const qb = createMockQb([{ id: 1, full_name: '', username: 'test_user01' }]);
    const { service } = buildService({ userRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res = await service.getUsers(' test_user ', 15);
    expect(qb.andWhere).toHaveBeenCalledWith('(u.full_name ILIKE :q OR u.username ILIKE :q)', {
      q: '%test_user%',
    });
    expect(qb.take).toHaveBeenCalledWith(15);
    expect(res).toEqual([{ id: 1, full_name: 'test_user01', username: 'test_user01' }]);
  });

  it('getProducts clamps explicit limit without q up to 5000 and defaults unit/category', async () => {
    const qb = createMockQb([{ id: 2, sku: 'SP-T01', name: 'Sản phẩm Test 01', unit: '', category: '' }]);
    const { service } = buildService({ productRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res1 = await service.getProducts(undefined, 25);
    expect(qb.take).toHaveBeenCalledWith(25);
    expect(res1).toEqual([
      { id: 2, code: 'SP-T01', sku: 'SP-T01', name: 'Sản phẩm Test 01', unit: 'cái', category: null },
    ]);

    await service.getProducts('  ', 9000);
    expect(qb.take).toHaveBeenLastCalledWith(5000);
  });

  it('getCustomers applies q filter and handles missing code', async () => {
    const qb = createMockQb([{ id: 3, code: null, name: 'Khách hàng Test 01' }]);
    const { service } = buildService({ customerRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res = await service.getCustomers(' Khách hàng ', 10);
    expect(qb.where).toHaveBeenCalledWith('c.is_active = :active', { active: true });
    expect(qb.andWhere).toHaveBeenCalledWith('(c.name ILIKE :q OR c.code ILIKE :q)', { q: '%Khách hàng%' });
    expect(res).toEqual([{ id: 3, code: '', name: 'Khách hàng Test 01' }]);
  });

  it('getSuppliers filters by type and q', async () => {
    const qb = createMockQb([{ id: 4, code: 'NCC-01', name: 'NCC Test 01', type: 'MATERIAL' }]);
    const { service } = buildService({ supplierRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res = await service.getSuppliers(' NCC ', 10, ' MATERIAL ');
    expect(qb.where).toHaveBeenCalledWith('s.is_active = :active', { active: true });
    expect(qb.andWhere).toHaveBeenCalledWith('s.type = :type', { type: 'MATERIAL' });
    expect(qb.andWhere).toHaveBeenCalledWith('(s.name ILIKE :q OR s.code ILIKE :q)', { q: '%NCC%' });
    expect(res).toHaveLength(1);
  });

  it('getWarehouses supports includeInactive and includeSample flags', async () => {
    const qb = createMockQb([
      {
        id: 5,
        code: 'KHO_MAU',
        name: 'Kho Mẫu',
        type: 'SAMPLE',
        allowed_types: ['PRODUCT'],
        color: null,
        is_system: false,
        is_active: false,
      },
    ]);
    const { service } = buildService({ warehouseRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res = await service.getWarehouses(undefined, 20, true, true);
    expect(qb.andWhere).not.toHaveBeenCalled();
    expect(res[0]).toMatchObject({ id: 'KHO_MAU', is_active: false });
  });

  it('getEmployees applies q filter', async () => {
    const qb = createMockQb([{ id: 7, full_name: 'Nhân viên Test 01' }]);
    const { service } = buildService({ employeeRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res = await service.getEmployees(' Test ');
    expect(qb.andWhere).toHaveBeenCalledWith('e.full_name ILIKE :q', { q: '%Test%' });
    expect(res).toEqual([{ id: 7, code: 'NV007', full_name: 'Nhân viên Test 01' }]);
  });

  it('getCategories returns categories with and without q filter', async () => {
    const qb = createMockQb([{ id: 8, name: 'Danh mục Test' }]);
    const { service } = buildService({ categoryRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    expect(await service.getCategories()).toEqual([{ id: 8, name: 'Danh mục Test' }]);
    expect(qb.where).not.toHaveBeenCalled();

    await service.getCategories(' Danh mục ');
    expect(qb.where).toHaveBeenCalledWith('c.name ILIKE :q', { q: '%Danh mục%' });
  });

  it('getMaterials applies q filter and falls back unit and material_type', async () => {
    const qb = createMockQb([{ id: 9, code: '', name: 'Vải Test', unit: '', category: null, material_type: 'MAIN' }]);
    const { service } = buildService({ materialRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) } });

    const res = await service.getMaterials(' Vải ');
    expect(qb.where).toHaveBeenCalledWith('m.is_active = :active', { active: true });
    expect(qb.andWhere).toHaveBeenCalledWith('(m.name ILIKE :q OR m.code ILIKE :q)', { q: '%Vải%' });
    expect(res).toEqual([{ id: 9, code: '', name: 'Vải Test', unit: 'cái', category: 'MAIN' }]);
  });

  it('getProjects and getProjectTasks apply q filters', async () => {
    const projQb = createMockQb([{ id: 10, title: 'Dự án Test', status: 'ACTIVE' }]);
    const taskQb = createMockQb([{ id: 11, title: 'Task Test' }]);
    const { service } = buildService({
      projectRepo: { createQueryBuilder: jest.fn().mockReturnValue(projQb) },
      taskRepo: { createQueryBuilder: jest.fn().mockReturnValue(taskQb) },
    });

    const projects = await service.getProjects(' Dự án ');
    expect(projQb.where).toHaveBeenCalledWith('p.title ILIKE :q', { q: '%Dự án%' });
    expect(projects).toEqual([
      { id: 10, code: 'PRJ010', name: 'Dự án Test', title: 'Dự án Test', status: 'ACTIVE' },
    ]);

    const scopeLookup = jest.fn();
    Object.assign(service, { moduleRef: { get: () => ({ scopeLookup }) } });
    await expect(service.getProjectTasks(10, undefined, undefined, null)).resolves.toEqual([]);
    expect(scopeLookup).not.toHaveBeenCalled();
    const tasks = await service.getProjectTasks(10, ' Task ', undefined, { id: 1 } as any);
    expect(scopeLookup).toHaveBeenCalledWith(expect.anything(), { id: 1 });
    expect(taskQb.andWhere).toHaveBeenCalledWith('t.title ILIKE :q', { q: '%Task%' });
    expect(tasks).toEqual([{ id: 11, title: 'Task Test' }]);
  });

  it('getCashAccounts returns [] when repo is omitted and masks account numbers when present', async () => {
    const { service: noRepoService } = buildService({}, false);
    expect(await noRepoService.getCashAccounts()).toEqual([]);

    const qb = createMockQb([
      {
        id: 12,
        code: 'TK-01',
        name: 'Tài khoản Test',
        type: 'BANK',
        bank_name: undefined,
        account_number: '1234567890',
        is_default: 1,
      },
    ]);
    const { service } = buildService({
      cashAccountRepo: { createQueryBuilder: jest.fn().mockReturnValue(qb) },
    });

    const accounts = await service.getCashAccounts(' Tài khoản ');
    expect(qb.andWhere).toHaveBeenCalledWith(
      '(a.name ILIKE :q OR a.code ILIKE :q OR a.bank_name ILIKE :q)',
      { q: '%Tài khoản%' },
    );
    expect(accounts).toEqual([
      {
        id: 12,
        code: 'TK-01',
        name: 'Tài khoản Test',
        type: 'BANK',
        bank_name: null,
        account_number_masked: '******7890',
        is_default: true,
      },
    ]);
  });
});
