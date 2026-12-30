import * as crypto from 'crypto';
import {
  DEFAULT_SESSION_TTL_MS,
  DEFAULT_SESSION_TTL_SECONDS,
  getAuthSessionTtlSeconds,
  getPortalSessionTtlMs,
  parseSessionTtl,
} from '../../common/security/session-ttl.util';
import { PortalController } from '../../public/portal.controller';

describe('Configurable Session TTL (41-13)', () => {
  const origEnv = process.env;

  beforeEach(() => {
    process.env = { ...origEnv };
    delete process.env.AUTH_SESSION_TTL;
    delete process.env.PORTAL_SESSION_TTL;
  });

  afterAll(() => {
    process.env = origEnv;
  });

  it('defaults to 1 day (86400s / 86400000ms) when env vars are unset or blank', () => {
    const warn = jest.fn();
    expect(getAuthSessionTtlSeconds(warn)).toBe(DEFAULT_SESSION_TTL_SECONDS);
    expect(getPortalSessionTtlMs(warn)).toBe(DEFAULT_SESSION_TTL_MS);

    process.env.AUTH_SESSION_TTL = '   ';
    process.env.PORTAL_SESSION_TTL = '';
    expect(getAuthSessionTtlSeconds(warn)).toBe(86400);
    expect(getPortalSessionTtlMs(warn)).toBe(86400000);
    expect(warn).not.toHaveBeenCalled();
  });

  it('parses valid AUTH_SESSION_TTL and PORTAL_SESSION_TTL formats (s, m, h, d, w)', () => {
    const warn = jest.fn();
    process.env.AUTH_SESSION_TTL = '12h';
    process.env.PORTAL_SESSION_TTL = '30m';

    expect(getAuthSessionTtlSeconds(warn)).toBe(12 * 3600);
    expect(getPortalSessionTtlMs(warn)).toBe(30 * 60 * 1000);

    expect(parseSessionTtl('2d', 'AUTH_SESSION_TTL', warn).ttlSeconds).toBe(2 * 86400);
    expect(parseSessionTtl('45s', 'AUTH_SESSION_TTL', warn).ttlSeconds).toBe(45);
    expect(parseSessionTtl('1w', 'PORTAL_SESSION_TTL', warn).ttlMs).toBe(7 * 86400 * 1000);
    expect(warn).not.toHaveBeenCalled();
  });

  it('treats a plain positive integer as seconds (jsonwebtoken semantics)', () => {
    const warn = jest.fn();
    expect(parseSessionTtl('3600', 'AUTH_SESSION_TTL', warn)).toMatchObject({ ttlSeconds: 3600, ttlMs: 3600 * 1000, usedDefault: false });
    expect(parseSessionTtl(' 86400 ', 'PORTAL_SESSION_TTL', warn).ttlMs).toBe(86400 * 1000);
    expect(warn).not.toHaveBeenCalled();
    expect(parseSessionTtl('0', 'AUTH_SESSION_TTL', warn).usedDefault).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('caps values above 30 days at 30 days with a warning', () => {
    const warn = jest.fn();
    expect(parseSessionTtl('30d', 'AUTH_SESSION_TTL', warn).ttlSeconds).toBe(30 * 86400);
    expect(warn).not.toHaveBeenCalled();
    for (const big of ['31d', '5w', '99999999', '1000000h']) {
      const parsed = parseSessionTtl(big, 'AUTH_SESSION_TTL', warn);
      expect(parsed).toMatchObject({ ttlSeconds: 30 * 86400, ttlMs: 30 * 86400 * 1000, normalized: '30d', usedDefault: false });
    }
    expect(warn).toHaveBeenCalledTimes(4);
    expect(warn.mock.calls[0][0]).toContain('maximum');
  });

  it('logs a warning and falls back to 1 day when value is invalid', () => {
    const warn = jest.fn();
    for (const bad of ['abc', '0d', '-2h', '500ms', '10x']) {
      process.env.AUTH_SESSION_TTL = bad;
      expect(getAuthSessionTtlSeconds(warn)).toBe(86400);
    }
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('PortalController.verifyOtp uses PORTAL_SESSION_TTL and falls back on invalid value', async () => {
    const savedSessions: any[] = [];
    const activeOtp = {
      id: 1,
      customer_id: 1,
      email: 'client@example.com',
      otp_code: '123456',
      is_used: false,
      expires_at: new Date(Date.now() + 300_000),
    };
    const mockOtpRepo: any = {
      findOne: jest.fn().mockResolvedValue(activeOtp),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const mockSessionRepo: any = {
      create: jest.fn((s: any) => s),
      save: jest.fn(async (s: any) => {
        savedSessions.push(s);
        return s;
      }),
    };
    const mockCustomerRepo: any = {
      findOne: jest.fn().mockResolvedValue({
        id: 1,
        name: 'Khách hàng Demo 01',
        code: 'KH-01',
        email: 'client@example.com',
        phone: '0900000001',
      }),
    };
    mockCustomerRepo.manager = {
      transaction: async (work: any) => work({
        getRepository: (entity: any) => entity?.name === 'Customer' ? mockCustomerRepo
          : entity?.name === 'PortalSession' ? mockSessionRepo : { find: async () => [] },
      }),
    };
    const mockRateLimitService: any = {
      buildKey: jest.fn((p: string, id: string) => `${p}:${id}`),
      getPortalOtpVerifyMax: jest.fn().mockReturnValue(5),
      recordFailure: jest.fn(),
    };

    const controller = new PortalController(
      mockCustomerRepo,
      {} as any,
      mockOtpRepo,
      mockSessionRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      mockRateLimitService,
    );
    const warnSpy = jest.spyOn((controller as any).logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001');

    // 1. Custom 12h TTL
    process.env.PORTAL_SESSION_TTL = '12h';
    const before1 = Date.now();
    await controller.verifyOtp({ email: 'client@example.com', otp_code: '123456' });
    const after1 = Date.now();
    const exp1 = savedSessions[0].expires_at.getTime();
    expect(exp1).toBeGreaterThanOrEqual(before1 + 12 * 3600 * 1000 - 50);
    expect(exp1).toBeLessThanOrEqual(after1 + 12 * 3600 * 1000 + 50);

    // 2. Invalid TTL -> warning + 24h fallback
    process.env.PORTAL_SESSION_TTL = 'bad-ttl';
    const before2 = Date.now();
    await controller.verifyOtp({ email: 'client@example.com', otp_code: '123456' });
    const after2 = Date.now();
    const exp2 = savedSessions[1].expires_at.getTime();
    expect(exp2).toBeGreaterThanOrEqual(before2 + 24 * 3600 * 1000 - 50);
    expect(exp2).toBeLessThanOrEqual(after2 + 24 * 3600 * 1000 + 50);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    jest.restoreAllMocks();
  });
});
