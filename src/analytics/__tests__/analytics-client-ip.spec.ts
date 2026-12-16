import { Request } from 'express';
import { resolveAnalyticsClientIp } from '../analytics.controller';

const reqWith = (r: Record<string, unknown>) => r as unknown as Request;

describe('resolveAnalyticsClientIp', () => {
    it('uses req.ip and ignores forwarding/CDN headers', () => {
        const req = reqWith({
            ip: '203.0.113.20',
            headers: {
                'x-forwarded-for': '198.51.100.1',
                'cf-connecting-ip': '198.51.100.2',
                'true-client-ip': '198.51.100.3',
                'x-real-ip': '198.51.100.4',
            },
        });
        expect(resolveAnalyticsClientIp(req, undefined, 'production')).toBe('203.0.113.20');
    });

    it('ignores body client_ip in production even when the server IP is private', () => {
        const req = reqWith({ ip: '10.0.0.4', headers: {} });
        expect(resolveAnalyticsClientIp(req, '203.0.113.30', 'production')).toBe('10.0.0.4');
    });

    it('accepts a public body client_ip outside production when the server IP is private', () => {
        const req = reqWith({ ip: '::ffff:127.0.0.1', headers: {} });
        expect(resolveAnalyticsClientIp(req, ' 203.0.113.30 ', 'development')).toBe('203.0.113.30');
        expect(resolveAnalyticsClientIp(req, '203.0.113.30', undefined)).toBe('203.0.113.30');
    });

    it('keeps the server IP outside production when it is public or body client_ip is private', () => {
        expect(resolveAnalyticsClientIp(reqWith({ ip: '203.0.113.40' }), '203.0.113.30', 'development')).toBe('203.0.113.40');
        expect(resolveAnalyticsClientIp(reqWith({ ip: '10.0.0.4' }), '192.168.1.5', 'development')).toBe('10.0.0.4');
    });
});
