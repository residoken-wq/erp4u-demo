import { Reflector } from '@nestjs/core';
import { RATE_LIMIT_KEY } from '../../common/security/rate-limit';
import { PortalController } from '../portal.controller';

describe('PortalController GET rate limits', () => {
    const reflector = new Reflector();
    const controller = PortalController.prototype;

    it.each([
        [controller.getDashboard, 'portal:dashboard:ip', 120],
        [controller.validateToken, 'portal:validate-token:ip', 60],
        [controller.getPromotionDetail, 'portal:promotion-view:ip', 120],
        [controller.getProductStats, 'portal:product-stats:ip', 120],
    ] as const)('limits %p with %s to %i requests per minute', (handler, prefix, max) => {
        const rule = reflector.get(RATE_LIMIT_KEY, handler);
        expect(rule).toHaveProperty('prefix', prefix);
        expect(rule.maxGetter()).toBe(max);
        expect(rule.windowMsGetter()).toBe(60000);
    });
});
