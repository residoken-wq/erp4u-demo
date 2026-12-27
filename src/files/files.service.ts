import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import * as path from 'path';
import { getJwtSecret } from '../common/security/secrets';
import {
  FILE_STORAGE,
  FileGetResult,
  FileStorage,
  PRIVATE_FILE_STORAGE,
} from '../common/storage/file-storage.interface';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from '../common/tenancy/tenant-context';
import { JwtStrategy } from '../auth/jwt.strategy';
import { assertTokenTenant } from '../auth/token-tenant';

export const MAX_FILE_SIGN_TTL_SECONDS = 15 * 60; // 15 minutes
export const DEFAULT_FILE_SIGN_TTL_SECONDS = 15 * 60;

const INLINE_SAFE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.pdf',
]);

const RESERVED_PREFIX_SEGMENTS = new Set(['_originals', '_b2b']);

export interface SignedFileResult {
  key: string;
  url: string;
  exp: number;
  sig: string;
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(PRIVATE_FILE_STORAGE)
    private readonly privateFileStorage: FileStorage,
    @Inject(FILE_STORAGE)
    private readonly publicFileStorage: FileStorage,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly jwtService?: JwtService,
    @Optional() private readonly jwtStrategy?: JwtStrategy,
  ) {}

  private getSigningSecret(): string {
    const fileSecret = this.configService?.get<string>('FILE_SIGNING_SECRET')?.trim();
    if (fileSecret) return fileSecret;

    const jwtFromConfig = this.configService?.get<string>('JWT_SECRET')?.trim();
    if (jwtFromConfig) return jwtFromConfig;

    return getJwtSecret();
  }

  private computeSignature(key: string, tenantId: string, exp: number): string {
    const payload = `${tenantId}\n${key}\n${exp}`;
    return crypto
      .createHmac('sha256', this.getSigningSecret())
      .update(payload)
      .digest('hex');
  }

  /**
   * Validates a storage key against traversal, weird characters, and current TenantContext.
   * Always throws NotFoundException (404) on invalid or cross-tenant keys.
   */
  validateTenantScopedKey(rawKey: string): string {
    if (typeof rawKey !== 'string' || !rawKey) {
      throw new NotFoundException('File not found');
    }

    const lowerRaw = rawKey.toLowerCase();
    if (
      rawKey.includes('\0') ||
      rawKey.includes('\\') ||
      rawKey.includes('..') ||
      lowerRaw.includes('%2e') ||
      lowerRaw.includes('%5c') ||
      lowerRaw.includes('%00')
    ) {
      throw new NotFoundException('File not found');
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawKey);
    } catch {
      throw new NotFoundException('File not found');
    }

    if (
      !decoded ||
      decoded.includes('\0') ||
      decoded.includes('\\') ||
      decoded.includes('..') ||
      decoded.startsWith('/') ||
      decoded.endsWith('/') ||
      /[\x00-\x1f\x7f<>:"|?*\s]/.test(decoded)
    ) {
      throw new NotFoundException('File not found');
    }

    const segments = decoded.split('/');
    if (
      segments.some(
        (seg) =>
          !seg ||
          seg === '.' ||
          seg === '..' ||
          RESERVED_PREFIX_SEGMENTS.has(seg.toLowerCase()),
      )
    ) {
      throw new NotFoundException('File not found');
    }

    const { tenantId } = TenantContext.current();
    if (tenantId === DEFAULT_TENANT_CONTEXT.tenantId) {
      if (segments.length !== 1) {
        throw new NotFoundException('File not found');
      }
    } else {
      if (segments.length !== 2 || segments[0] !== tenantId) {
        throw new NotFoundException('File not found');
      }
    }

    return decoded;
  }

  signFile(rawInput: string, ttlSeconds?: number): SignedFileResult {
    if (typeof rawInput !== 'string' || !rawInput.trim()) {
      throw new NotFoundException('File not found');
    }

    let candidate = rawInput.trim();
    if (candidate.startsWith('/api/files/')) {
      candidate = candidate.slice('/api/files/'.length);
    }
    const key = this.validateTenantScopedKey(candidate);

    let ttl = DEFAULT_FILE_SIGN_TTL_SECONDS;
    if (ttlSeconds !== undefined && ttlSeconds !== null) {
      const parsed = Number(ttlSeconds);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new BadRequestException('TTL không hợp lệ');
      }
      ttl = Math.min(MAX_FILE_SIGN_TTL_SECONDS, Math.floor(parsed));
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const exp = nowSeconds + ttl;
    const { tenantId } = TenantContext.current();
    const sig = this.computeSignature(key, tenantId, exp);
    const encodedPath = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    return {
      key,
      exp,
      sig,
      url: `/api/files/${encodedPath}?exp=${exp}&sig=${sig}`,
    };
  }

  verifySignedQuery(key: string, expParam: unknown, sigParam: unknown): void {
    if (
      typeof expParam !== 'string' ||
      typeof sigParam !== 'string' ||
      !/^\d+$/.test(expParam) ||
      !/^[0-9a-f]{64}$/i.test(sigParam)
    ) {
      throw new ForbiddenException('Chữ ký truy cập tệp không hợp lệ');
    }

    const exp = Number(expParam);
    if (!Number.isSafeInteger(exp)) {
      throw new ForbiddenException('Chữ ký truy cập tệp không hợp lệ');
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (exp < nowSeconds || exp - nowSeconds > MAX_FILE_SIGN_TTL_SECONDS) {
      throw new ForbiddenException('Liên kết tệp đã hết hạn');
    }

    const { tenantId } = TenantContext.current();
    const expectedHex = this.computeSignature(key, tenantId, exp);
    const actualBuf = Buffer.from(sigParam.toLowerCase(), 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');

    if (
      actualBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(actualBuf, expectedBuf)
    ) {
      throw new ForbiddenException('Chữ ký truy cập tệp không hợp lệ');
    }
  }

  async verifyBearerRequest(req: any): Promise<void> {
    if (req?.user) {
      return;
    }

    const authHeader =
      req?.headers?.authorization || req?.headers?.Authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Yêu cầu xác thực tài khoản');
    }

    const token = authHeader.slice(7).trim();
    if (!token || !this.jwtService) {
      throw new UnauthorizedException('Yêu cầu xác thực tài khoản');
    }

    let payload: any;
    try {
      payload = this.jwtService.verify(token);
    } catch {
      throw new UnauthorizedException('Yêu cầu xác thực tài khoản');
    }

    if (this.jwtStrategy) {
      try {
        const user = await this.jwtStrategy.validate(payload);
        req.user = { ...user, group_id: user.groupId };
      } catch (error) {
        if (error instanceof UnauthorizedException) throw error;
        throw new ServiceUnavailableException('Không thể xác thực tài khoản');
      }
    } else {
      assertTokenTenant(payload);
    }
  }

  async resolveFile(key: string): Promise<FileGetResult> {
    let stored = await this.privateFileStorage.get(key);
    if (!stored) {
      // Transitional fallback: read from uploads/ within same tenant
      stored = await this.publicFileStorage.get(key);
    }
    if (!stored) {
      throw new NotFoundException('File not found');
    }
    return stored;
  }

  async serveFile(
    rawKey: string,
    query: { exp?: unknown; sig?: unknown },
    req: any,
    res: any,
  ): Promise<void> {
    const hasSignedQuery =
      query?.exp !== undefined || query?.sig !== undefined;

    if (!hasSignedQuery) {
      await this.verifyBearerRequest(req);
    }

    const key = this.validateTenantScopedKey(rawKey);

    if (hasSignedQuery) {
      this.verifySignedQuery(key, query.exp, query.sig);
    }

    const stored = await this.resolveFile(key);

    const filename = path.basename(key);
    const ext = path.extname(filename).toLowerCase();
    const dispositionType = INLINE_SAFE_EXTENSIONS.has(ext)
      ? 'inline'
      : 'attachment';
    const asciiFallback = filename.replace(/["\\\r\n]/g, '_');
    const encodedName = encodeURIComponent(filename);

    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Type', stored.contentType || 'application/octet-stream');
    if (stored.size !== undefined) {
      res.set('Content-Length', String(stored.size));
    }
    res.set(
      'Content-Disposition',
      `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
    );

    stored.stream.pipe(res);
  }
}
