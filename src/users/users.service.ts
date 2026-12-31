import { limitRows } from '../common/utils/limit-rows';
import { Injectable, BadRequestException, NotFoundException, ForbiddenException, UnauthorizedException, Inject, forwardRef, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Not, Raw, Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { UserGroup } from './entities/user-group.entity';
import { GroupPermission } from './entities/group-permission.entity';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { DemoModeService } from '../common/services/demo-mode.service';
import { UsageService } from '../common/packages/usage.service';
import { UserQuotaService } from './user-quota.service';
import { assertPermission } from '../auth/rbac-assert.helper';
import { TenantContext } from '../common/tenancy/tenant-context';
import { USER_QUOTA_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import * as bcrypt from 'bcrypt';

export function assertNewPassword(newPass: unknown): asserts newPass is string {
  if (!newPass || typeof newPass !== 'string' || newPass.length < 8) {
    throw new BadRequestException('Mật khẩu mới phải có ít nhất 8 ký tự');
  }
  // bcrypt's input limit is in bytes.
  if (Buffer.byteLength(newPass, 'utf8') > 72) {
    throw new BadRequestException('Mật khẩu mới không được vượt quá 72 byte UTF-8.');
  }
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private userRepo: Repository<User>,
    @InjectRepository(UserGroup) private groupRepo: Repository<UserGroup>,
    @InjectRepository(GroupPermission) private permRepo: Repository<GroupPermission>,
    @Inject(forwardRef(() => PermissionCacheService))
    private permCacheService: PermissionCacheService,
    private readonly demoModeService: DemoModeService,
    @Optional() private readonly usageService?: UsageService,
    @Optional() private readonly quotaService?: UserQuotaService,
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly jwtService?: JwtService,
  ) {
  }

  // --- USER MANAGEMENT ---
  async getAllUsers() {
    return this.userRepo.find({ relations: ['group'], order: { id: 'DESC' } });
  }

  async resolveSessionUser(id: number, version = 0) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new UnauthorizedException();

    // Read the current version on every JWT validation, including across app instances.
    const user = await this.userRepo.findOne({
      where: { id },
      select: {
        id: true, username: true, full_name: true, group_id: true,
        is_active: true, session_version: true,
      },
    });
    if (!user || user.is_active === false || (user.session_version ?? 0) !== version) {
      throw new UnauthorizedException();
    }
    return { id, userId: id, username: user.username, full_name: user.full_name, groupId: user.group_id };
  }

  private async hasSystemUpdate(actor: any) {
    const groupId = actor?.groupId ?? actor?.group_id;
    return !!groupId && await this.permCacheService.hasAny(groupId, [
      { module: 'SYSTEM', action: 'update' },
    ]);
  }

  private async assertAssignableGroup(groupId: number | null | undefined, actor?: any) {
    if (!actor || groupId == null) return;
    const actorGroupId = actor.groupId ?? actor.group_id;
    if (groupId === Number(actorGroupId)) return;
    const permissions = await this.permRepo.find({ where: { group_id: groupId } });
    await this.assertPermissionsNotExceedingActor(actorGroupId, permissions);
  }

  private userFields(data: any) {
    const { username, full_name, email, group_id, is_active } = data;
    if (username !== undefined && (typeof username !== 'string' || !username.trim())) {
      throw new BadRequestException('Tên đăng nhập không hợp lệ');
    }
    if (group_id != null && !((typeof group_id === 'number' || typeof group_id === 'string')
      && Number.isSafeInteger(Number(group_id)) && Number(group_id) > 0)) {
      throw new BadRequestException('Nhóm quyền không hợp lệ');
    }
    if (is_active !== undefined && typeof is_active !== 'boolean') {
      throw new BadRequestException('Trạng thái người dùng không hợp lệ');
    }
    return {
      username: username?.trim().toLowerCase() as string | undefined,
      full_name,
      email,
      group_id: group_id == null ? group_id : Number(group_id),
      is_active,
    };
  }

  private async assertUniqueUsername(repo: Repository<User>, username: string, id?: number) {
    const existing = await repo.findOne({
      where: {
        username: Raw((column) => `LOWER(${column}) = LOWER(:username)`, { username }),
        ...(id === undefined ? {} : { id: Not(id) }),
      },
    });
    if (existing) throw new BadRequestException('Tên đăng nhập đã tồn tại');
  }

  private async lockUserWrites(manager?: EntityManager) {
    if (manager && this.dataSource?.options?.type === 'postgres') {
      await manager.query(
        "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
        [USER_QUOTA_LOCK_NAMESPACE, 'user_quota'],
      );
    }
  }

  async createUser(data: any, actor?: any) {
    const fields = this.userFields(data);
    const { username } = fields;
    if (!username) throw new BadRequestException('Tên đăng nhập không hợp lệ');
    if (actor && username === 'admin' && !await this.hasSystemUpdate(actor)) {
      throw new ForbiddenException('Không thể tạo tài khoản admin');
    }
    await this.assertAssignableGroup(fields.group_id, actor);

    const execute = async (manager?: EntityManager) => {
      await this.lockUserWrites(manager);
      const repo = manager?.getRepository(User) ?? this.userRepo;
      if (fields.is_active !== false) await this.quotaService?.assertQuota(manager);
      await this.assertUniqueUsername(repo, username);
      const password = await bcrypt.hash(data.password, 10);
      const saved = await repo.save(repo.create({ ...fields, password }));
      await this.usageService?.increment('users_created');
      delete (saved as Partial<User>).password;
      return saved;
    };

    return this.dataSource?.transaction ? this.dataSource.transaction(execute) : execute();
  }

  async updateUser(id: number, data: any, actor?: any) {
    const fields = this.userFields(data);
    const canManageSystem = actor && await this.hasSystemUpdate(actor);
    if (actor && !canManageSystem && fields.username === 'admin') {
      throw new ForbiddenException('Không thể đổi tên đăng nhập thành admin');
    }

    const execute = async (manager?: EntityManager) => {
      await this.lockUserWrites(manager);
      const repo = manager?.getRepository(User) ?? this.userRepo;
      if (actor && !canManageSystem && Number(actor.id) === id
        && fields.group_id !== undefined && fields.group_id !== (actor.groupId ?? actor.group_id)) {
        throw new ForbiddenException('Không thể tự thay đổi nhóm quyền của chính mình');
      }
      const user = await repo.findOne({ where: { id } });
      if (!user) throw new NotFoundException('User not found');

      if (this.demoModeService.isDemoMode() && this.demoModeService.isDemoUser(user.username)
        && (data.password || data.group_id !== undefined || data.groupId !== undefined || data.group !== undefined)) {
        throw new ForbiddenException('Không được phép trên bản demo');
      }
      if (actor && !canManageSystem && user.username === 'admin') {
        throw new ForbiddenException('Không có quyền chỉnh sửa tài khoản admin');
      }
      if (fields.username !== undefined && fields.username !== user.username) {
        await this.assertUniqueUsername(repo, fields.username, id);
      }
      if (fields.group_id !== undefined) {
        await this.assertAssignableGroup(fields.group_id, actor);
      }
      if (!user.is_active && fields.is_active === true) await this.quotaService?.assertQuota(manager);

      const changes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
      if ((fields.email !== undefined && fields.email !== user.email) || fields.is_active === false) {
        changes.password_reset_hash = null;
        changes.password_reset_expires_at = null;
      }
      if (Object.keys(changes).length) await repo.update(id, changes);
      return repo.findOne({ where: { id }, relations: ['group'] });
    };

    return this.dataSource?.transaction ? this.dataSource.transaction(execute) : execute();
  }

  async deleteUser(id: number, actor?: any) {
    const user = await this.userRepo.findOne({ where: { id } });
    if (!user) {
      return;
    }
    if (this.demoModeService.isDemoMode() && this.demoModeService.isDemoUser(user.username)) {
      throw new ForbiddenException('Không được phép trên bản demo');
    }
    if (user.username === 'admin') {
      throw new ForbiddenException('Không thể xóa tài khoản admin');
    }
    return this.userRepo.delete(id);
  }

  async changePassword(id: number, data: any, actor?: any) {
    let user: User | null = null;
    if (typeof this.userRepo.createQueryBuilder === 'function') {
      user = await this.userRepo.createQueryBuilder('user')
        .addSelect(['user.password', 'user.session_version'])
        .leftJoinAndSelect('user.group', 'group')
        .where('user.id = :id', { id })
        .getOne();
    } else {
      user = await this.userRepo.findOne({ where: { id } });
    }
    if (!user) throw new NotFoundException('User not found');

    if (this.demoModeService.isDemoMode() && this.demoModeService.isDemoUser(user.username)) {
      throw new ForbiddenException('Không được phép trên bản demo');
    }

    const newPass = typeof data === 'string' ? data : data?.password;
    const currentPass = typeof data === 'object' ? data?.current_password : undefined;

    assertNewPassword(newPass);

    if (actor) {
      const isSelf = Number(id) === Number(actor.id);

      if (isSelf) {
        if (!currentPass || typeof currentPass !== 'string') {
          throw new BadRequestException('Vui lòng nhập mật khẩu hiện tại');
        }
        const matches = user.password && (await bcrypt.compare(currentPass, user.password));
        if (!matches) {
          throw new BadRequestException('Mật khẩu hiện tại không chính xác');
        }
      } else {
        await assertPermission({ groupId: actor.groupId ?? actor.group_id }, this.permCacheService, 'USERS', 'update');
        const canManageSystem = await this.hasSystemUpdate(actor);

        if (user.username === 'admin' && !canManageSystem) {
          throw new ForbiddenException('Không có quyền đổi mật khẩu của tài khoản admin');
        }

        if (!canManageSystem) {
          const targetGroupId = user.group_id || user.group?.id;
          if (targetGroupId && this.permCacheService) {
            const hasUsersUpdate = await this.permCacheService.hasAny(targetGroupId, [
              { module: 'USERS', action: 'update' },
            ]);
            if (hasUsersUpdate) {
              throw new ForbiddenException('Không có quyền đổi mật khẩu của tài khoản quản trị người dùng');
            }
          }
        }
      }
    }

    const isSelf = actor ? Number(id) === Number(actor.id) : false;
    const passwordHash = await bcrypt.hash(newPass, 10);
    const result = await this.userRepo.createQueryBuilder().update()
      .set({
        password: passwordHash,
        password_reset_hash: null,
        password_reset_expires_at: null,
        session_version: () => '"session_version" + 1',
      })
      .where(isSelf ? { id, password: user.password, session_version: user.session_version } : { id })
      .returning(['session_version'])
      .execute();
    const written = result.raw[0];
    if (!written) throw new BadRequestException('Thông tin tài khoản đã thay đổi. Vui lòng thử lại.');
    const { password, session_version: _sv, ...profile } = user;
    if (isSelf && this.jwtService) {
      const access_token = this.jwtService.sign({
        username: user.username,
        sub: user.id,
        group_id: user.group?.id ?? user.group_id,
        full_name: user.full_name,
        tid: TenantContext.current().tenantId,
        sv: written.session_version,
      });
      return { ...profile, access_token };
    }
    return profile;
  }

  async getOnlineUsers(onTruncated?: () => void) {
    const limit = 200;
    const timeLimit = new Date(Date.now() - 15 * 60 * 1000); // 15 mins
    const rows = await this.userRepo.createQueryBuilder('user')
      .leftJoinAndSelect('user.group', 'group')
      .where('user.last_activity_at > :timeLimit', { timeLimit })
      .orderBy('user.last_activity_at', 'DESC')
      .take(limit + 1)
      .getMany();
    return limitRows(rows, limit, onTruncated);
  }

  // --- GROUP & PERMISSION MANAGEMENT ---
  async getAllGroups(lite = false) {
    if (lite) return this.groupRepo.find({ select: ['id', 'name'], order: { id: 'ASC' }, loadEagerRelations: false });
    return this.groupRepo.find({ order: { id: 'ASC' }, relations: ['permissions'] });
  }

  async getGroupDetail(id: number) {
    return this.groupRepo.findOne({ where: { id }, relations: ['permissions'] });
  }

  async assertPermissionsNotExceedingActor(actorGroupId: number | undefined, targetPermissions: any[]): Promise<void> {
    const actorPerms = actorGroupId
      ? await this.permRepo.find({ where: { group_id: actorGroupId } })
      : [];

    for (const p of targetPermissions) {
      const mod = p.module_code || p.moduleCode;
      const actorPerm = actorPerms.find((ap) => ap.module_code === mod);

      if (p.can_view && !actorPerm?.can_view) {
        throw new ForbiddenException(
          `Bạn không có quyền xem (can_view) trong module "${mod}" để cấp cho nhóm khác`,
        );
      }
      if (p.can_create && !actorPerm?.can_create) {
        throw new ForbiddenException(
          `Bạn không có quyền tạo (can_create) trong module "${mod}" để cấp cho nhóm khác`,
        );
      }
      if (p.can_update && !actorPerm?.can_update) {
        throw new ForbiddenException(
          `Bạn không có quyền sửa (can_update) trong module "${mod}" để cấp cho nhóm khác`,
        );
      }
      if (p.can_delete && !actorPerm?.can_delete) {
        throw new ForbiddenException(
          `Bạn không có quyền xoá (can_delete) trong module "${mod}" để cấp cho nhóm khác`,
        );
      }
      if (p.view_cost_price && !actorPerm?.view_cost_price) {
        throw new ForbiddenException(
          `Bạn không có quyền xem giá vốn (view_cost_price) trong module "${mod}" để cấp cho nhóm khác`,
        );
      }
    }
  }

  async createGroup(data: any, actor?: any) {
    if (actor) {
      const actorGroupId = actor.groupId || actor.group_id;
      if (data.permissions && Array.isArray(data.permissions) && data.permissions.length > 0) {
        await this.assertPermissionsNotExceedingActor(actorGroupId, data.permissions);
      }
    }

    const execute = async (manager?: EntityManager) => {
      const groupRepo = manager?.getRepository(UserGroup) ?? this.groupRepo;
      const permRepo = manager?.getRepository(GroupPermission) ?? this.permRepo;

      const group = groupRepo.create({ name: data.name, description: data.description });
      const saved = await groupRepo.save(group);

      if (data.permissions && data.permissions.length > 0) {
        const permObjects = data.permissions.map((p: any) => ({
          ...p,
          group_id: saved.id
        }));

        const perms = permRepo.create(permObjects);
        await permRepo.save(perms);
      }
      return saved;
    };

    const saved = this.dataSource?.transaction
      ? await this.dataSource.transaction(execute)
      : await execute();

    this.permCacheService?.invalidateGroup(saved.id);
    return saved;
  }

  async updateGroupPermissions(groupId: number, data: any, actor?: any) {
    const group = await this.groupRepo.findOne({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Không tìm thấy nhóm');

    if (actor) {
      const actorGroupId = actor.groupId || actor.group_id;
      if (actorGroupId && Number(actorGroupId) === Number(groupId)) {
        throw new ForbiddenException('Không thể tự chỉnh sửa quyền nhóm của chính mình');
      }

      if (data.permissions && Array.isArray(data.permissions) && data.permissions.length > 0) {
        await this.assertPermissionsNotExceedingActor(actorGroupId, data.permissions);
      }
    }

    if (data.permissions && Array.isArray(data.permissions) && data.permissions.length === 0 && !data.confirmEmpty) {
      throw new BadRequestException('Danh sách quyền trống');
    }

    const execute = async (manager?: EntityManager) => {
      const groupRepo = manager?.getRepository(UserGroup) ?? this.groupRepo;
      const permRepo = manager?.getRepository(GroupPermission) ?? this.permRepo;

      if (data.name) await groupRepo.update(groupId, { name: data.name, description: data.description });

      // Xóa quyền cũ và thêm quyền mới
      if (data.permissions) {
        await permRepo.delete({ group_id: groupId });

        const permObjects = data.permissions.map((p: any) => ({
          ...p,
          group_id: groupId
        }));

        if (permObjects.length > 0) {
          const perms = permRepo.create(permObjects);
          await permRepo.save(perms);
        }
      }
    };

    if (this.dataSource?.transaction) {
      await this.dataSource.transaction(execute);
    } else {
      await execute();
    }

    this.permCacheService?.invalidateGroup(groupId);
    return { success: true };
  }

  // --- QUAN TRỌNG: Lấy user kèm theo Permissions ---
  async findOneByUsernameForAuth(username: string) {
    if (!username || typeof username !== 'string') {
      return null;
    }
    const normalized = username.trim().toLowerCase();
    return this.userRepo.createQueryBuilder('user')
      .addSelect(['user.password', 'user.session_version'])
      .leftJoinAndSelect('user.group', 'group')
      .leftJoinAndSelect('group.permissions', 'permissions') // Lấy danh sách quyền
      .where('LOWER(user.username) = LOWER(:u)', { u: normalized })
      .orderBy('user.id', 'ASC')
      .getOne();
  }

  async findOneByIdForProfile(id: number) {
    return this.userRepo.findOne({ where: { id }, relations: ['group', 'group.permissions'] });
  }

  async updatePasswordHash(
    userId: number,
    passwordHash: string,
    previousPassword?: string,
  ): Promise<void> {
    const criteria = previousPassword === undefined ? userId : { id: userId, password: previousPassword };
    const values: Record<string, any> = {
      password: passwordHash,
      password_reset_hash: null,
      password_reset_expires_at: null,
    };
    await this.userRepo.update(criteria, values);
  }
}
