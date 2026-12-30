import { DEFAULT_GROUP_TEMPLATES } from '../default-group-templates';
import { PERMISSION_MODULES } from '../permission-catalog';

describe('Default Group Templates Unit Tests (P12b2 D3)', () => {
  const catalogModuleCodes = new Set(PERMISSION_MODULES.map((m) => m.code));

  it('defines exactly the 7 required default groups', () => {
    const names = DEFAULT_GROUP_TEMPLATES.map((g) => g.name);
    expect(names).toEqual([
      'Quản trị',
      'Kinh doanh',
      'Kho',
      'Mua hàng',
      'Sản xuất',
      'Kế toán',
      'Nhân sự',
    ]);
  });

  it('every template only uses module codes that exist in the permission catalog', () => {
    for (const group of DEFAULT_GROUP_TEMPLATES) {
      for (const perm of group.permissions) {
        expect(catalogModuleCodes.has(perm.module_code)).toBe(true);
      }
    }
  });

  it('ONLY "Quản trị" has USERS or SYSTEM module permissions', () => {
    for (const group of DEFAULT_GROUP_TEMPLATES) {
      const hasUsers = group.permissions.some((p) => p.module_code === 'USERS');
      const hasSystem = group.permissions.some((p) => p.module_code === 'SYSTEM');

      if (group.name === 'Quản trị') {
        expect(hasUsers).toBe(true);
        expect(hasSystem).toBe(true);
      } else {
        expect(hasUsers).toBe(false);
        expect(hasSystem).toBe(false);
      }
    }
  });

  it('all 7 groups have DASHBOARD:view = true', () => {
    for (const group of DEFAULT_GROUP_TEMPLATES) {
      const dashboardPerm = group.permissions.find((p) => p.module_code === 'DASHBOARD');
      expect(dashboardPerm).toBeDefined();
      expect(dashboardPerm?.can_view).toBe(true);
    }
  });

  it('grants DOC_STATUS_REVERT:update only to Quản trị by default', () => {
    const groups = DEFAULT_GROUP_TEMPLATES.filter((group) =>
      group.permissions.some((permission) =>
        permission.module_code === 'DOC_STATUS_REVERT' && permission.can_update,
      ),
    );
    expect(groups.map((group) => group.name)).toEqual(['Quản trị']);
  });

  it('Kinh doanh has SALES + PROJECTS (minimum privilege for sales)', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Kinh doanh')!;
    const sales = group.permissions.find((p) => p.module_code === 'SALES');
    const projects = group.permissions.find((p) => p.module_code === 'PROJECTS');

    expect(sales?.can_view).toBe(true);
    expect(sales?.can_create).toBe(true);
    expect(projects?.can_view).toBe(true);
    expect(projects?.can_create).toBe(true);

    // Quyết định 13/12/2026: Kinh doanh xem/mở/đóng ca thu ngân POS, không xoá
    const pos = group.permissions.find((p) => p.module_code === 'POS_SHIFT');
    expect(pos?.can_view).toBe(true);
    expect(pos?.can_create).toBe(true);
    expect(pos?.can_update).toBe(true);
    expect(pos?.can_delete).toBe(false);

    // Trả hàng tại quầy cho đơn mình phụ trách; không có POS_RETURN_OTHER
    const ret = group.permissions.find((p) => p.module_code === 'POS_RETURN');
    expect(ret?.can_create).toBe(true);
    expect(group.permissions.some((p) => p.module_code === 'POS_RETURN_OTHER')).toBe(false);

    // No inventory or finance or hr
    expect(group.permissions.some((p) => p.module_code === 'INVENTORY')).toBe(false);
    expect(group.permissions.some((p) => p.module_code === 'FINANCE')).toBe(false);
    expect(group.permissions.some((p) => p.module_code === 'HR')).toBe(false);
  });

  it('Kho has INVENTORY', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Kho')!;
    const inv = group.permissions.find((p) => p.module_code === 'INVENTORY');
    expect(inv?.can_view).toBe(true);
    expect(inv?.can_create).toBe(true);

    expect(group.permissions.some((p) => p.module_code === 'SALES')).toBe(false);
    expect(group.permissions.some((p) => p.module_code === 'FINANCE')).toBe(false);
  });

  it('Mua hàng has PURCHASE and PRODUCT (view only)', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Mua hàng')!;
    const po = group.permissions.find((p) => p.module_code === 'PURCHASE');
    const prod = group.permissions.find((p) => p.module_code === 'PRODUCT');

    expect(po?.can_view).toBe(true);
    expect(po?.can_create).toBe(true);

    expect(prod?.can_view).toBe(true);
    expect(prod?.can_create).toBe(false);
    expect(prod?.can_update).toBe(false);
    expect(prod?.can_delete).toBe(false);
  });

  it('Sản xuất has PRODUCTION and PRODUCT/INVENTORY (view only)', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Sản xuất')!;
    const prod = group.permissions.find((p) => p.module_code === 'PRODUCTION');
    const product = group.permissions.find((p) => p.module_code === 'PRODUCT');
    const inv = group.permissions.find((p) => p.module_code === 'INVENTORY');

    expect(prod?.can_view).toBe(true);
    expect(prod?.can_create).toBe(true);

    expect(product?.can_view).toBe(true);
    expect(product?.can_create).toBe(false);
    expect(inv?.can_view).toBe(true);
    expect(inv?.can_create).toBe(false);
  });

  it('Kế toán has FINANCE and SALES/PURCHASE (view only), không tự có quyền xem giá vốn', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Kế toán')!;
    const fin = group.permissions.find((p) => p.module_code === 'FINANCE');
    const sales = group.permissions.find((p) => p.module_code === 'SALES');
    const po = group.permissions.find((p) => p.module_code === 'PURCHASE');

    expect(fin?.can_view).toBe(true);
    expect(fin?.can_create).toBe(true);
    // Quyết định 30/12/2026: công ty tự bật quyền xem giá vốn cho Kế toán
    expect(group.permissions.some((p) => p.view_cost_price)).toBe(false);

    expect(sales?.can_view).toBe(true);
    expect(sales?.can_create).toBe(false);
    expect(po?.can_view).toBe(true);
    expect(po?.can_create).toBe(false);

    // Quyết định 12/12/2026: Kế toán xem/sửa công thức giá vốn
    const cf = group.permissions.find((p) => p.module_code === 'COST_FORMULA');
    expect(cf?.can_view).toBe(true);
    expect(cf?.can_create).toBe(false);
    expect(cf?.can_update).toBe(true);
    expect(cf?.can_delete).toBe(false);
  });

  it('Nhân sự has HR', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Nhân sự')!;
    const hr = group.permissions.find((p) => p.module_code === 'HR');
    expect(hr?.can_view).toBe(true);
    expect(hr?.can_create).toBe(true);
    expect(group.permissions.some((p) => p.module_code === 'SALES')).toBe(false);
  });

  it('Quản trị has full CRUD and view_cost_price on modules seeded by default', () => {
    const group = DEFAULT_GROUP_TEMPLATES.find((g) => g.name === 'Quản trị')!;
    expect(group.permissions.map((p) => p.module_code)).toEqual(
      PERMISSION_MODULES.map((m) => m.code).filter((code) => code !== 'SALES_SCOPE_ALL'),
    );
    for (const p of group.permissions) {
      expect(p.can_view).toBe(true);
      expect(p.can_create).toBe(true);
      expect(p.can_update).toBe(true);
      expect(p.can_delete).toBe(true);
      expect(p.view_cost_price).toBe(true);
    }
  });

  describe('DefaultGroupsSeedService', () => {
    it('skips when NODE_ENV is test and SEED_DEFAULT_GROUPS is unset', async () => {
      const { DefaultGroupsSeedService } = await import('../default-groups-seed.service');
      const mockDs = {
        getRepository: jest.fn(),
      } as any;
      const service = new DefaultGroupsSeedService(mockDs);
      await service.seed();
      expect(mockDs.getRepository).not.toHaveBeenCalled();
    });

    it('seeds when SEED_DEFAULT_GROUPS is true and groups count is 0', async () => {
      process.env.SEED_DEFAULT_GROUPS = 'true';
      try {
        const { DefaultGroupsSeedService } = await import('../default-groups-seed.service');
        const mockGroupRepo = {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockImplementation((d) => ({ ...d, id: 99 })),
          save: jest.fn().mockImplementation((g) => Promise.resolve(g)),
        };
        const mockPermRepo = {
          create: jest.fn().mockImplementation((p) => p),
          save: jest.fn().mockResolvedValue([]),
        };
        const mockDs = {
          getRepository: jest.fn().mockImplementation((entity) => {
            if (entity.name === 'UserGroup') return mockGroupRepo;
            return mockPermRepo;
          }),
        } as any;
        const service = new DefaultGroupsSeedService(mockDs);
        await service.seed();
        expect(mockGroupRepo.count).toHaveBeenCalled();
        expect(mockGroupRepo.save).toHaveBeenCalledTimes(DEFAULT_GROUP_TEMPLATES.length);
      } finally {
        delete process.env.SEED_DEFAULT_GROUPS;
      }
    });
  });
});
