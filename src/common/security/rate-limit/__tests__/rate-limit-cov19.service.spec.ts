import { TenantContext } from '../../../tenancy/tenant-context';
import { RateLimitedException } from '../rate-limit.exception';
import { RateLimitService } from '../rate-limit.service';

describe('RateLimitService (cov19 edge & env cases)', () => {
  const createMockStore = () => ({
    get: jest.fn(),
    increment: jest.fn(),
    reset: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getClientIp', () => {
    it('returns 127.0.0.1 when req is missing or has no ip/headers/socket', () => {
      const service = new RateLimitService(createMockStore() as any);
      expect(service.getClientIp(null)).toBe('127.0.0.1');
      expect(service.getClientIp(undefined)).toBe('127.0.0.1');
      expect(service.getClientIp({})).toBe('127.0.0.1');
    });

    it('uses req.ip (trust proxy), ignores x-forwarded-for, else socket.remoteAddress', () => {
      const service = new RateLimitService(createMockStore() as any);

      expect(service.getClientIp({ ip: '10.0.0.1' })).toBe('10.0.0.1');

      expect(
        service.getClientIp({
          ip: '10.0.0.1',
          headers: { 'x-forwarded-for': ' 203.0.113.5 , 10.0.0.2 ' },
        }),
      ).toBe('10.0.0.1');

      expect(
        service.getClientIp({
          headers: { 'x-forwarded-for': [' 198.51.100.7 , 10.0.0.3 '] },
        }),
      ).toBe('127.0.0.1');

      expect(
        service.getClientIp({
          headers: { 'x-forwarded-for': '203.0.113.5' },
          socket: { remoteAddress: '::ffff:192.0.2.9' },
        }),
      ).toBe('192.0.2.9');
    });
  });

  describe('getCurrentTenantId & key normalization', () => {
    it('falls back to default when TenantContext.current throws', () => {
      const service = new RateLimitService(createMockStore() as any);
      jest.spyOn(TenantContext, 'current').mockImplementation(() => {
        throw new Error('context unavailable');
      });

      expect(service.getCurrentTenantId()).toBe('default');
      expect(service.buildKey('portal', ' 0900000001 ')).toBe(
        'rl:default:portal:0900000001',
      );
    });
  });

  describe('consume, reset, clearAll', () => {
    it('allows consume when count <= max and throws RateLimitedException when increment exceeds max', async () => {
      const store = createMockStore();
      const service = new RateLimitService(store as any);

      store.get.mockResolvedValueOnce(null);
      store.increment.mockResolvedValueOnce({
        count: 1,
        resetAt: Date.now() + 5000,
      });

      const ok = await service.consume('rl:default:test:u1', 5000, 2);
      expect(ok).toEqual({
        isBlocked: false,
        retryAfter: 0,
        current: 1,
        max: 2,
      });

      // Race condition: get returned < max, increment pushed count > max
      store.get.mockResolvedValueOnce({
        count: 1,
        resetAt: Date.now() + 3000,
      });
      store.increment.mockResolvedValueOnce({
        count: 3,
        resetAt: Date.now() + 3000,
      });

      await expect(
        service.consume('rl:default:test:u1', 5000, 2),
      ).rejects.toThrow(RateLimitedException);

      // Even if resetAt is in the past, retryAfter clamps to at least 1s
      store.get.mockResolvedValueOnce(null);
      store.increment.mockResolvedValueOnce({
        count: 2,
        resetAt: Date.now() - 1000,
      });
      await expect(
        service.consume('rl:default:test:u1', 5000, 1),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ retryAfter: 1 }),
      });
    });

    it('delegates reset and clearAll to store', async () => {
      const store = createMockStore();
      const service = new RateLimitService(store as any);

      await service.reset('rl:default:test:u1');
      expect(store.reset).toHaveBeenCalledWith('rl:default:test:u1');

      await service.clearAll();
      expect(store.clear).toHaveBeenCalledTimes(1);
    });
  });

  describe('env config getters defaults and overrides', () => {
    const envKeys = [
      'RATE_LIMIT_LOGIN_USER_MAX',
      'RATE_LIMIT_LOGIN_USER_WINDOW_SEC',
      'RATE_LIMIT_LOGIN_IP_MAX',
      'RATE_LIMIT_LOGIN_IP_WINDOW_SEC',
      'RATE_LIMIT_PORTAL_OTP_IDENTIFIER_MAX',
      'RATE_LIMIT_PORTAL_OTP_IDENTIFIER_WINDOW_SEC',
      'RATE_LIMIT_PORTAL_OTP_IP_MAX',
      'RATE_LIMIT_PORTAL_OTP_IP_WINDOW_SEC',
      'RATE_LIMIT_PORTAL_OTP_VERIFY_MAX',
      'RATE_LIMIT_RECRUITMENT_IP_MAX',
      'RATE_LIMIT_RECRUITMENT_IP_WINDOW_SEC',
    ];
    let savedEnv: Record<string, string | undefined>;

    beforeEach(() => {
      savedEnv = {};
      for (const k of envKeys) {
        savedEnv[k] = process.env[k];
        delete process.env[k];
      }
    });

    afterEach(() => {
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    });

    it('returns default values when env vars are unset or non-numeric', () => {
      const service = new RateLimitService(createMockStore() as any);
      expect(service.getLoginUserMax()).toBe(10);
      expect(service.getLoginUserWindowMs()).toBe(900_000);
      expect(service.getLoginIpMax()).toBe(50);
      expect(service.getLoginIpWindowMs()).toBe(900_000);
      expect(service.getPortalOtpIdentifierMax()).toBe(5);
      expect(service.getPortalOtpIdentifierWindowMs()).toBe(900_000);
      expect(service.getPortalOtpIpMax()).toBe(20);
      expect(service.getPortalOtpIpWindowMs()).toBe(900_000);
      expect(service.getPortalOtpVerifyMax()).toBe(5);
      expect(service.getRecruitmentIpMax()).toBe(20);
      expect(service.getRecruitmentIpWindowMs()).toBe(900_000);

      process.env.RATE_LIMIT_LOGIN_IP_MAX = 'abc';
      process.env.RATE_LIMIT_RECRUITMENT_IP_WINDOW_SEC = '0';
      expect(service.getLoginIpMax()).toBe(50);
      expect(service.getRecruitmentIpWindowMs()).toBe(900_000);
    });

    it('parses valid env overrides for login/portal/recruitment limits', () => {
      const service = new RateLimitService(createMockStore() as any);
      process.env.RATE_LIMIT_LOGIN_IP_MAX = '25';
      process.env.RATE_LIMIT_LOGIN_IP_WINDOW_SEC = '120';
      process.env.RATE_LIMIT_PORTAL_OTP_IDENTIFIER_MAX = '3';
      process.env.RATE_LIMIT_PORTAL_OTP_IDENTIFIER_WINDOW_SEC = '300';
      process.env.RATE_LIMIT_PORTAL_OTP_IP_MAX = '15';
      process.env.RATE_LIMIT_PORTAL_OTP_IP_WINDOW_SEC = '600';
      process.env.RATE_LIMIT_PORTAL_OTP_VERIFY_MAX = '4';
      process.env.RATE_LIMIT_RECRUITMENT_IP_MAX = '12';
      process.env.RATE_LIMIT_RECRUITMENT_IP_WINDOW_SEC = '180';

      expect(service.getLoginIpMax()).toBe(25);
      expect(service.getLoginIpWindowMs()).toBe(120_000);
      expect(service.getPortalOtpIdentifierMax()).toBe(3);
      expect(service.getPortalOtpIdentifierWindowMs()).toBe(300_000);
      expect(service.getPortalOtpIpMax()).toBe(15);
      expect(service.getPortalOtpIpWindowMs()).toBe(600_000);
      expect(service.getPortalOtpVerifyMax()).toBe(4);
      expect(service.getRecruitmentIpMax()).toBe(12);
      expect(service.getRecruitmentIpWindowMs()).toBe(180_000);
    });
  });
});
