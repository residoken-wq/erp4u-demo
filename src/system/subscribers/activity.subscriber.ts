import { EventSubscriber, EntitySubscriberInterface, InsertEvent, UpdateEvent, RemoveEvent, DataSource } from 'typeorm';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ActivityLog } from '../entities/activity-log.entity';
import { UserContextService } from '../../common/services/user-context.service';
import { redactSensitive } from './redact-sensitive';

const sensitiveAuditKeys = new Set([
    'password',
    'password_hash',
    'password_reset_hash',
    'token',
    'api_token',
    'access_token',
    'refresh_token',
    'portal_token',
    'token_hash',
    'token_hint',
    'otp',
    'otp_code',
    'secret',
    'secret_key',
    'oa_secret_key',
].map(normalizeAuditKey));

function normalizeAuditKey(key: string): string {
    return key.replace(/_/g, '').toLowerCase();
}

function isSensitiveAuditKey(key: string): boolean {
    return sensitiveAuditKeys.has(normalizeAuditKey(key));
}

function serializeAuditValue(value: unknown): string | undefined {
    return JSON.stringify(value, (key, entry) => isSensitiveAuditKey(key) ? undefined : entry);
}

@Injectable()
@EventSubscriber()
export class ActivitySubscriber implements EntitySubscriberInterface {
    constructor(@InjectDataSource() readonly dataSource: DataSource) {
        dataSource.subscribers.push(this);
    }

    // Dropped listenTo() so TypeORM listens to all entities.

    async afterInsert(event: InsertEvent<any>) {
        if (!this.shouldLog(event.metadata.targetName)) return;

        const user = UserContextService.getUser();
        await this.logActivity(event.manager, 'CREATE', event.metadata.tableName, this.entityId(event.metadata, event.entity), user, null, event.entity);
    }

    async afterUpdate(event: UpdateEvent<any>) {
        if (!this.shouldLog(event.metadata.targetName)) return;

        const user = UserContextService.getUser();

        // Calculate Diff
        const diff = this.calculateDiff(event.databaseEntity, event.entity, event.updatedColumns);

        if (Object.keys(diff.new).length > 0) {
            await this.logActivity(event.manager, 'UPDATE', event.metadata.tableName, this.entityId(event.metadata, event.databaseEntity), user, diff, null);
        }
    }

    async afterRemove(event: RemoveEvent<any>) {
        if (!this.shouldLog(event.metadata.targetName)) return;
        const user = UserContextService.getUser();
        const entityId = this.entityId(event.metadata, event.databaseEntity ?? event.entityId ?? event.entity);
        await this.logActivity(event.manager, 'DELETE', event.metadata.tableName, entityId, user, null, null);
    }

    private entityId(metadata: InsertEvent<any>['metadata'], entity: any): string {
        if (entity == null) return '?';
        if (typeof entity !== 'object') return String(entity);
        if (entity.id != null) return String(entity.id);
        const parts = metadata.primaryColumns?.map(column => entity[column.propertyName] ?? '?');
        return parts?.join('/') || '?';
    }

    private shouldLog(targetName: any): boolean {
        // Exclude ActivityLog and maybe others
        const name = typeof targetName === 'function' ? targetName.name : targetName;
        if (
            name === 'ActivityLog' ||
            name === 'SystemConfig' ||
            name === 'AnalyticsVisitor' ||
            name === 'RbacAccessLog' ||
            (typeof name === 'string' && (name.startsWith('Chatbot') || name.startsWith('chatbot_')))
        ) return false;
        return true;
    }

    private calculateDiff(oldEntity: any, newEntity: any, updatedColumns: any[]) {
        const oldValue: any = {};
        const newValue: any = {};

        updatedColumns.forEach(col => {
            const prop = col.propertyName;
            // Skip timestamps if managed automatically and not business logic
            if (prop === 'updated_at' || isSensitiveAuditKey(prop) || isSensitiveAuditKey(col.databaseName ?? prop)) return;

            const vOld = serializeAuditValue(oldEntity[prop]);
            const vNew = serializeAuditValue(newEntity[prop]);

            if (vOld !== vNew) {
                oldValue[prop] = vOld === undefined ? undefined : JSON.parse(vOld);
                newValue[prop] = vNew === undefined ? undefined : JSON.parse(vNew);
            }
        });

        return { old: oldValue, new: newValue };
    }

    private async logActivity(manager: any, action: string, module: string, entityId: any, user: any, details: any, fullNewEntity: any) {
        try {
            const repo = manager.getRepository(ActivityLog);
            const maxLength = Number(repo.metadata?.findColumnWithPropertyName('entity_id')?.length);

            // If Create, we might just store a summary or key fields
            let desc = '';
            if (action === 'CREATE') {
                desc = `Created ${module} #${entityId}`;
            } else if (action === 'UPDATE') {
                const keys = Object.keys(details.new).join(', ');
                desc = `Updated ${module} #${entityId}: ${keys}`;
            } else {
                desc = `Deleted ${module} #${entityId}`;
            }

            const rawDetails = action === 'UPDATE' ? details : (fullNewEntity ? { new: JSON.parse(serializeAuditValue(fullNewEntity)!) } : null);
            const safeDetails = rawDetails ? redactSensitive(rawDetails) : null;

            await repo.save({
                action,
                module: module.toUpperCase(),
                entity_id: maxLength > 0 ? Array.from(String(entityId)).slice(0, maxLength).join('') : entityId,
                user_id: user?.id || null,
                username: user?.username || 'System',
                full_name: user?.full_name || user?.username || 'System',
                description: desc,
                details: safeDetails
            }, { listeners: false });
        } catch (e) {
            console.error('Logging Failed', e);
        }
    }
}
