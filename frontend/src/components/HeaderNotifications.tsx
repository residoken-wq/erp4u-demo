import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Badge, Popover, List, Avatar, Button, Typography, Empty, Spin } from 'antd';
import { BellOutlined, CheckCircleOutlined, InfoCircleOutlined, WarningOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import api from '../utils/api';
import { API_URL } from '../config';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import {
    NotificationItem,
    openNotificationStream,
    decideStreamTransition,
    getStreamErrorLogLevel,
    INITIAL_STREAM_STATE,
    StreamState,
    StreamEvent,
    mergeNotificationItem,
    reconcileNotificationLists,
    countUnreadNotifications,
    FALLBACK_POLL_INTERVAL_MS,
    STREAM_RECONNECT_INTERVAL_MS,
    HIDDEN_TAB_DISCONNECT_MS,
    AnnouncedIdTracker,
    createAnnouncedIdTracker,
} from '../utils/notificationStreamHelper';
import {
    NotificationReadPayload,
    NotificationStreamLeaderHandle,
    readNotificationAuthScope,
    startNotificationStreamLeader,
} from '../utils/notificationStreamLeader';

dayjs.extend(relativeTime);

const { Text } = Typography;

interface NotificationViewState {
    scope: string | null;
    list: NotificationItem[];
    loading: boolean;
    hasNew: boolean;
    connected: boolean;
}

// State thông báo luôn gắn với scope tenant+user; scope khác -> trạng thái rỗng.
const createEmptyView = (scope: string | null): NotificationViewState => ({
    scope,
    list: [],
    loading: scope !== null,
    hasNew: false,
    connected: false,
});

interface ActiveFetchTracker {
    seq: number;
    scope: string;
    epoch: number;
    sseItems: Map<number, NotificationItem>;
    readIds: Set<number>;
    readAll: boolean;
}

// Đọc scope hiện tại trực tiếp từ storage (phát hiện đăng xuất / đổi user trước khi React kịp render lại).
const readLiveAuthScope = () =>
    readNotificationAuthScope(
        typeof localStorage !== 'undefined' ? localStorage : null,
        typeof window !== 'undefined' ? window.location?.host : null,
    );

const readLiveScopeName = (): string | null => readLiveAuthScope().scopeName;

const markRead = (list: NotificationItem[], payload: NotificationReadPayload): NotificationItem[] =>
    list.map((n) =>
        !n.is_read && (payload.all === true || payload.ids?.includes(n.id) === true)
            ? { ...n, is_read: true }
            : n,
    );

const HeaderNotifications: React.FC = () => {
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);

    // Theo dõi thay đổi user/tenant để tách khoá & kênh BroadcastChannel theo tài khoản
    const [sessionRestart, setSessionRestart] = useState(0);
    const [, setAuthVersion] = useState(0);
    const { userId, scopeName } = readNotificationAuthScope(
        typeof localStorage !== 'undefined' ? localStorage : null,
        typeof window !== 'undefined' ? window.location?.host : null,
    );

    const [rawView, setView] = useState<NotificationViewState>(() => createEmptyView(scopeName));
    const viewRef = useRef<NotificationViewState>(rawView);
    // Chỉ hiển thị dữ liệu thuộc scope hiện tại: đổi scope -> rỗng ngay ở lần render đầu tiên.
    const view = rawView.scope === scopeName ? rawView : createEmptyView(scopeName);
    if (viewRef.current.scope !== scopeName) {
        viewRef.current = view;
    }
    const { list, loading, hasNew, connected: isConnected } = view;
    const unreadCount = useMemo(() => countUnreadNotifications(list), [list]);

    // Refs for lifecycle, timers, and abort control
    const abortControllerRef = useRef<AbortController | null>(null);
    const leaderHandleRef = useRef<NotificationStreamLeaderHandle | null>(null);
    const leaderSignalRef = useRef<AbortSignal | null>(null);
    const publishNotificationRef = useRef<(item: NotificationItem) => void>(() => {});
    const publishConnectionRef = useRef<(connected: boolean) => void>(() => {});
    const publishSyncRef = useRef<(items: NotificationItem[]) => void>(() => {});
    const reconnectTimerRef = useRef<NodeJS.Timeout | null>(null);
    const fallbackPollTimerRef = useRef<NodeJS.Timeout | null>(null);
    const retryStreamTimerRef = useRef<NodeJS.Timeout | null>(null);
    const hiddenTimerRef = useRef<NodeJS.Timeout | null>(null);
    const hasNewTimerRef = useRef<NodeJS.Timeout | null>(null);
    const isClosedDueToHiddenRef = useRef<boolean>(false);
    const streamStateRef = useRef<StreamState>({ ...INITIAL_STREAM_STATE });
    const connectStreamRef = useRef<() => void>(() => {});
    const isMountedRef = useRef<boolean>(true);
    const isUnloadingRef = useRef<boolean>(false);
    // Phiên theo scope: epoch tăng mỗi khi vào/ra một scope; GET/POST chỉ áp dụng nếu scope + epoch còn trùng lúc gửi.
    const scopeRef = useRef<string | null>(null);
    const epochRef = useRef<number>(0);
    const fetchControllersRef = useRef<Set<AbortController>>(new Set());
    const fetchSeqRef = useRef<number>(0);
    const activeFetchTrackersRef = useRef<Set<ActiveFetchTracker>>(new Set());
    const stopSessionRef = useRef<() => void>(() => {});
    const announcedRef = useRef<AnnouncedIdTracker>(createAnnouncedIdTracker());

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const bumpAuthVersion = () => setAuthVersion((v) => v + 1);
        const handleStorage = (event: StorageEvent) => {
            if (event.key === null || event.key === 'user' || event.key === 'token') {
                bumpAuthVersion();
            }
        };
        const handlePersistedPageShow = (event: PageTransitionEvent) => {
            if (!event.persisted) return;
            if (readLiveScopeName() !== scopeRef.current) {
                bumpAuthVersion();
            }
        };
        window.addEventListener('erp4u:auth-updated', bumpAuthVersion);
        window.addEventListener('storage', handleStorage);
        window.addEventListener('pageshow', handlePersistedPageShow);
        return () => {
            window.removeEventListener('erp4u:auth-updated', bumpAuthVersion);
            window.removeEventListener('storage', handleStorage);
            window.removeEventListener('pageshow', handlePersistedPageShow);
        };
    }, []);

    const updateView = useCallback((scope: string, fn: (v: NotificationViewState) => NotificationViewState) => {
        const base = viewRef.current.scope === scope ? viewRef.current : createEmptyView(scope);
        const next = fn(base);
        viewRef.current = next;
        setView(next);
        return next;
    }, []);

    const isScopeCurrent = useCallback(
        (scope: string, epoch: number) =>
            isMountedRef.current &&
            epochRef.current === epoch &&
            scopeRef.current === scope &&
            readLiveScopeName() === scope,
        [],
    );

    const triggerAuthSync = useCallback(() => {
        epochRef.current += 1;
        scopeRef.current = null;
        stopSessionRef.current();
        if (isMountedRef.current) {
            setSessionRestart((v) => v + 1);
        }
    }, []);

    // Sound notification
    const playNotificationSound = useCallback(() => {
        try {
            const audio = new Audio('data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQoGAACBhYqFbF1fdG+Bg4l8cXl/g4OHfn1+g4aDh4KAfn+CgoOEfn5+goOEg4B/f4GCgoOFg4CAgICBgYOCgoKBgIGBgYGCgYGBgYGBgoKBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgQ==');
            audio.volume = 0.5;
            audio.play().catch(() => { });
        } catch (e) { }
    }, []);

    const clearHasNewTimer = useCallback(() => {
        if (hasNewTimerRef.current) {
            clearTimeout(hasNewTimerRef.current);
            hasNewTimerRef.current = null;
        }
    }, []);

    const fetchNotifications = useCallback(async () => {
        const scope = scopeRef.current;
        const epoch = epochRef.current;
        if (!scope || !isMountedRef.current) return;
        if (!isScopeCurrent(scope, epoch)) {
            if (readLiveScopeName() !== scope) triggerAuthSync();
            return;
        }
        const seq = (fetchSeqRef.current += 1);
        const controller = new AbortController();
        const tracker: ActiveFetchTracker = {
            seq,
            scope,
            epoch,
            sseItems: new Map(),
            readIds: new Set(),
            readAll: false,
        };
        fetchControllersRef.current.add(controller);
        activeFetchTrackersRef.current.add(tracker);
        try {
            const res = await api.get('/notifications', { signal: controller.signal });
            // Bỏ kết quả nếu bị huỷ, có yêu cầu mới hơn, hoặc đã đổi scope/phiên trong lúc chờ.
            if (controller.signal.aborted || fetchSeqRef.current !== seq || !isScopeCurrent(scope, epoch)) {
                if (!controller.signal.aborted && scopeRef.current === scope && readLiveScopeName() !== scope) {
                    triggerAuthSync();
                }
                return;
            }
            const data: NotificationItem[] = Array.isArray(res.data) ? res.data : [];
            const nextView = updateView(scope, (v) => ({
                ...v,
                list: reconcileNotificationLists({
                    existingList: v.list,
                    fetchedList: data,
                    recentSseItems: Array.from(tracker.sseItems.values()),
                    recentReadIds: tracker.readIds,
                    recentReadAll: tracker.readAll,
                    maxLimit: 50,
                }),
                loading: false,
            }));
            // Chỉ tab chủ có publishSync thật; tab phụ cập nhật im lặng; phát danh sách đã gộp.
            if (nextView.list.length > 0 && readLiveScopeName() === scope) {
                publishSyncRef.current(nextView.list);
            }
        } catch (e) {
            if (controller.signal.aborted || fetchSeqRef.current !== seq || !isScopeCurrent(scope, epoch)) {
                if (!controller.signal.aborted && scopeRef.current === scope && readLiveScopeName() !== scope) {
                    triggerAuthSync();
                }
                return;
            }
            console.error('[HeaderNotifications] Failed to fetch notifications:', e);
            updateView(scope, (v) => ({ ...v, loading: false }));
        } finally {
            fetchControllersRef.current.delete(controller);
            activeFetchTrackersRef.current.delete(tracker);
        }
    }, [isScopeCurrent, triggerAuthSync, updateView]);

    // Helper to stop all timers
    const clearAllTimers = useCallback(() => {
        if (reconnectTimerRef.current) {
            clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
        }
        if (fallbackPollTimerRef.current) {
            clearInterval(fallbackPollTimerRef.current);
            fallbackPollTimerRef.current = null;
        }
        if (retryStreamTimerRef.current) {
            clearInterval(retryStreamTimerRef.current);
            retryStreamTimerRef.current = null;
        }
        if (hiddenTimerRef.current) {
            clearTimeout(hiddenTimerRef.current);
            hiddenTimerRef.current = null;
        }
    }, []);

    const setConnected = useCallback((connected: boolean) => {
        const scope = scopeRef.current;
        if (!scope || !isMountedRef.current) return;
        updateView(scope, (v) => (v.connected === connected ? v : { ...v, connected }));
    }, [updateView]);

    const handleIncomingNotification = useCallback((noti: NotificationItem) => {
        const scope = scopeRef.current;
        const epoch = epochRef.current;
        if (!isMountedRef.current || !scope) return;
        if (readLiveScopeName() !== scope) {
            triggerAuthSync();
            return;
        }
        // Ghi nhận mục SSE vào các GET đang chờ của cùng phiên.
        activeFetchTrackersRef.current.forEach((tracker) => {
            if (tracker.scope === scope && tracker.epoch === epoch) {
                tracker.sseItems.delete(noti.id);
                tracker.sseItems.set(noti.id, noti);
            }
        });
        // Cùng ID phát lại: chỉ cập nhật danh sách, không báo âm thanh/hiệu ứng lần nữa.
        const isNew = announcedRef.current.markIfNew(noti.id);
        updateView(scope, (v) => ({
            ...v,
            list: mergeNotificationItem(v.list, noti),
            hasNew: isNew ? true : v.hasNew,
        }));
        if (!isNew) return;
        playNotificationSound();
        clearHasNewTimer();
        hasNewTimerRef.current = setTimeout(() => {
            hasNewTimerRef.current = null;
            if (isMountedRef.current && scopeRef.current === scope && epochRef.current === epoch) {
                updateView(scope, (v) => (v.hasNew ? { ...v, hasNew: false } : v));
            }
        }, 3000);
    }, [playNotificationSound, clearHasNewTimer, triggerAuthSync, updateView]);

    // Danh sách đồng bộ từ tab chủ: cập nhật im lặng (không âm thanh, không hiệu ứng).
    const handleSyncedList = useCallback((items: NotificationItem[]) => {
        const scope = scopeRef.current;
        if (!isMountedRef.current || !scope) return;
        if (readLiveScopeName() !== scope) {
            triggerAuthSync();
            return;
        }
        updateView(scope, (v) => ({
            ...v,
            list: reconcileNotificationLists({
                existingList: v.list,
                fetchedList: items,
                maxLimit: 50,
            }),
            loading: false,
        }));
    }, [triggerAuthSync, updateView]);

    const applyRead = useCallback((scope: string, payload: NotificationReadPayload) => {
        if (!isMountedRef.current || scopeRef.current !== scope) return;
        if (readLiveScopeName() !== scope) {
            triggerAuthSync();
            return;
        }
        const epoch = epochRef.current;
        activeFetchTrackersRef.current.forEach((tracker) => {
            if (tracker.scope === scope && tracker.epoch === epoch) {
                if (payload.all === true) {
                    tracker.readAll = true;
                    tracker.sseItems.forEach((item, id) => {
                        if (!item.is_read) tracker.sseItems.set(id, { ...item, is_read: true });
                    });
                } else if (Array.isArray(payload.ids)) {
                    for (const id of payload.ids) {
                        tracker.readIds.add(id);
                        const sseItem = tracker.sseItems.get(id);
                        if (sseItem && !sseItem.is_read) {
                            tracker.sseItems.set(id, { ...sseItem, is_read: true });
                        }
                    }
                }
            }
        });
        updateView(scope, (v) => ({ ...v, list: markRead(v.list, payload) }));
    }, [triggerAuthSync, updateView]);

    // Handle stream state transitions and actions via pure helper
    const handleStreamEvent = useCallback(async (event: StreamEvent) => {
        const sessionScope = scopeRef.current;
        const sessionEpoch = epochRef.current;
        if (!isMountedRef.current || !userId || !sessionScope || isClosedDueToHiddenRef.current) return;
        if (!isScopeCurrent(sessionScope, sessionEpoch)) {
            if (readLiveScopeName() !== sessionScope) triggerAuthSync();
            return;
        }
        const leaderSignal = leaderSignalRef.current;
        if (!leaderSignal || leaderSignal.aborted) return;

        const decision = decideStreamTransition(streamStateRef.current, event);
        streamStateRef.current = decision.nextState;

        if (decision.action === 'open') {
            setConnected(true);
            publishConnectionRef.current(true);
            if (reconnectTimerRef.current) {
                clearTimeout(reconnectTimerRef.current);
                reconnectTimerRef.current = null;
            }
            if (fallbackPollTimerRef.current) {
                clearInterval(fallbackPollTimerRef.current);
                fallbackPollTimerRef.current = null;
            }
            if (retryStreamTimerRef.current) {
                clearInterval(retryStreamTimerRef.current);
                retryStreamTimerRef.current = null;
            }
            return;
        }

        setConnected(false);
        publishConnectionRef.current(false);

        if (decision.action === 'backoff_reconnect') {
            if (reconnectTimerRef.current) {
                clearTimeout(reconnectTimerRef.current);
                reconnectTimerRef.current = null;
            }
            console.info(`[HeaderNotifications] Reconnecting stream in ${decision.delayMs}ms (errors: ${decision.nextState.consecutiveErrors})...`);
            reconnectTimerRef.current = setTimeout(() => {
                if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                    if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                    return;
                }
                connectStreamRef.current();
            }, decision.delayMs);
        } else if (decision.action === 'refresh_auth') {
            // HTTP 401/403: không thử lại stream theo backoff.
            // Gọi một lần GET /notifications qua api (để interceptor xử lý làm mới token / đăng xuất);
            // nếu sau đó vẫn đăng nhập thì kết nối lại một lần, còn 401 nữa thì chuyển hẳn sang poll 60 giây.
            if (reconnectTimerRef.current) {
                clearTimeout(reconnectTimerRef.current);
                reconnectTimerRef.current = null;
            }
            // Chụp signal của phiên leader + scope TRƯỚC mọi await; sau await chỉ mở SSE nếu phiên đó còn nguyên.
            try {
                await fetchNotifications();
                if (leaderSignalRef.current !== leaderSignal || leaderSignal.aborted) return;
                const liveAuth = readLiveAuthScope();
                if (liveAuth.scopeName !== sessionScope) {
                    triggerAuthSync();
                    return;
                }
                const sessionStillValid =
                    isScopeCurrent(sessionScope, sessionEpoch) &&
                    !isClosedDueToHiddenRef.current &&
                    !isUnloadingRef.current;
                if (liveAuth.token && sessionStillValid) {
                    connectStreamRef.current();
                }
            } catch (e) {
                console.error('[HeaderNotifications] Auth refresh fetch failed:', e);
            }
        } else if (decision.action === 'poll_fallback') {
            // Khi đã fallback: chỉ có MỘT cơ chế chạy tại một thời điểm:
            // poll 60s + thử stream mỗi 5 phút; lần thử 5 phút thất bại không khởi động lại chuỗi backoff 1s/2s/5s.
            if (reconnectTimerRef.current) {
                clearTimeout(reconnectTimerRef.current);
                reconnectTimerRef.current = null;
            }
            if (!fallbackPollTimerRef.current) {
                console.warn('[HeaderNotifications] Fallback to 60s polling mode.');
                fallbackPollTimerRef.current = setInterval(() => {
                    if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                        if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                        return;
                    }
                    fetchNotifications();
                }, FALLBACK_POLL_INTERVAL_MS);
            }
            if (!retryStreamTimerRef.current) {
                retryStreamTimerRef.current = setInterval(() => {
                    if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                        if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                        return;
                    }
                    console.info('[HeaderNotifications] Attempting periodic 5m stream reconnect...');
                    connectStreamRef.current();
                }, STREAM_RECONNECT_INTERVAL_MS);
            }
        }
    }, [userId, fetchNotifications, isScopeCurrent, setConnected, triggerAuthSync]);

    // Main stream connector
    const connectStream = useCallback(() => {
        if (!isMountedRef.current || !userId) return;
        const sessionScope = scopeRef.current;
        const sessionEpoch = epochRef.current;
        if (!sessionScope) return;
        const liveAuth = readLiveAuthScope();
        if (liveAuth.scopeName !== sessionScope) {
            triggerAuthSync();
            return;
        }
        // Từ chối mở SSE ngoài khoá: phải có signal của phiên leader còn sống;
        // không mở khi tab đã bị đóng do ẩn quá hạn hoặc đang pagehide.
        const leaderSignal = leaderSignalRef.current;
        if (!leaderSignal || leaderSignal.aborted) return;
        if (isClosedDueToHiddenRef.current || isUnloadingRef.current) return;

        // Abort any active stream before starting a new one
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        const onLeaderAbort = () => {
            controller.abort();
        };
        leaderSignal.addEventListener('abort', onLeaderAbort, { once: true });

        const streamUrl = `${API_URL}/notifications/stream`;

        openNotificationStream({
            streamUrl,
            token: liveAuth.token,
            signal: controller.signal,
            onOpen: () => {
                if (!isMountedRef.current || controller.signal.aborted) return;
                if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                    controller.abort();
                    if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                    return;
                }
                handleStreamEvent({ type: 'opened' });
            },
            onEvicted: () => {
                if (!isMountedRef.current || controller.signal.aborted) return;
                if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                    controller.abort();
                    if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                    return;
                }
                handleStreamEvent({ type: 'evicted' });
            },
            onNotification: (noti: NotificationItem) => {
                if (!isMountedRef.current || controller.signal.aborted) return;
                if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                    controller.abort();
                    if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                    return;
                }
                handleIncomingNotification(noti);
                publishNotificationRef.current(noti);
            },
        })
            .then(() => {
                // Connection ended normally (or closed by server/jwt expiry)
                if (!isMountedRef.current || controller.signal.aborted) return;
                if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                    if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                    return;
                }
                handleStreamEvent({ type: 'closed' });
            })
            .catch((err) => {
                const logLevel = getStreamErrorLogLevel(err, {
                    isMounted: isMountedRef.current,
                    aborted: controller.signal.aborted,
                    isUnloading: isUnloadingRef.current,
                });
                if (logLevel === 'ignore') return;
                if (!isScopeCurrent(sessionScope, sessionEpoch)) {
                    if (readLiveScopeName() !== sessionScope) triggerAuthSync();
                    return;
                }
                if (logLevel === 'warn') {
                    console.warn('[HeaderNotifications] Stream error:', err);
                } else {
                    console.error('[HeaderNotifications] Stream error:', err);
                }
                const status = (err && typeof err === 'object' && 'status' in err) ? (err as any).status : undefined;
                handleStreamEvent({ type: 'failed', status });
            })
            .finally(() => {
                leaderSignal.removeEventListener('abort', onLeaderAbort);
            });
    }, [userId, handleIncomingNotification, handleStreamEvent, isScopeCurrent, triggerAuthSync]);

    useEffect(() => {
        connectStreamRef.current = connectStream;
    }, [connectStream]);

    // Initial load and stream lifecycle
    useEffect(() => {
        isMountedRef.current = true;
        isUnloadingRef.current = false;
        isClosedDueToHiddenRef.current = false;
        // Vào scope mới: phiên mới, xoá state cũ, quên các ID đã báo.
        epochRef.current += 1;
        scopeRef.current = userId && scopeName ? scopeName : null;
        announcedRef.current.reset();
        clearHasNewTimer();
        const emptyView = createEmptyView(scopeRef.current);
        viewRef.current = emptyView;
        setView(emptyView);
        if (!userId || !scopeName) {
            return () => {
                epochRef.current += 1;
                scopeRef.current = null;
            };
        }

        const abortPendingFetches = () => {
            fetchSeqRef.current += 1;
            fetchControllersRef.current.forEach((c) => c.abort());
            fetchControllersRef.current.clear();
            activeFetchTrackersRef.current.clear();
        };

        const stopLeaderSession = () => {
            clearAllTimers();
            abortPendingFetches();
            if (leaderHandleRef.current) {
                leaderHandleRef.current.stop();
                leaderHandleRef.current = null;
            }
            leaderSignalRef.current = null;
            publishNotificationRef.current = () => {};
            publishConnectionRef.current = () => {};
            publishSyncRef.current = () => {};
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
                abortControllerRef.current = null;
            }
            if (isMountedRef.current) {
                setConnected(false);
            }
        };
        stopSessionRef.current = stopLeaderSession;

        // Đặt timer nhả khoá nếu tab đang ẩn (kể cả khi khởi tạo/khôi phục phiên lúc tab đã ẩn sẵn).
        const armHiddenTimer = () => {
            if (typeof document === 'undefined' || !document.hidden) return;
            if (hiddenTimerRef.current || isClosedDueToHiddenRef.current) return;
            hiddenTimerRef.current = setTimeout(() => {
                hiddenTimerRef.current = null;
                isClosedDueToHiddenRef.current = true;
                stopLeaderSession();
            }, HIDDEN_TAB_DISCONNECT_MS);
        };

        const startLeaderSession = () => {
            if (isClosedDueToHiddenRef.current || isUnloadingRef.current || !isMountedRef.current) {
                return;
            }
            if (readLiveScopeName() !== scopeName) {
                triggerAuthSync();
                return;
            }
            stopLeaderSession();
            const startedAt = Date.now();
            const sessionEpoch = epochRef.current;
            streamStateRef.current = { ...INITIAL_STREAM_STATE };
            let abortedBeforeAssign = false;
            const handle = startNotificationStreamLeader({
                scopeName,
                isScopeValid: () =>
                    isMountedRef.current &&
                    epochRef.current === sessionEpoch &&
                    scopeRef.current === scopeName &&
                    readLiveScopeName() === scopeName,
                onScopeInvalid: triggerAuthSync,
                onBecomeLeader: ({ signal, isShared, publishNotification, publishConnectionState, publishSync }) => {
                    const liveScope = readLiveScopeName();
                    if (
                        !isMountedRef.current ||
                        signal.aborted ||
                        isClosedDueToHiddenRef.current ||
                        isUnloadingRef.current ||
                        epochRef.current !== sessionEpoch ||
                        scopeRef.current !== scopeName ||
                        liveScope !== scopeName
                    ) {
                        abortedBeforeAssign = true;
                        if (liveScope !== scopeName) {
                            triggerAuthSync();
                        } else {
                            stopLeaderSession();
                        }
                        return;
                    }
                    leaderSignalRef.current = signal;
                    publishNotificationRef.current = publishNotification;
                    publishConnectionRef.current = publishConnectionState;
                    publishSyncRef.current = publishSync;
                    streamStateRef.current = { ...INITIAL_STREAM_STATE };
                    if (isShared && Date.now() - startedAt > 500) {
                        fetchNotifications();
                    }
                    connectStream();
                },
                onNotification: (noti) => {
                    handleIncomingNotification(noti);
                },
                onSyncRequest: fetchNotifications,
                onSync: handleSyncedList,
                onRead: (payload) => {
                    if (scopeRef.current !== scopeName || epochRef.current !== sessionEpoch) return;
                    if (readLiveScopeName() !== scopeName) {
                        triggerAuthSync();
                        return;
                    }
                    applyRead(scopeName, payload);
                },
                onConnectionStateChange: (connected) => {
                    if (scopeRef.current !== scopeName || epochRef.current !== sessionEpoch) return;
                    if (readLiveScopeName() !== scopeName) {
                        triggerAuthSync();
                        return;
                    }
                    setConnected(connected);
                },
            });
            if (abortedBeforeAssign) {
                handle.stop();
                return;
            }
            leaderHandleRef.current = handle;
            armHiddenTimer();
        };

        const rejoinIfClosed = () => {
            if (!isClosedDueToHiddenRef.current) return;
            if (readLiveScopeName() !== scopeName) {
                triggerAuthSync();
                return;
            }
            isClosedDueToHiddenRef.current = false;
            // Catch up missed events & rejoin leader election
            startLeaderSession();
            fetchNotifications();
        };

        startLeaderSession();
        fetchNotifications();

        const handlePageHide = () => {
            isUnloadingRef.current = true;
            stopLeaderSession();
        };

        // Trang được khôi phục từ bfcache (nút Back): kiểm scope mới, không xin khoá nếu vẫn đóng-do-ẩn.
        const handlePageShow = (event: PageTransitionEvent) => {
            if (!event.persisted || !isUnloadingRef.current) return;
            isUnloadingRef.current = false;
            if (readLiveScopeName() !== scopeName) {
                triggerAuthSync();
                return;
            }
            if (isClosedDueToHiddenRef.current) {
                if (typeof document !== 'undefined' && !document.hidden) {
                    rejoinIfClosed();
                }
                return;
            }
            startLeaderSession();
            fetchNotifications();
        };

        // Handle tab visibility (hidden > 5 minutes -> close stream & release leader lock)
        const handleVisibilityChange = () => {
            if (document.hidden) {
                armHiddenTimer();
            } else {
                if (hiddenTimerRef.current) {
                    clearTimeout(hiddenTimerRef.current);
                    hiddenTimerRef.current = null;
                }
                rejoinIfClosed();
            }
        };

        // Tab bị đóng băng (Page Lifecycle): nhả khoá ngay để tab khác tiếp quản; khi resume mà đang hiển thị thì vào lại.
        const handleFreeze = () => {
            isClosedDueToHiddenRef.current = true;
            stopLeaderSession();
        };
        const handleResume = () => {
            if (!document.hidden) rejoinIfClosed();
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        document.addEventListener('freeze', handleFreeze);
        document.addEventListener('resume', handleResume);
        window.addEventListener('pagehide', handlePageHide);
        window.addEventListener('pageshow', handlePageShow);

        return () => {
            isMountedRef.current = false;
            // Kết thúc phiên scope: huỷ mọi GET đang chờ, vô hiệu hoá kết quả muộn.
            epochRef.current += 1;
            scopeRef.current = null;
            stopSessionRef.current = () => {};
            announcedRef.current.reset();
            clearHasNewTimer();
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            document.removeEventListener('freeze', handleFreeze);
            document.removeEventListener('resume', handleResume);
            window.removeEventListener('pagehide', handlePageHide);
            window.removeEventListener('pageshow', handlePageShow);
            stopLeaderSession();
        };
    }, [sessionRestart, userId, scopeName, fetchNotifications, connectStream, handleIncomingNotification, handleSyncedList, applyRead, setConnected, clearAllTimers, clearHasNewTimer, triggerAuthSync]);

    const handleRead = async (item: NotificationItem) => {
        const scope = scopeRef.current;
        const epoch = epochRef.current;
        if (!scope || !isScopeCurrent(scope, epoch)) return;

        if (!item.is_read) {
            try {
                await api.post(`/notifications/${item.id}/read`);
                // Chỉ áp dụng nếu scope + phiên còn trùng lúc gửi (tránh áp kết quả của tài khoản cũ).
                if (!isScopeCurrent(scope, epoch)) return;
                applyRead(scope, { ids: [item.id] });
                leaderHandleRef.current?.publishRead({ ids: [item.id] });
            } catch (e) {
                console.error('[HeaderNotifications] Failed to mark read:', e);
                if (!isScopeCurrent(scope, epoch)) return;
            }
        }

        if (!isScopeCurrent(scope, epoch)) return;
        if (item.link) {
            setOpen(false);
            if (item.link.startsWith('/')) {
                navigate(item.link);
            } else {
                window.location.href = item.link;
            }
        }
    };

    const handleReadAll = async () => {
        const scope = scopeRef.current;
        const epoch = epochRef.current;
        if (!scope || !isScopeCurrent(scope, epoch)) return;
        const currentList = viewRef.current.scope === scope ? viewRef.current.list : [];
        if (!currentList.some((n) => !n.is_read)) return;
        const targetIds = currentList.map((n) => n.id);
        try {
            await api.post('/notifications/read-all');
            if (isScopeCurrent(scope, epoch)) {
                applyRead(scope, { ids: targetIds });
                const handle = leaderHandleRef.current;
                handle?.publishRead({ ids: targetIds });
                // Chỉ server biết thông báo nào đến trước UPDATE.
                if (handle && !handle.isLeader()) handle.requestSync();
                else void fetchNotifications();
            }
        } catch (e) {
            console.error('[HeaderNotifications] Failed to read all:', e);
        }
    };

    const content = (
        <div style={{ width: 380 }}>
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '12px 16px',
                borderBottom: '1px solid #f0f0f0',
                background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
            }}>
                <Text strong style={{ color: 'white', fontSize: 15 }}><BellOutlined /> Thông báo</Text>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {isConnected && (
                        <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 11 }}>
                            Real-time
                        </Text>
                    )}
                    <Button
                        type="link"
                        size="small"
                        onClick={handleReadAll}
                        disabled={unreadCount === 0}
                        style={{ color: 'white', padding: 0 }}
                    >
                        Đọc hết
                    </Button>
                </div>
            </div>
            <div style={{ maxHeight: 450, overflowY: 'auto' }}>
                {loading ? (
                    <div style={{ padding: 40, textAlign: 'center' }}>
                        <Spin />
                    </div>
                ) : (
                    <List
                        dataSource={list}
                        locale={{ emptyText: <Empty description="Không có thông báo mới" image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
                        renderItem={(item) => (
                            <List.Item
                                className="notification-item"
                                style={{
                                    background: item.is_read ? '#fff' : 'linear-gradient(90deg, #e6f7ff 0%, #fff 100%)',
                                    cursor: 'pointer',
                                    padding: '12px 16px',
                                    transition: 'all 0.2s',
                                    borderLeft: item.is_read ? '3px solid transparent' : '3px solid #272F72'
                                }}
                                onClick={() => handleRead(item)}
                            >
                                <List.Item.Meta
                                    avatar={
                                        <Avatar
                                            style={{
                                                backgroundColor: item.type === 'WARNING' ? '#ff4d4f' :
                                                    item.type === 'SUCCESS' ? '#52c41a' : '#272F72',
                                                boxShadow: '0 2px 8px rgba(0,0,0,0.15)'
                                            }}
                                            icon={
                                                item.type === 'WARNING' ? <WarningOutlined /> :
                                                    item.type === 'SUCCESS' ? <CheckCircleOutlined /> :
                                                        <InfoCircleOutlined />
                                            }
                                        />
                                    }
                                    title={
                                        <Text style={{ fontSize: 13 }} strong={!item.is_read}>
                                            {item.title}
                                        </Text>
                                    }
                                    description={
                                        <div>
                                            <div style={{ fontSize: 12, color: '#666', lineHeight: 1.4 }}>
                                                {item.message.length > 80
                                                    ? `${item.message.substring(0, 80)}...`
                                                    : item.message
                                                }
                                            </div>
                                            <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>
                                                {dayjs(item.created_at).fromNow()}
                                            </div>
                                        </div>
                                    }
                                />
                            </List.Item>
                        )}
                    />
                )}
            </div>
        </div>
    );

    return (
        <Popover
            content={content}
            trigger="click"
            open={open}
            onOpenChange={setOpen}
            placement="bottomRight"
            arrow={false}
            overlayInnerStyle={{ padding: 0, borderRadius: 12, overflow: 'hidden' }}
        >
            <div style={{ cursor: 'pointer', padding: '0 12px', display: 'flex', alignItems: 'center' }}>
                <Badge count={unreadCount} overflowCount={99} size="small">
                    <BellOutlined
                        style={{
                            fontSize: 20,
                            color: hasNew ? '#fa8c16' : '#333',
                            animation: hasNew ? 'shake 0.5s ease-in-out infinite' : 'none'
                        }}
                    />
                </Badge>
                {/* CSS Animation for shake effect */}
                <style>{`
                    @keyframes shake {
                        0%, 100% { transform: rotate(0deg); }
                        25% { transform: rotate(-15deg); }
                        50% { transform: rotate(15deg); }
                        75% { transform: rotate(-10deg); }
                    }
                    .notification-item:hover {
                        background: #f5f5f5 !important;
                    }
                `}</style>
            </div>
        </Popover>
    );
};

export default HeaderNotifications;
