import { Controller, Get, INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { QueryFailedError } from 'typeorm';
import { DEADLOCK_MESSAGE, DeadlockExceptionFilter } from '../deadlock.filter';

const failed = (code: string) =>
  new QueryFailedError('UPDATE x', [], Object.assign(new Error('chi tiết nội bộ'), { code }) as any);

@Controller('t')
class ThrowController {
  @Get('deadlock') deadlock() { throw failed('40P01'); }
  @Get('other') other() { throw failed('23502'); }
}

describe('DeadlockExceptionFilter', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ThrowController],
      providers: [{ provide: APP_FILTER, useClass: DeadlockExceptionFilter }],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.init();
  });
  afterAll(() => app.close());

  it('khoá chéo trả 409 và lời nhắc thử lại, không lộ câu truy vấn', async () => {
    const res = await request(app.getHttpServer()).get('/t/deadlock');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ statusCode: 409, code: 'CONCURRENT_UPDATE', message: DEADLOCK_MESSAGE });
  });

  it('lỗi truy vấn khác vẫn trả 500 mặc định', async () => {
    const res = await request(app.getHttpServer()).get('/t/other');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('nội bộ');
  });
});
