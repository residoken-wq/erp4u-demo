import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { Product } from '../../products/product.entity';
import { SystemConfig } from '../../system/system-config.entity';
import { UploadController } from '../upload.controller';
import { UploadService } from '../upload.service';

import { protectUploadPaths } from '../../bootstrap/configure-app';

describe('Public upload paths', () => {
  let app: INestApplication;
  const get = jest.fn();

  beforeAll(async () => {
    const service = Object.assign(Object.create(UploadService.prototype), { fileStorage: { get } });
    const moduleRef = await Test.createTestingModule({
      controllers: [UploadController],
      providers: [
        { provide: UploadService, useValue: service },
        { provide: getRepositoryToken(Product), useValue: {} },
        { provide: getRepositoryToken(SystemConfig), useValue: {} },
        { provide: PermissionCacheService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use('/uploads', protectUploadPaths, (_req: any, res: any) => res.sendStatus(200));
    await app.init();
  });

  afterAll(async () => { await app?.close(); });

  it.each([
    '/upload/files/original/demo.png',
    '/upload/files/original/%2e%2e%2fdemo.png',
    '/upload/files/_originals/demo.png',
    '/upload/files/%5Foriginals%2Fdemo.png',
    '/upload/files/b2b/..%5C_originals%5Cdemo.png',
    '/upload/files/%252e%252e%252fdemo.png',
    '/uploads/_originals/demo.png',
    '/uploads/demo/%5Foriginals%2Fdemo.png',
    '/uploads/demo/%2e%2e%5C_originals%5Cdemo.png',
    '/uploads/%255foriginals/demo.png',
  ])('rejects %s before storage access', async url => {
    await request(app.getHttpServer()).get(url).expect(404);
    expect(get).not.toHaveBeenCalled();
  });

  it('passes normal static paths through', async () => {
    await request(app.getHttpServer()).get('/uploads/demo/photo.png').expect(200);
  });
});
