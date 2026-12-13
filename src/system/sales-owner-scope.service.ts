import { ForbiddenException, Injectable } from '@nestjs/common';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { hasPermission } from '../auth/rbac-assert.helper';
import { SystemService } from './system.service';

const CONFIG_KEY = 'SALES_OWNER_SCOPE_ENABLED';

export interface ScopeActor {
  id: number;
  groupId?: number | null;
  group_id?: number | null;
}

type OwnerScope =
  | { kind: 'all' }
  | { kind: 'none' }
  | { kind: 'assigned'; actorId: number };

@Injectable()
export class SalesOwnerScopeService {
  constructor(
    private readonly system: SystemService,
    private readonly permissions: PermissionCacheService,
  ) {}

  // Both customers and sales orders use assigned_to_id. Pass a query-builder alias.
  async predicate(actor: ScopeActor | null | undefined, alias: string) {
    const scope = await this.resolve(actor);
    if (scope.kind === 'all') return null;
    if (scope.kind === 'none') return { sql: '1 = 0', parameters: {} };

    const quotedAlias = `"${alias.replace(/"/g, '""')}"`;
    return {
      sql: `${quotedAlias}."assigned_to_id" = :salesOwnerScopeActorId`,
      parameters: { salesOwnerScopeActorId: scope.actorId },
    };
  }

  async canView(
    actor: ScopeActor | null | undefined,
    record: { assigned_to_id: number | null },
  ): Promise<boolean> {
    const scope = await this.resolve(actor);
    return scope.kind === 'all'
      || (scope.kind === 'assigned' && scope.actorId === record.assigned_to_id);
  }

  async initialOwner(actor: ScopeActor | null, requested?: number | null) {
    if (await this.isEnabled()) {
      if (!actor || !Number.isSafeInteger(actor.id) || actor.id <= 0 ||
          !(actor.groupId ?? actor.group_id)) {
        throw new ForbiddenException();
      }
      if (requested != null && Number(requested) !== actor.id &&
          (!(await hasPermission(actor, this.permissions, 'SALES_SCOPE_ALL', 'view')) ||
           !(await hasPermission(actor, this.permissions, 'SALES', 'update')))) {
        throw new ForbiddenException();
      }
    }
    return requested ?? actor?.id;
  }

  async requireAll(actor: ScopeActor | null | undefined) {
    if (await this.predicate(actor, 'owner')) throw new ForbiddenException();
  }

  async canViewFinancialAnalytics(actor: ScopeActor | null | undefined) {
    return !(await this.isEnabled()) || hasPermission(actor, this.permissions, 'FINANCE', 'view');
  }

  async isEnabled() {
    const setting = (await this.system.getValue(CONFIG_KEY))?.trim().toLowerCase();
    return setting === 'true' || setting === '1';
  }

  private async resolve(actor: ScopeActor | null | undefined): Promise<OwnerScope> {
    if (!(await this.isEnabled())) return { kind: 'all' };
    if (!actor || !Number.isSafeInteger(actor.id) || actor.id <= 0 ||
        !(actor.groupId ?? actor.group_id)) return { kind: 'none' };

    if (await hasPermission(actor, this.permissions, 'SALES_SCOPE_ALL', 'view')) {
      return { kind: 'all' };
    }
    return { kind: 'assigned', actorId: actor.id };
  }
}

export type OwnerPredicate = Awaited<ReturnType<SalesOwnerScopeService['predicate']>>;

export function matchesOwner(predicate: OwnerPredicate, record: { assigned_to_id: number | null }) {
  if (!predicate) return true;
  const actorId = predicate.parameters.salesOwnerScopeActorId;
  return actorId !== undefined && actorId === record.assigned_to_id;
}