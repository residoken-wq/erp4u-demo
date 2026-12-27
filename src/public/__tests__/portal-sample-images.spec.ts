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

  function createController(quoteData: any, requests = {}) {
    const configRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        connection: { options: { type: 'sqlite' } },
        transaction: (cb: (tx: any) => Promise<unknown>) => cb({ connection: { options: { type: 'sqlite' } }, getRepository: () => requests }),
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
      sample_image_url: '/api/files/tenant_a/m.sales/erp_sample_main.png',
      approved_sample_images: [
        '/api/files/tenant_a/m.sales/erp_sample_1.png',
        '/uploads/tenant_a/public_sample_2.png',
      ],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      controller.getPortalQuote('quote-uuid-10', { headers: {}, ip: '127.0.0.1' }),
    );

    expect(res.sample_image_url).toMatch(
      /^\/api\/files\/s\/tenant_a\/m\.sales\/erp_sample_main\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    expect(res.approved_sample_images).toHaveLength(2);
    expect(res.approved_sample_images[0]).toMatch(
      /^\/api\/files\/s\/tenant_a\/m\.sales\/erp_sample_1\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    expect(res.approved_sample_images[1]).toBe('/uploads/tenant_a/public_sample_2.png');

    // Verify signed query parameters against FilesService in same tenant context
    const parsedMain = new URL(res.sample_image_url, 'http://localhost');
    expect(() =>
      TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
        filesService.verifySignedQuery(
          'tenant_a/m.sales/erp_sample_main.png',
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
      sample_image_url: '/api/files/tenant_b/m.sales/forbidden.png',
      approved_sample_images: [
        '/api/files/m.sales/erp_default_ok.png',
        '/api/files/m.finance/private.png',
        '/api/files/sales/a.png',
        '/api/files/legacy.png',
        '/api/files/tenant_b/m.sales/forbidden_item.png',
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
      /^\/api\/files\/s\/m\.sales\/erp_default_ok\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
  });

  it('stores unsigned samples and re-signs only images on replay', async () => {
    const requests = { findOneBy: jest.fn().mockResolvedValue(null), insert: jest.fn() };
    const controller = createController({
      id: 13, sample_image_url: '/api/files/internal.pdf',
      approved_sample_images: ['/api/files/s/m.sales/a.JPG?exp=1&sig=abc', '/api/files/b.svg', '/api/files/c.pdf?x=.png'],
    }, requests);
    const action = () => TenantContext.run(DEFAULT_TENANT_CONTEXT, () =>
      controller.portalQuoteAction('quote-13', { action: 'REJECT' }, { headers: {} }, 'demo-request-13'));
    const clock = jest.spyOn(Date, 'now').mockReturnValue(100000);
    try {
      const first = await action();
      expect(first.sample_image_url).toBeNull();
      expect(first.approved_sample_images).toEqual([expect.stringMatching(/^\/api\/files\/s\/m\.sales\/a\.JPG\?/)]);
      const stored = requests.insert.mock.calls[0][0];
      expect(stored.response.approved_sample_images[0]).toBe('/api/files/m.sales/a.JPG');
      requests.findOneBy.mockResolvedValue(stored);
      clock.mockReturnValue(2000000);
      const replay = await action();
      expect(replay.approved_sample_images[0]).not.toBe(first.approved_sample_images[0]);
      expect(requests.insert).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(stored.response)).not.toContain('sig=');
    } finally {
      clock.mockRestore();
    }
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

  it('signs private /api/files/<key> URLs in contract_html, contract_variables.appendixImages, and comments while keeping /uploads/* and leaving other-tenant URLs unsigned', async () => {
    const quote = {
      id: 13,
      uuid: 'quote-uuid-13',
      order_code: 'BG-013',
      status: 'QUOTATION',
      contract_status: 'OFFICIAL',
      contract_html: [
        '<p>Hợp đồng mẫu</p>',
        '<img src="/api/files/tenant_a/m.sales/erp_contract_1.png" />',
        '<img src="/api/files/tenant_a/m.sales/erp_contract_2.jpg" />',
        '<img src="/uploads/tenant_a/public_banner.png" />',
        '<img src="/api/files/tenant_b/m.sales/other_tenant.png" />',
      ].join(''),
      contract_variables: {
        is_contract_visible: true,
        sign_date: '20/12/2026',
        appendixImages: [
          '/api/files/tenant_a/m.sales/erp_appendix_1.png',
          '/uploads/tenant_a/public_appendix.png',
          '/api/files/tenant_b/m.sales/forbidden_appendix.png',
        ],
      },
      comments: [
        {
          id: 101,
          sender_type: 'STAFF',
          comment_type: 'CUSTOMER',
          is_visible: true,
          content: '<p>Gửi khách <img src="/api/files/tenant_a/m.sales/erp_comment_1.png" /> và <img src="/uploads/tenant_a/public_c.png" /> và <img src="/api/files/tenant_b/m.sales/other.png" /></p>',
        },
        { sender_type: 'CUSTOMER', content: '<a href="/api/files/s/tenant_a/m.sales/x.pdf?exp=1&sig=old">Demo</a>' },
      ],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      controller.getPortalQuote('quote-uuid-13', { headers: {}, ip: '127.0.0.1' }),
    );

    const contractSigned = res.contract_html.match(/\/api\/files\/s\/tenant_a\/m\.sales\/erp_contract_[12]\.(?:png|jpg)\?exp=\d+&sig=[0-9a-f]{64}/g) ?? [];
    expect(contractSigned).toHaveLength(2);
    expect(res.contract_html).toContain('/uploads/tenant_a/public_banner.png');
    expect(res.contract_html).toContain('/api/files/tenant_b/m.sales/other_tenant.png');
    expect(res.contract_html).not.toContain('/api/files/s/tenant_b/');

    expect(res.contract_variables.appendixImages[0]).toMatch(
      /^\/api\/files\/s\/tenant_a\/m\.sales\/erp_appendix_1\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    expect(res.contract_variables.appendixImages[1]).toBe('/uploads/tenant_a/public_appendix.png');
    expect(res.contract_variables.appendixImages[2]).toBe('/api/files/tenant_b/m.sales/forbidden_appendix.png');

    expect(res.comments).toHaveLength(2);
    expect(res.comments[1].content).not.toContain('/api/files/');
    expect(res.comments[0].content).toMatch(
      /\/api\/files\/s\/tenant_a\/m\.sales\/erp_comment_1\.png\?exp=\d+&sig=[0-9a-f]{64}/,
    );
    expect(res.comments[0].content).toContain('/uploads/tenant_a/public_c.png');
    expect(res.comments[0].content).toContain('/api/files/tenant_b/m.sales/other.png');
  });

  it('keeps public non-image sample URLs and signs private PDF design files', async () => {
    const quote = {
      id: 15,
      uuid: 'quote-uuid-15',
      order_code: 'TK-015',
      status: 'DEMO_SENT',
      sample_image_url: '/uploads/erp_sample_no_ext',
      approved_sample_images: ['https://cdn.example.com/sample', '/api/files/tenant_a/m.sales/erp_internal.pdf'],
      items: [{ id: 1, face_name: 'Mặt trước', finalized_design_file: '/api/files/tenant_a/m.sales/erp_face_1.pdf' }],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      controller.getPortalQuote('quote-uuid-15', { headers: {}, ip: '127.0.0.1' }),
    );

    expect(res.sample_image_url).toBe('/uploads/erp_sample_no_ext');
    expect(res.approved_sample_images).toEqual(['https://cdn.example.com/sample']);
    expect(res.items[0].finalized_design_file).toMatch(
      /^\/api\/files\/s\/tenant_a\/m\.sales\/erp_face_1\.pdf\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
  });

  it('signs finalized_design_file on design order items and strips customer private URLs in portalAddComment', async () => {
    const quote = {
      id: 14,
      uuid: 'quote-uuid-14',
      order_code: 'TK-014',
      status: 'DEMO_SENT',
      items: [
        {
          id: 1,
          face_name: 'Mặt trước',
          finalized_design_file: '/api/files/tenant_a/m.sales/erp_face_1.png',
        },
        {
          id: 2,
          face_name: 'Mặt sau',
          finalized_design_file: '/api/files/tenant_b/m.sales/forbidden_face.png',
        },
      ],
      portal_view_logs: [],
    };
    const controller = createController(quote);

    const res: any = await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      controller.getPortalQuote('quote-uuid-14', { headers: {}, ip: '127.0.0.1' }),
    );
    expect(res.items[0].finalized_design_file).toMatch(
      /^\/api\/files\/s\/tenant_a\/m\.sales\/erp_face_1\.png\?exp=\d+&sig=[0-9a-f]{64}$/,
    );
    expect(res.items[1].finalized_design_file).toBeNull();

    const configRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        connection: { options: { type: 'sqlite' } },
        transaction: (cb: (tx: any) => Promise<unknown>) => cb({ getRepository: () => ({}) }),
      },
    } as any;
    const portalAddComment = jest.fn().mockResolvedValue({
      id: 202,
      content: '<p>Đã gửi <img src="/api/files/tenant_a/m.sales/erp_reply.png" /></p>',
      sender_type: 'CUSTOMER',
      sender_name: 'Khách hàng Demo 01',
      comment_type: 'CUSTOMER',
      is_visible: true,
      created_at: new Date(0),
    });
    const commentController = new PublicController(
      configRepo,
      { portalAddComment } as any,
      { getCompanyConfig: jest.fn() } as any,
      { findEmployeeByUserId: jest.fn() } as any,
      undefined,
      { isDemoMode: jest.fn().mockReturnValue(false) } as any,
      undefined,
      filesService,
    );

    const commentRes: any = await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, () =>
      commentController.portalAddComment('quote-uuid-14', { content: 'demo' } as any),
    );
    expect(commentRes.content).not.toContain('/api/files/');
    expect(commentRes.content).not.toContain('src=');
  });
});
