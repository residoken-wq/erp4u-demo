import { INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { RATE_LIMIT_KEY, RateLimitGuard, RateLimitModule } from '../../common/security/rate-limit';
import { AnalyticsController } from '../analytics.controller';
import { AnalyticsService } from '../analytics.service';

describe('Public analytics ping', () => {
    let app: INestApplication;
    const ping = jest.fn().mockResolvedValue({ success: true });

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            imports: [RateLimitModule],
            controllers: [AnalyticsController],
            providers: [{ provide: AnalyticsService, useValue: { ping } }],
        }).compile();
        app = module.createNestApplication();
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    it('uses the public IP rate limit of 60 requests per minute', () => {
        expect(Reflect.getMetadata(GUARDS_METADATA, AnalyticsController.prototype.ping)).toContain(RateLimitGuard);
        const rule = new Reflector().get(RATE_LIMIT_KEY, AnalyticsController.prototype.ping);
        expect(rule.prefix).toBe('analytics:ping:ip');
        expect(rule.maxGetter()).toBe(60);
        expect(rule.windowMsGetter()).toBe(60000);
    });

    it.each([
        { path: '/demo' },
        { session_id: 42 },
        { session_id: 'demo', path: ['/demo'] },
        { session_id: 'demo', user_agent: true },
    ])('rejects a missing session or invalid field type before storage: %j', async body => {
        await request(app.getHttpServer()).post('/public/analytics/ping').send(body).expect(400);
        expect(ping).not.toHaveBeenCalled();
    });

    it('validates the DTO and caps the user agent passed to storage', async () => {
        const valid = { session_id: 'demo-session', path: '/demo', referrer: 'https://example.com', event_type: 'page_view' };
        const url = '/public/analytics/ping';
        for (const invalid of [
            { session_id: '' }, { event_type: 'unknown' }, { path: '/'.repeat(2049) },
            { referrer: 'x'.repeat(2049) }, { user_agent: 'a'.repeat(501) }, { extra: true },
        ]) {
            await request(app.getHttpServer()).post(url).send({ ...valid, ...invalid }).expect(400);
        }
        expect(ping).not.toHaveBeenCalled();
        await request(app.getHttpServer()).post(url).set('User-Agent', 'a'.repeat(501)).send(valid).expect(201);
        expect(ping).toHaveBeenCalledWith(expect.objectContaining({ user_agent: 'a'.repeat(500) }));
    });
});
