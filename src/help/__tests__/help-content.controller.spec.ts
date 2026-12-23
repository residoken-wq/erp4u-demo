import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { RateLimitGuard } from '../../common/security/rate-limit';
import { HelpArticleFeedbackDaily } from '../entities/help-article-feedback-daily.entity';
import {
  HELP_CONTENT_PROVIDER,
  HelpContentProvider,
} from '../help-content-provider.interface';
import { HelpController } from '../help.controller';
import { HelpService } from '../help.service';

const allowJwtGuard: CanActivate = {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    req.user = { id: 1, username: 'demo', groupId: 1 };
    return true;
  },
};

const allowRateLimitGuard: CanActivate = {
  canActivate: () => true,
};

async function createHelpApp(
  provider?: HelpContentProvider | null,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [HelpController],
    providers: [
      HelpService,
      {
        provide: getRepositoryToken(HelpArticleFeedbackDaily),
        useValue: { query: jest.fn() },
      },
      {
        provide: PermissionCacheService,
        useValue: { hasAny: jest.fn().mockResolvedValue(true) },
      },
      {
        provide: HELP_CONTENT_PROVIDER,
        useValue: provider ?? null,
      },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(allowJwtGuard)
    .overrideGuard(RateLimitGuard)
    .useValue(allowRateLimitGuard)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

describe('GET /api/help/content', () => {
  it('returns { source: "bundle" } when no HELP_CONTENT_PROVIDER is configured', async () => {
    const app = await createHelpApp(null);
    try {
      const res = await request(app.getHttpServer())
        .get('/api/help/content')
        .expect(200);

      expect(res.body).toEqual({ source: 'bundle' });
      expect(res.headers['cache-control']).toBe('private, max-age=60');
    } finally {
      await app.close();
    }
  });

  it('returns remote articles/videos with ETag and Cache-Control, and supports If-None-Match -> 304', async () => {
    const fakeProvider: HelpContentProvider = {
      getPublished: jest.fn(async () => ({
        version: 'help-v42',
        articles: [
          {
            id: 'SAL-001',
            title: 'Tạo đơn bán hàng',
            category: 'SALES' as const,
            categoryName: 'Bán hàng',
            tags: ['Đơn hàng'],
            summary: 'Hướng dẫn tạo đơn',
            estimatedReadTime: '3 phút',
            updatedAt: '23/12/2026',
          },
        ],
        videos: [
          {
            id: 'video-sales',
            title: 'Video bán hàng',
            category: 'SALES' as const,
            categoryName: 'Bán hàng',
            description: 'Mô tả video',
            duration: '03:00',
            level: 'Cơ bản' as const,
            keySteps: ['Bước 1'],
            youtubeId: 'dQw4w9WgXcQ',
          },
        ],
      })),
    };

    const app = await createHelpApp(fakeProvider);
    try {
      const first = await request(app.getHttpServer())
        .get('/api/help/content')
        .expect(200);

      expect(first.headers['etag']).toBe('"help-v42"');
      expect(first.headers['cache-control']).toBe('private, max-age=60');
      expect(first.body).toEqual({
        source: 'remote',
        version: 'help-v42',
        articles: [expect.objectContaining({ id: 'SAL-001' })],
        videos: [expect.objectContaining({ id: 'video-sales' })],
      });

      const notModified = await request(app.getHttpServer())
        .get('/api/help/content')
        .set('If-None-Match', 'help-v42')
        .expect(304);

      expect(notModified.headers['etag']).toBe('"help-v42"');
      expect(notModified.headers['cache-control']).toBe('private, max-age=60');
      expect(notModified.text).toBe('');

      const quotedNotModified = await request(app.getHttpServer())
        .get('/api/help/content')
        .set('If-None-Match', '"help-v42"')
        .expect(304);
      expect(quotedNotModified.headers['etag']).toBe('"help-v42"');

      const staleEtag = await request(app.getHttpServer())
        .get('/api/help/content')
        .set('If-None-Match', '"help-v41"')
        .expect(200);
      expect(staleEtag.body.source).toBe('remote');
      expect(staleEtag.body.version).toBe('help-v42');
    } finally {
      await app.close();
    }
  });
});
