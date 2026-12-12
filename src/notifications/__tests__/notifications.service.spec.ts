import { EventEmitter } from 'events';
import { NotFoundException } from '@nestjs/common';
import { NotificationsService, NotificationEvent } from '../notifications.service';
import { DEFAULT_TENANT_CONTEXT } from '../../common/tenancy/tenant-context';

describe('NotificationsService', () => {
    let service: NotificationsService;
    let mockRepo: any;

    const createMockRes = (headersSent = false) => {
        const res = new EventEmitter() as any;
        res.headersSent = headersSent;
        res.setHeader = jest.fn();
        res.flushHeaders = jest.fn();
        res.write = jest.fn();
        res.end = jest.fn();
        return res;
    };

    const createMockReq = () => new EventEmitter() as any;

    beforeEach(() => {
        mockRepo = {
            create: jest.fn((data) => ({ ...data })),
            save: jest.fn(async (data) => ({
                id: 1,
                created_at: new Date('2026-01-01T00:00:00.000Z'),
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
        jest.useRealTimers();
        service.onModuleDestroy();
    });

    describe('create & queries', () => {
        it('creates notification with default type/is_read, uses default tenant context, and emits to stream', async () => {
            const received: NotificationEvent[] = [];
            const sub = service.getStream().subscribe((ev) => received.push(ev));

            const created = await service.create({
                user_id: 42,
                title: 'Thông báo Test 01',
                message: 'Nội dung kiểm thử',
                link: '/orders/1',
            });

            expect(mockRepo.create).toHaveBeenCalledWith({
                user_id: 42,
                title: 'Thông báo Test 01',
                message: 'Nội dung kiểm thử',
                link: '/orders/1',
                type: 'INFO',
                is_read: false,
            });
            expect(created.id).toBe(1);
            expect(received).toHaveLength(1);
            expect(received[0]).toEqual({
                tenantId: DEFAULT_TENANT_CONTEXT.tenantId,
                userId: 42,
                data: {
                    id: 1,
                    title: 'Thông báo Test 01',
                    message: 'Nội dung kiểm thử',
                    type: 'INFO',
                    link: '/orders/1',
                    is_read: false,
                    created_at: created.created_at,
                },
            });

            sub.unsubscribe();
        });

        it('dispatches to single and array notificationChannels and ignores channel rejection', async () => {
            const ch1 = { channel: 'email', send: jest.fn().mockResolvedValue(undefined) };
            const ch2 = { channel: 'zns', send: jest.fn().mockRejectedValue(new Error('channel offline')) };

            const multiService = new NotificationsService(mockRepo, [ch1, ch2]);
            await multiService.create({
                user_id: 5,
                title: 'Cảnh báo',
                message: 'Test multi-channel',
                type: 'WARNING',
                is_read: true,
                tenantId: 'tenant-demo-01',
            });

            expect(ch1.send).toHaveBeenCalledTimes(1);
            expect(ch2.send).toHaveBeenCalledTimes(1);
            multiService.onModuleDestroy();

            const singleChannel = { channel: 'sms', send: jest.fn().mockResolvedValue(undefined) };
            const singleService = new NotificationsService(mockRepo, singleChannel);
            await singleService.create({
                user_id: 6,
                title: 'Single',
                message: 'Test single-channel',
                tenantId: 'tenant-demo-02',
            });
            expect(singleChannel.send).toHaveBeenCalledTimes(1);
            singleService.onModuleDestroy();
        });

        it('queries findByUser, markAsRead, markAllRead, and getUnreadCount', async () => {
            mockRepo.find.mockResolvedValueOnce([{ id: 10, user_id: 7 }]);
            mockRepo.count.mockResolvedValueOnce(3);
            mockRepo.findOne.mockResolvedValueOnce(null);

            const list = await service.findByUser(7);
            expect(list).toEqual([{ id: 10, user_id: 7 }]);
            expect(mockRepo.find).toHaveBeenCalledWith({
                where: { user_id: 7 },
                order: { created_at: 'DESC' },
                take: 50,
            });

            await expect(service.markAsRead(999, 7)).rejects.toThrow(NotFoundException);

            const allRead = await service.markAllRead(7);
            expect(allRead).toEqual({ success: true });
            expect(mockRepo.update).toHaveBeenCalledWith({ user_id: 7, is_read: false }, { is_read: true });

            const unread = await service.getUnreadCount(7);
            expect(unread).toBe(3);
            expect(mockRepo.count).toHaveBeenCalledWith({ where: { user_id: 7, is_read: false } });
        });
    });

    describe('SSE stream subscriptions', () => {
        it('sets SSE headers, delivers only matching tenant+user events, and cleans up on req close', async () => {
            const req = createMockReq();
            const res = createMockRes(false);

            service.subscribeClient({
                tenantId: 't-1',
                userId: 10,
                req,
                res,
                heartbeatIntervalMs: 60_000,
            });

            expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream');
            expect(res.flushHeaders).toHaveBeenCalledTimes(1);
            expect(service.getActiveConnectionsCount('t-1', 10)).toBe(1);
            expect(service.getActiveConnectionsCount()).toBe(1);
            expect(service.getObserverCount()).toBe(1);

            await service.create({ user_id: 99, title: 'Other user', message: 'Ignore', tenantId: 't-1' });
            await service.create({ user_id: 10, title: 'Other tenant', message: 'Ignore', tenantId: 't-2' });
            expect(res.write).not.toHaveBeenCalled();

            await service.create({ user_id: 10, title: 'Match', message: 'Hello', tenantId: 't-1' });
            expect(res.write).toHaveBeenCalledTimes(1);
            expect(res.write.mock.calls[0][0]).toContain('"title":"Match"');

            req.emit('close');
            expect(service.getActiveConnectionsCount('t-1', 10)).toBe(0);
            expect(service.getObserverCount()).toBe(0);
        });

        it('evicts oldest connection when user exceeds 5 concurrent streams', () => {
            const responses: any[] = [];
            for (let i = 0; i < 6; i++) {
                const req = createMockReq();
                const res = createMockRes(true);
                responses.push(res);
                service.subscribeClient({
                    tenantId: 't-1',
                    userId: 5,
                    req,
                    res,
                    heartbeatIntervalMs: 60_000,
                });
            }

            expect(responses[0].write).toHaveBeenCalledWith('event: evicted\ndata: {}\n\n');
            expect(responses[0].end).toHaveBeenCalledTimes(1);
            expect(service.getActiveConnectionsCount('t-1', 5)).toBe(5);
        });

        it('sends heartbeat ping and cleans up when res.write throws', () => {
            jest.useFakeTimers();
            service.setDefaultHeartbeatInterval(1000);
            const req = createMockReq();
            const res = createMockRes(true);

            service.subscribeClient({ tenantId: 't-1', userId: 2, req, res });
            jest.advanceTimersByTime(1000);
            expect(res.write).toHaveBeenCalledWith(': ping\n\n');

            res.write.mockImplementationOnce(() => {
                throw new Error('socket closed');
            });
            jest.advanceTimersByTime(1000);
            expect(service.getActiveConnectionsCount('t-1', 2)).toBe(0);
        });

        it('closes stream immediately when jwtExp is already expired and schedules expiry when in future', () => {
            jest.useFakeTimers();
            const expiredRes = createMockRes(true);
            service.subscribeClient({
                tenantId: 't-1',
                userId: 3,
                req: createMockReq(),
                res: expiredRes,
                jwtExp: Math.floor(Date.now() / 1000) - 10,
            });
            expect(expiredRes.end).toHaveBeenCalledTimes(1);
            expect(service.getActiveConnectionsCount('t-1', 3)).toBe(0);

            const futureRes = createMockRes(true);
            service.subscribeClient({
                tenantId: 't-1',
                userId: 4,
                req: createMockReq(),
                res: futureRes,
                heartbeatIntervalMs: 60_000,
                jwtExp: Math.floor(Date.now() / 1000) + 5,
            });
            expect(service.getActiveConnectionsCount('t-1', 4)).toBe(1);
            jest.advanceTimersByTime(5500);
            expect(futureRes.end).toHaveBeenCalledTimes(1);
            expect(service.getActiveConnectionsCount('t-1', 4)).toBe(0);
        });

        it('closes all active connections cleanly via closeAllConnections', () => {
            const res1 = createMockRes(true);
            const res2 = createMockRes(true);
            res2.end.mockImplementation(() => {
                throw new Error('already closed');
            });

            service.subscribeClient({ tenantId: 't-1', userId: 1, req: createMockReq(), res: res1, heartbeatIntervalMs: 60_000 });
            service.subscribeClient({ tenantId: 't-2', userId: 2, req: createMockReq(), res: res2, heartbeatIntervalMs: 60_000 });
            expect(service.getActiveConnectionsCount()).toBe(2);

            service.closeAllConnections();
            expect(res1.end).toHaveBeenCalledTimes(1);
            expect(res2.end).toHaveBeenCalledTimes(1);
            expect(service.getActiveConnectionsCount()).toBe(0);
        });
    });
});
