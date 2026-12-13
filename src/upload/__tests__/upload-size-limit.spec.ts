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
  const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
  const imageEndpoints = ['image', 'watermark/image', 'watermark/b2b/image'];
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
        { provide: PermissionCacheService, useValue: { hasAny: jest.fn().mockResolvedValue(true) } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    // Bài test giới hạn dung lượng: người dùng đã đăng nhập có quyền tải lên của module.
    app.use((req: any, _res: any, next: () => void) => { req.user = { groupId: 1 }; next(); });
    await app.init();
  });

  beforeEach(() => acceptUpload.mockClear());

  afterAll(async () => {
    await app?.close();
  });

  it.each(endpoints)('applies the %s size limit of %i MB before calling the service', async (route, megabytes) => {
    const maxBytes = megabytes * 1024 * 1024;
    const buffer = Buffer.alloc(maxBytes + 1);
    const filename = route === 'file' ? 'demo.pdf' : 'demo.png';
    (route === 'file' ? Buffer.from('%PDF-1.4') : pngSignature).copy(buffer);
    await request(app.getHttpServer())
      .post(`/upload/${route}`)
      .attach('file', buffer.subarray(0, maxBytes), filename)
      .expect(201);
    expect(acceptUpload).toHaveBeenCalledTimes(1);

    const response = await request(app.getHttpServer())
      .post(`/upload/${route}`)
      .attach('file', buffer, filename)
      .expect(413);
    expect(response.body.message).toBe('Tệp tải lên vượt quá kích thước tối đa cho phép.');
    expect(acceptUpload).toHaveBeenCalledTimes(1);
  });

  describe.each(imageEndpoints)('Image validation on /upload/%s', route => {
    it.each([
      ['demo.JPG', Buffer.from('ffd8ff', 'hex')],
      ['demo.jpeg', Buffer.from('ffd8ff', 'hex')],
      ['demo.png', pngSignature],
      ['demo.webp', Buffer.from('RIFF\x00\x00\x00\x00WEBP')],
      ['demo.gif', Buffer.from('GIF87a')],
      ['demo.gif', Buffer.from('GIF89a')],
    ])('accepts matching signature for %s', async (filename, buffer) => {
      await request(app.getHttpServer())
        .post(`/upload/${route}`)
        .attach('file', buffer, filename)
        .expect(201);
      expect(acceptUpload).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['demo.png', Buffer.from('plain text')],
      ['demo.jpg', pngSignature],
      ['demo.png', pngSignature.subarray(0, 7)],
      ['demo.webp', Buffer.from('RIFF\x00\x00\x00\x00WAVE')],
      ['demo.txt', pngSignature],
    ])('rejects invalid or mismatched image %s', async (filename, buffer) => {
      await request(app.getHttpServer())
        .post(`/upload/${route}`)
        .attach('file', buffer, { filename, contentType: 'image/png' })
        .expect(400);
      expect(acceptUpload).not.toHaveBeenCalled();
    });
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
