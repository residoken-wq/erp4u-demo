import { unsignedFileUrl } from '../common/storage/unsigned-file-url';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission } from '../auth/rbac-assert.helper';
import { PRIVATE_FOLDER_PERMISSIONS } from './private-file-modules';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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

const SIGNING_KEY_CONTEXT = 'erp4u-file-sign-v1';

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
    @Optional() private readonly permissions?: PermissionCacheService,
  ) {}

  private getSigningKey(): string | Buffer {
    const fileSecret = this.configService
      ? this.configService.get<string>('FILE_SIGNING_SECRET')?.trim()
      : process.env.FILE_SIGNING_SECRET?.trim();
    if (fileSecret) return fileSecret;

    const jwtFromConfig = this.configService?.get<string>('JWT_SECRET')?.trim();
    const jwtSecret = jwtFromConfig || getJwtSecret();
    return crypto
      .createHmac('sha256', jwtSecret)
      .update(SIGNING_KEY_CONTEXT)
      .digest();
  }

  private computeSignature(key: string, tenantId: string, exp: number): string {
    const payload = `${tenantId}\n${key}\n${exp}`;
    return crypto
      .createHmac('sha256', this.getSigningKey())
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
      lowerRaw.includes('%2f') ||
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
      decoded.includes('%') ||
      decoded.startsWith('/') ||
      decoded.endsWith('/') ||
      /[\x00-\x1f\x7f<>:"|?*#]/.test(decoded)
    ) {
      throw new NotFoundException('File not found');
    }

    const segments = decoded.split('/');
    if (
      segments.some(
        (seg) =>
          !seg || seg.trim() !== seg ||
          seg === '.' ||
          seg === '..' ||
          RESERVED_PREFIX_SEGMENTS.has(seg.toLowerCase()),
      )
    ) {
      throw new NotFoundException('File not found');
    }

    const { tenantId } = TenantContext.current();
    const offset = tenantId === DEFAULT_TENANT_CONTEXT.tenantId ? 0 : 1;
    if (offset && segments[0] !== tenantId) {
      throw new NotFoundException('File not found');
    }
    const depth = segments.length - offset;
    if (depth !== 1 && !(depth === 2 && PRIVATE_FOLDER_PERMISSIONS.has(segments[offset]))) {
      throw new NotFoundException('File not found');
    }

    return decoded;
  }

  private moduleForValidatedKey(key: string): string {
    const offset = TenantContext.current().tenantId === DEFAULT_TENANT_CONTEXT.tenantId ? 0 : 1;
    const parts = key.split('/');
    return parts.length === offset + 1 ? 'SYSTEM' : PRIVATE_FOLDER_PERMISSIONS.get(parts[offset])!;
  }

  private signingTarget(rawInput: string): string {
    if (typeof rawInput !== 'string' || !rawInput.trim()) {
      throw new NotFoundException('File not found');
    }

    let candidate = rawInput.trim();
    if (candidate.startsWith('/api/files/')) {
      candidate = candidate.slice('/api/files/'.length);
    } else if (candidate.includes('%')) {
      throw new NotFoundException('File not found');
    }
    return this.validateTenantScopedKey(candidate);
  }

  async signFile(user: unknown, rawInput: string, ttlSeconds?: number): Promise<SignedFileResult> {
    const key = this.signingTarget(rawInput);
    await assertPermission(user, this.permissions, this.moduleForValidatedKey(key), 'view');
    return this.signValidatedKey(key, ttlSeconds);
  }

  signPortalSample(rawInput: string): SignedFileResult {
    const key = this.signingTarget(rawInput);
    if (this.moduleForValidatedKey(key) !== 'SALES') {
      throw new ForbiddenException();
    }
    return this.signValidatedKey(key);
  }

  private signValidatedKey(key: string, ttlSeconds?: number): SignedFileResult {

    let ttl = DEFAULT_FILE_SIGN_TTL_SECONDS;
    if (ttlSeconds !== undefined && ttlSeconds !== null) {
      const parsed = Number(ttlSeconds);
      if (!Number.isFinite(parsed) || parsed < 1) {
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
      url: `/api/files/s/${encodedPath}?exp=${exp}&sig=${sig}`,
    };
  }

  /**
   * Replaces `/api/files/<key>` references (including replayed links)
   * inside an HTML/text string with short-lived signed URLs for the active TenantContext.
   * Invalid or cross-tenant keys are left unchanged.
   */
  // Chỉ dùng cho phản hồi portal: chỉ ký file module SALES (m.sales).
  signPrivateUrlsInHtml(html: string): string {
    if (typeof html !== 'string' || !html || !html.includes('/api/files/')) {
      return html;
    }
    return html.replace(
      /\/api\/files\/[^\s"'<>()\\`]+/g,
      (full) => {
        const url = unsignedFileUrl(full);
        if (!/\.(?:jpe?g|png|webp|gif|pdf)$/i.test(url)) return full;
        try {
          return this.signPortalSample(url).url;
        } catch {
          return full;
        }
      },
    );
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
    if (exp <= nowSeconds || exp - nowSeconds > MAX_FILE_SIGN_TTL_SECONDS) {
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

  async serveAuthenticatedFile(user: unknown, rawKey: string, res: any): Promise<void> {
    const key = this.validateTenantScopedKey(rawKey);
    await assertPermission(user, this.permissions, this.moduleForValidatedKey(key), 'view');
    await this.streamFile(key, res);
  }

  async serveSignedFile(
    rawKey: string,
    query: { exp?: unknown; sig?: unknown },
    res: any,
  ): Promise<void> {
    if (
      typeof query?.exp !== 'string' ||
      typeof query?.sig !== 'string' ||
      !query.exp ||
      !query.sig
    ) {
      throw new ForbiddenException('Chữ ký truy cập tệp không hợp lệ');
    }

    const key = this.validateTenantScopedKey(rawKey);
    this.verifySignedQuery(key, query.exp, query.sig);
    await this.streamFile(key, res);
  }

  private async streamFile(key: string, res: any): Promise<void> {
    const stored = await this.resolveFile(key);

    const filename = path.basename(key);
    const ext = path.extname(filename).toLowerCase();
    const dispositionType = INLINE_SAFE_EXTENSIONS.has(ext)
      ? 'inline'
      : 'attachment';
    const asciiFallback = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
    const encodedName = encodeURIComponent(filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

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
