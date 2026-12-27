import { sanitizeHtmlContent } from '../../common/security/html-sanitizer';
import { INestApplication, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as request from 'supertest';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { RbacAccessLogService } from '../../auth/rbac-access-log.service';
import { RbacModeService } from '../../auth/rbac-mode.service';
import { RbacGuard } from '../../auth/rbac.guard';
import { JwtStrategy } from '../../auth/jwt.strategy';
import {
  FILE_STORAGE,
  PRIVATE_FILE_STORAGE,
} from '../../common/storage/file-storage.interface';
import { LocalFileStorage } from '../../common/storage/local-file-storage.service';
import { StorageModule } from '../../common/storage/storage.module';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from '../../common/tenancy/tenant-context';
import { FilesController } from '../files.controller';
import { FilesService, MAX_FILE_SIGN_TTL_SECONDS } from '../files.service';

describe('FilesController & FilesService (private uploads)', () => {
  let tmpRoot: string;
  let privateDir: string;
  let publicDir: string;
  let app: INestApplication;
  let jwtService: JwtService;
  let filesService: FilesService;
  let runtimeSigningBytes: string;

  beforeAll(async () => {
    runtimeSigningBytes = crypto.randomBytes(32).toString('hex');
    tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erp4u-files-'));
    privateDir = path.join(tmpRoot, 'private');
    publicDir = path.join(tmpRoot, 'uploads');
    await fs.promises.mkdir(privateDir, { recursive: true });
    await fs.promises.mkdir(publicDir, { recursive: true });

    const mockJwtStrategy = {
      validate: jest.fn(async (payload: any) => ({
        id: payload.sub,
        userId: payload.sub,
        username: payload.username,
        full_name: payload.full_name,
        groupId: payload.group_id,
      })),
    };

    const mockConfigService = {
      get: jest.fn((name: string) => {
        if (name === 'FILE_SIGNING_SECRET') return runtimeSigningBytes;
        return undefined;
      }),
    };

    @Module({
      imports: [
        StorageModule.forRoot({
          baseDir: publicDir,
          publicPrefix: '/uploads',
          privateBaseDir: privateDir,
          privatePublicPrefix: '/api/files',
        }),
        JwtModule.register({
          secret: runtimeSigningBytes,
          signOptions: { expiresIn: '1h' },
        }),
      ],
      controllers: [FilesController],
      providers: [
        FilesService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: JwtStrategy, useValue: mockJwtStrategy },
        {
          provide: RbacModeService,
          useValue: { get: jest.fn().mockResolvedValue('ENFORCE') },
        },
        {
          provide: RbacAccessLogService,
          useValue: { record: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: PermissionCacheService,
          useValue: { hasAny: jest.fn().mockResolvedValue(true) },
        },
        {
          provide: APP_GUARD,
          useClass: RbacGuard,
        },
      ],
    })
    class TestFilesModule implements NestModule {
      configure(consumer: MiddlewareConsumer) {
        consumer
          .apply((req: any, _res: any, next: any) => {
            const tenantHeader = req.headers['x-test-tenant'];
            const ctx =
              typeof tenantHeader === 'string' && tenantHeader
                ? { tenantId: tenantHeader, schema: tenantHeader }
                : DEFAULT_TENANT_CONTEXT;
            TenantContext.run(ctx, () => next());
          })
          .forRoutes('*');
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [TestFilesModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    jwtService = moduleRef.get(JwtService);
    filesService = moduleRef.get(FilesService);

    const privateStorage = moduleRef.get<LocalFileStorage>(PRIVATE_FILE_STORAGE);
    const publicStorage = moduleRef.get<LocalFileStorage>(FILE_STORAGE);

    await TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
      await privateStorage.put('ảnh mẫu.png', Buffer.from('demo'));
      await privateStorage.put('erp_default_doc.pdf', Buffer.from('default-private-pdf'));
      await publicStorage.put('erp_default_legacy.txt', Buffer.from('default-legacy-upload'));
    });

    await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, async () => {
      await privateStorage.put('erp_invoice_a.pdf', Buffer.from('tenant-a-private-pdf'));
      await publicStorage.put('erp_legacy_a.txt', Buffer.from('tenant-a-legacy-upload'));
    });

    await TenantContext.run({ tenantId: 'tenant_b', schema: 'tenant_b' }, async () => {
      await privateStorage.put('erp_invoice_b.pdf', Buffer.from('tenant-b-private-pdf'));
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (tmpRoot) await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  });

  function bearerFor(tenantId?: string): string {
    const payload: Record<string, any> = {
      sub: 1,
      username: 'demo-user',
      full_name: 'Demo User',
      group_id: 1,
    };
    if (tenantId) payload.tid = tenantId;
    return `Bearer ${jwtService.sign(payload)}`;
  }

  it('requires authentication on GET /api/files/* via guard even when exp/sig are passed', async () => {
    await request(app.getHttpServer())
      .get('/api/files/erp_default_doc.pdf')
      .expect(401);

    const signed = TenantContext.run(DEFAULT_TENANT_CONTEXT, () =>
      filesService.signFile('erp_default_doc.pdf'),
    );
    await request(app.getHttpServer())
      .get(`/api/files/erp_default_doc.pdf?exp=${signed.exp}&sig=${signed.sig}`)
      .expect(401);
  });

  it('serves private files to authenticated users of the matching tenant with private no-store headers', async () => {
    const defaultRes = await request(app.getHttpServer())
      .get('/api/files/erp_default_doc.pdf')
      .set('Authorization', bearerFor())
      .expect(200);

    expect(defaultRes.headers['cache-control']).toBe('private, no-store');
    expect(defaultRes.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(defaultRes.body).toString('utf8')).toBe('default-private-pdf');

    const tenantARes = await request(app.getHttpServer())
      .get('/api/files/tenant_a/erp_invoice_a.pdf')
      .set('X-Test-Tenant', 'tenant_a')
      .set('Authorization', bearerFor('tenant_a'))
      .expect(200);

    expect(tenantARes.headers['cache-control']).toBe('private, no-store');
    expect(tenantARes.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(tenantARes.body).toString('utf8')).toBe('tenant-a-private-pdf');
  });

  it('falls back to uploads/ for same-tenant legacy files not yet moved to private/', async () => {
    const legacyDefault = await request(app.getHttpServer())
      .get('/api/files/erp_default_legacy.txt')
      .set('Authorization', bearerFor())
      .expect(200);
    expect(legacyDefault.text).toBe('default-legacy-upload');
    expect(legacyDefault.headers['cache-control']).toBe('private, no-store');

    const legacyA = await request(app.getHttpServer())
      .get('/api/files/tenant_a/erp_legacy_a.txt')
      .set('X-Test-Tenant', 'tenant_a')
      .set('Authorization', bearerFor('tenant_a'))
      .expect(200);
    expect(legacyA.text).toBe('tenant-a-legacy-upload');
  });

  it('returns 404 for cross-tenant GET and POST /api/files/sign', async () => {
    // tenant_a reading tenant_b file -> 404
    await request(app.getHttpServer())
      .get('/api/files/tenant_b/erp_invoice_b.pdf')
      .set('X-Test-Tenant', 'tenant_a')
      .set('Authorization', bearerFor('tenant_a'))
      .expect(404);

    // tenant_a reading default file -> 404
    await request(app.getHttpServer())
      .get('/api/files/erp_default_doc.pdf')
      .set('X-Test-Tenant', 'tenant_a')
      .set('Authorization', bearerFor('tenant_a'))
      .expect(404);

    // default reading tenant_a file -> 404
    await request(app.getHttpServer())
      .get('/api/files/tenant_a/erp_invoice_a.pdf')
      .set('Authorization', bearerFor())
      .expect(404);

    // tenant_a signing tenant_b file -> 404
    await request(app.getHttpServer())
      .post('/api/files/sign')
      .set('X-Test-Tenant', 'tenant_a')
      .set('Authorization', bearerFor('tenant_a'))
      .send({ key: 'tenant_b/erp_invoice_b.pdf' })
      .expect(404);
  });

  it('strips signed query strings from parsed image sources containing apostrophes', () => {
    const html = sanitizeHtmlContent(`<img src="/api/files/s/demo'01.png?exp=1&amp;sig=abc">`);
    expect(html).toContain("/api/files/demo'01.png");
    expect(html).not.toContain('sig=');
  });

  it('serves legacy Unicode names with printable ASCII and UTF-8 disposition fields', async () => {
    const name = 'ảnh mẫu.png';
    const url = '/api/files/' + encodeURIComponent(name);
    const signed = TenantContext.run(DEFAULT_TENANT_CONTEXT, () => filesService.signFile(url));
    for (const target of [url, signed.url]) {
      const res = await request(app.getHttpServer()).get(target).set('Authorization', bearerFor()).expect(200);
      expect(res.headers['content-disposition']).toBe(
        `inline; filename="_nh m_u.png"; filename*=UTF-8''${encodeURIComponent(name)}`,
      );
    }
  });

  it('rejects fractional TTL below one second and expires exactly at exp', () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(100000);
    try {
      TenantContext.run(DEFAULT_TENANT_CONTEXT, () => {
        expect(() => filesService.signFile('demo.png', 0.5)).toThrow(expect.objectContaining({ status: 400 }));
        const signed = filesService.signFile('demo.png', 1);
        clock.mockReturnValue(101000);
        expect(() => filesService.verifySignedQuery(signed.key, String(signed.exp), signed.sig)).toThrow(/hết hạn/);
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('returns 404 for path traversal and invalid characters', async () => {
    const badPaths = [
      '/api/files/..%2F..%2Fetc%2Fpasswd',
      '/api/files/tenant_a/%2e%2e/tenant_b/erp_invoice_b.pdf',
      '/api/files/tenant_a/..%2Ferp_invoice_a.pdf',
      '/api/files/bad%5Cfile.pdf',
      '/api/files/bad%00file.pdf',
      '/api/files/bad%2541.pdf',
      '/api/files/bad%3Cscript%3E.pdf',
      '/api/files/_originals/erp_default_doc.pdf',
    ];

    for (const p of badPaths) {
      await request(app.getHttpServer())
        .get(p)
        .set('X-Test-Tenant', 'tenant_a')
        .set('Authorization', bearerFor('tenant_a'))
        .expect(404);
    }

    expect(() =>
      TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
        filesService.validateTenantScopedKey('tenant_a/../erp_invoice_a.pdf'),
      ),
    ).toThrow(/File not found/);
  });

  it('issues short-lived /api/files/s/ signed URLs (TTL <= 15m) and enforces signature & tenant checks', async () => {
    await request(app.getHttpServer())
      .post('/api/files/sign')
      .send({ key: 'erp_default_doc.pdf' })
      .expect(401);

    const signRes = await request(app.getHttpServer())
      .post('/api/files/sign')
      .set('X-Test-Tenant', 'tenant_a')
      .set('Authorization', bearerFor('tenant_a'))
      .send({ key: 'tenant_a/erp_invoice_a.pdf', ttlSeconds: 3600 })
      .expect(201);

    const nowSec = Math.floor(Date.now() / 1000);
    expect(signRes.body.exp - nowSec).toBeLessThanOrEqual(MAX_FILE_SIGN_TTL_SECONDS);
    expect(signRes.body.url).toMatch(
      /^\/api\/files\/s\/tenant_a\/erp_invoice_a\.pdf\?exp=\d+&sig=[0-9a-f]{64}$/,
    );

    // Signed URL works without Authorization header
    const signedGet = await request(app.getHttpServer())
      .get(signRes.body.url)
      .set('X-Test-Tenant', 'tenant_a')
      .expect(200);
    expect(signedGet.headers['cache-control']).toBe('private, no-store');
    expect(signedGet.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(signedGet.body).toString('utf8')).toBe('tenant-a-private-pdf');

    // Default tenant 1-segment key also works via /api/files/s/<key>
    const defaultSignRes = await request(app.getHttpServer())
      .post('/api/files/sign')
      .set('Authorization', bearerFor())
      .send({ key: 'erp_default_doc.pdf' })
      .expect(201);
    expect(defaultSignRes.body.url).toMatch(
      /^\/api\/files\/s\/erp_default_doc\.pdf\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    const defaultSignedGet = await request(app.getHttpServer())
      .get(defaultSignRes.body.url)
      .expect(200);
    expect(Buffer.from(defaultSignedGet.body).toString('utf8')).toBe('default-private-pdf');

    // Missing exp & sig on /api/files/s/* -> 403
    await request(app.getHttpServer())
      .get('/api/files/s/tenant_a/erp_invoice_a.pdf')
      .set('X-Test-Tenant', 'tenant_a')
      .expect(403);

    // Missing sig -> 403
    await request(app.getHttpServer())
      .get(`/api/files/s/tenant_a/erp_invoice_a.pdf?exp=${signRes.body.exp}`)
      .set('X-Test-Tenant', 'tenant_a')
      .expect(403);

    // Missing exp -> 403
    await request(app.getHttpServer())
      .get(`/api/files/s/tenant_a/erp_invoice_a.pdf?sig=${signRes.body.sig}`)
      .set('X-Test-Tenant', 'tenant_a')
      .expect(403);

    // Wrong signature -> 403
    const badSig = signRes.body.sig.replace(/^./, signRes.body.sig[0] === '0' ? '1' : '0');
    await request(app.getHttpServer())
      .get(`/api/files/s/tenant_a/erp_invoice_a.pdf?exp=${signRes.body.exp}&sig=${badSig}`)
      .set('X-Test-Tenant', 'tenant_a')
      .expect(403);

    // Expired signature -> 403
    const expiredExp = nowSec - 60;
    const expiredSig = crypto
      .createHmac('sha256', runtimeSigningBytes)
      .update(`tenant_a\ntenant_a/erp_invoice_a.pdf\n${expiredExp}`)
      .digest('hex');
    await request(app.getHttpServer())
      .get(`/api/files/s/tenant_a/erp_invoice_a.pdf?exp=${expiredExp}&sig=${expiredSig}`)
      .set('X-Test-Tenant', 'tenant_a')
      .expect(403);

    // Signed in tenant_a used in tenant_b -> 404 (cross-tenant key) / 403 (sig mismatch)
    await request(app.getHttpServer())
      .get(signRes.body.url)
      .set('X-Test-Tenant', 'tenant_b')
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/files/s/tenant_b/erp_invoice_b.pdf?exp=${signRes.body.exp}&sig=${signRes.body.sig}`)
      .set('X-Test-Tenant', 'tenant_b')
      .expect(403);

    // Path traversal on /api/files/s/* still validated via validateTenantScopedKey -> 404
    await request(app.getHttpServer())
      .get(`/api/files/s/..%2F..%2Fetc%2Fpasswd?exp=${signRes.body.exp}&sig=${signRes.body.sig}`)
      .set('X-Test-Tenant', 'tenant_a')
      .expect(404);
  });

  it('derives signing key via HMAC-SHA256(jwtSecret, erp4u-file-sign-v1) when FILE_SIGNING_SECRET is unset', () => {
    const runtimeJwtBytes = crypto.randomBytes(32).toString('hex');
    const derivedConfig = {
      get: jest.fn((name: string) => {
        if (name === 'JWT_SECRET') return runtimeJwtBytes;
        return undefined;
      }),
    } as unknown as ConfigService;

    const privateStorage = new LocalFileStorage({ baseDir: privateDir, publicPrefix: '/api/files' });
    const publicStorage = new LocalFileStorage({ baseDir: publicDir, publicPrefix: '/uploads' });
    const derivedService = new FilesService(privateStorage, publicStorage, derivedConfig);

    const signed = TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      derivedService.signFile('tenant_a/erp_invoice_a.pdf'),
    );

    const payload = `tenant_a\ntenant_a/erp_invoice_a.pdf\n${signed.exp}`;
    const rawJwtHmac = crypto
      .createHmac('sha256', runtimeJwtBytes)
      .update(payload)
      .digest('hex');
    expect(signed.sig).not.toBe(rawJwtHmac);

    const derivedHmacBytes = crypto
      .createHmac('sha256', runtimeJwtBytes)
      .update('erp4u-file-sign-v1')
      .digest();
    const expectedDerivedSig = crypto
      .createHmac('sha256', derivedHmacBytes)
      .update(payload)
      .digest('hex');
    expect(signed.sig).toBe(expectedDerivedSig);

    expect(() =>
      TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
        derivedService.verifySignedQuery('tenant_a/erp_invoice_a.pdf', String(signed.exp), signed.sig),
      ),
    ).not.toThrow();
  });

  it('signPrivateUrlsInHtml signs multiple /api/files/<key> URLs for current tenant, preserves /uploads/* and /api/files/s/*, and leaves cross-tenant or invalid keys untouched', () => {
    const html = [
      '<p><img src="/api/files/tenant_a/erp_img1.png" /></p>',
      '<p><img src="/api/files/tenant_a/erp_img2.jpg" /></p>',
      '<p><img src="/uploads/tenant_a/public_logo.png" /></p>',
      '<p><img src="/api/files/s/tenant_a/already.png?exp=9999999999&sig=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" /></p>',
      '<p><img src="/api/files/tenant_b/secret.png" /></p>',
      '<p><img src="/api/files/../etc/passwd" /></p>',
    ].join('');

    const signedHtml = TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      filesService.signPrivateUrlsInHtml(html),
    );

    const signedMatches = signedHtml.match(/\/api\/files\/s\/tenant_a\/erp_img[12]\.(?:png|jpg)\?exp=\d+&sig=[0-9a-f]{64}/g) ?? [];
    expect(signedMatches).toHaveLength(2);

    for (const signedUrl of signedMatches) {
      const parsed = new URL(signedUrl, 'http://localhost');
      const key = parsed.pathname.replace(/^\/api\/files\/s\//, '');
      expect(() =>
        TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
          filesService.verifySignedQuery(
            key,
            parsed.searchParams.get('exp'),
            parsed.searchParams.get('sig'),
          ),
        ),
      ).not.toThrow();
    }

    expect(signedHtml).toContain('src="/uploads/tenant_a/public_logo.png"');
    expect(signedHtml).toContain('src="/api/files/s/tenant_a/already.png?exp=9999999999&sig=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"');
    expect(signedHtml).toContain('src="/api/files/tenant_b/secret.png"');
    expect(signedHtml).toContain('src="/api/files/../etc/passwd"');
  });
});
