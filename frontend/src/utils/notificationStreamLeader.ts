import type { NotificationItem } from './notificationStreamHelper.ts';

export const NOTIFICATION_STREAM_CHANNEL_PREFIX = 'erp4u-notification-stream';

export interface LockLike {
  name?: string;
  mode?: string;
}

export interface LockRequestOptionsLike {
  mode?: string;
  signal?: AbortSignal;
}

export interface LockManagerLike {
  request<T = unknown>(
    name: string,
    options: LockRequestOptionsLike,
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
  token: string | null;
}

export interface NotificationReadPayload {
  ids?: number[];
  all?: boolean;
}

export const MAX_BROADCAST_SYNC_ITEMS = 200;
export const MAX_BROADCAST_READ_IDS = 500;

export type NotificationBroadcastMessage =
  | { type: 'notification'; item: NotificationItem }
  | { type: 'status'; connected: boolean }
  | { type: 'status-request' }
  | { type: 'sync-request' }
  | { type: 'sync'; items: NotificationItem[] }
  | ({ type: 'read' } & NotificationReadPayload);

export interface NotificationStreamLeaderContext {
  signal: AbortSignal;
  isShared: boolean;
  publishNotification: (item: NotificationItem) => void;
  publishConnectionState: (connected: boolean) => void;
  /** Tab chủ phát danh sách đã đồng bộ (GET bù/poll); tab phụ cập nhật im lặng. */
  publishSync: (items: NotificationItem[]) => void;
}

export interface NotificationStreamLeaderOptions {
  scopeName: string;
  /** Kiểm tra scope hiện tại trước khi nhận khoá / mở stream / phát hoặc nhận bản tin. */
  isScopeValid?: () => boolean;
  /** Gọi khi phát hiện scope ở storage đã lệch khỏi phiên đang chạy. */
  onScopeInvalid?: () => void;
  onBecomeLeader: (ctx: NotificationStreamLeaderContext) => void;
  onNotification: (item: NotificationItem) => void;
  onConnectionStateChange?: (connected: boolean) => void;
  /** Nhận danh sách đồng bộ từ tab chủ (tab phụ). */
  onSyncRequest?: () => void;
  onSync?: (items: NotificationItem[]) => void;
  /** Nhận sự kiện đã đọc từ tab khác cùng scope (mọi vai trò). */
  onRead?: (payload: NotificationReadPayload) => void;
  locks?: LockManagerLike | null;
  BroadcastChannelCtor?: BroadcastChannelConstructorLike | null;
}

export interface NotificationStreamLeaderHandle {
  readonly scopeName: string;
  readonly mode: 'shared' | 'fallback';
  isLeader: () => boolean;
  requestSync: () => void;
  /** Phát sự kiện đã đọc (theo ID hoặc all) cho mọi tab cùng scope; mọi vai trò đều gọi được. */
  publishRead: (payload: NotificationReadPayload) => void;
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
function readClaims(token?: string | null): Record<string, unknown> | null {
  if (typeof token !== 'string' || !token) return null;
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  const json = decodeBase64UrlUtf8(parts[1]);
  if (!json) return null;
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function claimTenant(payload?: Record<string, unknown> | null): string | null {
  return normalizeScopePart(payload?.tid) ??
    normalizeScopePart(payload?.tenantId) ??
    normalizeScopePart(payload?.tenant_id);
}

export function extractTenantFromToken(token?: string | null): string | null {
  return claimTenant(readClaims(token));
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
    return { userId: null, tenant: null, scopeName: null, token: null };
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
    return { userId: null, tenant: null, scopeName: null, token: null };
  }

  let token: string | null = null;
  try {
    token = storage.getItem('token');
  } catch {
    token = null;
  }

  // Hai bản ghi storage có thể thuộc hai phiên khác nhau khi đăng nhập.
  // Lấy cả sub và tenant từ chính JWT dùng để mở SSE.
  const claims = readClaims(token);
  const tenant = claimTenant(claims);
  const userTenant = claimTenant(parsedUser);
  if (!tenant || normalizeScopePart(claims?.sub) !== String(userId) ||
      (userTenant !== null && userTenant !== tenant)) {
    return { userId: null, tenant: null, scopeName: null, token: null };
  }

  return {
    userId,
    tenant,
    scopeName: getNotificationStreamScopeName({ userId, tenant, token, origin }),
    token,
  };
}

function isNotificationItemLike(value: unknown): boolean {
  return Boolean(
    value && typeof value === 'object' && typeof (value as Record<string, unknown>).id === 'number',
  );
}

export function isNotificationBroadcastMessage(
  data: unknown,
): data is NotificationBroadcastMessage {
  if (!data || typeof data !== 'object') return false;
  const record = data as Record<string, unknown>;
  if (record.type === 'status') {
    return typeof record.connected === 'boolean';
  }
  if (record.type === 'status-request' || record.type === 'sync-request') {
    return true;
  }
  if (record.type === 'notification') {
    return isNotificationItemLike(record.item);
  }
  if (record.type === 'sync') {
    return (
      Array.isArray(record.items) &&
      record.items.length <= MAX_BROADCAST_SYNC_ITEMS &&
      record.items.every(isNotificationItemLike)
    );
  }
  if (record.type === 'read') {
    if (record.all === true) return true;
    const ids = record.ids;
    return (
      Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= MAX_BROADCAST_READ_IDS &&
      ids.every((id) => typeof id === 'number' && Number.isFinite(id))
    );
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
  // Huỷ yêu cầu chờ khoá khi stop để không tích luỹ callback chờ trong trình duyệt.
  const lockRequestController = new AbortController();
  // Trạng thái kết nối gần nhất của tab chủ — dùng để trả lời tab phụ mới gia nhập.
  let lastConnected = false;

  const ensureScopeValid = (): boolean => {
    if (stopped) return false;
    if (options.isScopeValid && !options.isScopeValid()) {
      stop();
      options.onScopeInvalid?.();
      return false;
    }
    return true;
  };

  const send = (message: NotificationBroadcastMessage) => {
    try {
      channel?.postMessage(message);
    } catch {
      // Bỏ qua lỗi gửi channel
    }
  };

  const postToChannel = (message: NotificationBroadcastMessage) => {
    if (channel && ensureScopeValid()) send(message);
  };

  const publishRead = (payload: NotificationReadPayload) => {
    if (payload.all === true) {
      postToChannel({ type: 'read', all: true });
    } else if (Array.isArray(payload.ids) && payload.ids.length > 0) {
      postToChannel({ type: 'read', ids: payload.ids.slice(0, MAX_BROADCAST_READ_IDS) });
    }
  };

  const makeHandle = (mode: 'shared' | 'fallback'): NotificationStreamLeaderHandle => ({
    scopeName: options.scopeName,
    mode,
    isLeader: () => leader,
    requestSync: () => postToChannel({ type: 'sync-request' }),
    publishRead,
    stop,
  });

  const startDirectFallback = () => {
    if (!ensureScopeValid()) return;
    leader = true;
    leaderController = new AbortController();
    options.onBecomeLeader({
      signal: leaderController.signal,
      isShared: false,
      publishNotification: () => {},
      publishConnectionState: () => {},
      publishSync: () => {},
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

  function stop() {
    if (stopped) return;
    const wasLeader = leader;
    stopped = true;
    leader = false;
    lastConnected = false;
    // Không gọi ensureScopeValid khi đang dừng vì chính nó có thể gọi stop().
    if (wasLeader && channel && (!options.isScopeValid || options.isScopeValid())) {
      send({ type: 'status', connected: false });
    }

    if (leaderController && !leaderController.signal.aborted) {
      leaderController.abort();
    }

    // Huỷ yêu cầu đang chờ khoá (không ảnh hưởng khoá đã được cấp).
    if (!lockRequestController.signal.aborted) {
      lockRequestController.abort();
    }

    closeChannel();

    if (releaseLock) {
      const resolve = releaseLock;
      releaseLock = null;
      resolve();
    }
  }

  const canShare = Boolean(locks && typeof locks.request === 'function' && BroadcastChannelCtor);

  if (!canShare) {
    startDirectFallback();
    return makeHandle('fallback');
  }

  try {
    channel = new BroadcastChannelCtor!(options.scopeName);
  } catch {
    channel = null;
    startDirectFallback();
    return makeHandle('fallback');
  }

  channel.onmessage = (event) => {
    if (!ensureScopeValid()) return;
    const data = event?.data;
    if (!isNotificationBroadcastMessage(data)) return;
    switch (data.type) {
      case 'sync-request':
        if (leader) options.onSyncRequest?.();
        return;
      case 'status-request':
        // Chỉ tab chủ trả lời, đúng một lần cho mỗi yêu cầu.
        if (leader) postToChannel({ type: 'status', connected: lastConnected });
        return;
      case 'read':
        options.onRead?.(data.all === true ? { all: true } : { ids: data.ids });
        return;
      case 'notification':
        if (!leader) options.onNotification(data.item);
        return;
      case 'sync':
        if (!leader) options.onSync?.(data.items);
        return;
      case 'status':
        if (!leader) options.onConnectionStateChange?.(data.connected);
        return;
      default:
        return;
    }
  };

  const publishNotification = (item: NotificationItem) => {
    if (!leader) return;
    postToChannel({ type: 'notification', item });
  };

  const publishConnectionState = (connected: boolean) => {
    if (stopped || !leader) return;
    lastConnected = connected;
    postToChannel({ type: 'status', connected });
  };

  const publishSync = (items: NotificationItem[]) => {
    if (!leader) return;
    postToChannel({ type: 'sync', items: items.slice(0, MAX_BROADCAST_SYNC_ITEMS) });
  };

  try {
    const lockPromise = locks!.request(
      options.scopeName,
      { signal: lockRequestController.signal },
      () => {
        if (!ensureScopeValid()) {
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
          publishSync,
        });
        return stopped ? Promise.resolve() : heldPromise;
      },
    );

    Promise.resolve(lockPromise).catch(() => {
      // Yêu cầu chờ bị huỷ do stop (AbortError) hoặc đã là chủ: không fallback.
      if (stopped || leader) return;
      closeChannel();
      startDirectFallback();
    });
  } catch {
    closeChannel();
    startDirectFallback();
    return makeHandle('fallback');
  }

  // Tab mới gia nhập hỏi trạng thái kết nối; tab chủ (nếu có) trả lời một lần.
  postToChannel({ type: 'status-request' });

  return makeHandle('shared');
}
