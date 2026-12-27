import type { NotificationItem } from './notificationStreamHelper.ts';

export const NOTIFICATION_STREAM_CHANNEL_PREFIX = 'erp4u-notification-stream';

export interface LockLike {
  name?: string;
  mode?: string;
}

export interface LockManagerLike {
  request<T = unknown>(
    name: string,
    callback: (lock: LockLike | null) => Promise<T> | T,
  ): Promise<T>;
}

export interface BroadcastChannelLike {
  name: string;
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

export type BroadcastChannelConstructorLike = new (name: string) => BroadcastChannelLike;

export interface NotificationStreamScopeInput {
  userId: string | number;
  tenant?: string | null;
  token?: string | null;
  origin?: string | null;
}

export interface NotificationAuthScope {
  userId: string | number | null;
  tenant: string | null;
  scopeName: string | null;
}

export type NotificationBroadcastMessage =
  | { type: 'notification'; item: NotificationItem }
  | { type: 'status'; connected: boolean };

export interface NotificationStreamLeaderContext {
  signal: AbortSignal;
  isShared: boolean;
  publishNotification: (item: NotificationItem) => void;
  publishConnectionState: (connected: boolean) => void;
}

export interface NotificationStreamLeaderOptions {
  scopeName: string;
  onBecomeLeader: (ctx: NotificationStreamLeaderContext) => void;
  onNotification: (item: NotificationItem) => void;
  onConnectionStateChange?: (connected: boolean) => void;
  locks?: LockManagerLike | null;
  BroadcastChannelCtor?: BroadcastChannelConstructorLike | null;
}

export interface NotificationStreamLeaderHandle {
  readonly scopeName: string;
  readonly mode: 'shared' | 'fallback';
  isLeader: () => boolean;
  stop: () => void;
}

function normalizeScopePart(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function decodeBase64UrlUtf8(segment: string): string | null {
  if (typeof atob !== 'function') return null;
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const binary = atob(padded);
    if (typeof TextDecoder === 'function') {
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder('utf-8').decode(bytes);
    }
    return binary;
  } catch {
    return null;
  }
}

/**
 * Đọc tenant ID (`tid`) từ phần payload của JWT mà không xác minh chữ ký.
 */
export function extractTenantFromToken(token?: string | null): string | null {
  if (typeof token !== 'string' || !token) return null;
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  const json = decodeBase64UrlUtf8(parts[1]);
  if (!json) return null;
  try {
    const payload = JSON.parse(json) as Record<string, unknown>;
    return (
      normalizeScopePart(payload?.tid) ??
      normalizeScopePart(payload?.tenantId) ??
      normalizeScopePart(payload?.tenant_id)
    );
  } catch {
    return null;
  }
}

/**
 * Tạo tên khoá Web Locks và tên BroadcastChannel duy nhất theo tenant + user.
 */
export function getNotificationStreamScopeName(input: NotificationStreamScopeInput): string {
  const tenant =
    normalizeScopePart(input.tenant) ??
    normalizeScopePart(extractTenantFromToken(input.token)) ??
    normalizeScopePart(input.origin) ??
    'default';
  const userId = normalizeScopePart(input.userId) ?? 'anonymous';
  return `${NOTIFICATION_STREAM_CHANNEL_PREFIX}:${tenant}:${userId}`;
}

/**
 * Đọc thông tin user + tenant hiện tại từ storage để xác định scope luồng thông báo.
 */
export function readNotificationAuthScope(
  storage?: Pick<Storage, 'getItem'> | null,
  origin?: string | null,
): NotificationAuthScope {
  if (!storage) {
    return { userId: null, tenant: null, scopeName: null };
  }

  let parsedUser: Record<string, unknown> | null = null;
  try {
    const rawUser = storage.getItem('user');
    if (rawUser) {
      parsedUser = JSON.parse(rawUser) as Record<string, unknown>;
    }
  } catch {
    parsedUser = null;
  }

  const rawId = parsedUser?.id;
  const userId =
    typeof rawId === 'number' && Number.isFinite(rawId)
      ? rawId
      : typeof rawId === 'string' && rawId.trim().length > 0
        ? rawId.trim()
        : null;

  if (userId === null) {
    return { userId: null, tenant: null, scopeName: null };
  }

  let token: string | null = null;
  try {
    token = storage.getItem('token');
  } catch {
    token = null;
  }

  const tenant =
    normalizeScopePart(parsedUser?.tid) ??
    normalizeScopePart(parsedUser?.tenantId) ??
    normalizeScopePart(parsedUser?.tenant_id) ??
    extractTenantFromToken(token) ??
    normalizeScopePart(origin) ??
    'default';

  return {
    userId,
    tenant,
    scopeName: getNotificationStreamScopeName({ userId, tenant, token, origin }),
  };
}

export function isNotificationBroadcastMessage(
  data: unknown,
): data is NotificationBroadcastMessage {
  if (!data || typeof data !== 'object') return false;
  const record = data as Record<string, unknown>;
  if (record.type === 'status') {
    return typeof record.connected === 'boolean';
  }
  if (record.type === 'notification') {
    const item = record.item as Record<string, unknown> | undefined;
    return Boolean(item && typeof item === 'object' && typeof item.id === 'number');
  }
  return false;
}

function getDefaultLocks(): LockManagerLike | null {
  const nav = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator;
  return nav?.locks && typeof nav.locks.request === 'function' ? nav.locks : null;
}

function getDefaultBroadcastChannel(): BroadcastChannelConstructorLike | null {
  const ctor = (globalThis as { BroadcastChannel?: BroadcastChannelConstructorLike }).BroadcastChannel;
  return typeof ctor === 'function' ? ctor : null;
}

/**
 * Điều phối kết nối SSE thông báo sao cho mỗi trình duyệt (cùng origin + tenant + user)
 * chỉ có 1 tab chủ giữ Web Lock mở SSE và phát sự kiện qua BroadcastChannel cho các tab khác.
 * Fallback mở SSE trực tiếp trên từng tab nếu thiếu Web Locks API hoặc BroadcastChannel.
 */
export function startNotificationStreamLeader(
  options: NotificationStreamLeaderOptions,
): NotificationStreamLeaderHandle {
  const locks = options.locks !== undefined ? options.locks : getDefaultLocks();
  const BroadcastChannelCtor =
    options.BroadcastChannelCtor !== undefined
      ? options.BroadcastChannelCtor
      : getDefaultBroadcastChannel();

  let stopped = false;
  let leader = false;
  let leaderController: AbortController | null = null;
  let channel: BroadcastChannelLike | null = null;
  let releaseLock: (() => void) | null = null;

  const startDirectFallback = () => {
    if (stopped) return;
    leader = true;
    leaderController = new AbortController();
    options.onBecomeLeader({
      signal: leaderController.signal,
      isShared: false,
      publishNotification: () => {},
      publishConnectionState: () => {},
    });
  };

  const closeChannel = () => {
    if (!channel) return;
    try {
      channel.onmessage = null;
      channel.close();
    } catch {
      // Bỏ qua lỗi khi đóng BroadcastChannel
    }
    channel = null;
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    const wasLeader = leader;
    leader = false;

    if (leaderController && !leaderController.signal.aborted) {
      leaderController.abort();
    }

    if (wasLeader && channel) {
      try {
        channel.postMessage({ type: 'status', connected: false } satisfies NotificationBroadcastMessage);
      } catch {
        // Bỏ qua lỗi nếu channel đã đóng
      }
    }

    closeChannel();

    if (releaseLock) {
      const resolve = releaseLock;
      releaseLock = null;
      resolve();
    }
  };

  const canShare = Boolean(locks && typeof locks.request === 'function' && BroadcastChannelCtor);

  if (!canShare) {
    startDirectFallback();
    return {
      scopeName: options.scopeName,
      mode: 'fallback',
      isLeader: () => leader,
      stop,
    };
  }

  try {
    channel = new BroadcastChannelCtor!(options.scopeName);
  } catch {
    channel = null;
    startDirectFallback();
    return {
      scopeName: options.scopeName,
      mode: 'fallback',
      isLeader: () => leader,
      stop,
    };
  }

  channel.onmessage = (event) => {
    if (stopped || leader) return;
    if (!isNotificationBroadcastMessage(event?.data)) return;
    if (event.data.type === 'notification') {
      options.onNotification(event.data.item);
    } else if (event.data.type === 'status') {
      options.onConnectionStateChange?.(event.data.connected);
    }
  };

  const publishNotification = (item: NotificationItem) => {
    if (stopped || !leader || !channel) return;
    try {
      channel.postMessage({ type: 'notification', item } satisfies NotificationBroadcastMessage);
    } catch {
      // Bỏ qua lỗi gửi channel
    }
  };

  const publishConnectionState = (connected: boolean) => {
    if (stopped || !leader || !channel) return;
    try {
      channel.postMessage({ type: 'status', connected } satisfies NotificationBroadcastMessage);
    } catch {
      // Bỏ qua lỗi gửi channel
    }
  };

  try {
    const lockPromise = locks!.request(options.scopeName, () => {
      if (stopped) {
        return Promise.resolve();
      }
      leader = true;
      leaderController = new AbortController();
      const heldPromise = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      options.onBecomeLeader({
        signal: leaderController.signal,
        isShared: true,
        publishNotification,
        publishConnectionState,
      });
      return heldPromise;
    });

    Promise.resolve(lockPromise).catch(() => {
      if (stopped || leader) return;
      closeChannel();
      startDirectFallback();
    });
  } catch {
    closeChannel();
    startDirectFallback();
    return {
      scopeName: options.scopeName,
      mode: 'fallback',
      isLeader: () => leader,
      stop,
    };
  }

  return {
    scopeName: options.scopeName,
    mode: 'shared',
    isLeader: () => leader,
    stop,
  };
}
