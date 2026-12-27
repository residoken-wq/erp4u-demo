import { message } from 'antd';
import { API_URL } from '../config';
import api from './api';

const PRIVATE_PREFIX = '/api/files/';
const SIGNED_PREFIX = '/api/files/s/';
const SAFE_CACHE_TTL_MS = 10 * 60 * 1000;
const EXPIRY_BUFFER_MS = 60 * 1000;

interface CacheEntry {
  href: string;
  expiresAt: number;
}

export interface SignFileResponse {
  key?: string;
  url: string;
  exp?: number;
  sig?: string;
}

export interface PrivateFileDeps {
  apiPost?: (url: string, data: { url: string }) => Promise<{ data: SignFileResponse }>;
  apiUrl?: string;
  openWindow?: (url?: string, target?: string, features?: string) => Window | null;
  notifyError?: (msg: string) => void;
  now?: () => number;
  sessionScope?: string;
}

const signedUrlCache = new Map<string, CacheEntry>();
const inflightSigns = new Map<string, Promise<string>>();

export function getApiBase(apiUrl: string = API_URL): string {
  return String(apiUrl || '').replace(/\/api\/?$/, '');
}

export function isPrivateFileUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return (
    trimmed.length > PRIVATE_PREFIX.length &&
    trimmed.startsWith(PRIVATE_PREFIX) &&
    !trimmed.startsWith(SIGNED_PREFIX)
  );
}

export function isSignedFileUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  return url.trim().startsWith(SIGNED_PREFIX);
}

export function toPublicFileHref(url: unknown, apiUrl: string = API_URL): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^(?:javascript|vbscript):/i.test(trimmed)) return '';

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/#/g, '%23');
  }
  if (/^(?:data|blob):/i.test(trimmed)) {
    return trimmed;
  }

  const apiBase = getApiBase(apiUrl);
  if (trimmed.startsWith('/')) {
    return `${apiBase}${trimmed}`;
  }
  // Legacy bare filename fallback (previously resolved to /uploads/<filename>)
  return `${apiBase}/uploads/${encodeURIComponent(trimmed)}`;
}

function getDefaultSessionScope(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem('token') || '';
    }
  } catch {
    // Ignore storage access errors
  }
  return '';
}

function buildCacheKey(url: string, apiBase: string, sessionScope: string): string {
  return `${sessionScope}::${apiBase}::${url}`;
}

export function clearPrivateFileCache(): void {
  signedUrlCache.clear();
  inflightSigns.clear();
}

export function getCachedFileHref(url: unknown, deps?: Pick<PrivateFileDeps, 'apiUrl' | 'now' | 'sessionScope'>): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  const apiUrl = deps?.apiUrl ?? API_URL;
  if (!isPrivateFileUrl(trimmed)) {
    return toPublicFileHref(trimmed, apiUrl);
  }
  const now = deps?.now ?? Date.now;
  const scope = deps?.sessionScope ?? getDefaultSessionScope();
  const key = buildCacheKey(trimmed, getApiBase(apiUrl), scope);
  const cached = signedUrlCache.get(key);
  if (cached && cached.expiresAt > now()) {
    return cached.href;
  }
  if (cached) {
    signedUrlCache.delete(key);
  }
  return '';
}

