import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { createHash, randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { DataSource, Not, IsNull } from 'typeorm';
import { RateLimitService } from '../common/security/rate-limit';
import { DemoModeService } from '../common/services/demo-mode.service';
import { EmailService } from '../common/services/email.service';
import { TenantContext, DEFAULT_TENANT_CONTEXT } from '../common/tenancy/tenant-context';
import { TenantConfigService } from '../common/tenancy/tenant-config.service';
import { getPublicAppUrl } from '../common/utils/url.util';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { User } from '../users/entities/user.entity';
import { assertNewPassword } from '../users/users.service';

const WINDOW_MS = 15 * 60_000;
const TOKEN_TTL_MS = 30 * 60_000;
const FORGOT_RESPONSE = {
  message: 'Nếu email đủ điều kiện, hướng dẫn đặt lại mật khẩu sẽ được gửi đến hộp thư của bạn.',
};
const INVALID_LINK = 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly demoMode: DemoModeService,
    private readonly tenantConfig: TenantConfigService,
    private readonly rateLimit: RateLimitService,
  ) {}

  private async resetPage(): Promise<URL | null> {
    const configured = await this.tenantConfig.get('PUBLIC_APP_URL');
    const base = configured || (TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId
      ? getPublicAppUrl() : undefined);
    if (!base) return null;
    try {
      const url = new URL(base);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
      return new URL('/reset-password', url);
    } catch {
      return null;
    }
  }

  async availability() {
    return { available: await this.emailService.isSmtpConfigured() && Boolean(await this.resetPage()) };
  }

  async requestReset(rawEmail: unknown, req: unknown) {
    await this.limitIp('forgot', req, 20);
    const email = this.normalizeEmail(rawEmail);
    if (email.length <= 254 && isEmail(email)) {
      await this.rateLimit.consume(this.rateLimit.buildKey('password-forgot:email', email), WINDOW_MS, 5);
      // SMTP and account lookup run outside the response path to avoid exposing account existence.
      void this.issue(email).catch(() => this.logger.warn('Password reset request could not be processed'));
    }
    return FORGOT_RESPONSE;
  }

  private normalizeEmail(value: unknown): string {
    return this.rateLimit.normalizeIdentifier(typeof value === 'string' ? value : undefined);
  }

  private limitIp(action: 'forgot' | 'reset', req: unknown, max: number) {
    const key = this.rateLimit.buildKey(`password-${action}:ip`, this.rateLimit.getClientIp(req));
    return this.rateLimit.consume(key, WINDOW_MS, max);
  }

  private tokenHash(token: string): string {
    return createHash('sha256')
      .update(JSON.stringify([TenantContext.current().tenantId, token]))
      .digest('hex');
  }

  private async issue(email: string): Promise<void> {
    if (!await this.emailService.isSmtpConfigured()) return;
    const link = await this.resetPage();
    if (!link) return;

    // Email encryption uses a random IV. Compare decrypted addresses and reject ambiguous matches.
    const users = await this.dataSource.getRepository(User).find({
      select: { id: true, email: true },
      where: { is_active: true, email: Not(IsNull()) },
    });
    const matches = users.filter(user => this.normalizeEmail(user.email) === email);
    if (matches.length !== 1) return;

    const token = randomBytes(32).toString('hex');
    const recipient = await this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(User);
      const user = await repo.findOne({
        where: { id: matches[0].id, is_active: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user || this.normalizeEmail(user.email) !== email || this.isProtectedDemoUser(user)) return null;
      await repo.update(user.id, {
        password_reset_hash: this.tokenHash(token),
        password_reset_expires_at: new Date(Date.now() + TOKEN_TTL_MS),
      });
      return user.email.trim();
    });
    if (!recipient) return;

    link.hash = new URLSearchParams({ token }).toString();
    await this.emailService.sendConfidentialMail(
      recipient,
      'ERP4U - Đặt lại mật khẩu',
      `Mở liên kết để đặt lại mật khẩu trong vòng 30 phút:\n${link}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này.`,
    );
  }

  private isProtectedDemoUser(user: User): boolean {
    return this.demoMode.isDemoMode() && this.demoMode.isDemoUser(user.username);
  }

  async reset(rawToken: unknown, password: unknown, req: unknown) {
    await this.limitIp('reset', req, 20);
    if (typeof rawToken !== 'string' || !/^[0-9a-f]{64}$/.test(rawToken)) {
      throw new BadRequestException(INVALID_LINK);
    }
    assertNewPassword(password);

    const tokenHash = this.tokenHash(rawToken);
    const outcome = await this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(User);
      const user = await repo.createQueryBuilder('user')
        .addSelect('user.password_reset_expires_at')
        .where({ is_active: true, password_reset_hash: tokenHash })
        .setLock('pessimistic_write')
        .getOne();
      if (!user?.password_reset_expires_at ||
          user.password_reset_expires_at.getTime() <= Date.now() || this.isProtectedDemoUser(user)) {
        return 'invalid' as const;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      if (user.password_reset_expires_at.getTime() <= Date.now()) return 'expired_after_hash' as const;
      await repo.createQueryBuilder().update()
        .set({
          password: passwordHash,
          password_reset_hash: null,
          password_reset_expires_at: null,
          session_version: () => '"session_version" + 1',
        })
        .where({ id: user.id })
        .callListeners(false)
        .execute();
      await manager.insert(ActivityLog, {
        action: 'PASSWORD_RESET',
        module: 'USERS',
        user_id: user.id,
        entity_id: String(user.id),
        description: 'Người dùng tự đặt lại mật khẩu qua email.',
      });
      return 'updated' as const;
    }).catch(() => {
      this.logger.warn('Password reset transaction failed');
      throw new ServiceUnavailableException('Chưa thể đặt lại mật khẩu. Vui lòng thử lại sau.');
    });
    if (outcome === 'invalid') {
      // Equalize bcrypt work across invalid/expired and valid token branches.
      await bcrypt.hash(password, 10);
    }
    if (outcome !== 'updated') throw new BadRequestException(INVALID_LINK);
    return { message: 'Đã đặt lại mật khẩu. Vui lòng đăng nhập lại.' };
  }
}
