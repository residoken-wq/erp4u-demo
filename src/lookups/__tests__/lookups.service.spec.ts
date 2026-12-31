import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { LookupsService } from '../lookups.service';
import { LookupsController } from '../lookups.controller';
import { User } from '../../users/entities/user.entity';
import { Product } from '../../products/product.entity';
import { Customer } from '../../customers/customer.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { Employee } from '../../hr/entities/employee.entity';
import { Category } from '../../categories/category.entity';
import { Material } from '../../materials/material.entity';
import { Project } from '../../projects/entities/project.entity';
import { Task } from '../../tasks/task.entity';
import { Warehouse } from '../../inventory/entities/warehouse.entity';
import { SalesOrder } from '../../sales/sales-order.entity';
import { UserGroup } from '../../users/entities/user-group.entity';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { Process } from '../../processes/process.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';

const minimalLookupCases = [
  {
    method: 'getSalesOrders',
    entity: SalesOrder,
    row: { id: 1, order_code: 'SO-DEMO', customer_name: 'Demo Customer', status: 'QUOTATION', total: 100 },
    result: { id: 1, code: 'SO-DEMO', customerName: 'Demo Customer', status: 'QUOTATION' },
    columns: ['so.id', 'so.order_code', 'so.customer_name', 'so.status'],
    filter: '(so.order_code ILIKE :q OR so.customer_name ILIKE :q)',
  },
  {
    method: 'getUserGroups',
    entity: UserGroup,
    row: { id: 2, name: 'Demo Group', description: 'Demo description' },
    result: { id: 2, name: 'Demo Group' },
    columns: ['g.id', 'g.name'],
    filter: 'g.name ILIKE :q',
  },
  {
    method: 'getPurchaseOrders',
    entity: PurchaseOrder,
    result: { id: 3, code: 'PO-DEMO', supplierName: 'Demo Supplier', status: 'DRAFT' },
    filter: '(po.po_code ILIKE :q OR supplier.name ILIKE :q)',
  },
  {
    method: 'getProcesses',
    entity: Process,
    row: { id: 4, code: 'P-DEMO', name: 'Demo Process', standard_cost: 10 },
    result: { id: 4, code: 'P-DEMO', name: 'Demo Process' },
    columns: ['p.id', 'p.code', 'p.name'],
    filter: '(p.code ILIKE :q OR p.name ILIKE :q)',
  },
  {
    method: 'getPfos',
    entity: ProductionFulfillmentOrder,
    row: { id: 5, code: 'PFO-DEMO', status: 'DRAFT', quantity: 10 },
    result: { id: 5, code: 'PFO-DEMO', status: 'DRAFT' },
    columns: ['pfo.id', 'pfo.code', 'pfo.status'],
    filter: 'pfo.code ILIKE :q',
  },
] as const;

