import { DataSource, InsertEvent, UpdateEvent } from 'typeorm';
import { ActivitySubscriber } from './activity.subscriber';

describe('ActivitySubscriber', () => {
    const save = jest.fn();
    const manager = { getRepository: () => ({ save }) };
    const metadata = { targetName: 'DemoEntity', tableName: 'demo_entities' };
    let subscriber: ActivitySubscriber;

    beforeEach(() => {
        save.mockClear();
        subscriber = new ActivitySubscriber({ subscribers: [] } as unknown as DataSource);
    });

    it('uses primary column order on insert, update and removal, including zero', async () => {
        const databaseEntity = { request_key: 'demo', customer_id: 0, label: 'old' };
        const event = {
            manager, databaseEntity,
            metadata: { ...metadata, primaryColumns: [{ propertyName: 'customer_id' }, { propertyName: 'request_key' }] },
        };
        await subscriber.afterInsert({ ...event, entity: databaseEntity } as any);
        await subscriber.afterUpdate({ ...event, entity: { label: 'new' }, updatedColumns: [{ propertyName: 'label' }] } as any);
        await subscriber.afterRemove(event as any);
        expect(save.mock.calls.map(([row]) => [row.entity_id, row.description])).toEqual([
            ['0/demo', 'Created demo_entities #0/demo'],
            ['0/demo', 'Updated demo_entities #0/demo: label'],
            ['0/demo', 'Deleted demo_entities #0/demo'],
        ]);
    });

    it('limits entity_id to the configured column length', async () => {
        const repo = { save, metadata: { findColumnWithPropertyName: () => ({ length: '4' }) } };
        await subscriber.afterRemove({
            manager: { getRepository: () => repo },
            metadata: { ...metadata, primaryColumns: [{ propertyName: 'code' }] },
            entityId: { code: 'DEMO123' },
        } as any);
        expect(save.mock.calls[0][0].entity_id).toBe('DEMO');
    });

    it('omits credential keys from snapshots, including nested objects in arrays', async () => {
        const credentials = Object.fromEntries([
            'password', 'password_hash', 'password_reset_hash', 'token', 'api_token',
            'access_token', 'refresh_token', 'portal_token', 'token_hash', 'token_hint',
            'otp', 'otp_code', 'secret', 'secret_key', 'oa_secret_key',
        ].map(key => [key, 'demo-credential']));
        const entity = {
            id: 1,
            ...credentials,
            settings: [{ label: 'Demo', refreshToken: 'demo-credential', OTP_CODE: '000001' }],
        };

        await subscriber.afterInsert({ entity, manager, metadata } as unknown as InsertEvent<typeof entity>);

        expect(save).toHaveBeenCalledWith(expect.objectContaining({
            details: { new: { id: 1, settings: [{ label: 'Demo' }] } },
        }), { listeners: false });
        expect(entity).toHaveProperty('password', 'demo-credential');
    });

    it('filters both sides of updates and omits sensitive column names from the description', async () => {
        const databaseEntity = { id: 1, digest: 'old', profile: { label: 'Old', token: 'old' } };
        const entity = { digest: 'new', profile: { label: 'New', token: 'new' } };
        const updatedColumns = [
            { propertyName: 'digest', databaseName: 'token_hash' },
            { propertyName: 'profile' },
        ];

        await subscriber.afterUpdate({
            databaseEntity, entity, manager, metadata, updatedColumns,
        } as unknown as UpdateEvent<typeof entity>);

        expect(save).toHaveBeenCalledWith(expect.objectContaining({
            description: 'Updated demo_entities #1: profile',
            details: { old: { profile: { label: 'Old' } }, new: { profile: { label: 'New' } } },
        }), { listeners: false });
    });

    it('skips a diff when only a nested credential changes', async () => {
        await subscriber.afterUpdate({
            databaseEntity: { id: 1, profile: { token: 'old' } },
            entity: { profile: { token: 'new' } },
            manager,
            metadata,
            updatedColumns: [{ propertyName: 'profile' }],
        } as unknown as UpdateEvent<{ profile: { token: string } }>);

        expect(save).not.toHaveBeenCalled();
    });
});
