import { Injectable, BadRequestException, NotFoundException, ForbiddenException, UnauthorizedException, Inject, forwardRef, Optional } from '@nestjs/common';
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
import * as bcrypt from 'bcrypt';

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
  ) {
  }

  // --- USER MANAGEMENT ---
  async getAllUsers() {
    return this.userRepo.find({ relations: ['group'], order: { id: 'DESC' } });
  }

  private readonly sessionUsers = new Map<string, {
    expiresAt: number;
    user: Promise<Pick<User, 'id' | 'username' | 'full_name' | 'group_id' | 'is_active'> | null>;
  }>();

  private sessionKey(id: number) {
    return `${TenantContext.current().schema}:${id}`;
  }

  async resolveSessionUser(id: number) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new UnauthorizedException();

    const key = this.sessionKey(id);
    const now = Date.now();
    let entry = this.sessionUsers.get(key);
    if (!entry || entry.expiresAt <= now) {
      if (this.sessionUsers.size >= 10_000) {
        this.sessionUsers.delete(this.sessionUsers.keys().next().value!);
      }
      entry = {
        expiresAt: now + 30_000,
        user: this.userRepo.findOne({
          where: { id },
          select: { id: true, username: true, full_name: true, group_id: true, is_active: true },
        }),
      };
      this.sessionUsers.set(key, entry);
    }

    const user = await entry.user.catch((error) => {
      if (this.sessionUsers.get(key) === entry) this.sessionUsers.delete(key);
      throw error;
    });
    if (!user || user.is_active === false) throw new UnauthorizedException();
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
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('user_quota:' || current_schema()))");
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
      if (Object.keys(changes).length) await repo.update(id, changes);
      return repo.findOne({ where: { id }, relations: ['group'] });
    };

    const updated = await (this.dataSource?.transaction ? this.dataSource.transaction(execute) : execute());
    this.sessionUsers.delete(this.sessionKey(id));
    return updated;
  }

  async deleteUser(id: number, actor?: any) {
    const user = await this.userRepo.findOne({ where: { id } });
    if (!user) {
      this.sessionUsers.delete(this.sessionKey(id));
      return;
    }
    if (this.demoModeService.isDemoMode() && this.demoModeService.isDemoUser(user.username)) {
      throw new ForbiddenException('Không được phép trên bản demo');
    }
    if (user.username === 'admin') {
      throw new ForbiddenException('Không thể xóa tài khoản admin');
    }
    const deleted = await this.userRepo.delete(id);
    this.sessionUsers.delete(this.sessionKey(id));
    return deleted;
  }

  async changePassword(id: number, data: any, actor?: any) {
    let user: User | null = null;
    if (typeof this.userRepo.createQueryBuilder === 'function') {
      user = await this.userRepo.createQueryBuilder('user')
        .addSelect('user.password')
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

    if (!newPass || typeof newPass !== 'string' || newPass.length < 8) {
      throw new BadRequestException('Mật khẩu mới phải có ít nhất 8 ký tự');
    }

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

    await this.updatePasswordHash(id, await bcrypt.hash(newPass, 10));
    const { password, ...profile } = user;
    return profile;
  }

  async getOnlineUsers() {
    const timeLimit = new Date(Date.now() - 15 * 60 * 1000); // 15 mins
    return this.userRepo.createQueryBuilder('user')
      .leftJoinAndSelect('user.group', 'group')
      .where('user.last_activity_at > :timeLimit', { timeLimit })
      .orderBy('user.last_activity_at', 'DESC')
      .getMany();
  }

  // --- GROUP & PERMISSION MANAGEMENT ---
  async getAllGroups() {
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
    if (actor && actor.username !== 'admin') {
      const actorGroupId = actor.groupId || actor.group_id;
      if (data.permissions && Array.isArray(data.permissions) && data.permissions.length > 0) {
        await this.assertPermissionsNotExceedingActor(actorGroupId, data.permissions);
      }
    }

    const group = this.groupRepo.create({ name: data.name, description: data.description });
    const saved = await this.groupRepo.save(group);

    if (data.permissions && data.permissions.length > 0) {
      const permObjects = data.permissions.map((p: any) => ({
        ...p,
        group_id: saved.id
      }));

      const perms = this.permRepo.create(permObjects);
      await this.permRepo.save(perms);
    }
    this.permCacheService?.invalidateGroup(saved.id);
    return saved;
  }

  async updateGroupPermissions(groupId: number, data: any, actor?: any) {
    const group = await this.groupRepo.findOne({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Không tìm thấy nhóm');

    if (actor && actor.username !== 'admin') {
      const actorGroupId = actor.groupId || actor.group_id;
      if (actorGroupId && Number(actorGroupId) === Number(groupId)) {
        throw new ForbiddenException('Không thể tự chỉnh sửa quyền nhóm của chính mình');
      }

      if (data.permissions && Array.isArray(data.permissions) && data.permissions.length > 0) {
        await this.assertPermissionsNotExceedingActor(actorGroupId, data.permissions);
      }
    }

    if (data.name) await this.groupRepo.update(groupId, { name: data.name, description: data.description });

    // Xóa quyền cũ và thêm quyền mới
    if (data.permissions) {
      if (Array.isArray(data.permissions) && data.permissions.length === 0 && !data.confirmEmpty) {
        throw new BadRequestException('Danh sách quyền trống');
      }

      await this.permRepo.delete({ group_id: groupId });

      const permObjects = data.permissions.map((p: any) => ({
        ...p,
        group_id: groupId
      }));

      const perms = this.permRepo.create(permObjects);
      await this.permRepo.save(perms);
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
      .addSelect('user.password')
      .leftJoinAndSelect('user.group', 'group')
      .leftJoinAndSelect('group.permissions', 'permissions') // Lấy danh sách quyền
      .where('LOWER(user.username) = LOWER(:u)', { u: normalized })
      .orderBy('user.id', 'ASC')
      .getOne();
  }

  async findOneByIdForProfile(id: number) {
    return this.userRepo.findOne({ where: { id }, relations: ['group', 'group.permissions'] });
  }

  async updatePasswordHash(userId: number, passwordHash: string): Promise<void> {
    await this.userRepo.update(userId, { password: passwordHash });
  }
}
