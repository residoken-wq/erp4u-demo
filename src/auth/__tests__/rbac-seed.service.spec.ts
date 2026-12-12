import { RbacSeedService } from '../rbac-seed.service';
import { SystemConfig } from '../../system/system-config.entity';
import { UserGroup } from '../../users/entities/user-group.entity';
import { GroupPermission } from '../../users/entities/group-permission.entity';

describe('RbacSeedService', () => {
  const createManager = () => ({
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn((_entity, data) => ({ ...data })),
    save: jest.fn(async (_entity, entity) => {
      if (_entity === UserGroup && !entity.id) {
        return { ...entity, id: 99 };
      }
      return entity;
    }),
  });

  it('skips seeding and returns existing seedData when RBAC_SEED_V1 already exists', async () => {
    const manager = createManager();
    const existingPayload = { at: '2026-12-01T00:00:00.000Z', changes: [] };
    manager.findOne.mockResolvedValue({ key: 'RBAC_SEED_V1', value: JSON.stringify(existingPayload) });

    const dataSource = {
      transaction: jest.fn(async (cb: (m: any) => any) => cb(manager)),
    };
    const service = new RbacSeedService(dataSource as any);

    const result = await service.runSeed();

    expect(result).toEqual({ applied: false, seedData: existingPayload });
    expect(manager.find).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('handles empty value on existing RBAC_SEED_V1 record', async () => {
    const manager = createManager();
    manager.findOne.mockResolvedValue({ key: 'RBAC_SEED_V1', value: '' });

    const dataSource = {
      transaction: jest.fn(async (cb: (m: any) => any) => cb(manager)),
    };
    const service = new RbacSeedService(dataSource as any);

    await expect(service.runSeed()).resolves.toEqual({ applied: false, seedData: {} });
  });

  it('copies missing D1/D2/D3 permissions, creates CMS group (D4), records HR audit (D7), and saves RBAC_SEED_V1', async () => {
    const manager = createManager();
    manager.findOne.mockResolvedValue(null);
    manager.find.mockResolvedValue([
      {
        id: 1,
        name: 'Nhóm Demo Sản xuất',
        users: [{ id: 10 }, { id: 11 }],
        permissions: [
          {
            module_code: 'PRODUCTION',
            can_view: true,
            can_create: true,
            can_update: false,
            can_delete: false,
            view_cost_price: true,
          },
          {
            module_code: 'SALES',
            can_view: true,
            can_create: false,
            can_update: false,
            can_delete: false,
            view_cost_price: false,
          },
          {
            module_code: 'MARKETING',
            can_view: false,
            can_create: false,
            can_update: false,
            can_delete: false,
            view_cost_price: false,
          },
          {
            module_code: 'HR',
            can_view: true,
            can_create: false,
            can_update: false,
            can_delete: false,
            view_cost_price: false,
          },
        ],
      },
      {
        id: 2,
        name: 'Nhóm Demo Quản trị',
        users: [],
        permissions: [
          {
            module_code: 'USERS',
            can_view: true,
            can_create: true,
            can_update: true,
            can_delete: false,
            view_cost_price: false,
          },
          {
            module_code: 'HR',
            can_view: false,
            can_create: false,
            can_update: false,
            can_delete: false,
            view_cost_price: false,
          },
        ],
      },
    ]);

    const dataSource = {
      transaction: jest.fn(async (cb: (m: any) => any) => cb(manager)),
    };
    const service = new RbacSeedService(dataSource as any);

    const result = await service.runSeed();

    expect(result.applied).toBe(true);
    // D1 for group 1, D3 for group 2; D2 skipped for group 1 because MARKETING already exists
    expect(result.seedData.changes).toEqual([
      {
        group_id: 1,
        group_name: 'Nhóm Demo Sản xuất',
        from: 'PRODUCTION',
        to: 'PURCHASE',
        flags: {
          can_view: true,
          can_create: true,
          can_update: false,
          can_delete: false,
          view_cost_price: true,
        },
      },
      {
        group_id: 2,
        group_name: 'Nhóm Demo Quản trị',
        from: 'USERS',
        to: 'SYSTEM',
        flags: {
          can_view: true,
          can_create: true,
          can_update: true,
          can_delete: false,
          view_cost_price: false,
        },
      },
    ]);

    // D4 created CMS group
    expect(result.seedData.created_groups).toEqual([
      {
        group_id: 99,
        name: 'Biên tập Website (CMS)',
        permissions: [
          {
            module_code: 'CMS',
            can_view: true,
            can_create: true,
            can_update: true,
            can_delete: true,
            view_cost_price: false,
          },
        ],
      },
    ]);

    // D7 only includes group 1 (group 2 has all-false HR flags)
    expect(result.seedData.hr_groups).toEqual([
      {
        group_id: 1,
        group_name: 'Nhóm Demo Sản xuất',
        users_count: 2,
        flags: {
          can_view: true,
          can_create: false,
          can_update: false,
          can_delete: false,
          view_cost_price: false,
        },
      },
    ]);

    expect(manager.save).toHaveBeenCalledWith(
      SystemConfig,
      expect.objectContaining({
        key: 'RBAC_SEED_V1',
        description: 'RBAC v2 Phase 1 Seed Record (D1-D4, D7)',
      }),
    );
    expect(manager.save).toHaveBeenCalledWith(
      GroupPermission,
      expect.objectContaining({ group_id: 99, module_code: 'CMS' }),
    );
  });

  it('does not recreate CMS group when it already exists and seed() delegates to runSeed()', async () => {
    const manager = createManager();
    manager.findOne.mockResolvedValue(null);
    manager.find.mockResolvedValue([
      { id: 5, name: 'Biên tập Website (CMS)', permissions: [], users: [] },
    ]);

    const dataSource = {
      transaction: jest.fn(async (cb: (m: any) => any) => cb(manager)),
    };
    const service = new RbacSeedService(dataSource as any);
    const spy = jest.spyOn(service, 'runSeed');

    await service.seed();

    expect(spy).toHaveBeenCalledTimes(1);
    const savedRecord = JSON.parse(
      manager.save.mock.calls.find((c) => c[0] === SystemConfig)[1].value,
    );
    expect(savedRecord.created_groups).toEqual([]);
    expect(savedRecord.changes).toEqual([]);
    expect(savedRecord.hr_groups).toEqual([]);
  });
});
