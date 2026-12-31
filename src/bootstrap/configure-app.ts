import type { RequestHandler } from 'express';
import { hasPrivateUpload } from '../files/private-file-modules';
import * as fs from 'fs';
import { join, posix } from 'path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { validateSecurityConfig } from '../common/security/secrets';
import {
  FileStorage,
  PRIVATE_FILE_STORAGE,
} from '../common/storage/file-storage.interface';
import { resolveContainedFile } from '../common/storage/resolve-contained-file';
import {
  DEFAULT_TENANT_CONTEXT,
  TenantContext,
} from '../common/tenancy/tenant-context';
import { isCorsOriginAllowed } from '../common/utils/cors.util';
import { getPublicAppUrl } from '../common/utils/url.util';
import { isProtectedUploadPath } from '../common/security/upload-path.util';

// Local storage also exposes tenant-prefixed files through express.static.
export const protectUploadPaths: RequestHandler = (req, res, next) => {
  let pathname: string;
  try {
    pathname = decodeURIComponent(req.path);
  } catch {
    return res.sendStatus(404);
  }
  if (isProtectedUploadPath(pathname)) {
    return res.sendStatus(404);
  }
  next();
};

export function resolveBodyLimit(override?: string): string {
  if (override) return override;
  if (process.env.NODE_ENV !== 'production') return '50mb';

  const limit = process.env.HTTP_BODY_LIMIT?.trim() || '2mb';
  if (!/^[1-9]\d{0,8}(?:b|kb|mb|gb)?$/i.test(limit)) {
    throw new Error('HTTP_BODY_LIMIT must be a positive byte limit, such as 2mb.');
  }
  return limit;
}

export interface ConfigureCoreAppOptions {
  corsOrigins?: string[];
  uploadDir?: string;
  privateDir?: string;
  privateFileStorage?: FileStorage;
  bodyLimit?: string;
  globalPrefix?: string;
  trustProxy?: boolean | number | string;
  skipSecurityValidation?: boolean;
}

/**
 * Giá trị `trust proxy` của Express lấy từ env TRUST_PROXY: số hop (vd `2` khi có CDN trước Nginx),
 * `true`/`false`, hoặc danh sách địa chỉ/subnet tin cậy (vd `loopback, 10.0.0.0/8`). Mặc định 1 hop.
 */
export function resolveTrustProxy(raw?: string): boolean | number | string {
  const value = (raw ?? '').trim();
  if (!value) return 1;
  if (/^\d+$/.test(value)) return Number(value);
  const lower = value.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  return value;
}

export function isPrivateUploadsBlockLegacyEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.PRIVATE_UPLOADS_BLOCK_LEGACY;
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

export type ExistsInPrivateStorageFn = (key: string) => boolean | Promise<boolean>;

