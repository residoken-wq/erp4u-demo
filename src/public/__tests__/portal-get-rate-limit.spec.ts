import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import {
    MemoryRateLimitStore,
    RATE_LIMIT_KEY,
    RateLimitGuard,
    RateLimitMetadataOptions,
    RateLimitService,
} from '../../common/security/rate-limit';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { PublicController } from '../public.controller';

describe('Public portal GET rate limits', () => {
    const reflector = new Reflector();
    const store = new MemoryRateLimitStore();
    const service = new RateLimitService(store);

    afterAll(() => store.onModuleDestroy());

    it.each([
        { handler: PublicController.prototype.getPortalQuote, prefix: 'quote:view:ip' },
        { handler: PurchasingController.prototype.getPortal, prefix: 'purchasing:portal-view:ip' },
        { handler: PurchasingController.prototype.getSupplierPortal, prefix: 'purchasing:supplier-portal-view:ip' },
        {
            handler: PurchasingController.prototype.getSupplierPortalOutsourcingMaterials,
            prefix: 'purchasing:supplier-portal-view:ip',
        },
    ])('$handler.name limits each IP to 120 requests per minute', ({ handler, prefix }) => {
        expect(reflector.get(GUARDS_METADATA, handler)).toContain(RateLimitGuard);
        const rule = reflector.get<RateLimitMetadataOptions>(RATE_LIMIT_KEY, handler);
        expect(rule.prefix).toBe(prefix);
        expect(rule.maxGetter(service)).toBe(120);
        expect(rule.windowMsGetter(service)).toBe(60000);
    });
});
