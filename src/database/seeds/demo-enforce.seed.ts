import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { DEFAULT_GROUP_TEMPLATES } from '../../auth/default-group-templates';
import { BOM } from '../../bom/bom.entity';
import { Category } from '../../categories/category.entity';
import { PackageKey } from '../../common/packages/package.registry';
import { TenantEntitlement } from '../../common/packages/tenant-entitlement.entity';
import {
  assertValidTenantSchema,
  TenantContext,
} from '../../common/tenancy/tenant-context';
import { CustomerContact } from '../../customers/customer-contact.entity';
import { Customer, CustomerType } from '../../customers/customer.entity';
import { customerPhoneHash } from '../../customers/customer-phone-hash';
import { GoodsReceiptItem } from '../../inventory/entities/goods-receipt-item.entity';
import {
  GoodsReceipt,
  GoodsReceiptStatus,
} from '../../inventory/entities/goods-receipt.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Material } from '../../materials/material.entity';
import { Process } from '../../processes/process.entity';
import { ProductPackingSpec } from '../../products/entities/product-packing-spec.entity';
import { ProductRouting } from '../../products/product-routing.entity';
import { Product } from '../../products/product.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import {
  POStatus,
  POType,
  PurchaseOrder,
} from '../../purchasing/entities/purchase-order.entity';
import { SupplierContact } from '../../suppliers/supplier-contact.entity';
import { SupplierMaterial } from '../../suppliers/supplier-material.entity';
import { Supplier, SupplierType } from '../../suppliers/supplier.entity';
import { SystemConfig } from '../../system/system-config.entity';
import { UserGroup } from '../../users/entities/user-group.entity';
import { User } from '../../users/entities/user.entity';
import { DEFAULT_SEED_CATEGORIES } from './categories.seed';
import { DEFAULT_SYSTEM_CONFIGS } from './system.seed';

export interface RepoLike<T> {
  findOne(options: { where: any }): Promise<T | null>;
  find(options?: { where?: any }): Promise<T[]>;
  create(data: Partial<T>): T;
  save(entity: T): Promise<T>;
}

export interface DemoEnforceRepositories {
  userGroups: RepoLike<UserGroup>;
  users: RepoLike<User>;
  systemConfigs: RepoLike<SystemConfig>;
  tenantEntitlements: RepoLike<TenantEntitlement>;
  categories: RepoLike<Category>;
  customers: RepoLike<Customer>;
  customerContacts: RepoLike<CustomerContact>;
  suppliers: RepoLike<Supplier>;
  supplierContacts: RepoLike<SupplierContact>;
  materials: RepoLike<Material>;
  supplierMaterials: RepoLike<SupplierMaterial>;
  processes: RepoLike<Process>;
  products: RepoLike<Product>;
  boms: RepoLike<BOM>;
  productRoutings: RepoLike<ProductRouting>;
  productPackingSpecs: RepoLike<ProductPackingSpec>;
  inventoryStocks: RepoLike<InventoryStock>;
  purchaseOrders: RepoLike<PurchaseOrder>;
  purchaseOrderItems: RepoLike<PurchaseOrderItem>;
  goodsReceipts: RepoLike<GoodsReceipt>;
  goodsReceiptItems: RepoLike<GoodsReceiptItem>;
}

export interface DemoEnforceCliOptions {
  tenant?: string;
  yes: boolean;
  dryRun: boolean;
  grantPackages: boolean;
  allowProduction: boolean;
}

export interface ValidatedDemoEnforceConfig {
  tenantContext: TenantContext;
  dryRun: boolean;
  grantPackages: boolean;
  password: string;
}

export type PlanAction = 'CREATE' | 'UPDATE' | 'SKIP';

export interface DemoEnforcePlanItem {
  entity: string;
  identifier: string;
  action: PlanAction;
  detail?: string;
}

export interface DemoEnforceResult {
  tenant: TenantContext;
  dryRun: boolean;
  grantPackages: boolean;
  rbacMode: string;
  warnings: string[];
  missingPackages: PackageKey[];
  packagesToGrant: PackageKey[];
  plan: DemoEnforcePlanItem[];
  counts: {
    created: number;
    updated: number;
    skipped: number;
  };
}

export interface DemoAccountSpec {
  groupName: string;
  fullName: string;
  email: string;
}

