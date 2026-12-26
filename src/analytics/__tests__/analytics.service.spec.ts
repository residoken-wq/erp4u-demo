import type { Request } from 'express';
import { AnalyticsController } from '../analytics.controller';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AnalyticsService } from '../analytics.service';
import { AnalyticsVisitor } from '../analytics-visitor.entity';

describe('AnalyticsService (Unit Tests / TEST-COV5)', () => {
  let service: AnalyticsService;
  let mockVisitorRepo: any;
  let qbQueue: any[];
  const originalFetch = global.fetch;

  function makeQb(overrides?: Partial<any>) {
    const qb: any = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '0' }),
      getRawMany: jest.fn().mockResolvedValue([]),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      ...overrides,
    };
    return qb;
  }

  beforeEach(async () => {
    qbQueue = [];
    mockVisitorRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => ({ id: 1, ...entity })),
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => {
        if (qbQueue.length > 0) return qbQueue.shift();
        return makeQb();
      }),
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: async () => ({}),
    }) as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnalyticsService,
        { provide: getRepositoryToken(AnalyticsVisitor), useValue: mockVisitorRepo },
      ],
    }).compile();

    service = module.get<AnalyticsService>(AnalyticsService);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('ping', () => {
    it('creates new visitor, detects bot user-agents, and skips IP lookup for private/local IPs', async () => {
      const res = await service.ping({
        session_id: 'sess-bot-1',
        ip_address: '::ffff:192.168.1.10',
        user_agent: 'Mozilla/5.0 (compatible; Googlebot/2.1)',
      });

      expect(res).toEqual({ success: true });
      expect(mockVisitorRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          session_id: 'sess-bot-1',
          is_bot: true,
        }),
      );
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('updates an existing visitor without looking up a public IP', async () => {
      const existing = {
        id: 7,
        session_id: 'sess-user-1',
        ip_address: '10.0.0.5',
        country: undefined,
        city: undefined,
        user_agent: 'Mozilla/5.0 Safari',
        is_bot: false,
      };
      mockVisitorRepo.findOne.mockResolvedValueOnce(existing);
      const res = await service.ping({
        session_id: 'sess-user-1',
        ip_address: '203.0.113.1',
        user_agent: 'DifferentAgent',
      });

      expect(res).toEqual({ success: true });
      expect(existing.user_agent).toBe('Mozilla/5.0 Safari');
      expect(existing.ip_address).toBe('203.0.113.1');
      expect(mockVisitorRepo.save).toHaveBeenCalledTimes(1);
      expect(existing.country).toBeUndefined();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it.each([
      [undefined, undefined],
      ['XX', undefined],
      ['VN', 'VN'],
    ])('uses Cloudflare country %s when known without an external lookup', async (header, country) => {
      const controller = new AnalyticsController(service);
      const req = {
        headers: { 'cf-ipcountry': header, 'cf-connecting-ip': '203.0.113.2' },
      } as unknown as Request;

      await expect(controller.ping({ session_id: 'sess-cloudflare' }, req))
        .resolves.toEqual({ success: true });

      expect(mockVisitorRepo.save).toHaveBeenCalledWith(expect.objectContaining({ country }));
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('fills missing country/city from payload on existing visitor and catches repository errors', async () => {
      const existing = {
        id: 8,
        session_id: 'sess-user-2',
        ip_address: '172.16.0.1',
        country: undefined,
        city: undefined,
        user_agent: undefined,
        is_bot: false,
      };
      mockVisitorRepo.findOne.mockResolvedValueOnce(existing);

      await service.ping({
        session_id: 'sess-user-2',
        ip_address: '172.16.0.1',
        country: 'Vietnam',
        city: 'Da Nang',
        user_agent: 'Mozilla/5.0 Chrome',
      });
      expect(existing.country).toBe('Vietnam');
      expect(existing.city).toBe('Da Nang');
      expect(existing.user_agent).toBe('Mozilla/5.0 Chrome');
      expect(global.fetch).not.toHaveBeenCalled();

      mockVisitorRepo.findOne.mockRejectedValueOnce(new Error('relation does not exist'));
      const errRes = await service.ping({ session_id: 'sess-err' });
      expect(errRes).toEqual({ success: false, error: 'Initialization error' });
    });
  });

  describe('getStats', () => {
    it('returns zeroed stats on empty DB and aggregates real vs total visitors', async () => {
      const emptyStats = await service.getStats();
      expect(emptyStats).toEqual({
        totalVisitors: 0,
        todayVisitors: 0,
        onlineVisitors: 0,
        todayRealVisitors: 0,
        onlineRealVisitors: 0,
        uniqueIpsToday: 0,
      });

      mockVisitorRepo.count
        .mockResolvedValueOnce(120)
        .mockResolvedValueOnce(15)
        .mockResolvedValueOnce(10);
      qbQueue.push(
        makeQb({ getCount: jest.fn().mockResolvedValue(6) }),
        makeQb({ getCount: jest.fn().mockResolvedValue(4) }),
        makeQb({ getRawOne: jest.fn().mockResolvedValue({ cnt: '3' }) }),
      );

      const stats = await service.getStats();
      expect(stats).toEqual({
        totalVisitors: 120,
        todayVisitors: 15,
        onlineVisitors: 6,
        todayRealVisitors: 10,
        onlineRealVisitors: 4,
        uniqueIpsToday: 3,
      });
    });

    it('falls back gracefully when is_bot query fails or outer count fails', async () => {
      mockVisitorRepo.count
        .mockResolvedValueOnce(50)
        .mockResolvedValueOnce(8)
        .mockRejectedValueOnce(new Error('column is_bot does not exist'));
      qbQueue.push(makeQb({ getCount: jest.fn().mockResolvedValue(2) }));

      const fallback = await service.getStats();
      expect(fallback).toEqual({
        totalVisitors: 50,
        todayVisitors: 8,
        onlineVisitors: 2,
        todayRealVisitors: 8,
        onlineRealVisitors: 2,
        uniqueIpsToday: 0,
      });

      mockVisitorRepo.count.mockRejectedValueOnce(new Error('DB down'));
      const outerFallback = await service.getStats();
      expect(outerFallback).toEqual({
        totalVisitors: 0,
        todayVisitors: 0,
        onlineVisitors: 0,
        todayRealVisitors: 0,
        onlineRealVisitors: 0,
        uniqueIpsToday: 0,
      });
    });

    it('uses VN day bounds for today queries and keeps 3-minute online window across midnight UTC', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-31T23:00:00Z')); // 06:00 01/04 VN

      const onlineAllQb = makeQb({ getCount: jest.fn().mockResolvedValue(2) });
      const onlineRealQb = makeQb({ getCount: jest.fn().mockResolvedValue(1) });
      const uniqueIpQb = makeQb({ getRawOne: jest.fn().mockResolvedValue({ cnt: '4' }) });
      qbQueue.push(onlineAllQb, onlineRealQb, uniqueIpQb);

      await service.getStats();

      const expectedStart = new Date('2026-03-31T17:00:00.000Z');
      const expectedEnd = new Date('2026-04-01T16:59:59.999Z');
      const expectedOnline = new Date('2026-03-31T22:57:00.000Z');

      expect(mockVisitorRepo.count).toHaveBeenNthCalledWith(2, {
        where: { created_at: expect.objectContaining({ _value: [expectedStart, expectedEnd] }) },
      });
      expect(mockVisitorRepo.count).toHaveBeenNthCalledWith(3, {
        where: {
          created_at: expect.objectContaining({ _value: [expectedStart, expectedEnd] }),
          is_bot: false,
        },
      });
      expect(uniqueIpQb.where).toHaveBeenCalledWith(
        'visitor.created_at BETWEEN :start AND :end',
        { start: expectedStart, end: expectedEnd },
      );
      expect(onlineAllQb.where).toHaveBeenCalledWith(
        'visitor.last_active >= :threshold',
        { threshold: expectedOnline },
      );
      expect(onlineRealQb.where).toHaveBeenCalledWith(
        'visitor.last_active >= :threshold',
        { threshold: expectedOnline },
      );

      jest.useRealTimers();
    });
  });

  describe('getVisitors', () => {
    it('returns paginated session view with hideBots and search filters', async () => {
      const rows = [{ id: 1, session_id: 's1', ip_address: '203.0.113.1', is_bot: false }];
      const sessionQb = makeQb({
        getManyAndCount: jest.fn().mockResolvedValue([rows, 1]),
      });
      qbQueue.push(sessionQb);

      const res = await service.getVisitors({
        current: '2',
        pageSize: '5',
        hideBots: 'true',
        search: ' 203.0 ',
      });

      expect(sessionQb.skip).toHaveBeenCalledWith(5);
      expect(sessionQb.take).toHaveBeenCalledWith(5);
      expect(sessionQb.andWhere).toHaveBeenCalledWith('v.is_bot = false');
      expect(sessionQb.andWhere).toHaveBeenCalledWith(
        '(v.ip_address ILIKE :search OR v.user_agent ILIKE :search)',
        { search: '%203.0%' },
      );
      expect(res).toEqual({ data: rows, total: 1, success: true });
    });

    it('groups visitors by IP with filters and handles errors gracefully', async () => {
      const countQb = makeQb({ getRawOne: jest.fn().mockResolvedValue({ cnt: '2' }) });
      const dataQb = makeQb({
        getRawMany: jest.fn().mockResolvedValue([
          {
            ip_address: '203.0.113.5',
            country: 'Vietnam',
            city: 'Ho Chi Minh',
            session_count: '4',
            last_active: '2026-12-08T01:00:00Z',
            created_at: '2026-12-07T10:00:00Z',
            user_agent: 'Mozilla/5.0',
            is_bot: false,
          },
        ]),
      });
      qbQueue.push(countQb, dataQb);

      const res = await service.getVisitors({
        groupBy: 'ip',
        hideBots: true,
        search: '113.5',
        page: '1',
        pageSize: '10',
      });

      expect(res.success).toBe(true);
      expect(res.total).toBe(2);
      expect(res.data).toEqual([
        {
          id: 'ip_203.0.113.5',
          ip_address: '203.0.113.5',
          country: 'Vietnam',
          city: 'Ho Chi Minh',
          session_count: 4,
          last_active: '2026-12-08T01:00:00Z',
          created_at: '2026-12-07T10:00:00Z',
          user_agent: 'Mozilla/5.0',
          is_bot: false,
        },
      ]);

      mockVisitorRepo.createQueryBuilder.mockImplementationOnce(() => {
        throw new Error('query error');
      });
      const errRes = await service.getVisitors({});
      expect(errRes).toEqual({ data: [], total: 0, success: false });
    });
  });
});
