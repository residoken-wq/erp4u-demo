import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UsersService, assertNewPassword } from '../users.service';

function makeHarness(overrides: Record<string, any> = {}) {
  const userRepo: any = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((d) => ({ ...d })),
    save: jest.fn(async (d) => ({ id: d.id ?? 10, ...d })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn(),
  };
  const groupRepo: any = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((d) => ({ ...d })),
    save: jest.fn(async (d) => ({ id: d.id ?? 20, ...d })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const permRepo: any = {
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn((d) => d),
    save: jest.fn(async (d) => d),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const permCacheService: any = {
    hasAny: jest.fn().mockResolvedValue(false),
    invalidateGroup: jest.fn(),
  };
  const demoModeService: any = {
    isDemoMode: jest.fn().mockReturnValue(false),
    isDemoUser: jest.fn().mockReturnValue(false),
  };
  const usageService: any = { increment: jest.fn().mockResolvedValue(undefined) };
  const quotaService: any = { assertQuota: jest.fn().mockResolvedValue(undefined) };
  const jwtService: any = { sign: jest.fn().mockReturnValue('signed-jwt-token') };

  const service = new UsersService(
    overrides.userRepo ?? userRepo,
    overrides.groupRepo ?? groupRepo,
    overrides.permRepo ?? permRepo,
    overrides.permCacheService ?? permCacheService,
    overrides.demoModeService ?? demoModeService,
    overrides.usageService ?? usageService,
    overrides.quotaService ?? quotaService,
    overrides.dataSource,
    overrides.jwtService ?? jwtService,
  );

  return {
    service,
    userRepo: overrides.userRepo ?? userRepo,
    groupRepo: overrides.groupRepo ?? groupRepo,
    permRepo: overrides.permRepo ?? permRepo,
    permCacheService: overrides.permCacheService ?? permCacheService,
    demoModeService: overrides.demoModeService ?? demoModeService,
    usageService: overrides.usageService ?? usageService,
    quotaService: overrides.quotaService ?? quotaService,
    jwtService: overrides.jwtService ?? jwtService,
  };
}

describe('UsersService (cov20 rejection & boundary cases)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('assertNewPassword rejects <8 chars and >72 UTF-8 bytes', () => {
    expect(() => assertNewPassword('1234567')).toThrow(BadRequestException);
    const over72Bytes = 'ệ'.repeat(25); // 75 bytes in UTF-8
    expect(() => assertNewPassword(over72Bytes)).toThrow(BadRequestException);
    expect(() => assertNewPassword('ValidPass123!')).not.toThrow();
  });

  it('resolveSessionUser rejects invalid id, missing/inactive user, or version mismatch', async () => {
    const { service, userRepo } = makeHarness();

    await expect(service.resolveSessionUser(0)).rejects.toThrow(UnauthorizedException);
    await expect(service.resolveSessionUser(-3)).rejects.toThrow(UnauthorizedException);
    await expect(service.resolveSessionUser(1.5)).rejects.toThrow(UnauthorizedException);

    userRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.resolveSessionUser(5, 0)).rejects.toThrow(UnauthorizedException);

    userRepo.findOne.mockResolvedValueOnce({
      id: 5,
      username: 'user_test_01',
      is_active: false,
      session_version: 0,
    });
    await expect(service.resolveSessionUser(5, 0)).rejects.toThrow(UnauthorizedException);

    userRepo.findOne.mockResolvedValueOnce({
      id: 5,
      username: 'user_test_01',
      is_active: true,
      session_version: 2,
    });
    await expect(service.resolveSessionUser(5, 1)).rejects.toThrow(UnauthorizedException);

    userRepo.findOne.mockResolvedValueOnce({
      id: 5,
      username: 'user_test_01',
      full_name: 'Nhan vien Test 01',
      group_id: 3,
      is_active: true,
      session_version: 2,
    });
    await expect(service.resolveSessionUser(5, 2)).resolves.toEqual({
      id: 5,
      userId: 5,
      username: 'user_test_01',
      full_name: 'Nhan vien Test 01',
      groupId: 3,
    });
  });

  it('createUser validates fields, rejects duplicate username, and runs inside postgres transaction', async () => {
    const { service, userRepo, permCacheService, quotaService, usageService } = makeHarness();

    await expect(service.createUser({ username: '   ', password: 'Password123!' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.createUser({ username: 'u1', group_id: -1 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.createUser({ username: 'u1', is_active: 'yes' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.createUser({ username: 'admin', password: 'Password123!' }, { id: 2, groupId: 2 }),
    ).rejects.toThrow(ForbiddenException);

    userRepo.findOne.mockResolvedValueOnce({ id: 99, username: 'nv_test_01' });
    await expect(
      service.createUser({ username: 'NV_TEST_01', password: 'Password123!' }),
    ).rejects.toThrow('Tên đăng nhập đã tồn tại');

    jest.spyOn(bcrypt, 'hash').mockResolvedValue('hashed-pw' as never);
    const txRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 42, ...d })),
    };
    const txManager: any = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn(() => txRepo),
    };
    const dataSource: any = {
      options: { type: 'postgres' },
      transaction: jest.fn((cb: any) => cb(txManager)),
    };
    const txHarness = makeHarness({ dataSource, permCacheService, quotaService, usageService });

    const created = await txHarness.service.createUser({
      username: '  NV_Test_02 ',
      full_name: 'Nhan vien Test 02',
      email: 'nv02@example.com',
      password: 'Password123!',
      group_id: '4',
    });

    expect(txManager.query).toHaveBeenCalledTimes(1);
    expect(quotaService.assertQuota).toHaveBeenCalledWith(txManager);
    expect(usageService.increment).toHaveBeenCalledWith('users_created');
    expect((created as any).password).toBeUndefined();
    expect(created.username).toBe('nv_test_02');
  });

  it('updateUser enforces demo guard, duplicate check, assignable group, and reset-token clearing', async () => {
    const { service, userRepo, permRepo, demoModeService } = makeHarness();

    demoModeService.isDemoMode.mockReturnValue(true);
    demoModeService.isDemoUser.mockReturnValue(true);
    userRepo.findOne.mockResolvedValueOnce({ id: 3, username: 'demo_user', is_active: true });
    await expect(service.updateUser(3, { group_id: 2 })).rejects.toThrow(ForbiddenException);

    demoModeService.isDemoMode.mockReturnValue(false);
    userRepo.findOne
      .mockResolvedValueOnce({ id: 3, username: 'nv_a', email: 'old@example.com', is_active: true })
      .mockResolvedValueOnce({ id: 4, username: 'nv_b' });
    await expect(service.updateUser(3, { username: 'nv_b' })).rejects.toThrow(
      'Tên đăng nhập đã tồn tại',
    );

    userRepo.findOne.mockResolvedValueOnce({
      id: 3,
      username: 'nv_a',
      email: 'old@example.com',
      is_active: true,
    });
    permRepo.find.mockResolvedValueOnce([{ module_code: 'USERS', can_create: true }]);
    permRepo.find.mockResolvedValueOnce([]);
    await expect(
      service.updateUser(3, { group_id: 9 }, { id: 1, groupId: 2 }),
    ).rejects.toThrow(ForbiddenException);

    userRepo.findOne
      .mockResolvedValueOnce({ id: 3, username: 'nv_a', email: 'old@example.com', is_active: true })
      .mockResolvedValueOnce({ id: 3, username: 'nv_a', email: 'new@example.com', is_active: false });
    await service.updateUser(3, { email: 'new@example.com', is_active: false });
    expect(userRepo.update).toHaveBeenCalledWith(3, {
      email: 'new@example.com',
      is_active: false,
      password_reset_hash: null,
      password_reset_expires_at: null,
    });
  });

  it('deleteUser handles missing user, demo user, admin user, and valid deletion', async () => {
    const { service, userRepo, demoModeService } = makeHarness();

    userRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.deleteUser(999)).resolves.toBeUndefined();

    demoModeService.isDemoMode.mockReturnValue(true);
    demoModeService.isDemoUser.mockReturnValue(true);
    userRepo.findOne.mockResolvedValueOnce({ id: 2, username: 'demo_staff' });
    await expect(service.deleteUser(2)).rejects.toThrow(ForbiddenException);

    demoModeService.isDemoMode.mockReturnValue(false);
    userRepo.findOne.mockResolvedValueOnce({ id: 1, username: 'admin' });
    await expect(service.deleteUser(1)).rejects.toThrow(ForbiddenException);

    userRepo.findOne.mockResolvedValueOnce({ id: 8, username: 'nv_test_08' });
    await service.deleteUser(8);
    expect(userRepo.delete).toHaveBeenCalledWith(8);
  });

  it('changePassword covers findOne fallback, demo guard, self JWT sign, and optimistic lock failure', async () => {
    const qbExecute = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      returning: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ raw: [{ session_version: 5 }] }),
    };
    const noQbRepo: any = {
      findOne: jest.fn().mockResolvedValue({
        id: 7,
        username: 'demo_acc',
        password: 'h',
        session_version: 4,
      }),
    };
    const h1 = makeHarness({ userRepo: noQbRepo });
    h1.demoModeService.isDemoMode.mockReturnValue(true);
    h1.demoModeService.isDemoUser.mockReturnValue(true);
    await expect(h1.service.changePassword(7, 'NewPass123!')).rejects.toThrow(ForbiddenException);

    const { service, userRepo, jwtService } = makeHarness();
    const qbSelect = {
      addSelect: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue({
        id: 7,
        username: 'nv_self',
        full_name: 'Self User',
        group_id: 2,
        password: 'old-hash',
        session_version: 4,
      }),
    };
    userRepo.createQueryBuilder
      .mockReturnValueOnce(qbSelect)
      .mockReturnValueOnce(qbExecute);
    jest.spyOn(bcrypt, 'compare').mockResolvedValue(true as never);
    jest.spyOn(bcrypt, 'hash').mockResolvedValue('new-hash' as never);

    const res: any = await service.changePassword(
      7,
      { current_password: 'OldPass123!', password: 'NewPass123!' },
      { id: 7, groupId: 2 },
    );
    expect(res.access_token).toBe('signed-jwt-token');
    expect(jwtService.sign).toHaveBeenCalled();

    qbExecute.execute.mockResolvedValueOnce({ raw: [] });
    userRepo.createQueryBuilder
      .mockReturnValueOnce(qbSelect)
      .mockReturnValueOnce(qbExecute);
    await expect(service.changePassword(7, 'NewPass123!')).rejects.toThrow(BadRequestException);
  });

  it('assertPermissionsNotExceedingActor, groups, auth lookup, and updatePasswordHash work as expected', async () => {
    const { service, userRepo, groupRepo, permRepo, permCacheService } = makeHarness();

    permRepo.find.mockResolvedValueOnce([{ module_code: 'SALES', can_view: true }]);
    await expect(
      service.assertPermissionsNotExceedingActor(2, [{ module_code: 'SALES', can_update: true }]),
    ).rejects.toThrow(ForbiddenException);

    permRepo.find.mockResolvedValueOnce([{ module_code: 'SALES', can_view: true }]);
    await expect(
      service.assertPermissionsNotExceedingActor(2, [{ module_code: 'SALES', view_cost_price: true }]),
    ).rejects.toThrow(ForbiddenException);

    await service.getAllGroups();
    await service.getGroupDetail(1);
    expect(groupRepo.find).toHaveBeenCalled();
    expect(groupRepo.findOne).toHaveBeenCalled();

    groupRepo.findOne.mockResolvedValueOnce({ id: 5, name: 'Warehouse' });
    await expect(
      service.updateGroupPermissions(5, { permissions: [] }),
    ).rejects.toThrow(BadRequestException);

    groupRepo.findOne.mockResolvedValueOnce({ id: 5, name: 'Warehouse' });
    await expect(
      service.updateGroupPermissions(5, { permissions: [], confirmEmpty: true }),
    ).resolves.toEqual({ success: true });
    expect(permCacheService.invalidateGroup).toHaveBeenCalledWith(5);

    expect(await service.findOneByUsernameForAuth('')).toBeNull();
    const authQb = {
      addSelect: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue({ id: 1, username: 'nv_test_01' }),
    };
    userRepo.createQueryBuilder.mockReturnValueOnce(authQb);
    await expect(service.findOneByUsernameForAuth(' NV_TEST_01 ')).resolves.toEqual({
      id: 1,
      username: 'nv_test_01',
    });

    await service.findOneByIdForProfile(1);
    expect(userRepo.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      relations: ['group', 'group.permissions'],
    });

    await service.updatePasswordHash(1, 'hash2', 'hash1');
    expect(userRepo.update).toHaveBeenCalledWith(
      { id: 1, password: 'hash1' },
      { password: 'hash2', password_reset_hash: null, password_reset_expires_at: null },
    );
  });
});
