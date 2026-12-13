import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RbacModeService } from '../rbac-mode.service';
import { SystemConfig } from '../../system/system-config.entity';
import { ActivityLog } from '../../system/entities/activity-log.entity';
import { PermissionCacheService } from '../permission-cache.service';
import { TenantContext } from '../../common/tenancy/tenant-context';

describe('RbacModeService', () => {
  let module: TestingModule;
  let service: RbacModeService;
  let configRepo: jest.Mocked<Repository<SystemConfig>>;
  let activityLogRepo: jest.Mocked<Repository<ActivityLog>>;
  let permCacheService: jest.Mocked<PermissionCacheService>;

  const originalEnv = process.env.RBAC_FORCE_MODE;

  beforeEach(async () => {
    delete process.env.RBAC_FORCE_MODE;

    configRepo = {
      findOne: jest.fn(),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
    } as any;

    activityLogRepo = {
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
    } as any;

    permCacheService = {
      hasAny: jest.fn().mockResolvedValue(false),
    } as any;

    module = await Test.createTestingModule({
      providers: [
        RbacModeService,
        {
          provide: getRepositoryToken(SystemConfig),
          useValue: configRepo,
        },
        {
          provide: getRepositoryToken(ActivityLog),
          useValue: activityLogRepo,
        },
        {
          provide: PermissionCacheService,
          useValue: permCacheService,
        },
      ],
    }).compile();

    service = module.get<RbacModeService>(RbacModeService);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await module.close();
    if (originalEnv !== undefined) {
      process.env.RBAC_FORCE_MODE = originalEnv;
    } else {
      delete process.env.RBAC_FORCE_MODE;
    }
  });

  it('defaults to SHADOW when config is missing', async () => {
    configRepo.findOne.mockResolvedValue(null);
    const mode = await service.get();
    expect(mode).toBe('SHADOW');
  });

  it('reads legacy OFF as SHADOW and logs a warning', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    configRepo.findOne.mockResolvedValue({ key: 'RBAC_MODE', value: 'OFF' } as any);

    const mode = await service.get();
    expect(mode).toBe('SHADOW');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Chế độ OFF trong DB của tenant "default" đã bị bãi bỏ. Đọc là SHADOW.'),
    );
    warnSpy.mockRestore();
  });

  it('isolates mode cache per tenant', async () => {
    const tenantA = { tenantId: 'tenant_a', schema: 'tenant_a' };
    const tenantB = { tenantId: 'tenant_b', schema: 'tenant_b' };

    configRepo.findOne.mockImplementation(async () => {
      const tId = TenantContext.current().tenantId;
      return tId === 'tenant_a'
        ? ({ key: 'RBAC_MODE', value: 'ENFORCE' } as any)
        : ({ key: 'RBAC_MODE', value: 'SHADOW' } as any);
    });

    const modeA = await TenantContext.run(tenantA, () => service.get());
    const modeB = await TenantContext.run(tenantB, () => service.get());

    expect(modeA).toBe('ENFORCE');
    expect(modeB).toBe('SHADOW');

    // Second read hits cache
    expect(await TenantContext.run(tenantA, () => service.get())).toBe('ENFORCE');
    expect(await TenantContext.run(tenantB, () => service.get())).toBe('SHADOW');
    expect(configRepo.findOne).toHaveBeenCalledTimes(2);

    // clearCache only on tenantA
    TenantContext.run(tenantA, () => service.clearCache());
    expect(await TenantContext.run(tenantB, () => service.get())).toBe('SHADOW');
    expect(configRepo.findOne).toHaveBeenCalledTimes(2); // tenant B still cached
  });

  it('RBAC_FORCE_MODE overrides all tenant modes', async () => {
    process.env.RBAC_FORCE_MODE = 'SHADOW';
    configRepo.findOne.mockResolvedValue({ key: 'RBAC_MODE', value: 'ENFORCE' } as any);

    const effective = await service.get();
    expect(effective).toBe('SHADOW');

    const info = await service.getModeInfo();
    expect(info).toEqual({
      mode: 'ENFORCE',
      effective_mode: 'SHADOW',
      forced: true,
    });
  });

  it('rejects OFF or invalid values in setMode with BadRequestException', async () => {
    await expect(service.setMode('OFF', { username: 'admin' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.setMode('UNKNOWN', { username: 'admin' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('allows admin with SYSTEM:update to setMode and records ActivityLog', async () => {
    configRepo.findOne.mockResolvedValue({ key: 'RBAC_MODE', value: 'SHADOW' } as any);

    permCacheService.hasAny.mockImplementation(async (groupId, perms) =>
      groupId === 1 && perms.some(({ module, action }) => module === 'SYSTEM' && action === 'update'),
    );
    const result = await service.setMode('ENFORCE', { username: 'admin', id: 1, groupId: 1 });
    expect(result).toBe('ENFORCE');
    expect(configRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'RBAC_MODE', value: 'ENFORCE' }),
    );
    expect(activityLogRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 1,
        username: 'admin',
        module: 'SYSTEM',
        action: 'UPDATE',
        entity_id: 'RBAC_MODE',
        details: expect.objectContaining({ old: 'SHADOW', new: 'ENFORCE' }),
      }),
    );
  });

  it('allows user with SYSTEM:update to setMode', async () => {
    permCacheService.hasAny.mockResolvedValue(true);
    configRepo.findOne.mockResolvedValue({ key: 'RBAC_MODE', value: 'SHADOW' } as any);

    const result = await service.setMode('ENFORCE', {
      username: 'manager',
      groupId: 2,
    });
    expect(result).toBe('ENFORCE');
    expect(permCacheService.hasAny).toHaveBeenCalledWith(2, [
      { module: 'SYSTEM', action: 'update' },
    ]);
  });

  it('rejects unauthorized users with ForbiddenException', async () => {
    permCacheService.hasAny.mockResolvedValue(false);

    await expect(
      service.setMode('ENFORCE', { username: 'regular_user', groupId: 5 }),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each(['ENFORCE', 'SHADOW'])('keeps cached %s on read failure and retries after the short TTL', async (mode) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const clock = jest.spyOn(Date, 'now').mockReturnValue(0);
    const recoveredMode = mode === 'ENFORCE' ? 'SHADOW' : 'ENFORCE';
    configRepo.findOne
      .mockResolvedValueOnce({ key: 'RBAC_MODE', value: mode } as SystemConfig)
      .mockRejectedValueOnce(new Error('DB connection failed'))
      .mockResolvedValueOnce({ key: 'RBAC_MODE', value: recoveredMode } as SystemConfig);

    await expect(service.getTenantMode('tenant_error_test')).resolves.toBe(mode);
    clock.mockReturnValue(30_000);
    await expect(service.getTenantMode('tenant_error_test')).resolves.toBe(mode);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('tenant_error_test'));
    clock.mockReturnValue(34_999);
    await expect(service.getTenantMode('tenant_error_test')).resolves.toBe(mode);
    expect(configRepo.findOne).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(35_000);
    await expect(service.getTenantMode('tenant_error_test')).resolves.toBe(recoveredMode);
    expect(configRepo.findOne).toHaveBeenCalledTimes(3);
  });

  it('fails closed on a cold read error and uses SHADOW after confirming the config is missing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const clock = jest.spyOn(Date, 'now').mockReturnValue(0);
    configRepo.findOne.mockRejectedValueOnce(new Error('DB connection refused')).mockResolvedValueOnce(null);

    await expect(service.getTenantMode('tenant_uncached_error')).resolves.toBe('ENFORCE');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('tenant_uncached_error'));
    clock.mockReturnValue(4_999);
    await expect(service.getTenantMode('tenant_uncached_error')).resolves.toBe('ENFORCE');
    expect(configRepo.findOne).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(5_000);
    await expect(service.getTenantMode('tenant_uncached_error')).resolves.toBe('SHADOW');
    expect(configRepo.findOne).toHaveBeenCalledTimes(2);
  });

  it('shares one read across five concurrent requests for the same tenant', async () => {
    configRepo.findOne.mockResolvedValue({ value: 'ENFORCE' } as SystemConfig);

    const requests = Array.from({ length: 5 }, () => service.getTenantMode('tenant_a'));

    await expect(Promise.all(requests)).resolves.toEqual(Array(5).fill('ENFORCE'));
    expect(configRepo.findOne).toHaveBeenCalledTimes(1);
  });

  it('keeps concurrent reads and cold read failures isolated by tenant', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    configRepo.findOne.mockRejectedValueOnce(new Error('DB connection refused')).mockResolvedValueOnce(null);

    await expect(Promise.all([
      service.getTenantMode('tenant_a'),
      service.getTenantMode('tenant_b'),
      service.getTenantMode('tenant_a'),
      service.getTenantMode('tenant_b'),
    ])).resolves.toEqual(['ENFORCE', 'SHADOW', 'ENFORCE', 'SHADOW']);
    expect(configRepo.findOne).toHaveBeenCalledTimes(2);
  });

  it.each(['SHADOW', 'ENFORCE'])('honors forced %s during a cold read error', async (forcedMode) => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.RBAC_FORCE_MODE = forcedMode;
    configRepo.findOne.mockRejectedValueOnce(new Error('DB connection refused'));

    await expect(service.get()).resolves.toBe(forcedMode);
    expect(configRepo.findOne).not.toHaveBeenCalled();
    await expect(service.getModeInfo()).resolves.toEqual({
      mode: forcedMode,
      effective_mode: forcedMode,
      forced: true,
    });
  });
});
