import {
  DEFAULT_DASHBOARD_LAYOUT,
  DASHBOARD_WIDGET_KEYS,
  validateDashboardLayout,
} from '../dashboard-layout/dashboard-layout.schema';
import { DashboardLayoutController } from '../dashboard-layout/dashboard-layout.controller';
import { DashboardLayoutService } from '../dashboard-layout/dashboard-layout.service';

const ok = () => ({ version: 1, items: [{ i: 'a', widget: 'my_tasks', x: 0, y: 0, w: 6, h: 4 }] });

describe('validateDashboardLayout', () => {
  it('chấp nhận bố cục mặc định và bố cục tối thiểu', () => {
    expect(validateDashboardLayout(DEFAULT_DASHBOARD_LAYOUT)).toEqual([]);
    expect(validateDashboardLayout(ok())).toEqual([]);
    expect(validateDashboardLayout({ ...ok(), items: [] })).toEqual([]);
  });

  it('mọi widget mặc định nằm trong danh sách khoá hợp lệ', () => {
    for (const it of DEFAULT_DASHBOARD_LAYOUT.items) expect(DASHBOARD_WIDGET_KEYS).toContain(it.widget);
  });

  it.each([
    ['không phải object', null],
    ['sai version', { ...ok(), version: 2 }],
    ['items không phải mảng', { version: 1, items: {} }],
    ['widget lạ', { version: 1, items: [{ i: 'a', widget: 'evil', x: 0, y: 0, w: 1, h: 1 }] }],
    ['số thập phân', { version: 1, items: [{ i: 'a', widget: 'my_tasks', x: 0.5, y: 0, w: 1, h: 1 }] }],
    ['vượt lưới 12 cột', { version: 1, items: [{ i: 'a', widget: 'my_tasks', x: 8, y: 0, w: 5, h: 1 }] }],
    ['w = 0', { version: 1, items: [{ i: 'a', widget: 'my_tasks', x: 0, y: 0, w: 0, h: 1 }] }],
    ['x âm', { version: 1, items: [{ i: 'a', widget: 'my_tasks', x: -1, y: 0, w: 1, h: 1 }] }],
    ['trùng i', { version: 1, items: [ok().items[0], ok().items[0]] }],
    ['period sai', { version: 1, items: [{ ...ok().items[0], params: { period: '5y' } }] }],
  ])('từ chối: %s', (_n, input) => {
    expect(validateDashboardLayout(input).length).toBeGreaterThan(0);
  });

  describe('chồng widget', () => {
    const mk = (a: number[], b: number[]) => ({
      version: 1,
      items: [
        { i: 'a', widget: 'my_tasks', x: a[0], y: a[1], w: a[2], h: a[3] },
        { i: 'b', widget: 'leads_care', x: b[0], y: b[1], w: b[2], h: b[3] },
      ],
    });
    it('từ chối trùng hoàn toàn, nêu 2 widget', () => {
      const e = validateDashboardLayout(mk([0, 0, 12, 2], [0, 0, 12, 2]));
      expect(e).toHaveLength(1);
      expect(e[0]).toMatch(/"a" và "b" chồng lên nhau/);
    });
    it('từ chối giao một phần', () => {
      expect(validateDashboardLayout(mk([0, 0, 6, 4], [5, 3, 6, 4]))).toHaveLength(1);
    });
    it('chấp nhận sát cạnh ngang và dọc', () => {
      expect(validateDashboardLayout(mk([0, 0, 6, 2], [6, 0, 6, 2]))).toEqual([]);
      expect(validateDashboardLayout(mk([0, 0, 6, 2], [0, 2, 6, 2]))).toEqual([]);
    });
  });

  it('từ chối > 24 widget', () => {
    const items = Array.from({ length: 25 }, (_, k) => ({ i: `w${k}`, widget: 'my_tasks', x: 0, y: k, w: 1, h: 1 }));
    expect(validateDashboardLayout({ version: 1, items }).join()).toMatch(/tối đa 24/);
  });
});

describe('DashboardLayoutService.getMine', () => {
  const custom = ok();
  const build = (enabled: boolean | Error, row?: any) => {
    const repo: any = { findOne: jest.fn().mockResolvedValue(row) };
    const ent: any = {
      isEnabled: jest.fn().mockImplementation(() => (enabled instanceof Error ? Promise.reject(enabled) : Promise.resolve(enabled))),
    };
    return { svc: new DashboardLayoutService(repo, ent), repo, ent };
  };
  const user = { group_id: 3, role_name: 'Sales' };

  it('có STUDIO + có bản ghi → source role', async () => {
    const { svc, ent } = build(true, { layout: custom });
    const r = await svc.getMine(user);
    expect(ent.isEnabled).toHaveBeenCalledWith('STUDIO');
    expect(r).toEqual({ source: 'role', layout: custom });
  });

  it('có STUDIO nhưng chưa có bản ghi → mặc định', async () => {
    const r = await build(true, null).svc.getMine(user);
    expect(r.source).toBe('default');
    expect(r.layout).toEqual(DEFAULT_DASHBOARD_LAYOUT);
  });

  it('không có STUDIO → mặc định, không đọc bảng', async () => {
    const { svc, repo } = build(false, { layout: custom });
    const r = await svc.getMine(user);
    expect(r.source).toBe('default');
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('bản ghi hỏng / lỗi DB / thiếu vai trò → mặc định, không ném lỗi', async () => {
    expect((await build(true, { layout: { version: 9 } }).svc.getMine(user)).source).toBe('default');
    expect((await build(new Error('db')).svc.getMine(user)).source).toBe('default');
    expect((await build(true, { layout: custom }).svc.getMine(undefined)).source).toBe('default');
  });
});

describe('GET /system/dashboard-layouts/role/:roleId', () => {
  const custom = ok();
  const build = (enabled: boolean, row?: any) => {
    const repo: any = { findOne: jest.fn().mockResolvedValue(row) };
    const ent: any = { isEnabled: jest.fn().mockResolvedValue(enabled) };
    return { svc: new DashboardLayoutService(repo, ent), repo };
  };

  it('có gói + có bản ghi → source role, đọc đúng roleId', async () => {
    const { svc, repo } = build(true, { layout: custom });
    expect(await svc.getForRole(7)).toEqual({ source: 'role', layout: custom });
    expect(repo.findOne).toHaveBeenCalledWith({ where: { role_id: 7 } });
  });

  it('không có gói STUDIO → mặc định, không đọc DB', async () => {
    const { svc, repo } = build(false, { layout: custom });
    expect((await svc.getForRole(7)).source).toBe('default');
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('endpoint đòi SYSTEM:update (thiếu quyền → 403 qua guard)', () => {
    const keys = Reflect.getMetadataKeys(DashboardLayoutController.prototype.getForRole);
    const metas = keys.map((k) => Reflect.getMetadata(k, DashboardLayoutController.prototype.getForRole));
    expect(JSON.stringify(metas)).toContain('SYSTEM');
    expect(JSON.stringify(metas)).toContain('update');
  });
});