export const DEMO_ENFORCE_ACCOUNTS: readonly DemoAccountSpec[] = [
  { groupName: 'Quản trị', fullName: 'Quản trị Test 01', email: 'quantri.test01@example.com' },
  { groupName: 'Kinh doanh', fullName: 'Kinh doanh Test 01', email: 'kinhdoanh.test01@example.com' },
  { groupName: 'Sản xuất', fullName: 'Sản xuất Test 01', email: 'sanxuat.test01@example.com' },
  { groupName: 'Mua hàng', fullName: 'Mua hàng Test 01', email: 'muahang.test01@example.com' },
  { groupName: 'Kho', fullName: 'Kho Test 01', email: 'kho.test01@example.com' },
  { groupName: 'Kế toán', fullName: 'Kế toán Test 01', email: 'ketoan.test01@example.com' },
  { groupName: 'Nhân sự', fullName: 'Nhân sự Test 01', email: 'nhansu.test01@example.com' },
];

export const DEMO_ENFORCE_PACKAGES: readonly PackageKey[] = [
  PackageKey.CORE,
  PackageKey.SALES,
  PackageKey.PRODUCTION,
  PackageKey.INVENTORY,
  PackageKey.FINANCE,
  PackageKey.PROJECTS,
  PackageKey.HR,
];

const DEFAULT_BCRYPT_ROUNDS = 10;

export function parseDemoEnforceArgs(argv: string[]): DemoEnforceCliOptions {
  const options: DemoEnforceCliOptions = {
    yes: false,
    dryRun: false,
    grantPackages: false,
    allowProduction: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;

    if (arg === '--tenant') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Tham số --tenant yêu cầu giá trị <schema|id>.');
      }
      options.tenant = next;
      i++;
      continue;
    }

    if (arg.startsWith('--tenant=')) {
      const val = arg.slice('--tenant='.length);
      if (!val.trim()) {
        throw new Error('Tham số --tenant yêu cầu giá trị <schema|id>.');
      }
      options.tenant = val;
      continue;
    }

    if (arg === '--yes' || arg === '-y') {
      options.yes = true;
      continue;
    }

    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }

    if (arg === '--grant-packages') {
      options.grantPackages = true;
      continue;
    }

    if (arg === '--allow-production') {
      options.allowProduction = true;
      continue;
    }

    throw new Error(`Tham số không hợp lệ: ${arg}`);
  }

  return options;
}

export function resolveTenantContext(rawTenant?: string): TenantContext {
  const trimmed = (rawTenant || '').trim();
  if (!trimmed) {
    throw new Error('Thiếu tham số bắt buộc --tenant <schema|id>.');
  }

  if (trimmed === 'default') {
    return { tenantId: 'default', schema: 'public' };
  }

  const schema = assertValidTenantSchema(trimmed);
  return {
    tenantId: schema === 'public' ? 'default' : schema,
    schema,
  };
}

export function validateDemoEnforceSafety(
  options: DemoEnforceCliOptions,
  env: Record<string, string | undefined> = process.env,
): ValidatedDemoEnforceConfig {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production' && !options.allowProduction) {
    throw new Error(
      'Từ chối chạy khi NODE_ENV=production. Hãy thêm cờ --allow-production nếu thực sự muốn chạy trên production.',
    );
  }

  const tenantContext = resolveTenantContext(options.tenant);

  if (options.grantPackages && !options.yes) {
    throw new Error(
      'Cờ --grant-packages thay đổi quyền truy cập gói của tenant nên bắt buộc phải đi kèm --yes.',
    );
  }

  if (!options.dryRun && !options.yes) {
    throw new Error(
      'Thiếu cờ xác nhận --yes. Chạy với --dry-run để xem kế hoạch trước hoặc thêm --yes để ghi dữ liệu.',
    );
  }

  const password = env.DEMO_USER_PASSWORD;
  if (typeof password !== 'string' || password.trim().length === 0) {
    throw new Error(
      'Thiếu biến môi trường DEMO_USER_PASSWORD. Vui lòng đặt DEMO_USER_PASSWORD trước khi chạy.',
    );
  }

  return {
    tenantContext,
    dryRun: options.dryRun,
    grantPackages: options.grantPackages,
    password,
  };
}

