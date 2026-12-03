import { Injectable, UnauthorizedException, Logger } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { TenantContext } from '../common/tenancy/tenant-context';

const DISABLED_ACCOUNT_MESSAGE = 'Tài khoản đã bị vô hiệu hoá. Liên hệ quản trị.';
const BCRYPT_REGEX = /^\$2[aby]\$\d{2}\$/;

function timingSafeEqualStr(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB) && a.length === b.length;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  async validateUser(username: string, pass: string): Promise<any> {
    this.logger.debug('Validating user credentials');
    const user = await this.usersService.findOneByUsernameForAuth(username);

    if (user) {
      this.logger.debug(`Found user: ${user.id}, verifying password...`);
      if (
        !pass ||
        typeof pass !== 'string' ||
        !user.password ||
        typeof user.password !== 'string'
      ) {
        this.logger.debug('Password verification failed (missing or invalid format)');
        return null;
      }

      let isMatch = false;
      if (BCRYPT_REGEX.test(user.password)) {
        // Bcrypt hashed password: MUST strictly compare via bcrypt.compare only (never direct equality)
        isMatch = await bcrypt.compare(pass, user.password);
      } else {
        // Legacy plaintext password: one-time constant-time comparison, then rehash with bcrypt immediately
        isMatch = timingSafeEqualStr(pass, user.password);
        if (isMatch && user.is_active !== false) {
          try {
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(pass, salt);
            await this.usersService.updatePasswordHash(user.id, hashedPassword, user.password);
            this.logger.warn(
              `Legacy plaintext password detected for user ID ${user.id}; upgraded to bcrypt hash`,
            );
          } catch (err) {
            this.logger.error(
              `Failed to upgrade legacy password for user ID ${user.id}`,
              err instanceof Error ? err.stack : String(err),
            );
          }
        }
      }

      if (isMatch) {
        if (user.is_active === false) throw new UnauthorizedException(DISABLED_ACCOUNT_MESSAGE);
        this.logger.debug(`Password match for user ID: ${user.id}`);
        const { password, ...result } = user;
        return result;
      } else {
        this.logger.debug(`Password mismatch for user ID: ${user.id}`);
      }
    } else {
      this.logger.debug('User not found during authentication');
    }
    return null;
  }

  buildUserPayload(user: any) {
    return {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      group_id: user.group?.id,
      role_name: user.group?.name,
      permissions: user.group?.permissions || [],
    };
  }

  async login(user: any) {
    const tid = TenantContext.current().tenantId;
    const payload = {
      username: user.username,
      sub: user.id,
      group_id: user.group?.id,
      full_name: user.full_name,
      tid,
      sv: user.session_version ?? 0,
    };

    return {
      access_token: this.jwtService.sign(payload),
      user: this.buildUserPayload(user),
    };
  }

  async me(jwtUser: any) {
    const user = await this.usersService.findOneByIdForProfile(jwtUser.id);
    if (!user) {
      throw new UnauthorizedException('Người dùng không tồn tại');
    }
    if (user.is_active === false) throw new UnauthorizedException(DISABLED_ACCOUNT_MESSAGE);
    return this.buildUserPayload(user);
  }
}