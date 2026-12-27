import { ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import { TenantContext } from '../tenancy/tenant-context';
import { ActivityInterceptor } from './activity.interceptor';

describe('ActivityInterceptor', () => {
    const original = process.env.ACTIVITY_UPDATE_INTERVAL_MS;
    const update = jest.fn();
    let interceptor: ActivityInterceptor;

    beforeEach(() => {
        jest.useFakeTimers();
        delete process.env.ACTIVITY_UPDATE_INTERVAL_MS;
        update.mockReset().mockResolvedValue({});
        interceptor = new ActivityInterceptor({ update } as any);
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        if (original === undefined) delete process.env.ACTIVITY_UPDATE_INTERVAL_MS;
        else process.env.ACTIVITY_UPDATE_INTERVAL_MS = original;
    });

    function request(id = 1, schema = 'demo_a') {
        const req = { user: { id }, ip: '127.0.0.1', headers: { 'user-agent': 'demo' } };
        const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as ExecutionContext;
        const response = of('ok');
        TenantContext.run({ tenantId: schema, schema }, () => {
            expect(interceptor.intercept(ctx, { handle: () => response })).toBe(response);
        });
    }

    it('writes once through 60 seconds and again after expiry', async () => {
        request();
        await Promise.resolve();
        request();
        jest.advanceTimersByTime(60000);
        request();
        expect(update).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        request();
        expect(update).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenCalledWith(1, {
            ip_address: '127.0.0.1', device_info: 'demo', last_activity_at: expect.any(Date),
        });
    });

    it('isolates users and writes inside the active tenant', async () => {
        const schemas: string[] = [];
        update.mockImplementation(async () => { schemas.push(TenantContext.current().schema); });
        request();
        request(2);
        request(1, 'demo_b');
        await Promise.resolve();
        request();
        expect(schemas).toEqual(['demo_a', 'demo_a', 'demo_b']);
    });

    it('never overlaps a pending write and honors a custom interval', async () => {
        process.env.ACTIVITY_UPDATE_INTERVAL_MS = '100';
        interceptor = new ActivityInterceptor({ update } as any);
        let finish!: () => void;
        update.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
        request();
        jest.advanceTimersByTime(200);
        request();
        expect(update).toHaveBeenCalledTimes(1);
        finish();
        await Promise.resolve();
        request();
        expect(update).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(101);
        request();
        expect(update).toHaveBeenCalledTimes(2);
    });

    it('releases the pending key on failure', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        update.mockRejectedValueOnce(new Error('demo'));
        request();
        await Promise.resolve();
        request();
        expect(update).toHaveBeenCalledTimes(2);
    });
});
