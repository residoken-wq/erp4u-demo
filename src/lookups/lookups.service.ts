import { SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Product } from '../products/product.entity';
import { Customer } from '../customers/customer.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { Employee } from '../hr/entities/employee.entity';
import { Category } from '../categories/category.entity';
import { Material } from '../materials/material.entity';
import { Project } from '../projects/entities/project.entity';
import { Task } from '../tasks/task.entity';
import { CashAccount } from '../finance/entities/cash-account.entity';
import { maskAccountNumber } from '../finance/cash-account.utils';
import { Warehouse, WarehouseItemType, WarehouseType } from '../inventory/entities/warehouse.entity';
import { SalesOrder } from '../sales/sales-order.entity';
import { UserGroup } from '../users/entities/user-group.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { Process } from '../processes/process.entity';
import { ProductionFulfillmentOrder } from '../planning/pfo.entity';

export interface UserLookupItem {
  id: number;
  full_name: string;
  username: string;
}

export interface ProductLookupItem {
  id: number;
  code: string;
  sku: string;
  name: string;
  unit: string;
  category: string | null;
}

export interface CustomerLookupItem {
  id: number;
  code: string;
  name: string;
}

export interface SupplierLookupItem {
  id: number;
  code: string;
  name: string;
  type?: string;
}

export interface WarehouseLookupItem {
  id: string;
  code: string;
  name: string;
  type?: string;
  allowed_types?: WarehouseItemType[];
  color?: string | null;
  is_system?: boolean;
  is_active?: boolean;
}

export interface EmployeeLookupItem {
  id: number;
  code: string;
  full_name: string;
}

export interface CategoryLookupItem {
  id: number;
  name: string;
}

export interface MaterialLookupItem {
  id: number;
  code: string;
  name: string;
  unit: string;
  category: string | null;
}

export interface ProjectLookupItem {
  id: number;
  code: string;
  name: string;
  title: string;
  status?: string;
}

export interface ProjectTaskLookupItem {
  id: number;
  title: string;
}

export interface CashAccountLookupItem {
  id: number;
  code: string;
  name: string;
  type: string;
  bank_name: string | null;
  account_number_masked: string | null;
  is_default: boolean;
}

function resolveTake(q?: string, limit?: number): number {
  const hasQuery = Boolean(q && q.trim());
  if (hasQuery) {
    if (limit && !isNaN(limit)) {
      return Math.min(Math.max(limit, 1), 50);
    }
    return 50;
  }
  if (limit && !isNaN(limit)) {
    return Math.min(Math.max(limit, 1), 5000);
  }
  return 5000;
}

