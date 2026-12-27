import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { AuthOnly } from '../auth/permissions.decorator';
import { Public } from '../auth/public.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { FilesService } from './files.service';

@Controller('files')
@CorePackage()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @AuthOnly()
  @Post('sign')
  signFile(@Body() body: { key?: string; url?: string; ttlSeconds?: number; ttl?: number }) {
    const target = body?.key ?? body?.url ?? '';
    const ttl = body?.ttlSeconds ?? body?.ttl;
    return this.filesService.signFile(target, ttl);
  }

  /**
   * Marked @Public() to allow short-lived HMAC signed URLs (?exp=&sig=) when opened
   * directly in browser tabs without an Authorization header; FilesService.serveFile
   * enforces Bearer JWT authentication whenever signed query params are absent.
   */
  @Public()
  @Get('*')
  async getFile(
    @Req() req: any,
    @Query('exp') exp: string | undefined,
    @Query('sig') sig: string | undefined,
    @Res() res: Response,
  ) {
    let rawKey = '';
    if (typeof req?.originalUrl === 'string') {
      const pathPart = req.originalUrl.split('?')[0];
      rawKey = pathPart.replace(/^\/?(?:api\/)?files\//, '');
    } else {
      rawKey = req?.params?.[0] ?? '';
    }
    return this.filesService.serveFile(rawKey, { exp, sig }, req, res);
  }
}