export function createDemoEnforceRepositories(
  dataSource: DataSource,
): DemoEnforceRepositories {
  return {
    userGroups: dataSource.getRepository(UserGroup),
    users: dataSource.getRepository(User),
    systemConfigs: dataSource.getRepository(SystemConfig),
    tenantEntitlements: dataSource.getRepository(TenantEntitlement),
    categories: dataSource.getRepository(Category),
    customers: dataSource.getRepository(Customer),
    customerContacts: dataSource.getRepository(CustomerContact),
    suppliers: dataSource.getRepository(Supplier),
    supplierContacts: dataSource.getRepository(SupplierContact),
    materials: dataSource.getRepository(Material),
    supplierMaterials: dataSource.getRepository(SupplierMaterial),
    processes: dataSource.getRepository(Process),
    products: dataSource.getRepository(Product),
    boms: dataSource.getRepository(BOM),
    productRoutings: dataSource.getRepository(ProductRouting),
    productPackingSpecs: dataSource.getRepository(ProductPackingSpec),
    inventoryStocks: dataSource.getRepository(InventoryStock),
    purchaseOrders: dataSource.getRepository(PurchaseOrder),
    purchaseOrderItems: dataSource.getRepository(PurchaseOrderItem),
    goodsReceipts: dataSource.getRepository(GoodsReceipt),
    goodsReceiptItems: dataSource.getRepository(GoodsReceiptItem),
  };
}

function summarizeCounts(plan: DemoEnforcePlanItem[]) {
  return {
    created: plan.filter((p) => p.action === 'CREATE').length,
    updated: plan.filter((p) => p.action === 'UPDATE').length,
    skipped: plan.filter((p) => p.action === 'SKIP').length,
  };
}

