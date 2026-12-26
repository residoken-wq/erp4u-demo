import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import {
    MemoryRateLimitStore,
    RATE_LIMIT_KEY,
    RateLimitGuard,
    RateLimitMetadataOptions,
    RateLimitService,
} from '../../common/security/rate-limit';
import { ShippingController } from '../shipping.controller';

describe('Shipping webhook rate limits', () => {
    const reflector = new Reflector();
    const store = new MemoryRateLimitStore();
    const service = new RateLimitService(store);

    afterAll(() => store.onModuleDestroy());

    it.each([
        { handler: ShippingController.prototype.handleGhtkWebhook, prefix: 'shipping:webhook:ghtk:ip' },
        { handler: ShippingController.prototype.verifyLalamoveWebhook, prefix: 'shipping:webhook:lalamove:ip' },
        { handler: ShippingController.prototype.handleLalamoveWebhook, prefix: 'shipping:webhook:lalamove:ip' },
    ])('$handler.name limits each IP to 300 requests per 60 seconds', ({ handler, prefix }) => {
        expect(reflector.get(GUARDS_METADATA, handler)).toContain(RateLimitGuard);
        const rule = reflector.get<RateLimitMetadataOptions>(RATE_LIMIT_KEY, handler);
        expect(rule).toBeDefined();
        expect(rule.prefix).toBe(prefix);
        expect(rule.maxGetter(service)).toBe(300);
        expect(rule.windowMsGetter(service)).toBe(60000);
    });
});
