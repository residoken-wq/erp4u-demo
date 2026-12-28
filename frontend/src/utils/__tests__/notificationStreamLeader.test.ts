import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NotificationItem } from '../notificationStreamHelper.ts';
import {
  extractTenantFromToken,
  getNotificationStreamScopeName,
  readNotificationAuthScope,
  startNotificationStreamLeader,
  type BroadcastChannelConstructorLike,
  type BroadcastChannelLike,
  type LockManagerLike,
} from '../notificationStreamLeader.ts';

function makeNotification(id: number, overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id,
    title: `Thông báo ${id}`,
    message: `Nội dung ${id}`,
    type: 'INFO',
    is_read: false,
    created_at: '2026-12-27T10:00:00Z',
    ...overrides,
  };
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

interface MockWebLocks extends LockManagerLike {
  /** Số yêu cầu đang chờ (chưa được cấp) cho một tên khoá. */
  pendingCount(name: string): number;
}

function createMockWebLocks(): MockWebLocks {
  interface Waiter {
    run: () => void;
    cancel: (reason: unknown) => void;
  }
  const queues = new Map<string, Waiter[]>();
  const held = new Set<string>();

  const runNext = (name: string) => {
    const queue = queues.get(name);
    if (!queue || queue.length === 0) {
      held.delete(name);
      return;
    }
    const next = queue.shift()!;
    queueMicrotask(next.run);
  };

  return {
    pendingCount: (name: string) => queues.get(name)?.length ?? 0,
    request<T>(
      name: string,
      options: { signal?: AbortSignal },
      callback: (lock: { name: string; mode: string } | null) => Promise<T> | T,
    ): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const signal = options?.signal;
        if (signal?.aborted) {
          reject(new DOMException('The lock request is aborted', 'AbortError'));
          return;
        }
        const execute = () => {
          Promise.resolve()
            .then(() => callback({ name, mode: 'exclusive' }))
            .then(
              (result) => {
                runNext(name);
                resolve(result);
              },
              (err) => {
                runNext(name);
                reject(err);
              },
            );
        };

        if (!held.has(name)) {
          held.add(name);
          queueMicrotask(execute);
        } else {
          const queue = queues.get(name) ?? [];
          const waiter: Waiter = {
            run: execute,
            cancel: (reason) => reject(reason),
          };
          queue.push(waiter);
          queues.set(name, queue);
          // Như Web Locks thật: abort chỉ huỷ yêu cầu đang chờ, không ảnh hưởng khoá đã cấp.
          signal?.addEventListener(
            'abort',
            () => {
              const q = queues.get(name);
              const idx = q ? q.indexOf(waiter) : -1;
              if (q && idx >= 0) {
                q.splice(idx, 1);
                waiter.cancel(new DOMException('The lock request is aborted', 'AbortError'));
              }
            },
            { once: true },
          );
        }
      });
    },
  };
}


