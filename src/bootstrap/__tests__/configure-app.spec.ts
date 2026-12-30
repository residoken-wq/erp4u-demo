import { Controller, Get, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as request from 'supertest';
import { resolveEntitlementsMode } from '../../common/packages/entitlements.module';
import { DemoModeService } from '../../common/services/demo-mode.service';
import { TenantSeedRunner } from '../../common/tenancy/tenant-seed-runner.service';
import { getPublicAppUrl } from '../../common/utils/url.util';
import {
  configureCoreApp,
  createLegacyUploadsBlockMiddleware,
  isPrivateUploadsBlockLegacyEnabled,
  resolveBodyLimit,
} from '../configure-app';

describe('configureCoreApp (Unit)', () => {
  it('keeps original JSON bytes only on the configured ZNS webhook path', async () => {
    const moduleRef = await Test.createTestingModule({}).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    try {
      await configureCoreApp(app, {
        globalPrefix: 'api/v1',
        skipSecurityValidation: true,
        uploadDir: __dirname,
      });
      app.use((req, res) => res.json({
        parsed: req.body,
        raw: Buffer.isBuffer(req.rawBody) ? req.rawBody.toString() : null,
      }));
      await app.init();
      const json = '{ "message": "Đã nhận" }';
      const post = (url: string) => request(app.getHttpServer())
        .post(url).type('json').send(json).timeout(5000);
      for (const suffix of ['', '?event=delivery']) {
        await post('/api/v1/zns/webhook' + suffix).expect(200, { parsed: JSON.parse(json), raw: json });
      }
      for (const url of ['/api/zns/webhook', '/api/v1/zns/webhook/', '/api/v1/zns/webhook-extra', '/other?/api/v1/zns/webhook']) {
        await post(url).expect(200, { parsed: JSON.parse(json), raw: null });
      }
    } finally {
      await app.close();
    }
  });

  it('applies standard core settings to express application', async () => {
    const settings: Record<string, any> = {};
    const staticAssets: Array<{ dir: string; opts: any }> = [];
    const middlewares: any[] = [];
    let corsConfig: any = null;
    let globalPrefix = '';

    const mockApp: any = {
      set: (key: string, val: any) => {
        settings[key] = val;
      },
      useStaticAssets: (dir: string, opts: any) => {
        staticAssets.push({ dir, opts });
      },
      use: (middleware: any) => {
        middlewares.push(middleware);
      },
      setGlobalPrefix: (prefix: string) => {
        globalPrefix = prefix;
      },
      enableCors: (opts: any) => {
        corsConfig = opts;
      },
    };

    await configureCoreApp(mockApp, {
      corsOrigins: ['https://example.com'],
      skipSecurityValidation: true,
      bodyLimit: '25mb',
      globalPrefix: 'api/v1',
      trustProxy: 2,
    });

    expect(settings['trust proxy']).toBe(2);
    expect(staticAssets).toHaveLength(1);
    expect(staticAssets[0].opts).toEqual({ prefix: '/uploads' });
    expect(middlewares.length).toBeGreaterThanOrEqual(2); // json & urlencoded
    expect(globalPrefix).toBe('api/v1');
    expect(corsConfig).toBeDefined();
    expect(typeof corsConfig.origin).toBe('function');
  });
});

describe('production startup configuration', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, NODE_ENV: 'production' };
    delete process.env.PUBLIC_APP_URL;
    delete process.env.DEMO_MODE;
    delete process.env.DEMO_MODE_ALLOW_PRODUCTION;
    delete process.env.HTTP_BODY_LIMIT;
    delete process.env.SEED_ON_BOOT;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('fails during bootstrap without PUBLIC_APP_URL and uses the configured URL when present', async () => {
    await expect(configureCoreApp({} as NestExpressApplication, { skipSecurityValidation: true }))
      .rejects.toThrow('PUBLIC_APP_URL is required in production');
    process.env.PUBLIC_APP_URL = '   ';
    expect(() => getPublicAppUrl()).toThrow('PUBLIC_APP_URL');
    process.env.PUBLIC_APP_URL = 'https://app.example.com///';
    expect(getPublicAppUrl()).toBe('https://app.example.com');
  });

  it('requires explicit confirmation for demo mode in production', () => {
    process.env.DEMO_MODE = ' TRUE ';
    expect(() => new DemoModeService(new ConfigService()))
      .toThrow('DEMO_MODE_ALLOW_PRODUCTION=true');
    process.env.DEMO_MODE_ALLOW_PRODUCTION = 'true';
    expect(new DemoModeService(new ConfigService()).isDemoMode()).toBe(true);
    delete process.env.DEMO_MODE_ALLOW_PRODUCTION;
    process.env.DEMO_MODE = 'false';
    expect(new DemoModeService(new ConfigService()).isDemoMode()).toBe(false);
  });

  it('requires a valid entitlement mode in production', () => {
    for (const mode of [undefined, '', 'invalid']) {
      expect(() => resolveEntitlementsMode(mode)).toThrow('ENTITLEMENTS_MODE');
    }
    expect(resolveEntitlementsMode(' DB ')).toBe('db');
    expect(resolveEntitlementsMode('all')).toBe('all');
  });

  it('defaults the production body limit to 2 MB and accepts explicit limits', () => {
    expect(resolveBodyLimit()).toBe('2mb');
    process.env.HTTP_BODY_LIMIT = '4mb';
    expect(resolveBodyLimit()).toBe('4mb');
    expect(resolveBodyLimit('8mb')).toBe('8mb');
    process.env.HTTP_BODY_LIMIT = 'unlimited';
    expect(() => resolveBodyLimit()).toThrow('HTTP_BODY_LIMIT');
  });

  it('seeds on production startup only with SEED_ON_BOOT=true', async () => {
    const runner = new TenantSeedRunner();
    const seed = jest.spyOn(runner, 'runForAllTenants').mockResolvedValue(undefined);
    await runner.onApplicationBootstrap();
    process.env.SEED_ON_BOOT = 'invalid';
    await runner.onApplicationBootstrap();
    expect(seed).not.toHaveBeenCalled();
    process.env.SEED_ON_BOOT = 'true';
    await runner.onApplicationBootstrap();
    expect(seed).toHaveBeenCalledTimes(1);
  });

  it('preserves development defaults', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DEMO_MODE = 'true';
    expect(getPublicAppUrl()).toBe('http://localhost:5173');
    expect(new DemoModeService(new ConfigService()).isDemoMode()).toBe(true);
    expect(resolveEntitlementsMode()).toBe('all');
    expect(resolveEntitlementsMode('invalid')).toBe('all');
    expect(resolveBodyLimit()).toBe('50mb');

    const runner = new TenantSeedRunner();
    const seed = jest.spyOn(runner, 'runForAllTenants').mockResolvedValue(undefined);
    await runner.onApplicationBootstrap();
    process.env.SEED_ON_BOOT = 'false';
    await runner.onApplicationBootstrap();
    expect(seed).toHaveBeenCalledTimes(1);
  });
});

