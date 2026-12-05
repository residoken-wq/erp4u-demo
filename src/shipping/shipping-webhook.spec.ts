import { Logger } from '@nestjs/common';
import { TenantConfigService } from '../common/tenancy/tenant-config.service';
import { GhtkService } from './carriers/ghtk.service';
import { LalamoveService } from './carriers/lalamove.service';
import { ShippingController } from './shipping.controller';

describe.each([
    ['GHTK', 'handleGhtkWebhook', 'saveConfig', 'getConfig'],
    ['LALAMOVE', 'handleLalamoveWebhook', 'saveLalamoveConfig', 'getLalamoveConfig'],
] as const)('%s webhook authentication', (carrier, webhook, save, read) => {
    const token = 'demo-webhook-token-000001';
    const key = carrier + '_WEBHOOK_TOKEN';
    const body = { tracking: 'DEMO_01' };
    const stored = new Map<string, string>();
    const set = jest.fn(async (name: string, value: string) => { stored.set(name, value); });
    const get = jest.fn(async (name: string) => stored.get(name));
    const tenantConfig = { get, set, getMany: jest.fn().mockResolvedValue({}) } as unknown as TenantConfigService;
    const ghtk = new GhtkService(null, null, null, null, tenantConfig);
    const lalamove = new LalamoveService(null, null, null, null, tenantConfig);
    const service = carrier === 'GHTK' ? ghtk : lalamove;
    const handleWebhook = jest.spyOn(service, 'handleWebhook').mockResolvedValue(undefined);
    const controller = new ShippingController(ghtk, lalamove, null, null, null);

    beforeEach(() => {
        jest.clearAllMocks();
        stored.clear();
    });

    it.each([
        ['header', token, undefined],
        ['query', undefined, token],
    ])('accepts a matching %s token', async (_source, header, query) => {
        stored.set(key, token);
        await controller[webhook](body, header, query);
        expect(get).toHaveBeenCalledWith(key, { fallbackToEnv: false });
        expect(handleWebhook).toHaveBeenCalledWith(body);
    });

    it.each([
        ['incorrect token', token, 'demo-webhook-token-000002'],
        ['missing token', token, undefined],
        ['unconfigured tenant', undefined, token],
    ])('returns 401 for %s', async (_case, configured, supplied) => {
        if (configured) stored.set(key, configured);
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
        try {
            await expect(controller[webhook](body, supplied)).rejects.toMatchObject({ status: 401 });
            expect(handleWebhook).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledTimes(1);
            expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
        } finally {
            warn.mockRestore();
        }
    });

    it('stores the trimmed token and reports only its configuration status', async () => {
        await expect(controller[read]()).resolves.toMatchObject({ webhookTokenConfigured: false });
        const saved = await controller[save]({ webhookToken: ' ' + token + ' ' });
        expect(set).toHaveBeenCalledWith(key, token, expect.any(Object));
        expect(saved).toMatchObject({ success: true });
        const config = await controller[read]();
        expect(config).toMatchObject({ webhookTokenConfigured: true });
        expect(config).not.toHaveProperty('webhookToken');
        expect(JSON.stringify([saved, config])).not.toContain(token);
        await controller[save]({});
        expect(set).toHaveBeenCalledTimes(1);
    });

    it.each(['x'.repeat(23), 'x'.repeat(129), 123, null])('rejects invalid configuration %p', async (value) => {
        await expect(controller[save]({ webhookToken: value as string })).rejects.toMatchObject({ status: 400 });
        expect(set).not.toHaveBeenCalled();
    });
});