function createMockBroadcastChannelBus(): {
  BroadcastChannelCtor: BroadcastChannelConstructorLike;
  sentMessages: Array<{ channel: string; data: unknown }>;
} {
  const channels = new Map<string, Set<MockChannel>>();
  const sentMessages: Array<{ channel: string; data: unknown }> = [];

  class MockChannel implements BroadcastChannelLike {
    name: string;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    closed = false;

    constructor(name: string) {
      this.name = name;
      const set = channels.get(name) ?? new Set<MockChannel>();
      set.add(this);
      channels.set(name, set);
    }

    postMessage(message: unknown): void {
      if (this.closed) return;
      sentMessages.push({ channel: this.name, data: message });
      const peers = channels.get(this.name);
      if (!peers) return;
      for (const peer of peers) {
        if (peer !== this && !peer.closed && peer.onmessage) {
          peer.onmessage({ data: structuredClone(message) });
        }
      }
    }

    close(): void {
      this.closed = true;
      this.onmessage = null;
      channels.get(this.name)?.delete(this);
    }
  }

  return {
    BroadcastChannelCtor: MockChannel,
    sentMessages,
  };
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('notificationStreamLeader', () => {
  it('chỉ 1 tab mở stream khi có navigator.locks và BroadcastChannel; tab phụ nhận sự kiện qua kênh', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor, sentMessages } = createMockBroadcastChannelBus();
    const scopeName = getNotificationStreamScopeName({ userId: 42, tenant: 'tenant-alpha' });

    const openedStreams: string[] = [];
    const tab1Received: NotificationItem[] = [];
    const tab2Received: NotificationItem[] = [];
    const tab2ConnectedStates: boolean[] = [];
    let tab1Publish: ((item: NotificationItem) => void) | null = null;
    let tab1PublishStatus: ((connected: boolean) => void) | null = null;

    const tab1 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: ({ publishNotification, publishConnectionState }) => {
        openedStreams.push('tab1');
        tab1Publish = publishNotification;
        tab1PublishStatus = publishConnectionState;
      },
      onNotification: (item) => tab1Received.push(item),
    });

    const tab2 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => {
        openedStreams.push('tab2');
      },
      onNotification: (item) => tab2Received.push(item),
      onConnectionStateChange: (connected) => tab2ConnectedStates.push(connected),
    });

    await flushMicrotasks();

    assert.equal(tab1.mode, 'shared');
    assert.equal(tab2.mode, 'shared');
    assert.equal(tab1.isLeader(), true);
    assert.equal(tab2.isLeader(), false);
    assert.deepEqual(openedStreams, ['tab1']);

    const noti = makeNotification(1001, { title: 'Đơn hàng mới' });
    tab1PublishStatus!(true);
    tab1Publish!(noti);

    assert.equal(tab1Received.length, 0);
    assert.deepEqual(tab2Received, [noti]);
    assert.deepEqual(tab2ConnectedStates, [true]);

    // Không chứa dữ liệu nhạy cảm (token/user/credentials) trong BroadcastChannel
    for (const msg of sentMessages) {
      const serialized = JSON.stringify(msg.data);
      assert.equal(serialized.includes('Bearer'), false);
      assert.equal(serialized.includes('password'), false);
    }

    tab2.stop();
    tab1.stop();
    await flushMicrotasks();
  });

  it('tab chủ nhả khoá -> tab phụ tự nhận khoá và trở thành tab chủ', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = getNotificationStreamScopeName({ userId: 7, tenant: 't1' });

    const openedStreams: string[] = [];
    let tab1Signal: AbortSignal | undefined;
    let tab2Publish: ((item: NotificationItem) => void) | null = null;
    const tab3Received: NotificationItem[] = [];

    const tab1 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: ({ signal }) => {
        openedStreams.push('tab1');
        tab1Signal = signal;
      },
      onNotification: () => {},
    });

    const tab2 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: ({ publishNotification }) => {
        openedStreams.push('tab2');
        tab2Publish = publishNotification;
      },
      onNotification: () => {},
    });

    const tab3 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => {
        openedStreams.push('tab3');
      },
      onNotification: (item) => tab3Received.push(item),
    });

    await flushMicrotasks();
    assert.deepEqual(openedStreams, ['tab1']);
    assert.equal(tab1.isLeader(), true);
    assert.equal(tab2.isLeader(), false);

    // Tab chủ đóng / đăng xuất -> nhả khoá
    tab1.stop();
    await flushMicrotasks();

    assert.equal(tab1Signal?.aborted, true);
    assert.equal(tab1.isLeader(), false);
    assert.equal(tab2.isLeader(), true);
    assert.equal(tab3.isLeader(), false);
    assert.deepEqual(openedStreams, ['tab1', 'tab2']);

    // Tab chủ mới (tab2) phát sự kiện cho tab3
    const noti = makeNotification(2002);
    tab2Publish!(noti);
    assert.deepEqual(tab3Received, [noti]);

    tab3.stop();
    tab2.stop();
    await flushMicrotasks();
  });

  it('không có navigator.locks hoặc BroadcastChannel -> fallback mở stream riêng cho từng tab', async () => {
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = getNotificationStreamScopeName({ userId: 9, tenant: 't1' });

    const openedWithoutLocks: string[] = [];
    const noLockTab1 = startNotificationStreamLeader({
      scopeName,
      locks: null,
      BroadcastChannelCtor,
      onBecomeLeader: ({ isShared }) => openedWithoutLocks.push(`tab1:${isShared}`),
      onNotification: () => {},
    });
    const noLockTab2 = startNotificationStreamLeader({
      scopeName,
      locks: null,
      BroadcastChannelCtor,
      onBecomeLeader: ({ isShared }) => openedWithoutLocks.push(`tab2:${isShared}`),
      onNotification: () => {},
    });

    assert.equal(noLockTab1.mode, 'fallback');
    assert.equal(noLockTab2.mode, 'fallback');
    assert.deepEqual(openedWithoutLocks, ['tab1:false', 'tab2:false']);

    noLockTab1.stop();
    noLockTab2.stop();

    const locks = createMockWebLocks();
    const openedWithoutBc: string[] = [];
    const noBcTab1 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor: null,
      onBecomeLeader: ({ isShared }) => openedWithoutBc.push(`tab1:${isShared}`),
      onNotification: () => {},
    });
    const noBcTab2 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor: null,
      onBecomeLeader: ({ isShared }) => openedWithoutBc.push(`tab2:${isShared}`),
      onNotification: () => {},
    });

    assert.equal(noBcTab1.mode, 'fallback');
    assert.equal(noBcTab2.mode, 'fallback');
    assert.deepEqual(openedWithoutBc, ['tab1:false', 'tab2:false']);

    noBcTab1.stop();
    noBcTab2.stop();
  });

  it('khoá và kênh khác nhau theo user và tenant, không lẫn thông báo giữa tài khoản', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();

    const jwtTenantA = makeFakeJwt({ sub: 10, tid: 'tenant-a' });
    const jwtTenantB = makeFakeJwt({ sub: 10, tid: 'tenant-b' });
    assert.equal(extractTenantFromToken(jwtTenantA), 'tenant-a');
    assert.equal(extractTenantFromToken(jwtTenantB), 'tenant-b');

    const scopeAUser10 = readNotificationAuthScope({
      getItem: (key) => (key === 'user' ? JSON.stringify({ id: 10 }) : key === 'token' ? jwtTenantA : null),
    });
    const scopeBUser10 = readNotificationAuthScope({
      getItem: (key) => (key === 'user' ? JSON.stringify({ id: 10 }) : key === 'token' ? jwtTenantB : null),
    });
    const scopeAUser20 = readNotificationAuthScope({
      getItem: (key) => (key === 'user' ? JSON.stringify({ id: 20 }) : key === 'token' ? makeFakeJwt({ sub: 20, tid: 'tenant-a' }) : null),
    });

    assert.equal(scopeAUser10.scopeName, 'erp4u-notification-stream:tenant-a:10');
    assert.equal(scopeBUser10.scopeName, 'erp4u-notification-stream:tenant-b:10');
    assert.equal(scopeAUser20.scopeName, 'erp4u-notification-stream:tenant-a:20');

    let publishA10: ((item: NotificationItem) => void) | null = null;
    const receivedB10: NotificationItem[] = [];
    const receivedA20: NotificationItem[] = [];

    const handleA10 = startNotificationStreamLeader({
      scopeName: scopeAUser10.scopeName!,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: ({ publishNotification }) => {
        publishA10 = publishNotification;
      },
      onNotification: () => {},
    });

    const handleB10 = startNotificationStreamLeader({
      scopeName: scopeBUser10.scopeName!,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => {},
      onNotification: (item) => receivedB10.push(item),
    });

    const handleA20 = startNotificationStreamLeader({
      scopeName: scopeAUser20.scopeName!,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => {},
      onNotification: (item) => receivedA20.push(item),
    });

    await flushMicrotasks();

    // Tất cả các scope khác nhau đều mở stream độc lập
    assert.equal(handleA10.isLeader(), true);
    assert.equal(handleB10.isLeader(), true);
    assert.equal(handleA20.isLeader(), true);

    publishA10!(makeNotification(3003));
    assert.equal(receivedB10.length, 0);
    assert.equal(receivedA20.length, 0);

    handleA10.stop();
    handleB10.stop();
    handleA20.stop();
    await flushMicrotasks();
  });

  it('tab phụ gọi stop() trước khi nhận khoá thì không mở stream khi tab chủ nhả khoá', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = getNotificationStreamScopeName({ userId: 55, tenant: 't-stop' });
    const opened: string[] = [];

    const tab1 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => opened.push('tab1'),
      onNotification: () => {},
    });
    const tab2 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => opened.push('tab2'),
      onNotification: () => {},
    });
    const tab3 = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => opened.push('tab3'),
      onNotification: () => {},
    });

    await flushMicrotasks();
    assert.deepEqual(opened, ['tab1']);

    // Tab 2 huỷ khi vẫn đang chờ khoá
    tab2.stop();
    tab1.stop();
    await flushMicrotasks();

    assert.equal(tab2.isLeader(), false);
    assert.equal(tab3.isLeader(), true);
    assert.deepEqual(opened, ['tab1', 'tab3']);

    tab3.stop();
    await flushMicrotasks();
  });
});