@Injectable()
export class LookupsService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
    @InjectRepository(Supplier)
    private readonly supplierRepo: Repository<Supplier>,
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    @InjectRepository(Category)
    private readonly categoryRepo: Repository<Category>,
    @InjectRepository(Material)
    private readonly materialRepo: Repository<Material>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(Task)
    private readonly taskRepo: Repository<Task>,
    @InjectRepository(Warehouse)
    private readonly warehouseRepo: Repository<Warehouse>,
    @InjectRepository(SalesOrder)
    private readonly salesOrderRepo: Repository<SalesOrder>,
    @InjectRepository(UserGroup)
    private readonly userGroupRepo: Repository<UserGroup>,
    @InjectRepository(PurchaseOrder)
    private readonly purchaseOrderRepo: Repository<PurchaseOrder>,
    @InjectRepository(Process)
    private readonly processRepo: Repository<Process>,
    @InjectRepository(ProductionFulfillmentOrder)
    private readonly pfoRepo: Repository<ProductionFulfillmentOrder>,
    @Optional()
    @InjectRepository(CashAccount)
    private readonly cashAccountRepo?: Repository<CashAccount>,
    @Optional() private readonly ownerScope?: SalesOwnerScopeService,
  ) {}

  async getSalesOrders(q?: string, limit = 20, actor?: ScopeActor | null, codes?: string[]) {
    const qb = this.salesOrderRepo.createQueryBuilder('so')
      .select(['so.id', 'so.order_code', 'so.customer_name', 'so.status']);

    if (codes) {
      qb.leftJoin('so.customer', 'buyer').addSelect('buyer.name')
        .where('LOWER(TRIM(so.order_code)) IN (:...codes)', { codes: codes.map(code => code.trim().toLowerCase()) });
    } else if (q?.trim()) {
      qb.where('(so.order_code ILIKE :q OR so.customer_name ILIKE :q)', { q: `%${q.trim()}%` });
    }

    const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'so') : null;
    if (scope) qb.andWhere(scope.sql, scope.parameters);
    qb.orderBy('so.id', 'DESC');
    if (!codes) qb.take(Math.min(limit, 50));
    const orders = await qb.getMany();
    return orders.map(({ id, order_code, customer_name, customer, status }) => ({
      id, code: order_code, customerName: (codes && customer?.name) || customer_name, status,
    }));
  }

  async getUserGroups(q?: string, limit = 20) {
    const qb = this.userGroupRepo.createQueryBuilder('g').select(['g.id', 'g.name']);

    if (q?.trim()) {
      qb.where('g.name ILIKE :q', { q: `%${q.trim()}%` });
    }

    const groups = await qb.orderBy('g.id', 'ASC').take(Math.min(limit, 50)).getMany();
    return groups.map(({ id, name }) => ({ id, name }));
  }

  async getPurchaseOrders(q?: string, limit = 20) {
    const qb = this.purchaseOrderRepo.createQueryBuilder('po')
      .leftJoin('po.supplier', 'supplier')
      .select('po.id', 'id')
      .addSelect('po.po_code', 'code')
      .addSelect('supplier.name', 'supplierName')
      .addSelect('po.status', 'status');

    if (q?.trim()) {
      qb.where('(po.po_code ILIKE :q OR supplier.name ILIKE :q)', { q: `%${q.trim()}%` });
    }

    // Joining a single supplier preserves one row per order.
    return qb.orderBy('po.id', 'DESC').limit(Math.min(limit, 50)).getRawMany<{
      id: number;
      code: string;
      supplierName: string | null;
      status: PurchaseOrder['status'];
    }>();
  }

  async getProcesses(q?: string, limit = 20) {
    const qb = this.processRepo.createQueryBuilder('p').select(['p.id', 'p.code', 'p.name']);

    if (q?.trim()) {
      qb.where('(p.code ILIKE :q OR p.name ILIKE :q)', { q: `%${q.trim()}%` });
    }

    const processes = await qb.orderBy('p.id', 'ASC').take(Math.min(limit, 50)).getMany();
    return processes.map(({ id, code, name }) => ({ id, code, name }));
  }

  async getPfos(q?: string, limit = 20) {
    const qb = this.pfoRepo.createQueryBuilder('pfo').select(['pfo.id', 'pfo.code', 'pfo.status']);

    if (q?.trim()) {
      qb.where('pfo.code ILIKE :q', { q: `%${q.trim()}%` });
    }

    const pfos = await qb.orderBy('pfo.id', 'DESC').take(Math.min(limit, 50)).getMany();
    return pfos.map(({ id, code, status }) => ({ id, code, status }));
  }

  async getUsers(q?: string, limit?: number): Promise<UserLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.userRepo
      .createQueryBuilder('u')
      .select(['u.id', 'u.full_name', 'u.username'])
      .where('u.is_active = :active', { active: true });

    if (q && q.trim()) {
      qb.andWhere('(u.full_name ILIKE :q OR u.username ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('u.full_name', 'ASC').take(take);
    const users = await qb.getMany();
    return users.map((u) => ({
      id: u.id,
      full_name: u.full_name || u.username,
      username: u.username,
    }));
  }

  private toProductLookupItem(p: Product): ProductLookupItem {
    return {
      id: p.id,
      code: p.sku,
      sku: p.sku,
      name: p.name,
      unit: p.unit || 'cái',
      category: p.category || null,
    };
  }

  async getProducts(q?: string, limit?: number, ids?: number[]): Promise<ProductLookupItem[]> {
    if (ids !== undefined) {
      if (
        !Array.isArray(ids) ||
        ids.length > 200 ||
        ids.some((id) => !Number.isSafeInteger(id) || id < 1)
      ) {
        throw new BadRequestException('ids phải gồm tối đa 200 số nguyên dương');
      }
      if (ids.length === 0) return [];

      // Include inactive products so existing selections retain their display labels.
      const products = await this.productRepo
        .createQueryBuilder('p')
        .select(['p.id', 'p.sku', 'p.name', 'p.unit', 'p.category'])
        .where('p.id IN (:...ids)', { ids })
        .orderBy('p.name', 'ASC')
        .getMany();
      return products.map((p) => this.toProductLookupItem(p));
    }

    const take = resolveTake(q, limit);
    const qb = this.productRepo
      .createQueryBuilder('p')
      .select(['p.id', 'p.sku', 'p.name', 'p.unit', 'p.category'])
      .where('p.is_active = :active', { active: true });

    if (q && q.trim()) {
      qb.andWhere('(p.name ILIKE :q OR p.sku ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('p.name', 'ASC').take(take);
    const products = await qb.getMany();
    return products.map((p) => this.toProductLookupItem(p));
  }

  async getCustomers(q?: string, limit?: number, actor?: ScopeActor | null): Promise<CustomerLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.customerRepo
      .createQueryBuilder('c')
      .select(['c.id', 'c.code', 'c.name'])
      // DEL-SOFT: khách hàng ngừng sử dụng không hiện trong ô chọn
      .where('c.is_active = :active', { active: true });

    if (q && q.trim()) {
      qb.andWhere('(c.name ILIKE :q OR c.code ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'c') : null;
    if (scope) qb.andWhere(scope.sql, scope.parameters);
    qb.orderBy('c.name', 'ASC').take(take);
    const customers = await qb.getMany();
    return customers.map((c) => ({
      id: c.id,
      code: c.code || '',
      name: c.name,
    }));
  }

  async getSuppliers(
    q?: string,
    limit?: number,
    type?: string,
  ): Promise<SupplierLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.supplierRepo
      .createQueryBuilder('s')
      .select(['s.id', 's.code', 's.name', 's.type'])
      // DEL-SOFT: NCC ngừng sử dụng không hiện trong ô chọn
      .where('s.is_active = :active', { active: true });

    if (type && type.trim()) {
      qb.andWhere('s.type = :type', { type: type.trim() });
    }

    if (q && q.trim()) {
      qb.andWhere('(s.name ILIKE :q OR s.code ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('s.name', 'ASC').take(take);
    const suppliers = await qb.getMany();
    return suppliers.map((s) => ({
      id: s.id,
      code: s.code || '',
      name: s.name,
      type: s.type,
    }));
  }

  async getWarehouses(
    q?: string,
    limit?: number,
    includeInactive: boolean = false,
    includeSample: boolean = false,
  ): Promise<WarehouseLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.warehouseRepo
      .createQueryBuilder('w')
      .select([
        'w.id',
        'w.code',
        'w.name',
        'w.type',
        'w.allowed_types',
        'w.color',
        'w.is_system',
        'w.is_active',
        'w.sort_order',
      ]);

    if (!includeInactive) {
      qb.andWhere('w.is_active = :active', { active: true });
    }
    if (!includeSample) {
      qb.andWhere('w.type != :sampleType', { sampleType: WarehouseType.SAMPLE });
    }
    if (q && q.trim()) {
      qb.andWhere('(w.name ILIKE :q OR w.code ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('w.is_system', 'DESC')
      .addOrderBy('w.sort_order', 'ASC')
      .addOrderBy('w.name', 'ASC')
      .take(take);

    const warehouses = await qb.getMany();
    return warehouses.map((w) => ({
      id: w.code,
      code: w.code,
      name: w.name,
      type: w.type,
      allowed_types: w.allowed_types,
      color: w.color,
      is_system: w.is_system,
      is_active: w.is_active,
    }));
  }

  async getEmployees(q?: string, limit?: number): Promise<EmployeeLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.employeeRepo
      .createQueryBuilder('e')
      .select(['e.id', 'e.full_name'])
      .where('e.is_active = :active', { active: true });

    if (q && q.trim()) {
      qb.andWhere('e.full_name ILIKE :q', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('e.full_name', 'ASC').take(take);
    const employees = await qb.getMany();
    return employees.map((e) => ({
      id: e.id,
      code: 'NV' + String(e.id).padStart(3, '0'),
      full_name: e.full_name,
    }));
  }

  async getCategories(q?: string, limit?: number): Promise<CategoryLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.categoryRepo.createQueryBuilder('c').select(['c.id', 'c.name']);

    if (q && q.trim()) {
      qb.where('c.name ILIKE :q', { q: `%${q.trim()}%` });
    }

    qb.orderBy('c.name', 'ASC').take(take);
    const categories = await qb.getMany();
    return categories.map((c) => ({
      id: c.id,
      name: c.name,
    }));
  }

  async getMaterials(q?: string, limit?: number): Promise<MaterialLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.materialRepo
      .createQueryBuilder('m')
      .select(['m.id', 'm.code', 'm.name', 'm.unit', 'm.category', 'm.material_type'])
      // DEL-SOFT: vật tư ngừng sử dụng không hiện trong ô chọn
      .where('m.is_active = :active', { active: true });

    if (q && q.trim()) {
      qb.andWhere('(m.name ILIKE :q OR m.code ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('m.name', 'ASC').take(take);
    const materials = await qb.getMany();
    return materials.map((m) => ({
      id: m.id,
      code: m.code || '',
      name: m.name,
      unit: m.unit || 'cái',
      category: m.category || m.material_type || null,
    }));
  }

  async getProjects(q?: string, limit?: number): Promise<ProjectLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.projectRepo
      .createQueryBuilder('p')
      .select(['p.id', 'p.title', 'p.status']);

    if (q && q.trim()) {
      qb.where('p.title ILIKE :q', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('p.title', 'ASC').take(take);
    const projects = await qb.getMany();
    return projects.map((p) => ({
      id: p.id,
      code: 'PRJ' + String(p.id).padStart(3, '0'),
      name: p.title,
      title: p.title,
      status: p.status,
    }));
  }

  async getProjectTasks(
    projectId: number,
    q?: string,
    limit?: number,
  ): Promise<ProjectTaskLookupItem[]> {
    const take = resolveTake(q, limit);
    const qb = this.taskRepo
      .createQueryBuilder('t')
      .select(['t.id', 't.title'])
      .where('t.project_id = :projectId', { projectId });

    if (q && q.trim()) {
      qb.andWhere('t.title ILIKE :q', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('t.id', 'ASC').take(take);
    const tasks = await qb.getMany();
    return tasks.map((t) => ({
      id: t.id,
      title: t.title,
    }));
  }

  async getCashAccounts(q?: string, limit?: number): Promise<CashAccountLookupItem[]> {
    if (!this.cashAccountRepo) return [];
    const take = resolveTake(q, limit);
    const qb = this.cashAccountRepo
      .createQueryBuilder('a')
      .select([
        'a.id',
        'a.code',
        'a.name',
        'a.type',
        'a.bank_name',
        'a.account_number',
        'a.is_default',
        'a.is_system',
        'a.sort_order',
      ])
      .where('a.is_active = :active', { active: true })
      .andWhere('a.is_system = :isSystem', { isSystem: false })
      .andWhere('a.type != :unclassified', { unclassified: 'UNCLASSIFIED' });

    if (q && q.trim()) {
      qb.andWhere('(a.name ILIKE :q OR a.code ILIKE :q OR a.bank_name ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    qb.orderBy('a.is_default', 'DESC')
      .addOrderBy('a.sort_order', 'ASC')
      .addOrderBy('a.id', 'ASC')
      .take(take);
    const accounts = await qb.getMany();
    return accounts.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
      bank_name: a.bank_name ?? null,
      account_number_masked: maskAccountNumber(a.account_number),
      is_default: Boolean(a.is_default),
    }));
  }
}
