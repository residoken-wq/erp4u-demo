import * as bcrypt from 'bcrypt';
import { DEFAULT_GROUP_TEMPLATES } from '../../../auth/default-group-templates';
import {
  DEMO_ENFORCE_ACCOUNTS,
  DEMO_ENFORCE_PACKAGES,
  DemoEnforceRepositories,
  formatDemoEnforceReport,
  parseDemoEnforceArgs,
  RepoLike,
  resolveTenantContext,
  seedDemoEnforce,
  validateDemoEnforceSafety,
} from '../demo-enforce.seed';
import { DEFAULT_SYSTEM_CONFIGS } from '../system.seed';

function matchesWhere(item: Record<string, any>, where: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(where)) {
    const actual = item[key];
    if (
      expected !== null &&
      typeof expected === 'object' &&
      !Array.isArray(expected) &&
      !(expected instanceof Date)
    ) {
      if (!actual || typeof actual !== 'object' || !matchesWhere(actual, expected)) {
        return false;
      }
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

class InMemoryRepo<T extends Record<string, any>> implements RepoLike<T> {
  private nextId = 1;
  readonly items: T[] = [];
  readonly saveSpy = jest.fn(async (entity: T): Promise<T> => {
    const existingIdx =
      entity.id !== undefined
        ? this.items.findIndex((i) => i.id === entity.id)
        : -1;

    if (existingIdx >= 0) {
      this.items[existingIdx] = { ...this.items[existingIdx], ...entity };
      return this.items[existingIdx];
    }

    const saved = {
      ...entity,
      id: entity.id ?? this.nextId++,
    } as T;
    this.items.push(saved);
    return saved;
  });

  constructor(initial: T[] = []) {
    for (const item of initial) {
      this.items.push({ ...item });
      if (typeof item.id === 'number' && item.id >= this.nextId) {
        this.nextId = item.id + 1;
      }
    }
  }

  async findOne(options: { where: any }): Promise<T | null> {
    const found = this.items.find((item) => matchesWhere(item, options.where));
    return found ?? null;
  }

  async find(options?: { where?: any }): Promise<T[]> {
    if (!options?.where) {
      return [...this.items];
    }
    return this.items.filter((item) => matchesWhere(item, options.where));
  }

  create(data: Partial<T>): T {
    return { ...data } as T;
  }

  save(entity: T): Promise<T> {
    return this.saveSpy(entity);
  }
}

function createMockRepositories(options?: {
  omitGroupName?: string;
  initialConfigs?: any[];
  initialEntitlements?: any[];
}): DemoEnforceRepositories & {
  _stores: Record<string, InMemoryRepo<any>>;
} {
  const initialGroups = DEFAULT_GROUP_TEMPLATES
    .filter((t) => t.name !== options?.omitGroupName)
    .map((t, index) => ({
      id: index + 10,
      name: t.name,
      description: t.description,
    }));

  const _stores = {
    userGroups: new InMemoryRepo<any>(initialGroups),
    users: new InMemoryRepo<any>(),
    systemConfigs: new InMemoryRepo<any>(options?.initialConfigs ?? []),
    tenantEntitlements: new InMemoryRepo<any>(options?.initialEntitlements ?? []),
    categories: new InMemoryRepo<any>(),
    customers: new InMemoryRepo<any>(),
    customerContacts: new InMemoryRepo<any>(),
    suppliers: new InMemoryRepo<any>(),
    supplierContacts: new InMemoryRepo<any>(),
    materials: new InMemoryRepo<any>(),
    supplierMaterials: new InMemoryRepo<any>(),
    processes: new InMemoryRepo<any>(),
    products: new InMemoryRepo<any>(),
    boms: new InMemoryRepo<any>(),
    productRoutings: new InMemoryRepo<any>(),
    productPackingSpecs: new InMemoryRepo<any>(),
    inventoryStocks: new InMemoryRepo<any>(),
    purchaseOrders: new InMemoryRepo<any>(),
    purchaseOrderItems: new InMemoryRepo<any>(),
    goodsReceipts: new InMemoryRepo<any>(),
    goodsReceiptItems: new InMemoryRepo<any>(),
  };

  return {
    ..._stores,
    _stores,
  };
}

describe('demo-enforce.seed (DEMO-SEED1 / DEMO-SEED1b)', () => {
  const TEST_PASSWORD = 'DemoTestPassword!2026';

  describe('CLI argument parsing & safety validation', () => {
    it('parses --tenant, --yes, --dry-run, --grant-packages, --allow-production flags', () => {
      expect(
        parseDemoEnforceArgs(['--tenant', 'demo_schema', '--yes']),
      ).toEqual({
        tenant: 'demo_schema',
        yes: true,
        dryRun: false,
        grantPackages: false,
        allowProduction: false,
      });

      expect(
        parseDemoEnforceArgs([
          '--tenant=public',
          '--dry-run',
          '--grant-packages',
          '--allow-production',
        ]),
      ).toEqual({
        tenant: 'public',
        yes: false,
        dryRun: true,
        grantPackages: true,
        allowProduction: true,
      });
    });

    it('rejects missing --tenant parameter', () => {
      expect(() =>
        validateDemoEnforceSafety(
          { yes: true, dryRun: false, grantPackages: false, allowProduction: false },
          { NODE_ENV: 'development', DEMO_USER_PASSWORD: TEST_PASSWORD },
        ),
      ).toThrow(/--tenant/);
    });

    it('rejects missing --yes when not running in --dry-run mode', () => {
      expect(() =>
        validateDemoEnforceSafety(
          {
            tenant: 'public',
            yes: false,
            dryRun: false,
            grantPackages: false,
            allowProduction: false,
          },
          { NODE_ENV: 'development', DEMO_USER_PASSWORD: TEST_PASSWORD },
        ),
      ).toThrow(/--yes/);
    });

    it('rejects --grant-packages when --yes is missing (including in --dry-run mode)', () => {
      expect(() =>
        validateDemoEnforceSafety(
          {
            tenant: 'public',
            yes: false,
            dryRun: false,
            grantPackages: true,
            allowProduction: false,
          },
          { NODE_ENV: 'development', DEMO_USER_PASSWORD: TEST_PASSWORD },
        ),
      ).toThrow(/--yes/);

      expect(() =>
        validateDemoEnforceSafety(
          {
            tenant: 'public',
            yes: false,
            dryRun: true,
            grantPackages: true,
            allowProduction: false,
          },
          { NODE_ENV: 'development', DEMO_USER_PASSWORD: TEST_PASSWORD },
        ),
      ).toThrow(/--yes/);

      const allowed = validateDemoEnforceSafety(
        {
          tenant: 'public',
          yes: true,
          dryRun: false,
          grantPackages: true,
          allowProduction: false,
        },
        { NODE_ENV: 'development', DEMO_USER_PASSWORD: TEST_PASSWORD },
      );
      expect(allowed.grantPackages).toBe(true);
    });

    it('rejects missing or blank DEMO_USER_PASSWORD', () => {
      expect(() =>
        validateDemoEnforceSafety(
          {
            tenant: 'public',
            yes: true,
            dryRun: false,
            grantPackages: false,
            allowProduction: false,
          },
          { NODE_ENV: 'development' },
        ),
      ).toThrow(/DEMO_USER_PASSWORD/);

      expect(() =>
        validateDemoEnforceSafety(
          {
            tenant: 'public',
            yes: true,
            dryRun: false,
            grantPackages: false,
            allowProduction: false,
          },
          { NODE_ENV: 'development', DEMO_USER_PASSWORD: '   ' },
        ),
      ).toThrow(/DEMO_USER_PASSWORD/);
    });

    it('refuses NODE_ENV=production without --allow-production and allows with flag', () => {
      expect(() =>
        validateDemoEnforceSafety(
          {
            tenant: 'public',
            yes: true,
            dryRun: false,
            grantPackages: false,
            allowProduction: false,
          },
          { NODE_ENV: 'production', DEMO_USER_PASSWORD: TEST_PASSWORD },
        ),
      ).toThrow(/production/i);

      const validated = validateDemoEnforceSafety(
        {
          tenant: 'tenant_demo',
          yes: true,
          dryRun: false,
          grantPackages: false,
          allowProduction: true,
        },
        { NODE_ENV: 'production', DEMO_USER_PASSWORD: TEST_PASSWORD },
      );
      expect(validated.tenantContext).toEqual({
        tenantId: 'tenant_demo',
        schema: 'tenant_demo',
      });
    });

    it('resolves "default" tenant to public schema and rejects invalid schema names', () => {
      expect(resolveTenantContext('default')).toEqual({
        tenantId: 'default',
        schema: 'public',
      });
      expect(() => resolveTenantContext('invalid-schema!')).toThrow(/Invalid tenant schema/);
    });
  });

  describe('seedDemoEnforce execution', () => {
    it('dry-run prints plan and performs ZERO writes across all repositories (even with grantPackages=true)', async () => {
      const repos = createMockRepositories();
      const result = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: true,
        grantPackages: false,
        password: TEST_PASSWORD,
      });

      expect(result.dryRun).toBe(true);
      expect(result.counts.created).toBeGreaterThan(0);
      expect(result.missingPackages).toEqual([...DEMO_ENFORCE_PACKAGES]);

      for (const store of Object.values(repos._stores)) {
        expect(store.saveSpy).not.toHaveBeenCalled();
      }
      expect(repos._stores.users.items).toHaveLength(0);
      expect(repos._stores.products.items).toHaveLength(0);
      expect(repos._stores.systemConfigs.items).toHaveLength(0);
      expect(repos._stores.tenantEntitlements.items).toHaveLength(0);

      // Dry-run with --grant-packages --yes also performs ZERO writes
      const dryRunGrant = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: true,
        grantPackages: true,
        password: TEST_PASSWORD,
      });
      expect(dryRunGrant.packagesToGrant).toEqual([...DEMO_ENFORCE_PACKAGES]);
      for (const store of Object.values(repos._stores)) {
        expect(store.saveSpy).not.toHaveBeenCalled();
      }
      expect(repos._stores.tenantEntitlements.items).toHaveLength(0);

      // Password must never appear anywhere in the plan output
      const serializedPlan = JSON.stringify(result.plan);
      expect(serializedPlan).not.toContain(TEST_PASSWORD);
    });

    it('without --grant-packages: never writes RBAC_MODE or TenantEntitlement, only seeds missing default company configs', async () => {
      const repos = createMockRepositories({
        initialConfigs: [
          { key: 'COMPANY_NAME', value: 'Tên công ty đã tùy chỉnh' },
        ],
        initialEntitlements: [
          { tenant_id: 'default', package_key: 'CORE', enabled: true },
        ],
      });

      const result = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: false,
        grantPackages: false,
        password: TEST_PASSWORD,
      });

      // Must NOT create or update RBAC_MODE
      expect(
        repos._stores.systemConfigs.items.find((c) => c.key === 'RBAC_MODE'),
      ).toBeUndefined();

      // Keeps existing company config untouched and creates only missing defaults
      expect(
        repos._stores.systemConfigs.items.find((c) => c.key === 'COMPANY_NAME')?.value,
      ).toBe('Tên công ty đã tùy chỉnh');
      expect(repos._stores.systemConfigs.items).toHaveLength(DEFAULT_SYSTEM_CONFIGS.length);

      // Must NOT write any TenantEntitlement
      expect(repos._stores.tenantEntitlements.saveSpy).not.toHaveBeenCalled();
      expect(repos._stores.tenantEntitlements.items).toHaveLength(1);

      // Missing packages are listed in result and plan
      const expectedMissing = DEMO_ENFORCE_PACKAGES.filter((p) => p !== 'CORE');
      expect(result.missingPackages).toEqual(expectedMissing);
      expect(result.packagesToGrant).toEqual([]);
      for (const pkg of expectedMissing) {
        const planEntry = result.plan.find(
          (item) => item.entity === 'TenantEntitlement' && item.identifier === pkg,
        );
        expect(planEntry).toBeDefined();
        expect(planEntry?.action).toBe('SKIP');
      }
    });

    it('when RBAC_MODE is SHADOW: emits warning in result and report and never modifies RBAC_MODE', async () => {
      const repos = createMockRepositories({
        initialConfigs: [{ key: 'RBAC_MODE', value: 'SHADOW' }],
      });

      const result = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: false,
        grantPackages: false,
        password: TEST_PASSWORD,
      });

      expect(result.rbacMode).toBe('SHADOW');
      expect(
        repos._stores.systemConfigs.items.find((c) => c.key === 'RBAC_MODE')?.value,
      ).toBe('SHADOW');

      const rbacPlanItem = result.plan.find(
        (p) => p.entity === 'SystemConfig' && p.identifier === 'RBAC_MODE',
      );
      expect(rbacPlanItem?.action).toBe('SKIP');
      expect(rbacPlanItem?.detail).toContain('Bật ENFORCE là bước riêng, cần Owner duyệt');

      expect(
        result.warnings.some((w) =>
          w.includes('Bật ENFORCE là bước riêng, cần Owner duyệt'),
        ),
      ).toBe(true);

      const reportText = formatDemoEnforceReport(result).join('\n');
      expect(reportText).toContain('SHADOW');
      expect(reportText).toContain('Bật ENFORCE là bước riêng, cần Owner duyệt');
    });

    it('with --grant-packages --yes: grants only missing/disabled packages and prints package list, without touching RBAC_MODE', async () => {
      const repos = createMockRepositories({
        initialConfigs: [{ key: 'RBAC_MODE', value: 'SHADOW' }],
        initialEntitlements: [
          { id: 1, tenant_id: 'default', package_key: 'CORE', enabled: true },
          { id: 2, tenant_id: 'default', package_key: 'SALES', enabled: false },
        ],
      });

      const result = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: false,
        grantPackages: true,
        password: TEST_PASSWORD,
      });

      expect(result.packagesToGrant).toEqual(
        DEMO_ENFORCE_PACKAGES.filter((p) => p !== 'CORE'),
      );
      expect(
        repos._stores.tenantEntitlements.items
          .filter((e) => e.enabled)
          .map((e) => e.package_key),
      ).toEqual(expect.arrayContaining([...DEMO_ENFORCE_PACKAGES]));

      const reportText = formatDemoEnforceReport(result).join('\n');
      expect(reportText).toContain('SALES');
      expect(reportText).toContain('PRODUCTION');

      // RBAC_MODE still remains SHADOW
      expect(
        repos._stores.systemConfigs.items.find((c) => c.key === 'RBAC_MODE')?.value,
      ).toBe('SHADOW');
    });

    it('assigns all 7 demo users to existing default groups by template name and hashes password with bcrypt', async () => {
      const repos = createMockRepositories();
      const result = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'default', schema: 'public' },
        dryRun: false,
        grantPackages: false,
        password: TEST_PASSWORD,
      });

      expect(result.dryRun).toBe(false);
      expect(repos._stores.users.items).toHaveLength(7);
      // Must NOT create or modify any UserGroup
      expect(repos._stores.userGroups.saveSpy).not.toHaveBeenCalled();

      const groupIdByName = new Map(
        repos._stores.userGroups.items.map((g) => [g.name, g.id]),
      );

      for (const spec of DEMO_ENFORCE_ACCOUNTS) {
        const user = repos._stores.users.items.find(
          (u) => u.username === spec.email,
        );
        expect(user).toBeDefined();
        expect(user.full_name).toBe(spec.fullName);
        expect(user.email).toBe(spec.email);
        expect(user.is_active).toBe(true);
        expect(user.group_id).toBe(groupIdByName.get(spec.groupName));
        expect(user.password).not.toBe(TEST_PASSWORD);
        expect(user.password).toMatch(/^\$2[aby]\$10\$/);
        await expect(bcrypt.compare(TEST_PASSWORD, user.password)).resolves.toBe(
          true,
        );
      }
    });

    it('throws clear error if a required default group does not exist and never creates groups', async () => {
      const repos = createMockRepositories({ omitGroupName: 'Sản xuất' });

      await expect(
        seedDemoEnforce(repos, {
          tenantContext: { tenantId: 'default', schema: 'public' },
          dryRun: false,
          grantPackages: false,
          password: TEST_PASSWORD,
        }),
      ).rejects.toThrow(/Sản xuất/);

      expect(repos._stores.userGroups.saveSpy).not.toHaveBeenCalled();
      expect(repos._stores.users.saveSpy).not.toHaveBeenCalled();
    });

    it('is idempotent: running twice creates zero duplicates and performs zero writes on second run', async () => {
      const repos = createMockRepositories({
        initialConfigs: [{ key: 'RBAC_MODE', value: 'ENFORCE' }],
      });

      const firstRun = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: false,
        grantPackages: true,
        password: TEST_PASSWORD,
      });

      expect(firstRun.counts.created).toBeGreaterThan(0);
      expect(firstRun.counts.updated).toBe(0);
      expect(firstRun.warnings).toEqual([]);

      // Snapshot item counts after first run
      const countsAfterFirst = Object.fromEntries(
        Object.entries(repos._stores).map(([k, repo]) => [k, repo.items.length]),
      );

      for (const store of Object.values(repos._stores)) {
        store.saveSpy.mockClear();
      }

      // Second run
      const secondRun = await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'demo_tenant', schema: 'demo_tenant' },
        dryRun: false,
        grantPackages: true,
        password: TEST_PASSWORD,
      });

      expect(secondRun.counts.created).toBe(0);
      expect(secondRun.counts.updated).toBe(0);
      expect(secondRun.counts.skipped).toBe(firstRun.plan.length);

      for (const [key, store] of Object.entries(repos._stores)) {
        expect(store.saveSpy).not.toHaveBeenCalled();
        expect(store.items.length).toBe(countsAfterFirst[key]);
      }
    });

    it('seeds required ENFORCE demo data (customer, SP-DEMO-01 + BOM/routing/packing, suppliers, KHO_NPL stocks, PO + draft receipt)', async () => {
      const repos = createMockRepositories();
      await seedDemoEnforce(repos, {
        tenantContext: { tenantId: 'default', schema: 'public' },
        dryRun: false,
        grantPackages: false,
        password: TEST_PASSWORD,
      });

      expect(repos._stores.tenantEntitlements.items).toHaveLength(0);

      const customer = repos._stores.customers.items.find(
        (c) => c.code === 'KH-DEMO-01',
      );
      expect(customer).toMatchObject({
        name: 'Khách hàng Demo 01',
        phone: '0900000001',
        email: 'khachhang.demo01@example.com',
        tax_code: '0300000001',
      });

      const product = repos._stores.products.items.find(
        (p) => p.sku === 'SP-DEMO-01',
      );
      expect(product).toBeDefined();
      expect(repos._stores.boms.items.filter((b) => b.product_id === product.id)).toHaveLength(2);
      expect(
        repos._stores.productRoutings.items.filter((r) => r.product_id === product.id),
      ).toHaveLength(2);
      expect(
        repos._stores.productPackingSpecs.items.filter((s) => s.product_id === product.id),
      ).toHaveLength(1);

      expect(
        repos._stores.suppliers.items.map((s) => s.name),
      ).toEqual(expect.arrayContaining(['NCC Demo NPL 01', 'Xưởng Gia Công Demo 01']));

      expect(
        repos._stores.inventoryStocks.items.filter((s) => s.warehouse_code === 'KHO_NPL'),
      ).toHaveLength(2);

      const po = repos._stores.purchaseOrders.items.find(
        (p) => p.po_code === 'PO-DEMO-ENFORCE-01',
      );
      expect(po?.status).toBe('ORDERED');

      const receipt = repos._stores.goodsReceipts.items.find(
        (g) => g.code === 'PNK-DEMO-ENFORCE-01',
      );
      expect(receipt?.status).toBe('DRAFT');
      expect(receipt?.po_id).toBe(po.id);
    });
  });
});
