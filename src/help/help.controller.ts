import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  forwardRef,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthOnly, Perm } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { RateLimit, RateLimitGuard } from '../common/security/rate-limit';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission } from '../auth/rbac-assert.helper';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { HelpService } from './help.service';
import {
  HELP_CONTENT_PROVIDER,
  HelpContentProvider,
} from './help-content-provider.interface';

function matchesIfNoneMatch(headerValue: string | undefined, version: string): boolean {
  if (!headerValue || !version) return false;
  const trimmed = headerValue.trim();
  if (trimmed === '*') return true;
  const normalizedTarget = version.replace(/^W\//i, '').replace(/^"(.*)"$/, '$1');
  return trimmed
    .split(',')
    .map((part) => part.trim().replace(/^W\//i, '').replace(/^"(.*)"$/, '$1'))
    .some((tag) => tag === normalizedTarget);
}

@Controller('help')
@CorePackage()
@UseGuards(JwtAuthGuard)
export class HelpController {
  constructor(
    private readonly helpService: HelpService,
    @Optional()
    @Inject(forwardRef(() => PermissionCacheService))
    private readonly permCacheService?: PermissionCacheService,
    @Optional()
    @Inject(HELP_CONTENT_PROVIDER)
    private readonly helpContentProvider?: HelpContentProvider | null,
  ) {}

  /**
   * GET /help/content
   * Mọi user đã đăng nhập tenant đều truy cập được (@AuthOnly).
   * - Không có HELP_CONTENT_PROVIDER (demo) -> { source: 'bundle' }
   * - Có provider (cloud) -> { source: 'remote', version, articles, videos } kèm ETag / 304 / Cache-Control.
   */
  @Get('content')
  @AuthOnly()
  async getContent(
    @Headers('if-none-match') ifNoneMatch?: string,
    @Res() res?: Response,
  ) {
    if (!this.helpContentProvider) {
      const body = { source: 'bundle' as const };
      if (res) {
        res.setHeader('Cache-Control', 'private, max-age=60');
        res.status(HttpStatus.OK).json(body);
        return;
      }
      return body;
    }

    const published = await this.helpContentProvider.getPublished();
    const version = String(published.version);

    if (res) {
      res.setHeader('ETag', `"${version}"`);
      res.setHeader('Cache-Control', 'private, max-age=60');
    }

    if (matchesIfNoneMatch(ifNoneMatch, version)) {
      if (res) {
        res.status(HttpStatus.NOT_MODIFIED).end();
        return;
      }
      return undefined;
    }

    const body = {
      source: 'remote' as const,
      version,
      articles: published.articles,
      videos: published.videos,
    };

    if (res) {
      res.status(HttpStatus.OK).json(body);
      return;
    }
    return body;
  }

  /**
   * POST /help/feedback
   * Mọi user đã đăng nhập được gửi (tier: AUTH).
   * Giới hạn tần suất: 30 lần/phút/user bằng RateLimitGuard.
   * Không lưu thông tin người gửi vào bảng database.
   */
  @Post('feedback')
  @AuthOnly()
  @UseGuards(RateLimitGuard)
  @RateLimit({
    prefix: 'help_feedback:user',
    maxGetter: () => 30,
    windowMsGetter: () => 60 * 1000,
    identifierExtractor: (req) => {
      const user = req.user;
      const userId = user?.id || user?.userId || user?.sub;
      return userId ? String(userId) : 'anonymous';
    },
  })
  async submitFeedback(@Body() body: CreateFeedbackDto) {
    return this.helpService.recordFeedback(body);
  }

  /**
   * GET /help/feedback/summary?from&to
   * Yêu cầu quyền SYSTEM:view (@Perm).
   * Trả về tổng phản hồi Thích/Không thích theo từng bài hướng dẫn.
   * Không trả dữ liệu định danh người dùng.
   */
  @Get('feedback/summary')
  @Perm('SYSTEM', 'view')
  async getSummary(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Req() req?: any,
  ) {
    if (this.permCacheService && req?.user) {
      await assertPermission(req.user, this.permCacheService, 'SYSTEM', 'view');
    }
    return this.helpService.getSummary(from, to);
  }
}
