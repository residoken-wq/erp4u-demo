import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalFileStorage } from '../../common/storage/local-file-storage.service';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { UploadService } from '../upload.service';

describe('UploadService private upload routing (PRIVATE_UPLOADS_ENABLED)', () => {
  let tmpRoot: string;
  let publicDir: string;
  let privateDir: string;

  beforeEach(async () => {
    tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erp4u-up-'));
    publicDir = path.join(tmpRoot, 'uploads');
    privateDir = path.join(tmpRoot, 'private');
    await fs.promises.mkdir(publicDir, { recursive: true });
    await fs.promises.mkdir(privateDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  });

  function createService(privateUploadsEnabled?: string | boolean) {
    const publicStorage = new LocalFileStorage({
      baseDir: publicDir,
      publicPrefix: '/uploads',
    });
    const privateStorage = new LocalFileStorage({
      baseDir: privateDir,
      publicPrefix: '/api/files',
    });
    const configRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (d) => d),
    };
    const configService = {
      get: jest.fn((key: string) =>
        key === 'PRIVATE_UPLOADS_ENABLED' ? privateUploadsEnabled : undefined,
      ),
    } as unknown as ConfigService;

    const service = new UploadService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      configRepo,
      publicStorage,
      new SalesOwnerScopeService(
        { getValue: async () => 'false' } as any,
        { hasAny: async () => false } as any,
      ),
      undefined,
      undefined,
      undefined,
      privateStorage,
      configService,
    );

    return { service, publicStorage, privateStorage };
  }

  const samplePdf = {
    originalname: 'chung_tu_01.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 demo'),
  } as Express.Multer.File;

  const samplePng = {
    originalname: 'anh_minh_chung.png',
    mimetype: 'image/png',
    buffer: Buffer.from('small-png-bytes'),
  } as Express.Multer.File;

  it.each(['100%.pdf', 'a..b.pdf', 'ảnh mẫu.png'])('stores a safe private key for %s', async originalname => {
    const { service } = createService(true);
    const result = await service.uploadFile({ ...samplePdf, originalname }, 'erp', 'FINANCE');
    expect(result.key).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(result.key).not.toContain('..');
    expect(result.url).toBe('/api/files/' + result.key);
    expect(fs.existsSync(path.join(privateDir, result.key))).toBe(true);
  });

  it('keeps legacy /uploads behavior 100% unchanged when PRIVATE_UPLOADS_ENABLED is false or unset', async () => {
    for (const flag of [undefined, false, 'false']) {
      const { service } = createService(flag);
      const fileRes = await service.uploadFile(samplePdf, 'erp', 'FINANCE');
      expect(fileRes.url).toMatch(/^\/uploads\/erp_chung_tu_01.*\.pdf$/);
      expect(fs.existsSync(path.join(publicDir, fileRes.key))).toBe(true);

      const imgRes = await service.uploadImage(samplePng, 'erp', 'PRODUCTION');
      expect(imgRes.url).toMatch(/^\/uploads\/erp_anh_minh_chung.*\.png$/);
      expect(fs.existsSync(path.join(publicDir, imgRes.key))).toBe(true);
    }

    const privateEntries = await fs.promises.readdir(privateDir);
    expect(privateEntries).toEqual([]);
  });

  it('writes uploadFile and internal uploadImage modules to PRIVATE_FILE_STORAGE when PRIVATE_UPLOADS_ENABLED=true', async () => {
    const { service } = createService('true');

    await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, async () => {
      const fileRes = await service.uploadFile(samplePdf, 'erp', 'FINANCE');
      expect(fileRes.key).toBe('tenant_a/erp_chung_tu_01.pdf');
      expect(fileRes.url).toBe('/api/files/tenant_a/erp_chung_tu_01.pdf');
      expect(fs.existsSync(path.join(privateDir, 'tenant_a', 'erp_chung_tu_01.pdf'))).toBe(true);
      expect(fs.existsSync(path.join(publicDir, 'tenant_a', 'erp_chung_tu_01.pdf'))).toBe(false);

      for (const mod of ['FINANCE', 'PRODUCTION', 'PURCHASE', 'PRODUCT,PRODUCTION']) {
        const imgRes = await service.uploadImage(samplePng, 'erp', mod);
        expect(imgRes.url.startsWith('/api/files/tenant_a/')).toBe(true);
        expect(fs.existsSync(path.join(privateDir, imgRes.key))).toBe(true);
      }

      // SALES with source='erp' goes to private
      const salesErpRes = await service.uploadImage(samplePng, 'erp', 'SALES');
      expect(salesErpRes.url.startsWith('/api/files/tenant_a/')).toBe(true);

      // SALES without source='erp', CMS, PRODUCT, SYSTEM stay public
      for (const [mod, src] of [
        ['SALES', undefined],
        ['HR', 'erp'],
        ['DISCUSSION', 'erp'],
        ['CMS', 'cms'],
        ['PRODUCT', undefined],
        ['SYSTEM', undefined],
      ] as const) {
        const pubRes = await service.uploadImage(samplePng, src, mod);
        expect(pubRes.url.startsWith('/uploads/tenant_a/')).toBe(true);
        expect(fs.existsSync(path.join(publicDir, pubRes.key))).toBe(true);
      }
    });
  });
});
