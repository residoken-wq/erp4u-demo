import { getRequestClientIp } from '../client-ip.util';

describe('getRequestClientIp', () => {
    it('prefers req.ip over socket address', () => {
        expect(getRequestClientIp({ ip: '203.0.113.10', socket: { remoteAddress: '10.0.0.5' } })).toBe('203.0.113.10');
    });

    it('does not read x-forwarded-for or other forwarding headers', () => {
        const req = {
            headers: {
                'x-forwarded-for': '198.51.100.1, 10.0.0.2',
                'x-real-ip': '198.51.100.2',
                'cf-connecting-ip': '198.51.100.3',
                'true-client-ip': '198.51.100.4',
            },
            socket: { remoteAddress: '10.0.0.9' },
        };
        expect(getRequestClientIp(req)).toBe('10.0.0.9');
        expect(getRequestClientIp({ ...req, ip: '203.0.113.7' })).toBe('203.0.113.7');
    });

    it('strips the IPv4-mapped IPv6 prefix', () => {
        expect(getRequestClientIp({ ip: '::ffff:203.0.113.8' })).toBe('203.0.113.8');
        expect(getRequestClientIp({ socket: { remoteAddress: '::FFFF:127.0.0.1' } })).toBe('127.0.0.1');
        expect(getRequestClientIp({ ip: '::1' })).toBe('::1');
    });

    it('falls back to socket then connection remoteAddress, else empty string', () => {
        expect(getRequestClientIp({ ip: '', socket: { remoteAddress: '192.0.2.1' } })).toBe('192.0.2.1');
        expect(getRequestClientIp({ ip: undefined, socket: {}, connection: { remoteAddress: '192.0.2.2' } })).toBe('192.0.2.2');
        expect(getRequestClientIp({ ip: ['203.0.113.1'] })).toBe('');
        expect(getRequestClientIp({})).toBe('');
        expect(getRequestClientIp(null)).toBe('');
        expect(getRequestClientIp(undefined)).toBe('');
    });
});
