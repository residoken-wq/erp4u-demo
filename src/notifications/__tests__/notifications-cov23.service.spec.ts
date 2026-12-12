import { EventEmitter } from 'events';
import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from '../notifications.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../common/tenancy/tenant-context';

describe('NotificationsService (cov23)', () => {
  let mockRepo: any;
  let service: NotificationsService;

  const createMockRes = (headersSent = false) => {
    const res = new EventEmitter() as any;
    res.headersSent = headersSent;
    res.setHeader = jest.fn();
    res.write = jest.fn();
    res.end = jest.fn();
    return res;
  };

  beforeEach(() => {
    mockRepo = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (data) => ({
        id: 101,
        created_at: new Date('2026-12-08T00:00:00.000Z'),
        ...data,
      })),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      count: jest.fn().mockResolvedValue(0),
    };
    service = new NotificationsService(mockRepo);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    service.onModuleDestroy();
  });

  it('marks notification as read when found for user', async () => {
    mockRepo.findOne.mockResolvedValue({ id: 55, user_id: 7, is_read: false });

    const result = await service.markAsRead(55, 7);

    expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { id: 55, user_id: 7 } });
    expect(mockRepo.update).toHaveBeenCalledWith({ id: 55, user_id: 7 }, { is_read: true });
    expect(result).toEqual({ success: true });
  });

  it('throws NotFoundException when notification does not belong to user', async () => {
    mockRepo.findOne.mockResolvedValue(null);

    await expect(service.markAsRead(999, 7)).rejects.toThrow(NotFoundException);
    expect(mockRepo.update).not.toHaveBeenCalled();
  });

  it('cleans up stream subscription when res.write throws on incoming event', async () => {
    const req = new EventEmitter() as any;
    const res = createMockRes(false);
    res.write.mockImplementation(() => {
      throw new Error('broken pipe');
    });

    service.subscribeClient({
      tenantId: 'tenant-test-01',
      userId: 12,
      req,
      res,
      heartbeatIntervalMs: 60_000,
    });
    expect(service.getActiveConnectionsCount('tenant-test-01', 12)).toBe(1);

    await service.create({
      user_id: 12,
      title: 'Khách hàng Test 01',
      message: 'Đơn hàng mới',
      tenantId: 'tenant-test-01',
    });

    expect(service.getActiveConnectionsCount('tenant-test-01', 12)).toBe(0);
    expect(service.getObserverCount()).toBe(0);
  });

  it('immediately cleans up and ends response when jwtExp is already expired', () => {
    const req = new EventEmitter() as any;
    const res = createMockRes(true);
    res.end.mockImplementation(() => {
      throw new Error('already closed');
    });

    const cleanup = service.subscribeClient({
      tenantId: 'tenant-test-01',
      userId: 15,
      req,
      res,
      jwtExp: Math.floor(Date.now() / 1000) - 60,
    });

    expect(typeof cleanup).toBe('function');
    expect(service.getActiveConnectionsCount('tenant-test-01', 15)).toBe(0);
  });

  it('falls back to DEFAULT_TENANT_CONTEXT when TenantContext.current throws', async () => {
    jest.spyOn(TenantContext, 'current').mockImplementation(() => {
      throw new Error('context unavailable');
    });
    const events: any[] = [];
    const sub = service.getStream().subscribe((ev) => events.push(ev));

    await service.create({
      user_id: 8,
      title: 'Fallback tenant',
      message: 'Kiểm thử fallback',
    });

    expect(events).toHaveLength(1);
    expect(events[0].tenantId).toBe(DEFAULT_TENANT_CONTEXT.tenantId);
    sub.unsubscribe();
  });

  it('catches and logs warning if notificationStream.next throws', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});
    jest.spyOn((service as any).notificationStream, 'next').mockImplementation(() => {
      throw new Error('stream failure');
    });

    const created = await service.create({
      user_id: 9,
      title: 'Stream error',
      message: 'Should still return notification',
      tenantId: 'tenant-test-01',
    });

    expect(created.id).toBe(101);
    expect(warnSpy).toHaveBeenCalledWith('Failed to emit notification event', expect.any(Error));
  });

  it('catches synchronous errors when dispatching notificationChannels', async () => {
    const debugSpy = jest.spyOn(NotificationsService.prototype as any, 'create');
    const throwingChannel = {
      channel: 'broken',
      send: jest.fn(() => {
        throw new Error('sync dispatch failure');
      }),
    };
    const channelService = new NotificationsService(mockRepo, throwingChannel as any);
    const loggerDebugSpy = jest.spyOn((channelService as any).logger, 'debug').mockImplementation(() => {});

    const created = await channelService.create({
      user_id: 21,
      title: 'Channel sync error',
      message: 'Test',
      tenantId: 'tenant-test-01',
    });

    expect(created.id).toBe(101);
    expect(debugSpy).toHaveBeenCalled();
    expect(loggerDebugSpy).toHaveBeenCalledWith(
      expect.stringContaining('Notification channels dispatch skipped: sync dispatch failure'),
    );
    channelService.onModuleDestroy();
  });

  it('swallows res.end errors in onModuleDestroy and closeAllConnections', () => {
    const req = new EventEmitter() as any;
    const res = createMockRes(true);
    res.end.mockImplementation(() => {
      throw new Error('socket already destroyed');
    });

    service.subscribeClient({
      tenantId: 'tenant-test-01',
      userId: 33,
      req,
      res,
      heartbeatIntervalMs: 60_000,
    });
    expect(service.getActiveConnectionsCount()).toBe(1);

    expect(() => service.closeAllConnections()).not.toThrow();
    expect(service.getActiveConnectionsCount()).toBe(0);

    service.subscribeClient({
      tenantId: 'tenant-test-01',
      userId: 34,
      req: new EventEmitter() as any,
      res,
      heartbeatIntervalMs: 60_000,
    });
    expect(() => service.onModuleDestroy()).not.toThrow();
    expect(service.getActiveConnectionsCount()).toBe(0);
  });
});