describe('PRIVATE_UPLOADS_BLOCK_LEGACY static /uploads middleware', () => {
  let tmpDir: string;
  let uploadDir: string;
  let privateDir: string;
  let app: NestExpressApplication;
  const originalFlag = process.env.PRIVATE_UPLOADS_BLOCK_LEGACY;

  @Controller('health-ping')
  class PingController {
    @Get()
    ping() {
      return { ok: true };
    }
  }

  @Module({
    controllers: [PingController],
  })
  class TestStaticModule {}

  beforeAll(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erp4u-static-'));
    uploadDir = path.join(tmpDir, 'uploads');
    privateDir = path.join(tmpDir, 'private');
    await fs.promises.mkdir(path.join(uploadDir, 'tenant_a'), { recursive: true });
    await fs.promises.mkdir(path.join(privateDir, 'm.finance'), { recursive: true });
    await fs.promises.mkdir(path.join(privateDir, 'tenant_a', 'm.sales'), { recursive: true });
    await fs.promises.writeFile(path.join(privateDir, 'tenant_a', 'm.sales', 'default_only.txt'), 'tenant-only');
    // Legacy migrated files (exist in both uploads/ and private/)
    await fs.promises.writeFile(path.join(uploadDir, 'erp_secret.txt'), 'default-erp-secret');
    await fs.promises.writeFile(path.join(privateDir, 'm.finance', 'erp_secret.txt'), 'default-erp-secret');
    await fs.promises.writeFile(path.join(uploadDir, 'tenant_a', 'erp_secret.txt'), 'tenant-erp-secret');
    await fs.promises.writeFile(path.join(privateDir, 'tenant_a', 'm.sales', 'erp_secret.txt'), 'tenant-erp-secret');
    // Unmigrated erp_* product/CMS images (exist ONLY in uploads/)
    await fs.promises.writeFile(path.join(uploadDir, 'erp_product.png'), 'default-erp-product');
    await fs.promises.writeFile(path.join(uploadDir, 'tenant_a', 'erp_product.png'), 'tenant-erp-product');
    // Public non-erp assets (exist ONLY in uploads/)
    await fs.promises.writeFile(path.join(uploadDir, 'public_logo.txt'), 'default-public-logo');
    await fs.promises.writeFile(path.join(uploadDir, 'tenant_a', 'public_logo.txt'), 'tenant-public-logo');

    const moduleRef = await Test.createTestingModule({
      imports: [TestStaticModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    await configureCoreApp(app, {
      uploadDir,
      privateDir,
      skipSecurityValidation: true,
      corsOrigins: ['http://localhost:5173'],
    });
    await app.init();
  });

  afterEach(() => {
    if (originalFlag === undefined) {
      delete process.env.PRIVATE_UPLOADS_BLOCK_LEGACY;
    } else {
      process.env.PRIVATE_UPLOADS_BLOCK_LEGACY = originalFlag;
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    if (tmpDir) await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('serves erp_* static /uploads normally when PRIVATE_UPLOADS_BLOCK_LEGACY is unset or false', async () => {
    delete process.env.PRIVATE_UPLOADS_BLOCK_LEGACY;
    expect(isPrivateUploadsBlockLegacyEnabled()).toBe(false);

    const resDefault = await request(app.getHttpServer()).get('/uploads/erp_secret.txt').expect(200);
    expect(resDefault.text).toBe('default-erp-secret');

    process.env.PRIVATE_UPLOADS_BLOCK_LEGACY = 'false';
    const resTenant = await request(app.getHttpServer()).get('/uploads/tenant_a/erp_secret.txt').expect(200);
    expect(resTenant.text).toBe('tenant-erp-secret');
  });

  it('returns 404 for migrated files in private module folders, keeping unmigrated erp_* product images and public files 200', async () => {
    process.env.PRIVATE_UPLOADS_BLOCK_LEGACY = 'true';
    expect(isPrivateUploadsBlockLegacyEnabled()).toBe(true);

    // Migrated files present in private/ -> 404
    await request(app.getHttpServer()).get('/uploads/erp_secret.txt').expect(404);
    await request(app.getHttpServer()).get('/uploads/tenant_a/erp_secret.txt').expect(404);
    await request(app.getHttpServer()).get('/uploads/%65rp_secret.txt').expect(404);

    // Unmigrated erp_* product/CMS images not in private/ -> 200
    const prodDefault = await request(app.getHttpServer()).get('/uploads/erp_product.png').expect(200);
    expect(Buffer.from(prodDefault.body).toString('utf8')).toBe('default-erp-product');

    const prodTenant = await request(app.getHttpServer()).get('/uploads/tenant_a/erp_product.png').expect(200);
    expect(Buffer.from(prodTenant.body).toString('utf8')).toBe('tenant-erp-product');

    await fs.promises.writeFile(path.join(uploadDir, 'default_only.txt'), 'default-only');
    await request(app.getHttpServer()).get('/uploads/default_only.txt').expect(200, 'default-only');

    // Public non-erp assets -> 200
    const pubDefault = await request(app.getHttpServer()).get('/uploads/public_logo.txt').expect(200);
    expect(pubDefault.text).toBe('default-public-logo');

    const pubTenant = await request(app.getHttpServer()).get('/uploads/tenant_a/public_logo.txt').expect(200);
    expect(pubTenant.text).toBe('tenant-public-logo');
  });

  it.each([
    '/UPLOADS/x', '/Uploads/x', '/uploads//x', '/uploads/./x',
    '/uploads/_originals/x', '/uploads/_b2b/x',
    '/uploads/Tenant/_originals/x', '/uploads/Tenant/_b2b/x',
  ])('blocks migrated path %s without changing tenant case', async rawPath => {
    const prefix = rawPath.includes('Tenant/') ? 'Tenant/' : '';
    const mw = createLegacyUploadsBlockMiddleware(() => true, async key => key === prefix + 'm.sales/x');
    const next = jest.fn();
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
    await mw({ path: rawPath }, res, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });

  it('createLegacyUploadsBlockMiddleware leaves non-/uploads paths untouched', () => {
    const mw = createLegacyUploadsBlockMiddleware(() => true);
    const next = jest.fn();
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
    mw({ path: '/api/upload/files/erp_x.pdf' }, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });
});
