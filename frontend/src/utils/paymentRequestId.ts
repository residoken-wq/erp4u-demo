const SAFE_PREFIX_RE = /[^A-Za-z0-9_-]+/g;

export const CLIENT_REQUEST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Generates a client_request_id matching backend validation (1..64 chars, [A-Za-z0-9_-]).
 */
export function createPaymentRequestId(prefix = 'pay'): string {
  const cleanPrefix = (prefix || 'pay').replace(SAFE_PREFIX_RE, '-').replace(/^-+|-+$/g, '') || 'pay';
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const maxPrefixLen = Math.max(1, 64 - suffix.length - 1);
  return `${cleanPrefix.slice(0, maxPrefixLen)}-${suffix}`;
}

/**
 * Returns the active request ID for a submission attempt: preserves an existing ID across retries,
 * or generates a new one if none was initialized yet.
 */
export function resolveStableRequestId(currentId: string | undefined | null, prefix: string): string {
  const trimmed = typeof currentId === 'string' ? currentId.trim() : '';
  if (trimmed && CLIENT_REQUEST_ID_RE.test(trimmed)) {
    return trimmed;
  }
  return createPaymentRequestId(prefix);
}
