import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request = require('supertest');
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { Product } from '../../products/product.entity';
import { SystemConfig } from '../../system/system-config.entity';
import { UploadController } from '../upload.controller';
import { UploadService } from '../upload.service';

describe('UploadController multipart uploads', () => {
  let app: INestApplication;
  const uploadService = {
    uploadImage: jest.fn().mockReturnValue({ url: '/uploads/example.png' }),
    uploadFile: jest.fn().mockReturnValue({ url: '/uploads/example.pdf' }),
    setWatermarkImage: jest.fn().mockReturnValue({ url: '/uploads/watermark.png' }),
  };
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMQMgkDAAD4AJ2ZdwzOAAAAAElFTkSuQmCC',
    'base64',
  );
  const imageRoutes = ['image', 'watermark/image', 'watermark/b2b/image'];
  const upload = (route: string, buffer: Buffer, filename = 'example.png') =>
    request(app.getHttpServer()).post(`/upload/${route}`).attach('file', buffer, filename);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [UploadController],
      providers: [
        { provide: UploadService, useValue: uploadService },
        { provide: getRepositoryToken(Product), useValue: {} },
        { provide: getRepositoryToken(SystemConfig), useValue: {} },
        { provide: PermissionCacheService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => jest.clearAllMocks());

  it.each(imageRoutes)('accepts a PNG on /upload/%s', async route => {
    await upload(route, png).expect(201);
  });

  it.each(imageRoutes)('rejects non-image bytes on /upload/%s', async route => {
    const response = await upload(route, Buffer.from('Văn bản mẫu')).expect(400);

    expect(response.body.message).toBe('Tệp phải là ảnh JPEG, PNG, WebP hoặc GIF.');
    expect(uploadService.uploadImage).not.toHaveBeenCalled();
    expect(uploadService.setWatermarkImage).not.toHaveBeenCalled();
  });

  it.each([
    ['image', 20, uploadService.uploadImage],
    ['file', 20, uploadService.uploadFile],
    ['watermark/image', 5, uploadService.setWatermarkImage],
    ['watermark/b2b/image', 5, uploadService.setWatermarkImage],
  ] as const)('applies the %s route limit of %i MiB', async (route, limitMiB, handler) => {
    const limit = limitMiB * 1024 * 1024;
    const buffer = Buffer.alloc(limit + 1);
    const filename = route === 'file' ? 'example.pdf' : 'example.png';
    (route === 'file' ? Buffer.from('%PDF-1.4') : png).copy(buffer);

    await upload(route, buffer.subarray(0, limit - 1), filename).expect(201);
    const response = await upload(route, buffer, filename).expect(413);

    expect(response.body.message).toBe('Tệp vượt quá giới hạn dung lượng.');
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
