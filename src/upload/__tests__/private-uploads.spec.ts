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

  function createService(
    privateUploadsEnabled?: string | boolean,
    privateUploadsBlockLegacy?: string | boolean,
  ) {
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
      get: jest.fn((key: string) => {
        if (key === 'PRIVATE_UPLOADS_ENABLED') return privateUploadsEnabled;
        if (key === 'PRIVATE_UPLOADS_BLOCK_LEGACY') return privateUploadsBlockLegacy;
        return undefined;
      }),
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
    expect(result.key).toMatch(/^m\.finance\/[A-Za-z0-9._-]+$/);
    expect(result.key).not.toContain('..');
    expect(result.url).toBe('/api/files/' + result.key);
    expect(fs.existsSync(path.join(privateDir, result.key))).toBe(true);
  });

  it('keeps both segments when the tenant ID matches the module', async () => {
    const { service } = createService(true);
    await TenantContext.run({ tenantId: 'sales', schema: 'sales' }, async () => {
      const result = await service.uploadFile(samplePdf, 'erp', 'SALES');
      expect(result.key).toBe('sales/m.sales/erp_chung_tu_01.pdf');
      expect(fs.existsSync(path.join(privateDir, result.key))).toBe(true);
    });
  });

  it.each(['CMS', 'FINANCE,SALES'])('rejects unscoped or ambiguous private files for %s', async mod => {
    const { service } = createService(true);
    await expect(service.uploadFile(samplePdf, 'erp', mod)).rejects.toMatchObject({ status: 400 });
    expect(await fs.promises.readdir(privateDir)).toEqual([]);
    expect(await fs.promises.readdir(publicDir)).toEqual([]);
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
      const cv = await service.uploadFile(samplePdf, 'erp', 'HR');
      expect(cv.url).toBe('/api/files/tenant_a/m.hr/erp_chung_tu_01.pdf');
      const fileRes = await service.uploadFile(samplePdf, 'erp', 'FINANCE');
      expect(fileRes.key).toBe('tenant_a/m.finance/erp_chung_tu_01.pdf');
      expect(fileRes.url).toBe('/api/files/tenant_a/m.finance/erp_chung_tu_01.pdf');
      expect(fs.existsSync(path.join(privateDir, 'tenant_a', 'm.finance', 'erp_chung_tu_01.pdf'))).toBe(true);
      expect(fs.existsSync(path.join(publicDir, 'tenant_a', 'm.finance', 'erp_chung_tu_01.pdf'))).toBe(false);

      for (const mod of ['FINANCE', 'PRODUCTION', 'PURCHASE', 'PRODUCT,PRODUCTION']) {
        const imgRes = await service.uploadImage(samplePng, 'erp', mod);
        expect(imgRes.url.startsWith('/api/files/tenant_a/m.' + mod.split(',').pop()!.toLowerCase() + '/')).toBe(true);
        expect(fs.existsSync(path.join(privateDir, imgRes.key))).toBe(true);
      }

      // SALES with source='erp' goes to private
      const salesErpRes = await service.uploadImage(samplePng, 'erp', 'SALES');
      expect(salesErpRes.url.startsWith('/api/files/tenant_a/m.sales/')).toBe(true);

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

  it('GET /api/upload/files/:filename blocks only migrated files existing in private storage when PRIVATE_UPLOADS_BLOCK_LEGACY=true, keeping unmigrated erp_* product images 200', async () => {
    const makeRes = () => {
      const chunks: Buffer[] = [];
      const res: any = {
        statusCode: 200,
        headers: {} as Record<string, any>,
        body: '',
        set(k: string | Record<string, any>, v?: any) {
          if (typeof k === 'object') Object.assign(this.headers, k);
          else this.headers[k] = v;
          return this;
        },
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        send(val: any) {
          this.body = val;
          return this;
        },
        write(chunk: any) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          return true;
        },
        end(chunk?: any) {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          this.body = Buffer.concat(chunks).toString('utf8');
          this._done?.();
          return this;
        },
        on() {
          return this;
        },
        once() {
          return this;
        },
        emit() {
          return false;
        },
        removeListener() {
          return this;
        },
      };
      return res;
    };

    const pipeAndWait = async (svc: UploadService, filename: string) => {
      const res = makeRes();
      let donePromise: Promise<void> | undefined;
      res._done = undefined;
      const p = new Promise<void>((resolve) => {
        res._done = resolve;
      });
      donePromise = p;
      const ret = await svc.serveFile(filename, res);
      if (res.statusCode === 404) return res;
      await donePromise;
      void ret;
      return res;
    };

    // Migrated file: exists in both uploads/ and private/
    await fs.promises.writeFile(path.join(publicDir, 'erp_legacy_doc.pdf'), 'legacy-erp-bytes');
    await fs.promises.writeFile(path.join(privateDir, 'erp_legacy_doc.pdf'), 'legacy-erp-bytes');
    // Unmigrated erp_* product/CMS image: exists ONLY in uploads/
    await fs.promises.writeFile(path.join(publicDir, 'erp_product_photo.png'), 'erp-product-bytes');
    // Public non-erp file: exists ONLY in uploads/
    await fs.promises.writeFile(path.join(publicDir, 'public_logo.png'), 'public-logo-bytes');

    // Tenant-scoped migrated & unmigrated files
    await fs.promises.mkdir(path.join(publicDir, 'tenant_a'), { recursive: true });
    await fs.promises.mkdir(path.join(privateDir, 'tenant_a', 'm.hr'), { recursive: true });
    await fs.promises.writeFile(path.join(publicDir, 'tenant_a', 'erp_migrated.pdf'), 'tenant-a-migrated');
    await fs.promises.writeFile(path.join(privateDir, 'tenant_a', 'm.hr', 'erp_migrated.pdf'), 'tenant-a-migrated');
    await fs.promises.writeFile(path.join(publicDir, 'tenant_a', 'erp_product_photo.png'), 'tenant-a-product');

    // Flag unset or false -> serves migrated, unmigrated erp_*, and public files
    for (const flag of [undefined, false, 'false']) {
      const { service } = createService(undefined, flag);
      const erpRes = await pipeAndWait(service, 'erp_legacy_doc.pdf');
      expect(erpRes.statusCode).toBe(200);
      expect(erpRes.body).toBe('legacy-erp-bytes');

      const prodRes = await pipeAndWait(service, 'erp_product_photo.png');
      expect(prodRes.statusCode).toBe(200);
      expect(prodRes.body).toBe('erp-product-bytes');

      const pubRes = await pipeAndWait(service, 'public_logo.png');
      expect(pubRes.statusCode).toBe(200);
      expect(pubRes.body).toBe('public-logo-bytes');
    }

    // Flag true -> returns 404 ONLY for files present in private/, still serves unmigrated erp_* product images and public files
    const { service: blockedService } = createService(undefined, 'true');
    for (const [folder, method] of [['_b2b', 'serveB2BFile']] as const) { // #637: route ảnh gốc _originals đã gỡ
      await fs.promises.mkdir(path.join(publicDir, folder), { recursive: true });
      await fs.promises.writeFile(path.join(publicDir, folder, 'erp_legacy_doc.pdf'), 'demo');
      const res = makeRes();
      await blockedService[method]('erp_legacy_doc.pdf', res);
      expect(res.statusCode).toBe(404);
    }
    for (const name of ['erp_legacy_doc.pdf', '../erp_legacy_doc.pdf']) {
      const res = makeRes();
      await blockedService.serveFile(name, res);
      expect(res.statusCode).toBe(404);
    }

    const unmigratedProdOk = await pipeAndWait(blockedService, 'erp_product_photo.png');
    expect(unmigratedProdOk.statusCode).toBe(200);
    expect(unmigratedProdOk.body).toBe('erp-product-bytes');

    const pubStillOk = await pipeAndWait(blockedService, 'public_logo.png');
    expect(pubStillOk.statusCode).toBe(200);
    expect(pubStillOk.body).toBe('public-logo-bytes');

    // Tenant-scoped checks
    await TenantContext.run({ tenantId: 'tenant_a', schema: 'tenant_a' }, async () => {
      const migratedTenantRes = makeRes();
      await blockedService.serveFile('erp_migrated.pdf', migratedTenantRes);
      expect(migratedTenantRes.statusCode).toBe(404);

      const unmigratedTenantProd = await pipeAndWait(blockedService, 'erp_product_photo.png');
      expect(unmigratedTenantProd.statusCode).toBe(200);
      expect(unmigratedTenantProd.body).toBe('tenant-a-product');
    });
  });
});