export async function seedDemoEnforce(
  repos: DemoEnforceRepositories,
  config: ValidatedDemoEnforceConfig,
): Promise<DemoEnforceResult> {
  const { tenantContext, dryRun, grantPackages, password } = config;
  const plan: DemoEnforcePlanItem[] = [];
  const warnings: string[] = [];
  const missingPackages: PackageKey[] = [];
  const packagesToGrant: PackageKey[] = [];

  const record = (
    entity: string,
    identifier: string,
    action: PlanAction,
    detail?: string,
  ) => {
    plan.push({ entity, identifier, action, detail });
  };

  async function ensureOne<T>(
    entityName: string,
    identifier: string,
    repo: RepoLike<T>,
    findWhere: Record<string, any> | null,
    buildPayload: () => Partial<T>,
    updateExisting?: (existing: T) => Partial<T> | null,
    detail?: string,
  ): Promise<T | null> {
    const existing = findWhere ? await repo.findOne({ where: findWhere }) : null;

    if (existing) {
      const patch = updateExisting ? updateExisting(existing) : null;
      if (patch && Object.keys(patch).length > 0) {
        record(entityName, identifier, 'UPDATE', detail);
        if (dryRun) return existing;
        Object.assign(existing as object, patch);
        return repo.save(existing);
      }
      record(entityName, identifier, 'SKIP', detail ?? 'đã tồn tại');
      return existing;
    }

    record(entityName, identifier, 'CREATE', detail);
    if (dryRun) return null;
    const entity = repo.create(buildPayload());
    return repo.save(entity);
  }

  // 1. Validate 7 default groups exist (never create/modify groups or permissions)
  const templateNames = new Set(DEFAULT_GROUP_TEMPLATES.map((t) => t.name));
  const groups = await repos.userGroups.find();
  const groupByName = new Map(groups.map((g) => [g.name, g]));

  const missingGroups = DEMO_ENFORCE_ACCOUNTS
    .filter((acc) => !templateNames.has(acc.groupName) || !groupByName.has(acc.groupName))
    .map((acc) => acc.groupName);

  if (missingGroups.length > 0) {
    throw new Error(
      `Tenant "${tenantContext.schema}" thiếu nhóm mẫu sẵn có: ${missingGroups.join(', ')}. Script không tự tạo mới hoặc sửa quyền nhóm.`,
    );
  }

  // 2. System configs (read-only RBAC_MODE check + missing default company configs)
  const rbacConfig = await repos.systemConfigs.findOne({ where: { key: 'RBAC_MODE' } });
  const rawRbacMode = rbacConfig?.value?.trim();
  const rbacMode = rawRbacMode ? rawRbacMode.toUpperCase() : 'UNSET (SHADOW)';

  if (rbacMode !== 'ENFORCE') {
    const warningMsg = `RBAC_MODE hiện tại là ${rbacMode} (chưa là ENFORCE). Bật ENFORCE là bước riêng, cần Owner duyệt.`;
    warnings.push(warningMsg);
    record('SystemConfig', 'RBAC_MODE', 'SKIP', warningMsg);
  } else {
    record('SystemConfig', 'RBAC_MODE', 'SKIP', 'đang là ENFORCE (chỉ đọc, không đổi)');
  }

  for (const cfg of DEFAULT_SYSTEM_CONFIGS) {
    await ensureOne(
      'SystemConfig',
      cfg.key,
      repos.systemConfigs,
      { key: cfg.key },
      () => ({ key: cfg.key, value: cfg.value }),
    );
  }

  // 3. Package entitlements (list missing by default; only write with explicit --grant-packages --yes)
  for (const pkgKey of DEMO_ENFORCE_PACKAGES) {
    const existing = await repos.tenantEntitlements.findOne({
      where: { tenant_id: 'default', package_key: pkgKey },
    });
    const isMissingOrDisabled = !existing || !existing.enabled;

    if (isMissingOrDisabled) {
      missingPackages.push(pkgKey);
    }

    if (!grantPackages) {
      if (!existing) {
        record(
          'TenantEntitlement',
          pkgKey,
          'SKIP',
          'còn thiếu — mặc định không cấp (chỉ cấp khi truyền --grant-packages --yes)',
        );
      } else if (!existing.enabled) {
        record(
          'TenantEntitlement',
          pkgKey,
          'SKIP',
          'đang tắt (enabled=false) — mặc định không bật (chỉ bật khi truyền --grant-packages --yes)',
        );
      } else {
        record('TenantEntitlement', pkgKey, 'SKIP', 'đã cấp (enabled=true)');
      }
      continue;
    }

    if (isMissingOrDisabled) {
      packagesToGrant.push(pkgKey);
    }

    await ensureOne(
      'TenantEntitlement',
      pkgKey,
      repos.tenantEntitlements,
      { tenant_id: 'default', package_key: pkgKey },
      () => ({
        tenant_id: 'default',
        package_key: pkgKey,
        enabled: true,
        valid_until: null,
        limits: null,
      }),
      (ent) => (!ent.enabled ? { enabled: true } : null),
      'enabled=true (--grant-packages)',
    );
  }

  if (!grantPackages && missingPackages.length > 0) {
    warnings.push(
      `Các gói còn thiếu chưa được cấp (${missingPackages.join(', ')}). Cấp gói thay đổi quyền truy cập tenant, cần Owner duyệt và chạy riêng với --grant-packages --yes.`,
    );
  }

  // 4. Demo users across the 7 default groups (never log password/hash)
  const existingUsers = await repos.users.find();
  const userByUsername = new Map(
    existingUsers
      .filter((u) => typeof u.username === 'string')
      .map((u) => [u.username.trim().toLowerCase(), u]),
  );
  const userByEmail = new Map(
    existingUsers
      .filter((u) => typeof u.email === 'string')
      .map((u) => [u.email.trim().toLowerCase(), u]),
  );

  const createdUsersByEmail = new Map<string, User>();

  for (const acc of DEMO_ENFORCE_ACCOUNTS) {
    const normalizedEmail = acc.email.toLowerCase();
    const existing =
      userByUsername.get(normalizedEmail) ?? userByEmail.get(normalizedEmail);
    const group = groupByName.get(acc.groupName)!;

    if (existing) {
      createdUsersByEmail.set(normalizedEmail, existing);
      record(
        'User',
        acc.email,
        'SKIP',
        `đã tồn tại (nhóm: ${acc.groupName})`,
      );
      continue;
    }

    record('User', acc.email, 'CREATE', `nhóm "${acc.groupName}" (id=${group.id})`);
    if (!dryRun) {
      // Hash password using the exact mechanism used by UsersService (bcrypt rounds = 10)
      const passwordHash = await bcrypt.hash(password, DEFAULT_BCRYPT_ROUNDS);
      const savedUser = await repos.users.save(
        repos.users.create({
          username: normalizedEmail,
          full_name: acc.fullName,
          email: normalizedEmail,
          password: passwordHash,
          is_active: true,
          group_id: group.id,
        }),
      );
      createdUsersByEmail.set(normalizedEmail, savedUser);
      userByUsername.set(normalizedEmail, savedUser);
    }
  }

  // 5. Categories (reuse DEFAULT_SEED_CATEGORIES)
  let cartonCategory: Category | null = null;
  for (const catSpec of DEFAULT_SEED_CATEGORIES) {
    const saved = await ensureOne(
      'Category',
      catSpec.code,
      repos.categories,
      { code: catSpec.code },
      () => ({ ...catSpec }),
    );
    if (catSpec.code === 'CAT_CARTON') {
      cartonCategory = saved;
    }
  }

  // 6. Customer: Khách hàng Demo 01
  const salesUser = createdUsersByEmail.get('kinhdoanh.test01@example.com');
  const customer = await ensureOne(
    'Customer',
    'KH-DEMO-01',
    repos.customers,
    { code: 'KH-DEMO-01' },
    () => ({
      code: 'KH-DEMO-01',
      name: 'Khách hàng Demo 01',
      type: CustomerType.CUSTOMER,
      tax_code: '0300000001',
      phone: '0900000001',
      phone_hash: customerPhoneHash('0900000001'),
      email: 'khachhang.demo01@example.com',
      einvoice_email: 'khachhang.demo01@example.com',
      legal_name: 'CÔNG TY KHÁCH HÀNG DEMO 01',
      legal_address: 'Số 01 Đường Demo, Phường Demo, TP. Demo',
      legal_representative: 'Đại diện Demo 01',
      address: 'Số 01 Đường Demo, Phường Demo, TP. Demo',
      province: 'TP. Demo',
      district: 'Quận Demo',
      lead_status: 'WON',
      credit_limit: 500000000,
      assigned_to_id: salesUser?.id,
      delivery_addresses: [
        {
          name: 'Chi nhánh Demo 01',
          address: 'Số 01 Đường Demo, Phường Demo, TP. Demo',
        },
      ],
    }),
    undefined,
    'Khách hàng Demo 01',
  );

  if (!customer) {
    record('CustomerContact', 'KH-DEMO-01:contact-01', 'CREATE');
  } else {
    const existingContacts = await repos.customerContacts.find({
      where: { customer: { id: customer.id } },
    });
    if (existingContacts.length > 0) {
      record('CustomerContact', 'KH-DEMO-01:contact-01', 'SKIP', 'đã tồn tại');
    } else {
      record('CustomerContact', 'KH-DEMO-01:contact-01', 'CREATE');
      if (!dryRun) {
        await repos.customerContacts.save(
          repos.customerContacts.create({
            full_name: 'Người Liên Hệ Demo 01',
            job_title: 'Phụ trách mua hàng',
            phone: '0900000001',
            email: 'khachhang.demo01@example.com',
            customer,
          }),
        );
      }
    }
  }

  // 7. Suppliers: NCC Demo NPL 01 + Xưởng Gia Công Demo 01
  const nccNpl = await ensureOne(
    'Supplier',
    'NCC-DEMO-NPL-01',
    repos.suppliers,
    { code: 'NCC-DEMO-NPL-01' },
    () => ({
      uuid: uuidv4(),
      code: 'NCC-DEMO-NPL-01',
      name: 'NCC Demo NPL 01',
      type: SupplierType.MATERIAL,
      tax_code: '0300000002',
      phone: '0900000002',
      email: 'ncc.npl01@example.com',
      legal_name: 'CÔNG TY NCC DEMO NPL 01',
      address: 'Số 02 Đường Demo, KCN Demo',
      note: 'Nhà cung cấp NPL mẫu cho kịch bản demo ENFORCE',
    }),
    undefined,
    'NCC Demo NPL 01',
  );

  if (!nccNpl) {
    record('SupplierContact', 'NCC-DEMO-NPL-01:contact-01', 'CREATE');
  } else {
    const contacts = await repos.supplierContacts.find({
      where: { supplier: { id: nccNpl.id } },
    });
    if (contacts.length > 0) {
      record('SupplierContact', 'NCC-DEMO-NPL-01:contact-01', 'SKIP', 'đã tồn tại');
    } else {
      record('SupplierContact', 'NCC-DEMO-NPL-01:contact-01', 'CREATE');
      if (!dryRun) {
        await repos.supplierContacts.save(
          repos.supplierContacts.create({
            full_name: 'Liên hệ NCC Demo 01',
            job_title: 'Phụ trách đơn hàng',
            phone_number: '0900000002',
            email: 'ncc.npl01@example.com',
            supplier: nccNpl,
          }),
        );
      }
    }
  }

  const xuongGc = await ensureOne(
    'Supplier',
    'XUONG-GC-DEMO-01',
    repos.suppliers,
    { code: 'XUONG-GC-DEMO-01' },
    () => ({
      uuid: uuidv4(),
      code: 'XUONG-GC-DEMO-01',
      name: 'Xưởng Gia Công Demo 01',
      type: SupplierType.PROCESSING,
      tax_code: '0300000003',
      phone: '0900000003',
      email: 'xuong.gc01@example.com',
      legal_name: 'XƯỞNG GIA CÔNG DEMO 01',
      address: 'Số 03 Đường Demo, Cụm CN Demo',
      note: 'Xưởng gia công mẫu cho kịch bản demo ENFORCE',
    }),
    undefined,
    'Xưởng Gia Công Demo 01',
  );

  if (!xuongGc) {
    record('SupplierContact', 'XUONG-GC-DEMO-01:contact-01', 'CREATE');
  } else {
    const contacts = await repos.supplierContacts.find({
      where: { supplier: { id: xuongGc.id } },
    });
    if (contacts.length > 0) {
      record('SupplierContact', 'XUONG-GC-DEMO-01:contact-01', 'SKIP', 'đã tồn tại');
    } else {
      record('SupplierContact', 'XUONG-GC-DEMO-01:contact-01', 'CREATE');
      if (!dryRun) {
        await repos.supplierContacts.save(
          repos.supplierContacts.create({
            full_name: 'Liên hệ Xưởng GC Demo 01',
            job_title: 'Điều phối sản xuất',
            phone_number: '0900000003',
            email: 'xuong.gc01@example.com',
            supplier: xuongGc,
          }),
        );
      }
    }
  }

  // 8. Materials (NPL-DEMO-01, NPL-DEMO-02) + Supplier price list + KHO_NPL stock
  const materialSpecs = [
    {
      code: 'NPL-DEMO-01',
      name: 'Nguyên phụ liệu Demo 01',
      category: 'Giấy Nguyên Liệu',
      unit: 'Kg',
      cost: 20000,
      initialStock: 500,
    },
    {
      code: 'NPL-DEMO-02',
      name: 'Nguyên phụ liệu Demo 02',
      category: 'Phôi Sóng',
      unit: 'm2',
      cost: 15000,
      initialStock: 500,
    },
  ];

  const materialsByCode = new Map<string, Material | null>();
  for (const m of materialSpecs) {
    const savedMat = await ensureOne(
      'Material',
      m.code,
      repos.materials,
      { code: m.code },
      () => ({
        code: m.code,
        name: m.name,
        category: m.category,
        unit: m.unit,
        cost_per_unit: m.cost,
        cost_price: m.cost,
        quantity_in_stock: m.initialStock,
        supplier_name: 'NCC Demo NPL 01',
      }),
    );
    materialsByCode.set(m.code, savedMat);

    // Default price list for NCC Demo NPL 01
    await ensureOne(
      'SupplierMaterial',
      `NCC-DEMO-NPL-01:${m.code}`,
      repos.supplierMaterials,
      nccNpl && savedMat
        ? { supplier_id: nccNpl.id, material_id: savedMat.id }
        : null,
      () => ({
        supplier_id: nccNpl!.id,
        material_id: savedMat!.id,
        price: m.cost,
        currency: 'VND',
        is_preferred: true,
      }),
    );

    // Initial stock in KHO_NPL
    await ensureOne(
      'InventoryStock',
      `KHO_NPL:${m.code}`,
      repos.inventoryStocks,
      savedMat
        ? { item_type: 'MATERIAL', item_id: savedMat.id, warehouse_code: 'KHO_NPL' }
        : null,
      () => ({
        item_type: 'MATERIAL' as const,
        item_id: savedMat!.id,
        warehouse_code: 'KHO_NPL',
        quantity: m.initialStock,
      }),
    );
  }

  // 9. Processes for SP-DEMO-01 routing
  const procSpecs = [
    {
      code: 'PROC-DEMO-01',
      name: 'In ấn Demo',
      unit: 'Cái',
      standard_cost: 15000,
      description: 'Công đoạn in ấn mẫu',
      step_order: 1,
    },
    {
      code: 'PROC-DEMO-02',
      name: 'Gia công hoàn thiện Demo',
      unit: 'Cái',
      standard_cost: 20000,
      description: 'Công đoạn gia công hoàn thiện mẫu',
      step_order: 2,
    },
  ];

  const processesByCode = new Map<string, Process | null>();
  for (const proc of procSpecs) {
    const savedProc = await ensureOne(
      'Process',
      proc.code,
      repos.processes,
      { code: proc.code },
      () => ({
        code: proc.code,
        name: proc.name,
        unit: proc.unit,
        standard_cost: proc.standard_cost,
        description: proc.description,
      }),
    );
    processesByCode.set(proc.code, savedProc);
  }

  // 10. Product SP-DEMO-01 + BOM + Routing + Packing Spec + KHO_TP stock
  const spDemo01 = await ensureOne(
    'Product',
    'SP-DEMO-01',
    repos.products,
    { sku: 'SP-DEMO-01' },
    () => ({
      sku: 'SP-DEMO-01',
      name: 'Sản phẩm Demo 01',
      category_id: cartonCategory?.id,
      category: cartonCategory?.name || 'Thùng & Hộp Carton',
      product_type: 'STANDARD',
      unit: 'Cái',
      base_price: 150000,
      cost_price: 95000,
      quantity_in_stock: 50,
      is_active: true,
      customer_description: 'Sản phẩm mẫu phục vụ demo quy trình RBAC ENFORCE',
    }),
    undefined,
    'Sản phẩm Demo 01',
  );

  const bomSpecs = [
    { materialCode: 'NPL-DEMO-01', quantity: 1.5, waste_percent: 5, note: 'Định mức mẫu NPL 01' },
    { materialCode: 'NPL-DEMO-02', quantity: 2, waste_percent: 5, note: 'Định mức mẫu NPL 02' },
  ];

  for (const b of bomSpecs) {
    const mat = materialsByCode.get(b.materialCode) ?? null;
    await ensureOne(
      'BOM',
      `SP-DEMO-01:${b.materialCode}`,
      repos.boms,
      spDemo01 && mat ? { product_id: spDemo01.id, material_id: mat.id } : null,
      () => ({
        product_id: spDemo01!.id,
        material_id: mat!.id,
        quantity: b.quantity,
        waste_percent: b.waste_percent,
        note: b.note,
      }),
    );
  }

  for (const proc of procSpecs) {
    const savedProc = processesByCode.get(proc.code) ?? null;
    await ensureOne(
      'ProductRouting',
      `SP-DEMO-01:${proc.code}`,
      repos.productRoutings,
      spDemo01 && savedProc
        ? { product_id: spDemo01.id, process_id: savedProc.id }
        : null,
      () => ({
        product_id: spDemo01!.id,
        process_id: savedProc!.id,
        supplier_id: xuongGc!.id,
        step_name: proc.name,
        cost: proc.standard_cost,
        step_order: proc.step_order,
        is_required: true,
      }),
    );
  }

  const packingSpecName = '10 cái/kiện (Demo)';
  await ensureOne(
    'ProductPackingSpec',
    `SP-DEMO-01:${packingSpecName}`,
    repos.productPackingSpecs,
    spDemo01 ? { product_id: spDemo01.id, name: packingSpecName } : null,
    () => ({
      product_id: spDemo01!.id,
      product_ids: [spDemo01!.id],
      category_id: cartonCategory?.id ?? undefined,
      category_ids: cartonCategory?.id ? [cartonCategory.id] : [],
      name: packingSpecName,
      package_type: 'Thùng carton',
      quantity_per_package: 10,
      length_cm: 40,
      width_cm: 30,
      height_cm: 20,
      weight_gram: 2000,
      volumetric_weight_gram: 4000,
      note: 'Quy cách đóng gói mẫu demo',
      is_default: true,
    }),
  );

  await ensureOne(
    'InventoryStock',
    'KHO_TP:SP-DEMO-01',
    repos.inventoryStocks,
    spDemo01
      ? { item_type: 'PRODUCT', item_id: spDemo01.id, warehouse_code: 'KHO_TP' }
      : null,
    () => ({
      item_type: 'PRODUCT' as const,
      item_id: spDemo01!.id,
      warehouse_code: 'KHO_TP',
      quantity: 50,
    }),
  );

  // 11. Backup PO (ORDERED) + Draft GoodsReceipt (DRAFT) for Steps 09-10
  const npl01 = materialsByCode.get('NPL-DEMO-01') ?? null;
  const poDemo = await ensureOne(
    'PurchaseOrder',
    'PO-DEMO-ENFORCE-01',
    repos.purchaseOrders,
    { po_code: 'PO-DEMO-ENFORCE-01' },
    () => ({
      po_code: 'PO-DEMO-ENFORCE-01',
      uuid: uuidv4(),
      status: POStatus.ORDERED,
      type: POType.MATERIAL,
      supplier_id: nccNpl!.id,
      total_amount: 2000000,
      paid_amount: 0,
      note: 'PO mẫu đã đặt hàng để demo Bước 09-10 (Kho xác nhận nhập kho)',
    }),
  );

  let poDemoItem: PurchaseOrderItem | null = null;
  if (!poDemo || !npl01) {
    record('PurchaseOrderItem', 'PO-DEMO-ENFORCE-01:NPL-DEMO-01', 'CREATE');
  } else {
    poDemoItem = await ensureOne(
      'PurchaseOrderItem',
      'PO-DEMO-ENFORCE-01:NPL-DEMO-01',
      repos.purchaseOrderItems,
      { purchase_order: { id: poDemo.id }, material_id: npl01.id },
      () => ({
        purchase_order: poDemo,
        material_id: npl01.id,
        description: 'Nguyên phụ liệu Demo 01 (NPL-DEMO-01)',
        quantity: 100,
        unit_price: 20000,
        subtotal: 2000000,
      }),
    );
  }

  const grDemo = await ensureOne(
    'GoodsReceipt',
    'PNK-DEMO-ENFORCE-01',
    repos.goodsReceipts,
    { code: 'PNK-DEMO-ENFORCE-01' },
    () => ({
      code: 'PNK-DEMO-ENFORCE-01',
      po_id: poDemo!.id,
      status: GoodsReceiptStatus.DRAFT,
      note: 'Phiếu nhập kho nháp chuẩn bị sẵn cho Kho Test 01 ở Bước 10',
    }),
  );

  if (!grDemo || !npl01 || !poDemoItem) {
    record('GoodsReceiptItem', 'PNK-DEMO-ENFORCE-01:NPL-DEMO-01', 'CREATE');
  } else {
    await ensureOne(
      'GoodsReceiptItem',
      'PNK-DEMO-ENFORCE-01:NPL-DEMO-01',
      repos.goodsReceiptItems,
      { receipt_id: grDemo.id, material_id: npl01.id },
      () => ({
        receipt: grDemo,
        receipt_id: grDemo.id,
        material_id: npl01.id,
        po_item_id: poDemoItem!.id,
        quantity: 100,
      }),
    );
  }

  return {
    tenant: tenantContext,
    dryRun,
    grantPackages,
    rbacMode,
    warnings,
    missingPackages,
    packagesToGrant,
    plan,
    counts: summarizeCounts(plan),
  };
}

