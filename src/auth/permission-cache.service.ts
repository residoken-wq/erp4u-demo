import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GroupPermission } from '../users/entities/group-permission.entity';
import { PermAction, ACTION_COLUMN } from './permission-catalog';
import { TenantContext } from '../common/tenancy/tenant-context';

interface CacheEntry {
  permissions: GroupPermission[];
  expiresAt: number;
}

@Injectable()
export class PermissionCacheService {
  private readonly logger = new Logger(PermissionCacheService.name);
  private cache = new Map<string, CacheEntry>();
  private readonly CACHE_TTL_MS = 60 * 1000;

  constructor(
    @InjectRepository(GroupPermission)
    private permRepo: Repository<GroupPermission>,
  ) {}

  private getCacheKey(groupId: number, tenantId?: string): string {
    const tId = tenantId || TenantContext.current().tenantId;
    return `${tId}:${groupId}`;
  }

  async getGroupPermissions(groupId: number): Promise<GroupPermission[]> {
    if (!groupId) return [];

    const now = Date.now();
    const cacheKey = this.getCacheKey(groupId);
    const cached = this.cache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return cached.permissions;
    }

    try {
      const permissions = await this.permRepo.find({ where: { group_id: groupId } });
      this.cache.set(cacheKey, {
        permissions,
        expiresAt: now + this.CACHE_TTL_MS,
      });
      return permissions;
    } catch {
      this.logger.warn(`Could not fetch permissions for group ${groupId}`);
      if (cached) {
        throw new ServiceUnavailableException('Không thể xác minh quyền truy cập');
      }
      return [];
    }
  }

  async hasAny(groupId: number, anyList: { module: string; action: PermAction }[]): Promise<boolean> {
    if (!groupId || !anyList || anyList.length === 0) return false;

    const permissions = await this.getGroupPermissions(groupId);
    for (const req of anyList) {
      const p = permissions.find((perm) => perm.module_code === req.module);
      if (p) {
        const col = ACTION_COLUMN[req.action];
        if (col && p[col as keyof GroupPermission]) {
          return true;
        }
      }
    }
    return false;
  }

  async canViewCostPrice(user: any, allowedModules: string[] = ['PRODUCT']): Promise<boolean> {
    if (!user) return false;
    const groupId = user.groupId || user.group_id;
    if (!groupId) return false;

    const permissions = await this.getGroupPermissions(groupId);
    const targetModules = allowedModules && allowedModules.length > 0 ? allowedModules : ['PRODUCT'];
    const modulesToCheck = new Set(targetModules);
    for (const p of permissions) {
      if (modulesToCheck.has(p.module_code)) {
        if (p.view_cost_price === true || (p.view_cost_price as any) === 1) {
          return true;
        }
      }
    }
    return false;
  }

  async canViewPurchaseCost(user: any, allowedModules: string[] = ['PURCHASE', 'INVENTORY']): Promise<boolean> {
    if (!user) return false;
    const canCost = await this.canViewCostPrice(user, allowedModules);
    if (canCost) return true;
    const groupId = user.groupId || user.group_id;
    if (!groupId) return false;

    const permissions = await this.getGroupPermissions(groupId);
    const purchasePerm = permissions.find((p) => p.module_code === 'PURCHASE');
    if (purchasePerm && (purchasePerm.can_view === true || (purchasePerm.can_view as any) === 1)) {
      return true;
    }
    return false;
  }


  invalidateGroup(groupId?: number): void {
    const tenantId = TenantContext.current().tenantId;
    if (groupId !== undefined) {
      this.cache.delete(`${tenantId}:${groupId}`);
    } else {
      this.invalidateTenant(tenantId);
    }
  }

  invalidateTenant(tenantId?: string): void {
    const targetTenant = tenantId || TenantContext.current().tenantId;
    const prefix = `${targetTenant}:`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  clearAll(): void {
    this.cache.clear();
  }
}
