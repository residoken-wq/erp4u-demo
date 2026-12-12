import { DemoModeService } from '../demo-mode.service';

describe('DemoModeService (cov23)', () => {
  const originalEnvDemoMode = process.env.DEMO_MODE;

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalEnvDemoMode === undefined) {
      delete process.env.DEMO_MODE;
    } else {
      process.env.DEMO_MODE = originalEnvDemoMode;
    }
  });

  describe('isDemoMode', () => {
    it('returns boolean config values directly without reading process.env', () => {
      process.env.DEMO_MODE = 'true';
      const falseService = new DemoModeService({ get: jest.fn().mockReturnValue(false) } as any);
      expect(falseService.isDemoMode()).toBe(false);

      process.env.DEMO_MODE = 'false';
      const trueService = new DemoModeService({ get: jest.fn().mockReturnValue(true) } as any);
      expect(trueService.isDemoMode()).toBe(true);
    });

    it('handles trimmed, case-insensitive string config values', () => {
      const trueStrService = new DemoModeService({ get: jest.fn().mockReturnValue('  TRUE ') } as any);
      const falseStrService = new DemoModeService({ get: jest.fn().mockReturnValue('false') } as any);

      expect(trueStrService.isDemoMode()).toBe(true);
      expect(falseStrService.isDemoMode()).toBe(false);
    });

    it('falls back to process.env.DEMO_MODE when config returns undefined or null', () => {
      const service = new DemoModeService({ get: jest.fn().mockReturnValue(undefined) } as any);

      process.env.DEMO_MODE = 'true';
      expect(service.isDemoMode()).toBe(true);

      process.env.DEMO_MODE = 'false';
      expect(service.isDemoMode()).toBe(false);

      delete process.env.DEMO_MODE;
      expect(service.isDemoMode()).toBe(false);
    });
  });

  describe('guard', () => {
    it('logs anonymous when recipientId is undefined or null and preserves falsy 0', () => {
      const service = new DemoModeService({ get: jest.fn().mockReturnValue(true) } as any);
      const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});

      expect(service.guard('EMAIL')).toBe(true);
      expect(service.guard('SMS', undefined)).toBe(true);
      expect(service.guard('ZNS', null as any)).toBe(true);
      expect(service.guard('WEBHOOK', 0)).toBe(true);

      expect(warnSpy).toHaveBeenNthCalledWith(1, '[DEMO_MODE] skipped EMAIL to anonymous');
      expect(warnSpy).toHaveBeenNthCalledWith(2, '[DEMO_MODE] skipped SMS to anonymous');
      expect(warnSpy).toHaveBeenNthCalledWith(3, '[DEMO_MODE] skipped ZNS to anonymous');
      expect(warnSpy).toHaveBeenNthCalledWith(4, '[DEMO_MODE] skipped WEBHOOK to 0');
    });

    it('returns false without logging when demo mode is disabled', () => {
      const service = new DemoModeService({ get: jest.fn().mockReturnValue(false) } as any);
      const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});

      expect(service.guard('EMAIL', 'khachhang@example.com')).toBe(false);
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('isDemoUser', () => {
    it('returns false for undefined or empty username', () => {
      const service = new DemoModeService({ get: jest.fn() } as any);

      expect(service.isDemoUser()).toBe(false);
      expect(service.isDemoUser('')).toBe(false);
    });

    it('matches protected demo usernames case-insensitively with whitespace trimming', () => {
      const service = new DemoModeService({ get: jest.fn() } as any);

      expect(service.isDemoUser('  ADMIN  ')).toBe(true);
      expect(service.isDemoUser('Sales01')).toBe(true);
      expect(service.isDemoUser('non_demo_user')).toBe(false);
    });
  });
});
