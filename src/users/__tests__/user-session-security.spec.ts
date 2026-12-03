import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../../auth/auth.service';
import { JwtStrategy } from '../../auth/jwt.strategy';
import { RbacGuard } from '../../auth/rbac.guard';
import { TenantContext, DEFAULT_TENANT_CONTEXT } from '../../common/tenancy/tenant-context';
import { UserQuotaService } from '../user-quota.service';
import { UsersController } from '../users.controller';
import { UsersService } from '../users.service';

jest.mock('../../common/security/secrets', () => ({
  getJwtSecret: () => 'fake-jwt-test-secret-for-user-session-security',
}));

describe('User session and assignment security', () => {
  const password = 'Demo Password 01';
  const actor = { id: 8, username: 'nv.test08', groupId: 8 };
  let rows: Map<number, any>;
  let repo: any;
  let permCache: any;
  let perms: any;
  let users: UsersService;
  let auth: AuthService;
  let jwt: JwtService;
  let strategy: JwtStrategy;
  let rbac: RbacGuard;
  let controller: UsersController;

  beforeEach(async () => {
    rows = new Map([[1, {
      id: 1,
      username: 'nv.test01',
      password: await bcrypt.hash(password, 4),
      full_name: 'Demo User 01',
      is_active: true,
      group_id: 2,
      session_version: 0,
    }]]);
    repo = {
      findOne: jest.fn(async ({ where }) => {
        if (where.username) {
          // Raw's bound parameter is compared against the repository's existing data.
          const username = where.username.objectLiteralParameters.username;
          return [...rows.values()].find((u) =>
            u.id !== where.id?.value && u.username.toLowerCase() === username,
          ) ?? null;
        }
        return rows.get(where.id) ?? null;
      }),
      count: jest.fn(async () => [...rows.values()].filter((user) => user.is_active).length),
      create: jest.fn((fields) => fields),
      save: jest.fn(async (fields) => {
        const saved = { ...fields, id: 2, is_active: fields.is_active ?? true };
        rows.set(saved.id, { ...saved });
        return saved;
      }),
      update: jest.fn(async (id, fields) => {
        const current = rows.get(id);
        if (!current) return;
        const resolved = { ...fields };
        if (typeof resolved.session_version === 'function') {
          resolved.session_version = (current.session_version ?? 0) + 1;
        }
        rows.set(id, { ...current, ...resolved });
      }),
      delete: jest.fn(async (id) => rows.delete(id)),
    };
    repo.writePassword = jest.fn(async (criteria, fields) => {
      const current = rows.get(criteria.id);
      if (!current || Object.entries(criteria).some(([key, value]) => current[key] !== value)) {
        return { raw: [] };
      }
      await repo.update(criteria.id, fields);
      return { raw: [{ session_version: current.session_version + 1 }] };
    });
    repo.createQueryBuilder = jest.fn(() => {
      let criteria;
      let fields;
      const qb = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        returning: jest.fn().mockReturnThis(),
        set: jest.fn(value => { fields = value; return qb; }),
        where: jest.fn((condition, params) => { criteria = params ?? condition; return qb; }),
        getOne: jest.fn(async () => rows.get(criteria.id)),
        execute: jest.fn(() => repo.writePassword(criteria, fields)),
      };
      return qb;
    });
    permCache = {
      hasAny: jest.fn(async (_group, rules) => rules[0].module === 'USERS'),
    };
    perms = {
      find: jest.fn(async ({ where }) => where.group_id === 99
        ? [{ module_code: 'SYSTEM', can_update: true }]
        : []),
    };
    const quota = new UserQuotaService(repo, { getLimits: async () => ({ max_users: 1 }) } as any);
    jwt = new JwtService({ secret: 'fake-jwt-test-secret-for-user-session-security' });
    users = new UsersService(
      repo, {} as any, perms, permCache as any, { isDemoMode: () => false } as any,
      undefined, quota, undefined, jwt,
    );
    jest.spyOn(users, 'findOneByUsernameForAuth').mockImplementation(
      async (username) => [...rows.values()].find((user) => user.username === username) ?? null,
    );
    auth = new AuthService(users, jwt);
    strategy = new JwtStrategy(users);
    rbac = new RbacGuard(
      new Reflector(), jwt, { get: async () => 'SHADOW' } as any,
      { record: async () => undefined } as any, permCache as any, strategy,
    );
    controller = new UsersController(users, permCache as any);
  });

  async function session() {
    const user = await auth.validateUser('nv.test01', password);
    return auth.login(user);
  }

  function request(accessToken: string) {
    const req = { headers: { authorization: `Bearer ${accessToken}` } };
    return {
      getHandler: () => function handler() {},
      getClass: () => class TestController {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as any;
  }

  it('revokes a warm session after deactivation and reuses the freed quota slot', async () => {
    await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
      const { access_token } = await session();
      const payload = jwt.verify(access_token);
      await expect(strategy.validate(payload)).resolves.toMatchObject({ id: 1, groupId: 2 });
      const newUser = { username: 'nv.test02', password, full_name: 'Demo User 02' };
      await expect(users.createUser(newUser)).rejects.toMatchObject({
        response: { code: 'USER_LIMIT_REACHED' },
      });

      await users.updateUser(1, { is_active: false });
      await expect(rbac.canActivate(request(access_token))).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(auth.me({ id: 1 })).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(users.createUser(newUser)).resolves.toMatchObject({ username: 'nv.test02' });
      await expect(auth.validateUser('nv.test01', 'Wrong Demo Password')).resolves.toBeNull();
      await expect(auth.validateUser('nv.test01', password)).rejects.toMatchObject({
        status: 401,
        message: 'Tài khoản đã bị vô hiệu hoá. Liên hệ quản trị.',
      });
    });
  });

  it('reloads changed group membership and revokes a deleted user immediately', async () => {
    await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
      const { access_token } = await session();
      const payload = jwt.verify(access_token);
      await expect(strategy.validate(payload)).resolves.toMatchObject({ groupId: 2 });
      await users.updateUser(1, { group_id: 3 });
      await expect(strategy.validate(payload)).resolves.toMatchObject({ groupId: 3 });
      await users.deleteUser(1);
      await expect(rbac.canActivate(request(access_token))).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  it('checks the group permissions for both user endpoints and reserves admin', async () => {
    await expect(controller.create({ username: 'nv.test02', group_id: '99' }, { user: actor }))
      .rejects.toMatchObject({ status: 403 });
    await expect(controller.update(1, { group_id: 99 }, { user: actor }))
      .rejects.toMatchObject({ status: 403 });
    await expect(controller.create({ username: ' Admin ' }, { user: actor }))
      .rejects.toMatchObject({ status: 403 });
    expect(repo.save).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('normalizes usernames, rejects case-insensitive duplicates, and whitelists input', async () => {
    await expect(users.createUser({ username: ' NV.TEST01 ', is_active: false, password }))
      .rejects.toMatchObject({ status: 400, message: 'Tên đăng nhập đã tồn tại' });
    const user = await users.createUser({
      id: 99, username: ' NV.TEST02 ', is_active: false, password, group: { id: 99 },
    });
    expect(user).toMatchObject({ id: 2, username: 'nv.test02' });
    expect(user).not.toHaveProperty('password');
    expect(repo.create.mock.calls[0][0]).not.toHaveProperty('id');
    expect(repo.create.mock.calls[0][0]).not.toHaveProperty('group');
    await expect(users.updateUser(2, { username: ' NV.TEST01 ' })).rejects.toMatchObject({ status: 400 });
    await expect(users.updateUser(2, { username: ' NV.TEST03 ' })).resolves.toMatchObject({ username: 'nv.test03' });
  });

  it('revokes old JWTs on self password change, issues a fresh token, and enforces 72-byte UTF-8 limit', async () => {
    await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
      const { access_token: oldToken } = await session();
      const oldPayload = jwt.verify(oldToken);
      await expect(strategy.validate(oldPayload)).resolves.toMatchObject({ id: 1 });

      const oversizedPass = 'á'.repeat(37); // 74 bytes in UTF-8 (> 72)
      await expect(
        users.changePassword(1, { current_password: password, password: oversizedPass }, { id: 1, groupId: 2 }),
      ).rejects.toMatchObject({ status: 400 });

      const res: any = await users.changePassword(
        1,
        { current_password: password, password: 'New Demo Password 02' },
        { id: 1, groupId: 2 },
      );

      expect(res.access_token).toBeDefined();
      expect(res).not.toHaveProperty('password');
      expect(res).not.toHaveProperty('session_version');
      await expect(rbac.canActivate(request(oldToken))).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(strategy.validate(oldPayload)).rejects.toBeInstanceOf(UnauthorizedException);

      const newPayload = jwt.verify(res.access_token);
      expect(newPayload.sv).toBe(1);
      await expect(strategy.validate(newPayload)).resolves.toMatchObject({ id: 1, groupId: 2 });
    });
  });

  it('revokes target user JWTs when an admin changes their password without issuing a token', async () => {
    await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
      perms.find.mockResolvedValue([]);
      permCache.hasAny.mockImplementation(async (groupId, rules) => groupId === 99 && rules[0].module === 'USERS');

      const { access_token: targetToken } = await session();
      const targetPayload = jwt.verify(targetToken);
      await expect(strategy.validate(targetPayload)).resolves.toMatchObject({ id: 1 });

      const res: any = await users.changePassword(
        1,
        { password: 'Admin Reset Password 03' },
        { id: 99, username: 'manager', groupId: 99 },
      );

      expect(res.access_token).toBeUndefined();
      await expect(rbac.canActivate(request(targetToken))).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(strategy.validate(targetPayload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  it('rejects a self password change when a reset commits before its write', async () => {
    const write = repo.writePassword.getMockImplementation();
    const resetHash = await bcrypt.hash('Demo Reset Password', 4);
    repo.writePassword.mockImplementationOnce(async (criteria, fields) => {
      await repo.update(1, { password: resetHash, session_version: 1 });
      return write(criteria, fields);
    });
    await expect(users.changePassword(1, {
      current_password: password, password: 'New Demo Password 02',
    }, { id: 1, groupId: 2 })).rejects.toMatchObject({ status: 400 });
    expect(rows.get(1)).toMatchObject({ password: resetHash, session_version: 1 });
  });

  it('signs the version written by the self change even if an admin changes it again', async () => {
    await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
      const write = repo.writePassword.getMockImplementation();
      repo.writePassword.mockImplementationOnce(async (criteria, fields) => {
        const result = await write(criteria, fields);
        await repo.update(1, { session_version: 2 });
        return result;
      });
      const result = await users.changePassword(1, {
        current_password: password, password: 'New Demo Password 02',
      }, { id: 1, groupId: 2 });
      expect(result).toHaveProperty('access_token');
      const payload = jwt.verify('access_token' in result ? result.access_token : '');
      expect(payload.sv).toBe(1);
      await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
