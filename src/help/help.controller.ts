import {
  Body,
  Controller,
  Get,
  Inject,
  Optional,
  Post,
  Query,
  Req,
  UseGuards,
  forwardRef,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthOnly, Perm } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { RateLimit, RateLimitGuard } from '../common/security/rate-limit';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission } from '../auth/rbac-assert.helper';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { HelpService } from './help.service';

@Controller('help')
@CorePackage()
@UseGuards(JwtAuthGuard)
export class HelpController {
  constructor(
    private readonly helpService: HelpService,
    @Optional()
    @Inject(forwardRef(() => PermissionCacheService))
    private readonly permCacheService?: PermissionCacheService,
  ) {}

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
