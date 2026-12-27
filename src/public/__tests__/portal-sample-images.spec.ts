import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalFileStorage } from '../../common/storage/local-file-storage.service';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../common/tenancy/tenant-context';
import { FilesService } from '../../files/files.service';
import { PublicController } from '../public.controller';

describe('PublicController portal sample image signing', () => {
  let tmpRoot: string;
  let filesService: FilesService;

  beforeAll(async () => {
    tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erp4u-portal-samples-'));
    const privateStorage = new LocalFileStorage({
      baseDir: path.join(tmpRoot, 'private'),
      publicPrefix: '/api/files',
    });
    const publicStorage = new LocalFileStorage({
      baseDir: path.join(tmpRoot, 'uploads'),
      publicPrefix: '/uploads',
    });
    const signingSeed = crypto.randomBytes(32).toString('hex');
    const mockConfig = {
      get: jest.fn((name: string) => (name === 'FILE_SIGNING_SECRET' ? signingSeed : undefined)),
    } as unknown as ConfigService;

    filesService = new FilesService(privateStorage, publicStorage, mockConfig);
  });

  afterAll(async () => {
    if (tmpRoot) await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  });

  function createController(quoteData: any) {
    const configRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        connection: { options: { type: 'sqlite' } },
        transaction: (cb: (tx: any) => Promise<unknown>) => cb({ getRepository: () => ({}) }),
      },
    } as any;

    const salesService = {
      getQuoteByUuid: jest.fn().mockResolvedValue(quoteData),
      updateViewLogs: jest.fn().mockResolvedValue(undefined),
      customerAction: jest.fn().mockResolvedValue(quoteData),
    } as any;

    const systemService = {
      getCompanyConfig: jest.fn().mockResolvedValue({ COMPANY_NAME: 'Cong ty Demo 01' }),
    } as any;

    const hrService = {
      findEmployeeByUserId: jest.fn().mockResolvedValue(null),
    } as any;

    const demoModeService = {
      isDemoMode: jest.fn().mockReturnValue(false),
    } as any;

    return new PublicController(
      configRepo,
      salesService,
      systemService,
      hrService,
      undefined,
      demoModeService,
      undefined,
      filesService,
    );
  }

  it('signs /api/files/<key> sample_image_url and approved_sample_images in portal tenant context while keeping /uploads/*', async () => {
    const quote = {
      id: 10,
      uuid: 'quote-uuid-10',
      order_code: 'BG-010',
      status: 'QUOTATION',
      sample_image_url: '/api/files/tenant_a/erp_sample_main.png',
      approved_sample_images: [
        '/api/files/tenant_a/erp_sample_1.png',
        '/uploads/tenant_a/public_sample_2.png',
      ],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      controller.getPortalQuote('quote-uuid-10', { headers: {}, ip: '127.0.0.1' }),
    );

    expect(res.sample_image_url).toMatch(
      /^\/api\/files\/s\/tenant_a\/erp_sample_main\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    expect(res.approved_sample_images).toHaveLength(2);
    expect(res.approved_sample_images[0]).toMatch(
      /^\/api\/files\/s\/tenant_a\/erp_sample_1\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    expect(res.approved_sample_images[1]).toBe('/uploads/tenant_a/public_sample_2.png');

    // Verify signed query parameters against FilesService in same tenant context
    const parsedMain = new URL(res.sample_image_url, 'http://localhost');
    expect(() =>
      TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
        filesService.verifySignedQuery(
          'tenant_a/erp_sample_main.png',
          parsedMain.searchParams.get('exp'),
          parsedMain.searchParams.get('sig'),
        ),
      ),
    ).not.toThrow();
  });

  it('signs default-tenant /api/files/<key> and omits cross-tenant private sample URLs', async () => {
    const quote = {
      id: 11,
      uuid: 'quote-uuid-11',
      order_code: 'BG-011',
      status: 'QUOTATION',
      sample_image_url: '/api/files/tenant_b/forbidden.png',
      approved_sample_images: [
        '/api/files/erp_default_ok.png',
        '/api/files/tenant_b/forbidden_item.png',
      ],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run(DEFAULT_TENANT_CONTEXT, () =>
      controller.getPortalQuote('quote-uuid-11', { headers: {}, ip: '127.0.0.1' }),
    );

    expect(res.sample_image_url).toBeNull();
    expect(res.approved_sample_images).toHaveLength(1);
    expect(res.approved_sample_images[0]).toMatch(
      /^\/api\/files\/s\/erp_default_ok\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
  });

  it('preserves /uploads/* sample URLs unchanged when private uploads flag is off', async () => {
    const quote = {
      id: 12,
      uuid: 'quote-uuid-12',
      order_code: 'BG-012',
      status: 'QUOTATION',
      sample_image_url: '/uploads/erp_legacy_sample.png',
      approved_sample_images: ['/uploads/erp_legacy_1.png'],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run(DEFAULT_TENANT_CONTEXT, () =>
      controller.getPortalQuote('quote-uuid-12', { headers: {}, ip: '127.0.0.1' }),
    );

    expect(res.sample_image_url).toBe('/uploads/erp_legacy_sample.png');
    expect(res.approved_sample_images).toEqual(['/uploads/erp_legacy_1.png']);
  });
});