async function storageKeyExists(storage: FileStorage, key: string): Promise<boolean> {
  return TenantContext.run(DEFAULT_TENANT_CONTEXT, async () => {
    try {
      if (typeof storage.exists === 'function') {
        return await storage.exists(key);
      }
      const stored = await storage.get(key);
      if (stored) {
        stored.stream?.destroy?.();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  });
}

function createPrivateStorageExistsChecker(
  app: NestExpressApplication,
  opts?: ConfigureCoreAppOptions,
): ExistsInPrivateStorageFn {
  if (opts?.privateFileStorage) {
    const storage = opts.privateFileStorage;
    return (key: string) => storageKeyExists(storage, key);
  }
  if (opts?.privateDir) {
    const privateDir = opts.privateDir;
    return async (key: string) => Boolean(await resolveContainedFile(privateDir, key));
  }
  let resolvedStorage: FileStorage | undefined;
  try {
    resolvedStorage = app.get<FileStorage>(PRIVATE_FILE_STORAGE, { strict: false });
  } catch {
    resolvedStorage = undefined;
  }
  if (resolvedStorage) {
    const storage = resolvedStorage;
    return (key: string) => storageKeyExists(storage, key);
  }
  const fallbackPrivateDir = join(process.cwd(), 'private');
  return async (key: string) => Boolean(await resolveContainedFile(fallbackPrivateDir, key));
}

export function createLegacyUploadsBlockMiddleware(
  isBlocked: () => boolean = () => isPrivateUploadsBlockLegacyEnabled(),
  existsInPrivateStorage: ExistsInPrivateStorageFn = async (key: string) =>
    Boolean(await resolveContainedFile(join(process.cwd(), 'private'), key)),
) {
  return async (req: any, res: any, next: (err?: any) => void) => {
    try {
      if (!isBlocked()) {
        return next();
      }
      const rawPath = String(req?.path ?? req?.url ?? '').split('?')[0];
      let decodedPath = rawPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        return next();
      }
      const normalized = posix.normalize(decodedPath.replace(/\\/g, '/'));
      if (normalized.toLowerCase().startsWith('/uploads/')) {
        const segments = normalized.slice('/uploads/'.length).split('/').filter(Boolean);
        if (segments.length > 0) {
          const variant = segments.length - 2;
          if (variant >= 0 && /^(_originals|_b2b)$/i.test(segments[variant])) {
            segments.splice(variant, 1);
          }
          const key = segments.join('/');
          if (await hasPrivateUpload(key, existsInPrivateStorage)) {
            if (typeof res?.status === 'function') {
              return res.status(404).send('File not found');
            }
            res.statusCode = 404;
            return res.end('File not found');
          }
        }
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Common configuration for ERP4U core application.
 * Used by both standalone core (main.ts) and cloud wrapper (erp4u-cloud).
 */
export async function configureCoreApp(
  app: NestExpressApplication,
  opts?: ConfigureCoreAppOptions,
): Promise<void> {
  getPublicAppUrl();
  const bodyLimit = resolveBodyLimit(opts?.bodyLimit);
  if (!opts?.skipSecurityValidation) {
    validateSecurityConfig();
  }

  // Trust reverse proxy (Nginx / NPM) for X-Forwarded-* headers
  app.set('trust proxy', opts?.trustProxy ?? resolveTrustProxy(process.env.TRUST_PROXY));

  // Create uploads folder if not exists
  const uploadDir = opts?.uploadDir || join(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  // Block legacy static /uploads/<key> when PRIVATE_UPLOADS_BLOCK_LEGACY=true and same key exists in private storage
  app.use(
    createLegacyUploadsBlockMiddleware(
      undefined,
      createPrivateStorageExistsChecker(app, opts),
    ),
  );

  // Serve Static Assets (Uploads)
  app.use('/uploads', protectUploadPaths);
  app.useStaticAssets(uploadDir, {
    prefix: '/uploads',
  });

  // Multipart uploads use their own limits in the upload controller.
  const bodyParser = await import('body-parser');
  const prefix = opts?.globalPrefix || 'api';
  const webhookPath = `/${prefix.replace(/^\/+|\/+$/g, '')}/zns/webhook`;
  app.use(bodyParser.json({
    limit: bodyLimit,
    verify(req, _res, buffer) {
      if (req.url?.split('?', 1)[0] === webhookPath) {
        (req as typeof req & { rawBody: Buffer }).rawBody = buffer;
      }
    },
  }));
  app.use(bodyParser.urlencoded({ limit: bodyLimit, extended: true }));

  // Global API prefix
  app.setGlobalPrefix(prefix);

  // Dynamic CORS for demo & local development
  const allowedOrigins =
    opts?.corsOrigins ||
    (process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim())
      : [
          'http://localhost:3000',
          'http://localhost:3001',
          'http://localhost:5173',
          'http://localhost:8080',
        ]);

  app.enableCors({
    exposedHeaders: ['X-Truncated'],
    origin: (origin, callback) => {
      if (isCorsOriginAllowed(origin, allowedOrigins, process.env.NODE_ENV)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'), false);
      }
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });

  if (!opts?.skipSecurityValidation) {
    validateSecurityConfig();
  }
}
