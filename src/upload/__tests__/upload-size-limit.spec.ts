import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { Product } from '../../products/product.entity';
import { SystemConfig } from '../../system/system-config.entity';
import { UploadController } from '../upload.controller';
import { UploadService } from '../upload.service';

describe('Multipart upload limits', () => {
  let app: INestApplication;
  const acceptUpload = jest.fn(() => ({ url: '/uploads/demo.png' }));
  const endpoints = [
    ['image', 10],
    ['file', 20],
    ['watermark/image', 5],
    ['watermark/b2b/image', 5],
  ] as const;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UploadController],
      providers: [
        {
          provide: UploadService,
          useValue: {
            uploadImage: acceptUpload,
            uploadFile: acceptUpload,
            setWatermarkImage: acceptUpload,
          },
        },
        { provide: getRepositoryToken(Product), useValue: {} },
        { provide: getRepositoryToken(SystemConfig), useValue: {} },
        { provide: PermissionCacheService, useValue: {} },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => acceptUpload.mockClear());

  afterAll(async () => {
    await app?.close();
  });

  it.each(endpoints)('applies the %s size limit of %i MB before calling the service', async (route, megabytes) => {
    const maxBytes = megabytes * 1024 * 1024;
    await request(app.getHttpServer())
      .post(`/upload/${route}`)
      .attach('file', Buffer.alloc(maxBytes), 'demo.png')
      .expect(201);
    expect(acceptUpload).toHaveBeenCalledTimes(1);

    const response = await request(app.getHttpServer())
      .post(`/upload/${route}`)
      .attach('file', Buffer.alloc(maxBytes + 1), 'demo.png')
      .expect(413);
    expect(response.body.message).toBe('Tệp tải lên vượt quá kích thước tối đa cho phép.');
    expect(acceptUpload).toHaveBeenCalledTimes(1);
  });

  it.each(endpoints)('rejects a second file on %s', async (route) => {
    await request(app.getHttpServer())
      .post(`/upload/${route}`)
      .attach('file', Buffer.from('demo'), 'demo-1.png')
      .attach('file', Buffer.from('demo'), 'demo-2.png')
      .expect(400);
    expect(acceptUpload).not.toHaveBeenCalled();
  });
});
