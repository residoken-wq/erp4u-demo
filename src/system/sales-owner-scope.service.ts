import { Injectable } from '@nestjs/common';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { hasPermission } from '../auth/rbac-assert.helper';
import { SystemService } from './system.service';

const CONFIG_KEY = 'SALES_OWNER_SCOPE_ENABLED';

interface ScopeActor {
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

  private async resolve(actor: ScopeActor | null | undefined): Promise<OwnerScope> {
    const setting = (await this.system.getValue(CONFIG_KEY))?.trim().toLowerCase();
    if (setting !== 'true' && setting !== '1') return { kind: 'all' };
    if (!actor || !Number.isSafeInteger(actor.id) || actor.id <= 0) return { kind: 'none' };

    if (await hasPermission(actor, this.permissions, 'SALES_SCOPE_ALL', 'view')) {
      return { kind: 'all' };
    }
    return { kind: 'assigned', actorId: actor.id };
  }
}