export async function resolveFileHref(url: unknown, deps?: PrivateFileDeps): Promise<string> {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  const apiUrl = deps?.apiUrl ?? API_URL;
  if (!isPrivateFileUrl(trimmed)) {
    return toPublicFileHref(trimmed, apiUrl);
  }

  const now = deps?.now ?? Date.now;
  const apiBase = getApiBase(apiUrl);
  const scope = deps?.sessionScope ?? getDefaultSessionScope();
  const cacheKey = buildCacheKey(trimmed, apiBase, scope);

  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > now()) {
    return cached.href;
  }
  if (cached) {
    signedUrlCache.delete(cacheKey);
  }

  const inflight = inflightSigns.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const promise = (async () => {
    const res = deps?.apiPost
      ? await deps.apiPost('/files/sign', { url: trimmed })
      : await api.post<SignFileResponse>('/files/sign', { url: trimmed });
    const signedPath = res?.data?.url;
    if (typeof signedPath !== 'string' || !signedPath.trim()) {
      throw new Error('Invalid signed file response');
    }
    const cleanSigned = signedPath.trim();
    const href = /^https?:\/\//i.test(cleanSigned)
      ? cleanSigned
      : `${apiBase}${cleanSigned.startsWith('/') ? '' : '/'}${cleanSigned}`;

    const currentMs = now();
    const rawExp = res?.data?.exp;
    const serverExpiryMs =
      typeof rawExp === 'number' && Number.isFinite(rawExp)
        ? rawExp * 1000 - EXPIRY_BUFFER_MS
        : currentMs + SAFE_CACHE_TTL_MS;
    const expiresAt = Math.min(serverExpiryMs, currentMs + SAFE_CACHE_TTL_MS);

    if (expiresAt > currentMs) {
      signedUrlCache.set(cacheKey, { href, expiresAt });
    }
    return href;
  })();

  inflightSigns.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inflightSigns.delete(cacheKey);
  }
}

export async function openFileUrl(url: unknown, deps?: PrivateFileDeps): Promise<string> {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  const apiUrl = deps?.apiUrl ?? API_URL;
  const openWin =
    deps?.openWindow ??
    ((u?: string, target?: string, features?: string) => window.open(u, target, features));
  const notifyError = deps?.notifyError ?? ((msg: string) => { message.error(msg); });

  if (!isPrivateFileUrl(trimmed)) {
    const href = toPublicFileHref(trimmed, apiUrl);
    if (!href) return '';
    openWin(href, '_blank', 'noopener,noreferrer');
    return href;
  }

  // Open blank tab synchronously before awaiting so popup blockers do not block it
  const popup = openWin('', '_blank');
  try {
    const href = await resolveFileHref(trimmed, deps);
    if (!href) {
      if (popup && !popup.closed) popup.close();
      notifyError('Không thể mở tệp đính kèm.');
      return '';
    }
    if (popup) {
      try {
        popup.opener = null;
      } catch {
        // Ignore if opener is read-only
      }
      popup.location.href = href;
    } else {
      openWin(href, '_blank', 'noopener,noreferrer');
    }
    return href;
  } catch {
    if (popup && !popup.closed) popup.close();
    notifyError('Không thể tạo liên kết mở tệp. Vui lòng thử lại.');
    return '';
  }
}

export async function downloadFileUrl(
  url: unknown,
  fileName?: string,
  deps?: PrivateFileDeps,
): Promise<void> {
  if (typeof url !== 'string' || !url.trim()) return;
  const notifyError = deps?.notifyError ?? ((msg: string) => { message.error(msg); });

  let href = '';
  try {
    href = await resolveFileHref(url, deps);
  } catch {
    notifyError('Không thể tạo liên kết tải tệp. Vui lòng thử lại.');
    return;
  }
  if (!href) {
    notifyError('Không thể tải tệp đính kèm.');
    return;
  }

  try {
    const response = await fetch(href);
    if (!response.ok) throw new Error('Download failed');
    const blob = await response.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName || url.split('/').pop() || 'file';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(blobUrl);
  } catch {
    window.open(href, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Normalizes any signed `/api/files/s/<key>?exp=...&sig=...` URLs back to canonical `/api/files/<key>`
 * before persisting HTML content (such as rich-text comments).
 */
export function normalizeSignedUrlsForStorage(html: string, apiUrl: string = API_URL): string {
  if (!html) return html;
  const apiBase = getApiBase(apiUrl);
  const escapedBase = apiBase ? apiBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const prefix = escapedBase ? `(?:${escapedBase})?` : '';
  const signedPattern = new RegExp(`${prefix}/api/files/s/([^"'\\s?#<>]+)\\?[^"'\\s<>]*`, 'g');
  return html.replace(signedPattern, '/api/files/$1');
}