/**
 * Format seed plan, RBAC_MODE warnings, and package entitlement summary for CLI output.
 */
export function formatDemoEnforceReport(result: DemoEnforceResult): string[] {
  const lines: string[] = [];

  lines.push(`RBAC_MODE hiện tại: ${result.rbacMode}`);

  if (result.grantPackages) {
    if (result.packagesToGrant.length > 0) {
      lines.push(
        `Danh sách gói ${result.dryRun ? 'dự kiến' : 'sẽ'} cấp (--grant-packages): ${result.packagesToGrant.join(', ')}`,
      );
    } else {
      lines.push('Danh sách gói cần cấp (--grant-packages): không có (đã đủ gói).');
    }
  } else if (result.missingPackages.length > 0) {
    lines.push(
      `Gói còn thiếu (chỉ liệt kê, không tự cấp): ${result.missingPackages.join(', ')}`,
    );
  } else {
    lines.push('Gói tính năng: đã có đủ các gói demo.');
  }

  for (const warning of result.warnings) {
    lines.push(`[CẢNH BÁO] ${warning}`);
  }

  for (const item of result.plan) {
    const prefix = result.dryRun ? '[DRY-RUN] ' : '';
    const suffix = item.detail ? ` (${item.detail})` : '';
    lines.push(`${prefix}[${item.action}] ${item.entity}: ${item.identifier}${suffix}`);
  }

  lines.push('----------------------------------------------------');
  lines.push(
    `Tổng kết (${result.dryRun ? 'DRY-RUN' : 'APPLIED'}): CREATE=${result.counts.created}, UPDATE=${result.counts.updated}, SKIP=${result.counts.skipped}`,
  );

  return lines;
}
