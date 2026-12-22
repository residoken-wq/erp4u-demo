import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    INITIAL_STREAM_STATE,
    STREAM_RECONNECT_INTERVAL_MS,
    StreamHttpError,
    calculateBackoff,
    countUnreadNotifications,
    decideStreamTransition,
    getStreamErrorLogLevel,
    isAbortLikeError,
    mergeNotificationItem,
    mergeNotificationLists,
    openNotificationStream,
    parseNotificationSseBuffer,
    shouldFallbackToPolling,
} from '../notificationStreamHelper.ts';
import type { NotificationItem, StreamState } from '../notificationStreamHelper.ts';

const makeItem = (id: number, overrides: Partial<NotificationItem> = {}): NotificationItem => ({
    id,
    title: `Thông báo ${id}`,
    message: `Nội dung ${id}`,
    type: 'INFO',
    is_read: false,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
});

describe('notificationStreamHelper', () => {
    it('exports frozen INITIAL_STREAM_STATE and handles negative/large calculateBackoff inputs', () => {
        assert.equal(Object.isFrozen(INITIAL_STREAM_STATE), true);
        assert.deepEqual(INITIAL_STREAM_STATE, {
            state: 'connecting',
            consecutiveErrors: 0,
            authErrorCount: 0,
        });

        assert.equal(calculateBackoff(-3), 1000);
        assert.equal(calculateBackoff(1), 1000);
        assert.equal(calculateBackoff(2), 2000);
        assert.equal(calculateBackoff(3), 5000);
        assert.equal(calculateBackoff(4), 10000);
        assert.equal(calculateBackoff(5), 30000);
        assert.equal(calculateBackoff(100), 30000);

        assert.equal(shouldFallbackToPolling(-1), false);
        assert.equal(shouldFallbackToPolling(2), false);
        assert.equal(shouldFallbackToPolling(3), true);
    });

    it('decideStreamTransition handles 403 auth errors, undefined status, and closed while polling', () => {
        // 403 first failure -> refresh_auth, second -> poll_fallback
        const auth1 = decideStreamTransition(INITIAL_STREAM_STATE, { type: 'failed', status: 403 });
        assert.equal(auth1.action, 'refresh_auth');
        assert.equal(auth1.delayMs, 0);
        assert.deepEqual(auth1.nextState, {
            state: 'backoff',
            consecutiveErrors: 1,
            authErrorCount: 1,
        });

        const auth2 = decideStreamTransition(auth1.nextState, { type: 'failed', status: 403 });
        assert.equal(auth2.action, 'poll_fallback');
        assert.equal(auth2.delayMs, STREAM_RECONNECT_INTERVAL_MS);
        assert.equal(auth2.nextState.state, 'polling');
        assert.equal(auth2.nextState.authErrorCount, 2);

        // Network failure without HTTP status
        const net1 = decideStreamTransition(INITIAL_STREAM_STATE, { type: 'failed' });
        assert.equal(net1.action, 'backoff_reconnect');
        assert.equal(net1.delayMs, 1000);
        assert.equal(net1.nextState.consecutiveErrors, 1);

        // closed while already polling -> keeps polling state and schedules reconnect
        const pollingState: StreamState = { state: 'polling', consecutiveErrors: 3, authErrorCount: 0 };
        const closedPolling = decideStreamTransition(pollingState, { type: 'closed' });
        assert.equal(closedPolling.action, 'poll_fallback');
        assert.equal(closedPolling.delayMs, STREAM_RECONNECT_INTERVAL_MS);
        assert.equal(closedPolling.nextState, pollingState);
    });

    it('mergeNotificationItem and mergeNotificationLists deduplicate without mutating inputs', () => {
        const existing = [makeItem(1), makeItem(2), makeItem(3)];
        const snapshot = [...existing];

        const mergedSingle = mergeNotificationItem(existing, makeItem(2, { title: 'Cập nhật' }), 2);
        assert.deepEqual(existing, snapshot, 'Must not mutate original array');
        assert.deepEqual(
            mergedSingle.map((i) => i.id),
            [2, 1],
        );
        assert.equal(mergedSingle[0].title, 'Cập nhật');
        assert.equal(mergeNotificationItem(existing, makeItem(4), 0).length, 0);

        const incomingWithDupes = [makeItem(10), makeItem(10, { title: 'Bỏ qua' }), makeItem(2, { title: 'Mới' })];
        const existingWithDupes = [makeItem(2, { title: 'Cũ' }), makeItem(1), makeItem(1)];
        const mergedLists = mergeNotificationLists(existingWithDupes, incomingWithDupes, 10);
        assert.deepEqual(
            mergedLists.map((i) => i.id),
            [10, 2, 1],
        );
        assert.equal(mergedLists[1].title, 'Mới');
        assert.equal(countUnreadNotifications(mergedLists), 3);
    });

    it('parseNotificationSseBuffer handles CRLF, multiline data, invalid/non-item JSON, and empty blocks', () => {
        const buffer = [
            ': keepalive\r\n\r\n',
            '\r\n\r\n',
            'data: {"id": 1,\r\ndata: "title": "Tiếng Việt",\r\ndata: "message": "Ok",\r\ndata: "type": "INFO",\r\ndata: "is_read": false,\r\ndata: "created_at": ""}\r\n\r\n',
            'data: {broken json\r\n\r\n',
            'data: {"title": "Missing numeric id"}\r\n\r\n',
            'data: {"id": "not-number"}\r\n\r\n',
            'data: null\r\n\r\n',
            'event: evicted\r\ndata: {}\r\n\r\n',
            'data: {"id": 2, "title": "Partial',
        ].join('');

        const parsed = parseNotificationSseBuffer(buffer);
        assert.equal(parsed.evicted, true);
        assert.equal(parsed.events.length, 1);
        assert.equal(parsed.events[0].id, 1);
        assert.equal(parsed.events[0].title, 'Tiếng Việt');
        assert.equal(parsed.remaining, 'data: {"id": 2, "title": "Partial');
    });

    it('openNotificationStream streams chunks, flushes trailing buffer, and handles HTTP/body errors', async () => {
        const originalFetch = globalThis.fetch;
        const encoder = new TextEncoder();

        try {
            // 1. Happy path with chunked stream + trailing event without \n\n + evicted event
            let capturedInit: RequestInit | undefined;
            globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
                capturedInit = init;
                const chunks = [
                    encoder.encode('data: {"id":1,"title":"A","message":"M1","type":"INFO","is_read":false,"created_at":""}\n\n'),
                    encoder.encode('event: evicted\ndata: {}\n\ndata: {"id":2,"title":"B","message":"M2","type":"INFO","is_read":true,"created_at":""}'),
                ];
                let idx = 0;
                const body = new ReadableStream<Uint8Array>({
                    pull(controller) {
                        if (idx < chunks.length) {
                            controller.enqueue(chunks[idx++]);
                        } else {
                            controller.close();
                        }
                    },
                });
                return new Response(body, { status: 200 });
            }) as typeof fetch;

            const received: NotificationItem[] = [];
            let opened = false;
            let evicted = false;
            const ac = new AbortController();

            await openNotificationStream({
                streamUrl: 'https://example.com/notifications/stream',
                token: 'demo-auth-value',
                signal: ac.signal,
                onOpen: () => {
                    opened = true;
                },
                onEvicted: () => {
                    evicted = true;
                },
                onNotification: (item) => {
                    received.push(item);
                },
            });

            assert.equal(opened, true);
            assert.equal(evicted, true);
            assert.deepEqual(
                received.map((i) => i.id),
                [1, 2],
            );
            assert.equal((capturedInit?.headers as Record<string, string>)?.Authorization, 'Bearer demo-auth-value');

            // 2. Non-OK response throws StreamHttpError and does not call onOpen
            globalThis.fetch = (async () => new Response(null, { status: 401 })) as typeof fetch;
            let openedOnError = false;
            await assert.rejects(
                () =>
                    openNotificationStream({
                        streamUrl: 'https://example.com/notifications/stream',
                        token: null,
                        signal: ac.signal,
                        onOpen: () => {
                            openedOnError = true;
                        },
                        onNotification: () => {},
                    }),
                (err: unknown) => err instanceof StreamHttpError && err.status === 401,
            );
            assert.equal(openedOnError, false);

            // 3. Missing response.body throws Error
            globalThis.fetch = (async () => ({ ok: true, status: 200, body: null }) as unknown as Response) as typeof fetch;
            await assert.rejects(
                () =>
                    openNotificationStream({
                        streamUrl: 'https://example.com/notifications/stream',
                        token: null,
                        signal: ac.signal,
                        onNotification: () => {},
                    }),
                /ReadableStream is not available/,
            );
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('isAbortLikeError and getStreamErrorLogLevel suppress abort/unmount/unload errors and downgrade transient errors to warn', () => {
        const abortDomErr = new DOMException('The user aborted a request.', 'AbortError');
        const abortNamedErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
        const netErr = new TypeError('Failed to fetch');
        const serverErr = new StreamHttpError(502);
        const clientErr = new StreamHttpError(404);

        assert.equal(isAbortLikeError(abortDomErr), true);
        assert.equal(isAbortLikeError(abortNamedErr), true);
        assert.equal(isAbortLikeError(netErr), false);
        assert.equal(isAbortLikeError(null), false);

        // Ignored when unmounted, aborted, unloading, or AbortError
        assert.equal(getStreamErrorLogLevel(netErr, { isMounted: false, aborted: false }), 'ignore');
        assert.equal(getStreamErrorLogLevel(netErr, { isMounted: true, aborted: true }), 'ignore');
        assert.equal(getStreamErrorLogLevel(netErr, { isMounted: true, aborted: false, isUnloading: true }), 'ignore');
        assert.equal(getStreamErrorLogLevel(abortDomErr, { isMounted: true, aborted: false }), 'ignore');

        // Transient network / 5xx errors when mounted and active -> warn
        assert.equal(getStreamErrorLogLevel(netErr, { isMounted: true, aborted: false }), 'warn');
        assert.equal(getStreamErrorLogLevel(serverErr, { isMounted: true, aborted: false }), 'warn');

        // Non-transient client/unexpected errors -> error
        assert.equal(getStreamErrorLogLevel(clientErr, { isMounted: true, aborted: false }), 'error');
        assert.equal(getStreamErrorLogLevel(new Error('Unexpected'), { isMounted: true, aborted: false }), 'error');
    });
});