describe('LookupsService (Unit Tests / D3 Minimal Cross-Module Lookups)', () => {
  let module: TestingModule;
  let service: LookupsService;

  const createMockQueryBuilder = (result: any[]) => {
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(result),
      getRawMany: jest.fn().mockResolvedValue(result),
    };
    return qb;
  };

  let mockUserRepo: any;
  let mockProductRepo: any;
  let mockCustomerRepo: any;
  let mockSupplierRepo: any;
  let mockEmployeeRepo: any;
  let mockCategoryRepo: any;
  let mockMaterialRepo: any;
  let mockProjectRepo: any;
  let mockTaskRepo: any;
  let mockWarehouseRepo: any;

  beforeEach(async () => {
    mockUserRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 1, full_name: 'Nguyen Van A', username: 'nguyenvana' },
        ]),
      ),
    };

    mockProductRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 10, sku: 'SP-001', name: 'Sản phẩm mẫu 01', unit: 'cái', category: 'Áo thun' },
        ]),
      ),
    };

    mockCustomerRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 20, code: 'KH-001', name: 'Khách hàng Demo 01' },
        ]),
      ),
    };

    mockSupplierRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 30, code: 'NCC-001', name: 'Nhà cung cấp Demo 01', type: 'LOGISTICS' },
        ]),
      ),
    };

    mockEmployeeRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 40, full_name: 'Tran Thi B' },
        ]),
      ),
    };

    mockCategoryRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 50, name: 'Danh mục Áo thun' },
        ]),
      ),
    };

    mockMaterialRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 60, code: 'NPL-001', name: 'Vải cotton 100%', unit: 'mét', category: 'Vải chính' },
        ]),
      ),
    };

    mockProjectRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 70, title: 'Dự án Mẫu Alpha', status: 'ACTIVE' },
        ]),
      ),
    };

    mockTaskRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          {
            id: 80,
            title: 'Task Alpha 01',
            project_id: 70,
            estimated_cost: 1000000,
            actual_cost: 500000,
            estimated_hours: 8,
            assignee_id: 1,
            assignee: { id: 1, username: 'admin' },
          },
        ]),
      ),
    };

    mockWarehouseRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(
        createMockQueryBuilder([
          { id: 1, code: 'KHO_TP', name: 'Kho Thành Phẩm', type: 'FINISHED_GOODS', allowed_types: ['PRODUCT'], color: 'green', is_system: true, is_active: true },
          { id: 2, code: 'KHO_BTP', name: 'Kho Bán Thành Phẩm', type: 'SEMI_FINISHED', allowed_types: ['PRODUCT'], color: 'orange', is_system: true, is_active: true },
          { id: 3, code: 'KHO_NPL', name: 'Kho Nguyên Phụ Liệu', type: 'RAW_MATERIAL', allowed_types: ['MATERIAL'], color: 'blue', is_system: true, is_active: true },
          { id: 4, code: 'KHO_LOI', name: 'Kho Hàng Lỗi', type: 'DEFECTIVE', allowed_types: ['PRODUCT'], color: 'red', is_system: true, is_active: true },
        ]),
      ),
    };

    module = await Test.createTestingModule({
      providers: [
        LookupsService,
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        { provide: getRepositoryToken(Product), useValue: mockProductRepo },
        { provide: getRepositoryToken(Customer), useValue: mockCustomerRepo },
        { provide: getRepositoryToken(Supplier), useValue: mockSupplierRepo },
        { provide: getRepositoryToken(Employee), useValue: mockEmployeeRepo },
        { provide: getRepositoryToken(Category), useValue: mockCategoryRepo },
        { provide: getRepositoryToken(Material), useValue: mockMaterialRepo },
        { provide: getRepositoryToken(Project), useValue: mockProjectRepo },
        { provide: getRepositoryToken(Task), useValue: mockTaskRepo },
        { provide: getRepositoryToken(Warehouse), useValue: mockWarehouseRepo },
        ...minimalLookupCases.map((lookup) => ({
          provide: getRepositoryToken(lookup.entity),
          useValue: {
            createQueryBuilder: jest.fn().mockReturnValue(
              createMockQueryBuilder(['row' in lookup ? lookup.row : lookup.result]),
            ),
          },
        })),
      ],
    }).compile();

    service = module.get<LookupsService>(LookupsService);
  });

  afterEach(async () => {
    await module.close();
  });

  it('matches 200 trimmed codes case-insensitively without limiting scoped results', async () => {
    const codes = Array.from({ length: 200 }, (_, i) => ` So-${i} `);
    const qb = createMockQueryBuilder(codes.map((code, id) => ({
      id, order_code: code.trim().toUpperCase(), customer_name: 'Demo 01',
      customer: id ? null : { name: 'Demo 02' }, status: 'DRAFT',
    })));
    module.get(getRepositoryToken(SalesOrder)).createQueryBuilder.mockReturnValue(qb);
    const scope = { sql: 'so.created_by = :actor', parameters: { actor: 1 } };
    const predicate = jest.fn().mockResolvedValue(scope);
    Object.assign(service, { ownerScope: { predicate } });
    const user = { id: 1 };
    const rows = await new LookupsController(service).getSalesOrders(undefined, undefined, { user }, JSON.stringify(codes));
    expect(predicate).toHaveBeenCalledWith(user, 'so');
    expect(qb.andWhere).toHaveBeenCalledWith(scope.sql, scope.parameters);
    expect(qb.where).toHaveBeenCalledWith('LOWER(TRIM(so.order_code)) IN (:...codes)', {
      codes: codes.map((_, i) => `so-${i}`),
    });
    expect(qb.leftJoin).toHaveBeenCalledWith('so.customer', 'buyer');
    expect(qb.addSelect).toHaveBeenCalledWith('buyer.name');
    expect(qb.take).not.toHaveBeenCalled();
    expect(qb.limit).not.toHaveBeenCalled();
    expect(rows).toHaveLength(200);
    expect(rows[0]).toEqual({ id: 0, code: 'SO-0', customerName: 'Demo 02', status: 'DRAFT' });
    expect(rows[1].customerName).toBe('Demo 01');
  });

  it('rejects invalid codes and batches over 200 with HTTP 400', () => {
    const controller = new LookupsController(service);
    for (const raw of ['bad', '{}', '[]', '[1]', '[" "]', ['["SO"]'], JSON.stringify(Array(201).fill('SO'))]) {
      expect(() => controller.getSalesOrders(undefined, undefined, undefined, raw)).toThrow(BadRequestException);
    }
  });

  describe.each(minimalLookupCases)('$method', (lookup) => {
    it('selects and returns only allowed fields and defaults to 20 rows', async () => {
      const controller = new LookupsController(service);
      const rows = await controller[lookup.method]();
      const qb = module.get(getRepositoryToken(lookup.entity)).createQueryBuilder.mock.results[0].value;
      expect(rows).toEqual([lookup.result]);
      expect(Object.keys(rows[0]).sort()).toEqual(Object.keys(lookup.result).sort());
      expect(qb.where).not.toHaveBeenCalled();

      if ('columns' in lookup) {
        expect(qb.select.mock.calls).toEqual([[lookup.columns]]);
        expect(qb.take).toHaveBeenCalledWith(20);
      } else {
        expect(qb.leftJoin).toHaveBeenCalledWith('po.supplier', 'supplier');
        expect(qb.select.mock.calls).toEqual([['po.id', 'id']]);
        expect(qb.addSelect.mock.calls).toEqual([
          ['po.po_code', 'code'],
          ['supplier.name', 'supplierName'],
          ['po.status', 'status'],
        ]);
        expect(qb.limit).toHaveBeenCalledWith(20);
      }
    });

    it('applies q in the query and caps limit at 50', async () => {
      const controller = new LookupsController(service);
      await controller[lookup.method](' Demo ', '100');
      const qb = module.get(getRepositoryToken(lookup.entity)).createQueryBuilder.mock.results[0].value;
      expect(qb.where.mock.calls).toEqual([[lookup.filter, { q: '%Demo%' }]]);
      expect('columns' in lookup ? qb.take : qb.limit).toHaveBeenCalledWith(50);
    });

    it('rejects invalid query parameters with HTTP 400', () => {
      const controller = new LookupsController(service);
      for (const limit of ['', 'NaN', '0', '-1', '1.5']) {
        expect(() => controller[lookup.method](undefined, limit)).toThrow(BadRequestException);
      }
      expect(() => controller[lookup.method](['Demo'] as unknown as string)).toThrow(BadRequestException);
    });
  });

  it('getUsers returns only allowed fields (id, full_name, username)', async () => {
    const res = await service.getUsers();
    expect(res).toEqual([
      { id: 1, full_name: 'Nguyen Van A', username: 'nguyenvana' },
    ]);
    expect((res[0] as any).password).toBeUndefined();
    expect((res[0] as any).group_id).toBeUndefined();
  });

  it('getProducts returns only allowed fields (id, code, sku, name, unit, category) without cost/price', async () => {
    const res = await service.getProducts();
    expect(res).toEqual([
      { id: 10, code: 'SP-001', sku: 'SP-001', name: 'Sản phẩm mẫu 01', unit: 'cái', category: 'Áo thun' },
    ]);
    expect((res[0] as any).base_price).toBeUndefined();
    expect((res[0] as any).cost_price).toBeUndefined();
    expect((res[0] as any).profit_margin).toBeUndefined();
  });

  it('getProducts with ids returns matching products including inactive ones without price/cost', async () => {
    const qb = createMockQueryBuilder([
      { id: 10, sku: 'SP-001', name: 'Sản phẩm hoạt động', unit: 'cái', category: 'Áo', is_active: true, base_price: 50000, cost_price: 20000 },
      { id: 11, sku: 'SP-002', name: 'Sản phẩm ngừng bán', unit: '', category: null, is_active: false, base_price: 80000, cost_price: 30000 },
    ]);
    mockProductRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const controller = new LookupsController(service);
    const res = await controller.getProducts(undefined, undefined, '10, 11, 10');

    expect(qb.select).toHaveBeenCalledWith(['p.id', 'p.sku', 'p.name', 'p.unit', 'p.category']);
    expect(qb.where).toHaveBeenCalledWith('p.id IN (:...ids)', { ids: [10, 11] });
    expect(qb.where).not.toHaveBeenCalledWith('p.is_active = :active', expect.anything());
    expect(qb.andWhere).not.toHaveBeenCalled();
    expect(res).toEqual([
      { id: 10, code: 'SP-001', sku: 'SP-001', name: 'Sản phẩm hoạt động', unit: 'cái', category: 'Áo' },
      { id: 11, code: 'SP-002', sku: 'SP-002', name: 'Sản phẩm ngừng bán', unit: 'cái', category: null },
    ]);
    expect((res[0] as any).base_price).toBeUndefined();
    expect((res[1] as any).cost_price).toBeUndefined();
  });

  it('getProducts rejects invalid ids format or > 200 ids with HTTP 400', async () => {
    const controller = new LookupsController(service);
    const over200 = Array.from({ length: 201 }, (_, i) => i + 1).join(',');
    for (const invalidIds of ['', '   ', '0', '1,0', '-1', '1.5', 'abc', '1,,2', '1,', over200]) {
      expect(() => controller.getProducts(undefined, undefined, invalidIds)).toThrow(BadRequestException);
    }
    expect(() => controller.getProducts(undefined, undefined, ['1', '2'] as unknown as string)).toThrow(
      BadRequestException,
    );

    const over200Arr = Array.from({ length: 201 }, (_, i) => i + 1);
    await expect(service.getProducts(undefined, undefined, over200Arr)).rejects.toThrow(BadRequestException);
    await expect(service.getProducts(undefined, undefined, [0])).rejects.toThrow(BadRequestException);
  });

  it('getMaterials returns category alongside id, code, name, unit without cost fields', async () => {
    const res = await service.getMaterials();
    expect(res).toEqual([
      { id: 60, code: 'NPL-001', name: 'Vải cotton 100%', unit: 'mét', category: 'Vải chính' },
    ]);
    expect((res[0] as any).cost_price).toBeUndefined();
    expect((res[0] as any).cost_per_unit).toBeUndefined();
  });

  it('getCustomers returns only allowed fields (id, code, name) without debt/credit', async () => {
    const res = await service.getCustomers();
    expect(res).toEqual([
      { id: 20, code: 'KH-001', name: 'Khách hàng Demo 01' },
    ]);
    expect((res[0] as any).credit_limit).toBeUndefined();
    expect((res[0] as any).current_debt).toBeUndefined();
    expect((res[0] as any).phone).toBeUndefined();
  });

  it('getSuppliers returns only allowed fields (id, code, name, type) without debt', async () => {
    const res = await service.getSuppliers();
    expect(res).toEqual([
      { id: 30, code: 'NCC-001', name: 'Nhà cung cấp Demo 01', type: 'LOGISTICS' },
    ]);
    expect((res[0] as any).debt).toBeUndefined();
  });

  it('getWarehouses returns dynamic active warehouses from catalog with optional q filtering', async () => {
    const res = await service.getWarehouses();
    expect(res.length).toBe(4);
    expect(res.map((w) => w.id)).toEqual(['KHO_TP', 'KHO_BTP', 'KHO_NPL', 'KHO_LOI']);
    expect(res[0]).toMatchObject({ id: 'KHO_TP', code: 'KHO_TP', name: 'Kho Thành Phẩm', is_system: true, is_active: true });

    const filteredQb = createMockQueryBuilder([
      { id: 3, code: 'KHO_NPL', name: 'Kho Nguyên Phụ Liệu', type: 'RAW_MATERIAL', allowed_types: ['MATERIAL'], color: 'blue', is_system: true, is_active: true },
    ]);
    mockWarehouseRepo.createQueryBuilder.mockReturnValueOnce(filteredQb);
    const filtered = await service.getWarehouses('nguyên phụ liệu');
    expect(filtered).toEqual([
      {
        id: 'KHO_NPL',
        code: 'KHO_NPL',
        name: 'Kho Nguyên Phụ Liệu',
        type: 'RAW_MATERIAL',
        allowed_types: ['MATERIAL'],
        color: 'blue',
        is_system: true,
        is_active: true,
      },
    ]);
    expect(filteredQb.andWhere).toHaveBeenCalledWith('(w.name ILIKE :q OR w.code ILIKE :q)', {
      q: '%nguyên phụ liệu%',
    });
  });

  it('getEmployees returns only id, code, full_name without salary/PII', async () => {
    const res = await service.getEmployees();
    expect(res).toEqual([
      { id: 40, code: 'NV040', full_name: 'Tran Thi B' },
    ]);
    expect((res[0] as any).base_salary).toBeUndefined();
    expect((res[0] as any).phone).toBeUndefined();
    expect((res[0] as any).address).toBeUndefined();
  });

  it('returns all active records (60 items) when q is empty (safe limit up to 5000)', async () => {
    const sixtyProducts = Array.from({ length: 60 }, (_, i) => ({
      id: i + 1,
      sku: `SP-${String(i + 1).padStart(3, '0')}`,
      name: `Sản phẩm ${i + 1}`,
      unit: 'cái',
    }));
    let capturedTake = 0;
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockImplementation((limit: number) => {
        capturedTake = limit;
        return qb;
      }),
      getMany: jest.fn().mockImplementation(() => Promise.resolve(sixtyProducts.slice(0, capturedTake))),
    };
    mockProductRepo.createQueryBuilder.mockReturnValue(qb);

    const res = await service.getProducts();
    expect(capturedTake).toBe(5000);
    expect(res.length).toBe(60);
  });

  it('limits result to <= 50 when q is provided', async () => {
    const sixtyProducts = Array.from({ length: 60 }, (_, i) => ({
      id: i + 1,
      sku: `SP-${String(i + 1).padStart(3, '0')}`,
      name: `Sản phẩm ${i + 1}`,
      unit: 'cái',
    }));
    let capturedTake = 0;
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockImplementation((limit: number) => {
        capturedTake = limit;
        return qb;
      }),
      getMany: jest.fn().mockImplementation(() => Promise.resolve(sixtyProducts.slice(0, capturedTake))),
    };
    mockProductRepo.createQueryBuilder.mockReturnValue(qb);

    const res = await service.getProducts('Sản phẩm');
    expect(capturedTake).toBe(50);
    expect(res.length).toBeLessThanOrEqual(50);
    expect(res.length).toBe(50);
  });

  it('getProjects returns only allowed fields (id, code, name, title, status) without cost/budget/tasks', async () => {
    const res = await service.getProjects();
    expect(res).toEqual([
      { id: 70, code: 'PRJ070', name: 'Dự án Mẫu Alpha', title: 'Dự án Mẫu Alpha', status: 'ACTIVE' },
    ]);
    expect((res[0] as any).budget).toBeUndefined();
    expect((res[0] as any).sales_order).toBeUndefined();
    expect((res[0] as any).sales_order_id).toBeUndefined();
    expect((res[0] as any).manager_id).toBeUndefined();
    expect((res[0] as any).created_by_id).toBeUndefined();
    expect((res[0] as any).tasks).toBeUndefined();
    expect((res[0] as any).milestones).toBeUndefined();
  });

  it('getProjectTasks returns only allowed fields (id, title) without cost/hours/assignee', async () => {
    const res = await service.getProjectTasks(70);
    expect(res).toEqual([
      { id: 80, title: 'Task Alpha 01' },
    ]);
    expect((res[0] as any).estimated_cost).toBeUndefined();
    expect((res[0] as any).actual_cost).toBeUndefined();
    expect((res[0] as any).estimated_hours).toBeUndefined();
    expect((res[0] as any).assignee).toBeUndefined();
    expect((res[0] as any).assignee_id).toBeUndefined();
    expect((res[0] as any).project_id).toBeUndefined();
  });

  it('LookupsController.getProjectTasks requires valid project_id (missing/invalid -> 400)', () => {
    const controller = new LookupsController(service);
    expect(() => controller.getProjectTasks(undefined)).toThrow(BadRequestException);
    expect(() => controller.getProjectTasks('')).toThrow(BadRequestException);
    expect(() => controller.getProjectTasks('   ')).toThrow(BadRequestException);
    expect(() => controller.getProjectTasks('abc')).toThrow(BadRequestException);
    expect(() => controller.getProjectTasks('-1')).toThrow(BadRequestException);
    expect(() => controller.getProjectTasks('0')).toThrow(BadRequestException);
  });
});
