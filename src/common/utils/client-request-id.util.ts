import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import type { EntityManager } from 'typeorm';

/** Khoá idempotency do client gửi: header `x-client-request-id` ưu tiên, sau đó body `client_request_id`/`clientRequestId`. */
export function extractClientRequestId(body: any, req?: any): string | undefined {
  const rawHeader = req?.headers?.['x-client-request-id'];
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const trimmedHeader = typeof headerVal === 'string' ? headerVal.trim() : '';
  if (trimmedHeader) return trimmedHeader;
  const bodyVal = body?.client_request_id ?? body?.clientRequestId;
  return bodyVal != null ? String(bodyVal) : undefined;
}

/** Chuẩn hoá và kiểm tra khoá: rỗng -> null; tối đa 64 ký tự [A-Za-z0-9_-]. */
export function normalizeClientRequestId(raw?: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed.length > 64 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    throw new BadRequestException('client_request_id không hợp lệ (tối đa 64 ký tự, chỉ gồm [A-Za-z0-9_-])');
  }
  return trimmed;
}

export function clientRequestFingerprint(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** Dấu vân tay cho nội dung JSON gửi lại với thứ tự khoá đối tượng khác nhau. */
export function canonicalClientRequestFingerprint(payload: unknown): string {
  const json = JSON.stringify(payload, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return createHash('sha256').update(json).digest('hex');
}

/** Chuẩn hoá id cho fingerprint: "5" và 5 cho cùng kết quả; rỗng -> null. */
export function fingerprintId(value: unknown): number | string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : text;
}

/** Chuẩn hoá chuỗi cho fingerprint: trim, gộp khoảng trắng; rỗng -> null. */
export function fingerprintText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(/\s+/g, ' ');
  return text || null;
}

/** Advisory lock theo transaction cho một khoá idempotency (chỉ Postgres). */
export async function acquireClientRequestLock(
  manager: EntityManager | undefined,
  namespace: number,
  clientRequestId: string,
  dbType?: string,
): Promise<void> {
  if (manager && typeof manager.query === 'function' && dbType === 'postgres') {
    await manager.query(
      "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
      [namespace, clientRequestId],
    );
  }
}
