import { UsageService } from '../usage.service';

describe('UsageService (cov23)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getCurrentPeriod', () => {
    it('formats UTC year and zero-padded month for explicit date', () => {
      const service = new UsageService({ query: jest.fn() } as any);

      expect(service.getCurrentPeriod(new Date(Date.UTC(2026, 0, 5)))).toBe('2026-01');
      expect(service.getCurrentPeriod(new Date('2026-12-31T16:59:59Z'))).toBe('2026-12');
      expect(service.getCurrentPeriod(new Date('2026-12-31T19:00:00Z'))).toBe('2027-01');
    });

    it('defaults to current UTC YYYY-MM when no date is passed', () => {
      const service = new UsageService({ query: jest.fn() } as any);
      expect(service.getCurrentPeriod()).toMatch(/^\d{4}-\d{2}$/);
    });
  });

  describe('increment', () => {
    it.each([
      ['', 1],
      ['orders_created', 0],
      ['orders_created', Number.NaN],
      ['orders_created', Number.POSITIVE_INFINITY],
      ['orders_created', Number.NEGATIVE_INFINITY],
    ])('no-ops without querying DB for metric=%p and by=%p', async (metric, by) => {
      const mockRepo: any = { query: jest.fn() };
      const service = new UsageService(mockRepo);

      await expect(service.increment(metric, by, 'tenant-test-01', '2026-12')).resolves.toBeUndefined();
      expect(mockRepo.query).not.toHaveBeenCalled();
    });

    it('uses default by=1, tenantId="default", and current period when omitted', async () => {
      const mockRepo: any = { query: jest.fn().mockResolvedValue([]) };
      const service = new UsageService(mockRepo);
      const expectedPeriod = service.getCurrentPeriod();

      await service.increment('api_calls');

      expect(mockRepo.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO usage_counter'),
        ['default', 'api_calls', expectedPeriod, 1],
      );
    });

    it('supports negative finite non-zero delta values', async () => {
      const mockRepo: any = { query: jest.fn().mockResolvedValue([]) };
      const service = new UsageService(mockRepo);

      await service.increment('active_seats', -2, 'tenant-test-01', '2026-12');

      expect(mockRepo.query).toHaveBeenCalledWith(
        expect.stringContaining('ON CONFLICT (tenant_id, metric, period)'),
        ['tenant-test-01', 'active_seats', '2026-12', -2],
      );
    });

    it('logs raw error string when repository rejects with a non-Error value', async () => {
      const mockRepo: any = { query: jest.fn().mockRejectedValue('unexpected db string failure') };
      const service = new UsageService(mockRepo);
      const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});

      await expect(service.increment('ai_calls', 3, 'tenant-test-01', '2026-12')).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('unexpected db string failure'),
      );
    });
  });
});
