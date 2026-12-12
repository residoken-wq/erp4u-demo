import { Reflector } from '@nestjs/core';
import { ExecutionContext, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RbacGuard } from '../rbac.guard';
import { RbacModeService } from '../rbac-mode.service';
import { RbacAccessLogService } from '../rbac-access-log.service';
import { PermissionCacheService } from '../permission-cache.service';
import { IS_PUBLIC_KEY } from '../public.decorator';
import { RBAC_KEY } from '../permissions.decorator';
import { ApiKeyGuard } from '../api-key.guard';

describe('RbacGuard (SHADOW, ENFORCE & Fail-Closed)', () => {
  let guard: RbacGuard;
  let reflector: jest.Mocked<Reflector>;
  let jwtService: jest.Mocked<JwtService>;
  let rbacModeService: jest.Mocked<RbacModeService>;
  let accessLog: jest.Mocked<RbacAccessLogService>;
  let permCacheService: jest.Mocked<PermissionCacheService>;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
      get: jest.fn(),
    } as any;

    jwtService = {
      verify: jest.fn(),
    } as any;

    rbacModeService = {
      get: jest.fn().mockResolvedValue('SHADOW'),
    } as any;

    accessLog = {
      record: jest.fn().mockResolvedValue(undefined),
    } as any;

    permCacheService = {
      hasAny: jest.fn().mockResolvedValue(false),
    } as any;

    guard = new RbacGuard(reflector, jwtService, rbacModeService, accessLog, permCacheService, {
      validate: async (payload: any) => ({
        id: payload.sub, userId: payload.sub, username: payload.username,
        full_name: payload.full_name, groupId: payload.group_id,
      }),
    } as any);
  });

  function createMockContext(headers: Record<string, string> = {}): ExecutionContext {
    const req = {
      headers,
      method: 'GET',
      originalUrl: '/test-route',
      baseUrl: '',
      route: { path: '/test-route' },
      ip: '127.0.0.1',
    };
    return {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: jest.fn(),
        getNext: jest.fn(),
      }),
    } as any;
  }

  describe('Public & ApiKey bypass', () => {
    it.each(['SHADOW', 'ENFORCE'] as const)('allows public route without token in %s mode', async (mode) => {
      rbacModeService.get.mockResolvedValue(mode);
      reflector.getAllAndOverride.mockImplementation((key) => {
        if (key === IS_PUBLIC_KEY) return true;
        return undefined;
      });

      const ctx = createMockContext();
      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);
    });

    it('allows ApiKeyGuard protected route in ENFORCE mode', async () => {
      rbacModeService.get.mockResolvedValue('ENFORCE');
      reflector.getAllAndOverride.mockReturnValue(undefined);
      reflector.get.mockReturnValue([ApiKeyGuard]);

      const ctx = createMockContext();
      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);
    });
  });

  describe('SHADOW mode behavior', () => {
    it('requires authentication and records DENY_NO_AUTH for requests without a token', async () => {
      rbacModeService.get.mockResolvedValue('SHADOW');
      reflector.getAllAndOverride.mockReturnValue(undefined); // unclassified -> tier AUTH

      const ctx = createMockContext();
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'DENY_NO_AUTH', mode: 'SHADOW' }),
      );
    });

    it('requires authentication when an internal error occurs before user validation', async () => {
      reflector.getAllAndOverride.mockImplementation(() => {
        throw new Error('Could not read route metadata');
      });

      await expect(guard.canActivate(createMockContext())).rejects.toThrow(UnauthorizedException);
    });

    it('allows admin without group permission and records DENY_NO_PERM log', async () => {
      rbacModeService.get.mockResolvedValue('SHADOW');
      reflector.getAllAndOverride.mockImplementation((key) => {
        if (key === RBAC_KEY) return { tier: 'PERM', any: [{ module: 'SALES', action: 'view' }] };
        return undefined;
      });
      jwtService.verify.mockReturnValue({ sub: 10, username: 'admin', group_id: 3 });
      permCacheService.hasAny.mockResolvedValue(false);

      const ctx = createMockContext({ authorization: 'Bearer valid.jwt.token' });
      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'DENY_NO_PERM', mode: 'SHADOW' }),
      );
    });
  });

  describe('ENFORCE mode behavior', () => {
    beforeEach(() => {
      rbacModeService.get.mockResolvedValue('ENFORCE');
    });

    it('throws 401 UnauthorizedException when request lacks token', async () => {
      reflector.getAllAndOverride.mockReturnValue(undefined); // AUTH tier

      const ctx = createMockContext();
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('throws 403 ForbiddenException when admin lacks required group permission', async () => {
      reflector.getAllAndOverride.mockImplementation((key) => {
        if (key === RBAC_KEY) return { tier: 'PERM', any: [{ module: 'SALES', action: 'create' }] };
        return undefined;
      });
      jwtService.verify.mockReturnValue({ sub: 10, username: 'admin', group_id: 3 });
      permCacheService.hasAny.mockResolvedValue(false);

      const ctx = createMockContext({ authorization: 'Bearer valid.jwt.token' });
      await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
      expect(accessLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'DENY_NO_PERM', mode: 'ENFORCE' }),
      );
    });

    it('allows admin when the group has permission', async () => {
      reflector.getAllAndOverride.mockImplementation((key) => {
        if (key === RBAC_KEY) return { tier: 'PERM', any: [{ module: 'SALES', action: 'create' }] };
        return undefined;
      });
      jwtService.verify.mockReturnValue({ sub: 1, username: 'admin', group_id: 1 });

      permCacheService.hasAny.mockResolvedValue(true);
      const ctx = createMockContext({ authorization: 'Bearer admin.jwt.token' });
      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);
      expect(permCacheService.hasAny).toHaveBeenCalledWith(1, [{ module: 'SALES', action: 'create' }]);
      expect(accessLog.record).not.toHaveBeenCalled();
    });

    it('allows user with sufficient permission', async () => {
      reflector.getAllAndOverride.mockImplementation((key) => {
        if (key === RBAC_KEY) return { tier: 'PERM', any: [{ module: 'SALES', action: 'create' }] };
        return undefined;
      });
      jwtService.verify.mockReturnValue({ sub: 10, username: 'seller', group_id: 2 });
      permCacheService.hasAny.mockResolvedValue(true);

      const ctx = createMockContext({ authorization: 'Bearer valid.jwt.token' });
      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);
    });

    it('fails closed (throws ForbiddenException) on internal guard error in ENFORCE', async () => {
      reflector.getAllAndOverride.mockImplementation((key) => {
        if (key === RBAC_KEY) return { tier: 'PERM', any: [{ module: 'SALES', action: 'create' }] };
        return undefined;
      });
      jwtService.verify.mockReturnValue({ sub: 10, username: 'seller', group_id: 2 });
      permCacheService.hasAny.mockRejectedValue(new Error('DB Connection lost'));

      const ctx = createMockContext({ authorization: 'Bearer valid.jwt.token' });
      await expect(guard.canActivate(ctx)).rejects.toThrow(
        new ForbiddenException('Lỗi phân quyền hệ thống. Truy cập bị chặn để đảm bảo an toàn.'),
      );
    });
  });
});
