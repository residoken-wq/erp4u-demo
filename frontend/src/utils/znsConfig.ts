export const ZNS_SAVED_SECRET_PLACEHOLDER = 'Đã lưu. Để trống nếu không đổi';

export const ZNS_DEFAULT_PLACEHOLDERS = {
  secret_key: 'Khóa bí mật ứng dụng Zalo',
  oa_secret_key: 'Khóa bí mật của Official Account',
  access_token: 'Access token dài được cấp từ Zalo Developers...',
  refresh_token: 'Refresh token dài dùng để cấp lại token...',
} as const;

export const ZNS_SECRET_FIELDS = ['secret_key', 'oa_secret_key', 'access_token', 'refresh_token'] as const;

export type ZnsSecretField = (typeof ZNS_SECRET_FIELDS)[number];

export interface ZnsConfigResponse {
  webhook_enabled?: boolean;
  has_oa_secret_key?: boolean;
  has_secret_key?: boolean;
  has_access_token?: boolean;
  has_refresh_token?: boolean;
  secret_key?: string | null;
  access_token?: string | null;
  refresh_token?: string | null;
  [key: string]: unknown;
}

export interface ZnsSecretState {
  hasSecretKey: boolean;
  hasAccessToken: boolean;
  hasRefreshToken: boolean;
}

function hasNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export function resolveZnsSecretState(config?: ZnsConfigResponse | null): ZnsSecretState {
  return {
    hasSecretKey: config?.has_secret_key === true || hasNonEmptyString(config?.secret_key),
    hasAccessToken: config?.has_access_token === true || hasNonEmptyString(config?.access_token),
    hasRefreshToken: config?.has_refresh_token === true || hasNonEmptyString(config?.refresh_token),
  };
}

export function isZnsSecretKeyRequired(config?: ZnsConfigResponse | null): boolean {
  return !resolveZnsSecretState(config).hasSecretKey;
}

export function getZnsSecretPlaceholder(
  field: ZnsSecretField,
  config?: ZnsConfigResponse | null,
): string {
  const state = resolveZnsSecretState(config);
  const hasMap: Record<ZnsSecretField, boolean> = {
    secret_key: state.hasSecretKey,
    oa_secret_key: config?.has_oa_secret_key === true,
    access_token: state.hasAccessToken,
    refresh_token: state.hasRefreshToken,
  };
  return hasMap[field] ? ZNS_SAVED_SECRET_PLACEHOLDER : ZNS_DEFAULT_PLACEHOLDERS[field];
}

export function getZnsWebhookUrl(origin: string, config?: ZnsConfigResponse | null): string | null {
  return config?.webhook_enabled === true ? `${origin}/api/zns/webhook` : null;
}

export function buildZnsConfigPayload<T extends Record<string, unknown>>(
  values: T,
  config?: ZnsConfigResponse | null,
): Partial<T> {
  const payload: Record<string, unknown> = { ...values };
  if (config?.webhook_enabled !== true) delete payload.oa_secret_key;
  for (const field of ZNS_SECRET_FIELDS) {
    const raw = payload[field];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      payload[field] = raw.trim();
    } else {
      delete payload[field];
    }
  }
  return payload as Partial<T>;
}
