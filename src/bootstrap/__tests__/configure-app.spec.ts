import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { resolveEntitlementsMode } from '../../common/packages/entitlements.module';
import { DemoModeService } from '../../common/services/demo-mode.service';
import { TenantSeedRunner } from '../../common/tenancy/tenant-seed-runner.service';
import { getPublicAppUrl } from '../../common/utils/url.util';
import { configureCoreApp, resolveBodyLimit } from '../configure-app';

describe('configureCoreApp (Unit)', () => {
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
