import { Logger } from '@nestjs/common';

export const DEFAULT_SESSION_TTL = '1d';
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_SESSION_TTL_SECONDS = 24 * 60 * 60;

const TTL_PATTERN = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/i;
/** Số nguyên dương không đơn vị = giây (giống jsonwebtoken expiresIn dạng số). */
const PLAIN_SECONDS_PATTERN = /^\d+$/;
export const MAX_SESSION_TTL = '30d';
export const MAX_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const UNIT_MULTIPLIER_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

const defaultLogger = new Logger('SessionTtl');

export interface ParsedSessionTtl {
  ttlMs: number;
  ttlSeconds: number;
  normalized: string;
  usedDefault: boolean;
}

/**
 * Parse a session duration env string (e.g. '1d', '12h', '30m', or plain seconds '3600') into ms/seconds.
 * Falls back to 1d and emits a warning when the configured value is invalid;
 * values above 30d are capped at 30d with a warning.
 */
export function parseSessionTtl(
  raw: string | undefined,
  envName: string,
  warn: (msg: string) => void = (msg) => defaultLogger.warn(msg),
): ParsedSessionTtl {
  if (raw === undefined || raw === null || raw.trim() === '') {
    return {
      ttlMs: DEFAULT_SESSION_TTL_MS,
      ttlSeconds: DEFAULT_SESSION_TTL_SECONDS,
      normalized: DEFAULT_SESSION_TTL,
      usedDefault: true,
    };
  }

  const trimmed = raw.trim();
  const match = TTL_PATTERN.exec(PLAIN_SECONDS_PATTERN.test(trimmed) ? `${trimmed}s` : trimmed);
  if (!match) {
    warn(
      `[Security] Invalid ${envName}="${trimmed}" (expected format like 1d, 12h, 30m or seconds like 3600). Falling back to default ${DEFAULT_SESSION_TTL}.`,
    );
    return {
      ttlMs: DEFAULT_SESSION_TTL_MS,
      ttlSeconds: DEFAULT_SESSION_TTL_SECONDS,
      normalized: DEFAULT_SESSION_TTL,
      usedDefault: true,
    };
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const ttlMs = Math.floor(amount * UNIT_MULTIPLIER_MS[unit]);

  if (!Number.isFinite(ttlMs) || ttlMs < 1000) {
    warn(
      `[Security] Invalid ${envName}="${trimmed}" (duration must be >= 1s). Falling back to default ${DEFAULT_SESSION_TTL}.`,
    );
    return {
      ttlMs: DEFAULT_SESSION_TTL_MS,
      ttlSeconds: DEFAULT_SESSION_TTL_SECONDS,
      normalized: DEFAULT_SESSION_TTL,
      usedDefault: true,
    };
  }

  if (ttlMs > MAX_SESSION_TTL_MS) {
    warn(
      `[Security] ${envName}="${trimmed}" exceeds the maximum session duration ${MAX_SESSION_TTL}. Using ${MAX_SESSION_TTL}.`,
    );
    return {
      ttlMs: MAX_SESSION_TTL_MS,
      ttlSeconds: Math.floor(MAX_SESSION_TTL_MS / 1000),
      normalized: MAX_SESSION_TTL,
      usedDefault: false,
    };
  }

  return {
    ttlMs,
    ttlSeconds: Math.max(1, Math.floor(ttlMs / 1000)),
    normalized: `${amount}${unit}`,
    usedDefault: false,
  };
}

export function getAuthSessionTtlSeconds(
  warn?: (msg: string) => void,
): number {
  return parseSessionTtl(process.env.AUTH_SESSION_TTL, 'AUTH_SESSION_TTL', warn).ttlSeconds;
}

export function getPortalSessionTtlMs(
  warn?: (msg: string) => void,
): number {
  return parseSessionTtl(process.env.PORTAL_SESSION_TTL, 'PORTAL_SESSION_TTL', warn).ttlMs;
}