describe('notificationStreamLeader — đồng bộ tab phụ, đã đọc, hỏi trạng thái, huỷ chờ khoá', () => {
  const noop = () => {};

  it('tab chủ phát danh sách đồng bộ: tab phụ nhận qua onSync, chủ không nhận lại', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = 'erp4u-notification-stream:t1:u1';
    const received: number[][] = [];
    const leaderReceived: number[][] = [];
    let publishSync: ((items: NotificationItem[]) => void) | null = null;

    startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: (ctx) => {
        publishSync = ctx.publishSync;
      },
      onNotification: noop,
      onSync: (items) => leaderReceived.push(items.map((i) => i.id)),
    });
    await flushMicrotasks();
    startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: noop,
      onNotification: () => assert.fail('đồng bộ không được đi qua onNotification (sẽ phát âm thanh)'),
      onSync: (items) => received.push(items.map((i) => i.id)),
    });
    await flushMicrotasks();

    publishSync!([makeNotification(1), makeNotification(2)]);
    assert.deepEqual(received, [[1, 2]]);
    assert.deepEqual(leaderReceived, []);
  });

  it('đã đọc theo ID hoặc all từ bất kỳ tab nào đến mọi tab khác cùng scope (kể cả chủ), không tới scope khác', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = 'erp4u-notification-stream:t1:u1';
    const leaderReads: unknown[] = [];
    const secondaryReads: unknown[] = [];
    const otherScopeReads: unknown[] = [];

    startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: noop,
      onNotification: noop,
      onRead: (p) => leaderReads.push(p),
    });
    await flushMicrotasks();
    const secondary = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: noop,
      onNotification: noop,
      onRead: (p) => secondaryReads.push(p),
    });
    const otherScope = startNotificationStreamLeader({
      scopeName: 'erp4u-notification-stream:t1:u2',
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: noop,
      onNotification: noop,
      onRead: (p) => otherScopeReads.push(p),
    });
    await flushMicrotasks();

    secondary.publishRead({ ids: [5] });
    secondary.publishRead({ all: true });
    secondary.publishRead({ ids: [] }); // rỗng: không phát
    assert.deepEqual(leaderReads, [{ ids: [5] }, { all: true }]);
    assert.deepEqual(secondaryReads, []); // người gửi không nhận lại
    assert.deepEqual(otherScopeReads, []);
    secondary.stop();
    otherScope.stop();
  });

  it('tab phụ gia nhập sau hỏi trạng thái: tab chủ trả lời đúng một lần', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor, sentMessages } = createMockBroadcastChannelBus();
    const scopeName = 'erp4u-notification-stream:t1:u1';
    let publishConnectionState: ((c: boolean) => void) | null = null;

    startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: (ctx) => {
        publishConnectionState = ctx.publishConnectionState;
      },
      onNotification: noop,
    });
    await flushMicrotasks();
    publishConnectionState!(true);

    const statuses: boolean[] = [];
    const before = sentMessages.filter((m) => (m.data as { type: string }).type === 'status').length;
    startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: noop,
      onNotification: noop,
      onConnectionStateChange: (c) => statuses.push(c),
    });
    await flushMicrotasks();

    assert.deepEqual(statuses, [true]);
    const after = sentMessages.filter((m) => (m.data as { type: string }).type === 'status').length;
    assert.equal(after - before, 1);
  });

  it('stop() huỷ yêu cầu đang chờ khoá: không tích luỹ callback chờ khi chủ giữ khoá lâu', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = 'erp4u-notification-stream:t1:u1';
    let leaderCount = 0;

    const leader = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => {
        leaderCount += 1;
      },
      onNotification: noop,
    });
    await flushMicrotasks();
    assert.equal(leaderCount, 1);

    // Tab phụ ẩn quá hạn rồi hiện lại nhiều lần: mỗi lần stop() rồi start lại.
    for (let i = 0; i < 5; i += 1) {
      const secondary = startNotificationStreamLeader({
        scopeName,
        locks,
        BroadcastChannelCtor,
        onBecomeLeader: () => {
          leaderCount += 1;
        },
        onNotification: noop,
      });
      await flushMicrotasks();
      assert.equal(locks.pendingCount(scopeName), 1);
      secondary.stop();
      await flushMicrotasks();
      assert.equal(locks.pendingCount(scopeName), 0);
    }

    // Tab chủ nhả khoá: không có callback cũ nào chiếm khoá/mở stream.
    leader.stop();
    await flushMicrotasks();
    assert.equal(leaderCount, 1);
  });

  it('yêu cầu chờ bị huỷ do stop() không kích hoạt fallback mở SSE riêng', async () => {
    const locks = createMockWebLocks();
    const { BroadcastChannelCtor } = createMockBroadcastChannelBus();
    const scopeName = 'erp4u-notification-stream:t1:u1';
    let secondaryLeader = 0;

    startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: noop,
      onNotification: noop,
    });
    await flushMicrotasks();
    const secondary = startNotificationStreamLeader({
      scopeName,
      locks,
      BroadcastChannelCtor,
      onBecomeLeader: () => {
        secondaryLeader += 1;
      },
      onNotification: noop,
    });
    await flushMicrotasks();
    secondary.stop();
    await flushMicrotasks();
    assert.equal(secondaryLeader, 0);
  });
});
