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
  signFile(@Req() req: any, @Body() body: { key?: string; url?: string; ttlSeconds?: number; ttl?: number }) {
    const target = body?.key ?? body?.url ?? '';
    const ttl = body?.ttlSeconds ?? body?.ttl;
    return this.filesService.signFile(req.user, target, ttl);
  }

  /**
   * Public endpoint for short-lived HMAC signed URLs (/api/files/s/<key>?exp=&sig=).
   * Declared before @Get('*') so /api/files/s/* is routed here.
   */
  @Public()
  @Get('s/*')
  async getSignedFile(
    @Req() req: any,
    @Query('exp') exp: unknown,
    @Query('sig') sig: unknown,
    @Res() res: Response,
  ) {
    const rawKey = this.extractRawKey(req, /^\/?(?:api\/)?files\/s\//);
    return this.filesService.serveSignedFile(rawKey, { exp, sig }, res);
  }

  @AuthOnly()
  @Get('*')
  async getFile(@Req() req: any, @Res() res: Response) {
    const rawKey = this.extractRawKey(req, /^\/?(?:api\/)?files\//);
    return this.filesService.serveAuthenticatedFile(req.user, rawKey, res);
  }

  private extractRawKey(req: any, prefixPattern: RegExp): string {
    if (typeof req?.originalUrl === 'string') {
      const pathPart = req.originalUrl.split('?')[0];
      return pathPart.replace(prefixPattern, '');
    }
    return req?.params?.[0] ?? '';
  }
}
