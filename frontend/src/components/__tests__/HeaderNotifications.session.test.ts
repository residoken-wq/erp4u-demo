import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as streamHelper from '../../utils/notificationStreamHelper.ts';
import * as streamLeader from '../../utils/notificationStreamLeader.ts';
import type { NotificationItem } from '../../utils/notificationStreamHelper.ts';

// Kiểm thử vòng đời HeaderNotifications: tách state theo scope, khoá/SSE, đồng bộ nhiều tab, timer khi ẩn.

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

const noop = () => {};
const HIDDEN_MS = streamHelper.HIDDEN_TAB_DISCONNECT_MS;

function makeItem(id: number, title: string, isRead = false): NotificationItem {
  return {
    id,
    title,
    message: `Nội dung ${id}`,
    type: 'INFO',
    is_read: isRead,
    created_at: '2026-12-27T10:00:00Z',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// ---- Giả lập Web Locks (có signal) và BroadcastChannel ----
function createFakeLocks() {
  const queues = new Map<string, Array<{ run: () => void; cancel: (e: unknown) => void }>>();
  const held = new Set<string>();
  const runNext = (name: string) => {
    const next = queues.get(name)?.shift();
    if (!next) {
      held.delete(name);
      return;
    }
    queueMicrotask(next.run);
  };
  return {
    held,
    pending: (name: string) => queues.get(name)?.length ?? 0,
    request<T>(
      name: string,
      options: { signal?: AbortSignal },
      callback: (lock: unknown) => Promise<T> | T,
    ): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const execute = () => {
          Promise.resolve()
            .then(() => callback({ name }))
            .then(
              (r) => {
                runNext(name);
                resolve(r);
              },
              (e) => {
                runNext(name);
                reject(e);
              },
            );
        };
        if (!held.has(name)) {
          held.add(name);
          queueMicrotask(execute);
          return;
        }
        const waiter = { run: execute, cancel: reject };
        const q = queues.get(name) ?? [];
        q.push(waiter);
        queues.set(name, q);
        options?.signal?.addEventListener(
          'abort',
          () => {
            const i = q.indexOf(waiter);
            if (i >= 0) {
              q.splice(i, 1);
              reject(new DOMException('aborted', 'AbortError'));
            }
          },
          { once: true },
        );
      });
    },
  };
}

function createFakeChannelBus() {
  const channels = new Map<string, Set<FakeChannel>>();
  class FakeChannel {
    name: string;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    closed = false;
    constructor(name: string) {
      this.name = name;
      const set = channels.get(name) ?? new Set<FakeChannel>();
      set.add(this);
      channels.set(name, set);
    }
    postMessage(message: unknown) {
      if (this.closed) return;
      for (const peer of channels.get(this.name) ?? []) {
        if (peer !== this && !peer.closed && peer.onmessage) {
          peer.onmessage({ data: structuredClone(message) });
        }
      }
    }
    close() {
      this.closed = true;
      this.onmessage = null;
      channels.get(this.name)?.delete(this);
    }
  }
  return FakeChannel;
}

type OpenStreamFn = typeof streamHelper.openNotificationStream;
type GetCall = { n: number; user: string | null; signal?: AbortSignal };
type GetImpl = (call: GetCall) => Promise<{ data: unknown }>;

function pendingUntilAbort(signal: AbortSignal) {
  return new Promise<void>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
      once: true,
    });
  });
}

function currentUserId(): string | null {
  const raw = (globalThis as { localStorage?: Storage }).localStorage?.getItem('user');
  if (!raw) return null;
  try {
    const id = (JSON.parse(raw) as { id?: unknown }).id;
    return id === undefined ? null : String(id);
  } catch {
    return null;
  }
}

function createApi(getImpl: GetImpl) {
  const posts: string[] = [];
  const navigations: string[] = [];
  let postImpl: (url: string) => Promise<{ data: unknown }> = async () => ({ data: {} });
  let n = 0;
  return {
    posts,
    navigations,
    setPostImpl(fn: (url: string) => Promise<{ data: unknown }>) {
      postImpl = fn;
    },
    getCalls: () => n,
    module: {
      get: async (_url: string, cfg?: { signal?: AbortSignal }) =>
        getImpl({ n: (n += 1), user: currentUserId(), signal: cfg?.signal }),
      post: async (url: string) => {
        posts.push(url);
        return postImpl(url);
      },
    },
  };
}

interface Env {
  dom: JSDOM;
  locks: ReturnType<typeof createFakeLocks>;
  Channel: ReturnType<typeof createFakeChannelBus>;
  audioCount: () => number;
  setHidden: (hidden: boolean) => void;
  /** Timer 5 phút (ẩn) và 3 giây (hiệu ứng) còn hiệu lực. */
  activeTimers: (ms: number) => Array<{ fire: () => void }>;
  storage: ReturnType<typeof createStorageMock>;
  mount: (
    api: ReturnType<typeof createApi>,
    openStream: OpenStreamFn,
  ) => Promise<{ root: Root; container: HTMLElement }>;
}

function createStorageMock(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
  };
}

async function compileComponent(
  api: ReturnType<typeof createApi>,
  openStream: OpenStreamFn,
  locks: unknown,
  Channel: unknown,
) {
  const source = await readFile(new URL('../HeaderNotifications.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const { createElement } = React;
  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const ListItem = ({ children, onClick }: React.PropsWithChildren<{ onClick?: () => void }>) =>
    createElement('li', { onClick }, children);
  const antd = {
    Badge: ({ count, children }: React.PropsWithChildren<{ count?: number }>) =>
      createElement('div', { 'data-badge': String(count) }, children),
    // Popover luôn hiển thị nội dung để test đọc được danh sách.
    Popover: ({ content, children }: { content?: React.ReactNode; children?: React.ReactNode }) =>
      createElement('div', null, children, content),
    List: Object.assign(
      ({
        dataSource,
        renderItem,
      }: {
        dataSource?: NotificationItem[];
        renderItem: (item: NotificationItem) => React.ReactNode;
      }) =>
        createElement(
          'ul',
          null,
          (dataSource ?? []).map((item) => createElement(React.Fragment, { key: item.id }, renderItem(item))),
        ),
      {
        Item: Object.assign(ListItem, {
          Meta: ({ title }: { title?: React.ReactNode }) => createElement('div', null, title),
        }),
      },
    ),
    Avatar: Box,
    Button: ({
      children,
      onClick,
      disabled,
    }: React.PropsWithChildren<{ onClick?: () => void; disabled?: boolean }>) =>
      createElement('button', { onClick, disabled }, children),
    Typography: { Text: ({ children }: React.PropsWithChildren) => createElement('span', null, children) },
    Empty: Object.assign(Box, { PRESENTED_IMAGE_SIMPLE: 'simple' }),
    Spin: () => createElement('div', { className: 'spin' }),
  };
  const icons = {
    BellOutlined: Box,
    CheckCircleOutlined: Box,
    InfoCircleOutlined: Box,
    WarningOutlined: Box,
  };
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    'react-router-dom': { useNavigate: () => (path: string) => api.navigations.push(path) },
    '../utils/api': api.module,
    '../config': { API_URL: 'http://localhost:3999/api' },
    dayjs: Object.assign(() => ({ fromNow: () => 'vừa xong' }), { extend: noop }),
    'dayjs/plugin/relativeTime': {},
    '../utils/notificationStreamHelper': { ...streamHelper, openNotificationStream: openStream },
    '../utils/notificationStreamLeader': {
      ...streamLeader,
      startNotificationStreamLeader: (options: streamLeader.NotificationStreamLeaderOptions) =>
        streamLeader.startNotificationStreamLeader({
          ...options,
          locks: locks as streamLeader.LockManagerLike,
          BroadcastChannelCtor: Channel as streamLeader.BroadcastChannelConstructorLike,
        }),
    },
  };
  const compiled = { exports: { default: null } };
  new Function('module', 'require', code)(compiled, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });
  return compiled.exports.default as unknown as React.ComponentType;
}

function demoSession(sub: unknown) {
  return ['x', Buffer.from(JSON.stringify({ sub, tid: 'demo' })).toString('base64url'), 'x'].join('.');
}

async function withEnv(run: (env: Env) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    act: g.IS_REACT_ACT_ENVIRONMENT,
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    Audio: g.Audio,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    error: console.error,
    warn: console.warn,
    info: console.info,
  };
  console.error = noop;
  console.warn = noop;
  console.info = noop;

  const storage = createStorageMock({ user: JSON.stringify({ id: 42 }), token: demoSession(42) });
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = storage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  let audio = 0;
  g.Audio = class {
    volume = 1;
    constructor() {
      audio += 1;
    }
    play() {
      return Promise.resolve();
    }
  };

  // Ghi lại các timer 5 phút (ẩn tab) và 3 giây (hiệu ứng) thay vì chạy thật.
  const recorded = new Map<number, { ms: number; fn: () => void; active: boolean }>();
  let nextId = 1_000_000_000;
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) => {
    if (ms === HIDDEN_MS || ms === 3000) {
      const id = (nextId += 1);
      recorded.set(id, { ms, fn, active: true });
      return id as unknown as NodeJS.Timeout;
    }
    return realSetTimeout(fn, ms, ...args);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id?: number) => {
    const rec = typeof id === 'number' ? recorded.get(id) : undefined;
    if (rec) {
      rec.active = false;
      return;
    }
    realClearTimeout(id as unknown as NodeJS.Timeout);
  }) as typeof clearTimeout;

  let hidden = false;
  Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => hidden });

  const locks = createFakeLocks();
  const Channel = createFakeChannelBus();
  const roots: Root[] = [];

  const env: Env = {
    dom,
    locks,
    Channel,
    storage,
    audioCount: () => audio,
    setHidden: (value) => {
      hidden = value;
    },
    activeTimers: (ms) =>
      [...recorded.values()]
        .filter((t) => t.ms === ms && t.active)
        .map((t) => ({
          fire: () => {
            t.active = false;
            t.fn();
          },
        })),
    mount: async (api, openStream) => {
      const Component = await compileComponent(api, openStream, locks, Channel);
      const container = dom.window.document.createElement('div');
      dom.window.document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(React.createElement(Component));
      });
      return { root, container };
    },
  };

  try {
    await run(env);
  } finally {
    for (const root of roots) {
      try {
        await act(async () => root.unmount());
      } catch {
        // bỏ qua
      }
    }
    globalThis.setTimeout = prev.setTimeout;
    globalThis.clearTimeout = prev.clearTimeout;
    console.error = prev.error;
    console.warn = prev.warn;
    console.info = prev.info;
    for (const key of ['window', 'document', 'localStorage', 'Audio'] as const) {
      if (prev[key] === undefined) Reflect.deleteProperty(g, key);
      else g[key] = prev[key];
    }
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    dom.window.close();
  }
}

const settle = (ms = 25) =>
  act(async () => {
    await new Promise((resolve) => realSetTimeout(resolve, ms));
  });

const badge = (container: HTMLElement) => container.querySelector('[data-badge]')?.getAttribute('data-badge');

async function switchUser(env: Env, user: Record<string, unknown> | null) {
  if (user) {
    env.storage.setItem('token', demoSession(user.id));
    env.storage.setItem('user', JSON.stringify(user));
  }
  else env.storage.removeItem('user');
  await act(async () => {
    env.dom.window.dispatchEvent(new env.dom.window.Event('erp4u:auth-updated'));
  });
}

const neverOpens: OpenStreamFn = ({ signal }) => pendingUntilAbort(signal);

test('HeaderNotifications — tách state theo scope tenant+user', async (t) => {
  await t.test('đổi A → B: danh sách/số chưa đọc của A bị xoá ngay, kể cả khi GET của B còn chờ', async () => {
    await withEnv(async (env) => {
      const bGet = deferred<{ data: unknown }>();
      const api = createApi(({ user }) =>
        user === '42' ? Promise.resolve({ data: [makeItem(1, 'Thông báo của A')] }) : bGet.promise,
      );
      const { container } = await env.mount(api, neverOpens);
      await settle();
      assert.match(container.textContent ?? '', /Thông báo của A/);
      assert.equal(badge(container), '1');

      await switchUser(env, { id: 43 });
      await settle();
      assert.doesNotMatch(container.textContent ?? '', /Thông báo của A/);
      assert.equal(badge(container), '0');

      bGet.resolve({ data: [] });
      await settle();
      assert.doesNotMatch(container.textContent ?? '', /Thông báo của A/);
      assert.equal(badge(container), '0');
    });
  });

  await t.test('GET của A trả về sau GET của B bị bỏ; GET của A bị huỷ khi đổi scope', async () => {
    await withEnv(async (env) => {
      const aGet = deferred<{ data: unknown }>();
      let aSignal: AbortSignal | undefined;
      const api = createApi(({ user, signal }) => {
        if (user === '42') {
          aSignal = signal;
          return aGet.promise;
        }
        return Promise.resolve({ data: [makeItem(9, 'Thông báo của B')] });
      });
      const { container } = await env.mount(api, neverOpens);
      await settle();
      assert.equal(aSignal?.aborted, false);

      await switchUser(env, { id: 43 });
      await settle();
      assert.equal(aSignal?.aborted, true);
      assert.match(container.textContent ?? '', /Thông báo của B/);

      aGet.resolve({ data: [makeItem(1, 'Thông báo của A')] });
      await settle();
      assert.doesNotMatch(container.textContent ?? '', /Thông báo của A/);
      assert.match(container.textContent ?? '', /Thông báo của B/);
      assert.equal(badge(container), '1');
    });
  });

  await t.test('đăng xuất khi GET đang chờ: kết quả muộn không được nhận', async () => {
    await withEnv(async (env) => {
      const aGet = deferred<{ data: unknown }>();
      const api = createApi(() => aGet.promise);
      const { container } = await env.mount(api, neverOpens);
      await settle();

      // Storage bị xoá (đăng xuất) nhưng chưa kịp có sự kiện nào -> kiểm tra scope trực tiếp khi áp dụng kết quả.
      env.storage.removeItem('user');
      aGet.resolve({ data: [makeItem(1, 'Thông báo của A')] });
      await settle();
      assert.doesNotMatch(container.textContent ?? '', /Thông báo của A/);

      await switchUser(env, null);
      await settle();
      assert.doesNotMatch(container.textContent ?? '', /Thông báo của A/);
      assert.equal(badge(container), '0');
    });
  });

  for (const failed of [false, true]) {
    await t.test(`POST đọc A ${failed ? 'lỗi' : 'thành công'} sau khi đổi sang B không điều hướng hoặc sửa B`, async () => {
      await withEnv(async (env) => {
        const postDone = deferred<{ data: unknown }>();
        const api = createApi(({ user }) =>
          Promise.resolve({
            data: user === '42' ? [{ ...makeItem(7, 'Mục A'), link: '/demo' }] : [makeItem(7, 'Mục B')],
          }),
        );
        api.setPostImpl(async () => {
          const result = await postDone.promise;
          if (failed) throw new Error('demo');
          return result;
        });
        const { container } = await env.mount(api, neverOpens);
        await settle();
        assert.equal(badge(container), '1');

        await act(async () => {
          (container.querySelector('li') as HTMLElement).click();
        });
        assert.deepEqual(api.posts, ['/notifications/7/read']);

        await switchUser(env, { id: 43 });
        await settle();
        assert.match(container.textContent ?? '', /Mục B/);
        assert.equal(badge(container), '1');

        postDone.resolve({ data: {} });
        await settle();
        assert.equal(badge(container), '1', 'mục của B vẫn chưa đọc');
        assert.deepEqual(api.navigations, []);
      });
    });
  }
});

test('HeaderNotifications — không mở SSE ngoài khoá', async (t) => {
  for (const eventName of ['freeze', 'pagehide'] as const) {
    await t.test(`tab chủ nhả khoá (${eventName}) trong lúc refresh 401 đang chờ → không mở stream sau khi refresh xong`, async () => {
      await withEnv(async (env) => {
        const refreshGet = deferred<{ data: unknown }>();
        const api = createApi(({ n }) => (n === 1 ? Promise.resolve({ data: [] }) : refreshGet.promise));
        let opens = 0;
        const openStream: OpenStreamFn = ({ signal }) => {
          opens += 1;
          if (opens === 1) return Promise.reject(new streamHelper.StreamHttpError(401));
          return pendingUntilAbort(signal);
        };
        await env.mount(api, openStream);
        await settle();
        assert.equal(opens, 1);
        assert.equal(api.getCalls(), 2, 'GET refresh 401 đang chờ');

        await act(async () => {
          const target = eventName === 'freeze' ? env.dom.window.document : env.dom.window;
          target.dispatchEvent(new env.dom.window.Event(eventName));
        });
        refreshGet.resolve({ data: [] });
        await settle();
        assert.equal(opens, 1, 'không mở SSE sau khi đã nhả khoá');
      });
    });
  }

  await t.test('refresh 401 xong khi phiên còn nguyên → vẫn kết nối lại đúng một lần', async () => {
    await withEnv(async (env) => {
      const refreshGet = deferred<{ data: unknown }>();
      const api = createApi(({ n }) => (n === 1 ? Promise.resolve({ data: [] }) : refreshGet.promise));
      let opens = 0;
      const openStream: OpenStreamFn = ({ signal }) => {
        opens += 1;
        if (opens === 1) return Promise.reject(new streamHelper.StreamHttpError(401));
        return pendingUntilAbort(signal);
      };
      await env.mount(api, openStream);
      await settle();
      assert.equal(opens, 1);
      refreshGet.resolve({ data: [] });
      await settle();
      assert.equal(opens, 2);
    });
  });
});

test('HeaderNotifications — timer nhả khoá khi tab ẩn', async (t) => {
  await t.test('khởi tạo khi tab đã ẩn: đặt timer ngay, hết hạn thì nhả khoá; hiện lại thì vào lại', async () => {
    await withEnv(async (env) => {
      env.setHidden(true);
      const signals: AbortSignal[] = [];
      const openStream: OpenStreamFn = ({ signal }) => {
        signals.push(signal);
        return pendingUntilAbort(signal);
      };
      await env.mount(createApi(() => Promise.resolve({ data: [] })), openStream);
      await settle();
      assert.equal(signals.length, 1);
      const timers = env.activeTimers(HIDDEN_MS);
      assert.equal(timers.length, 1, 'timer ẩn được đặt ngay khi khởi tạo');

      await act(async () => {
        timers[0].fire();
      });
      await settle();
      assert.equal(signals[0].aborted, true, 'stream bị đóng và khoá được nhả');

      env.setHidden(false);
      await act(async () => {
        env.dom.window.document.dispatchEvent(new env.dom.window.Event('visibilitychange'));
      });
      await settle();
      assert.equal(signals.length, 2, 'hiện lại -> vào lại bầu chủ và mở stream');
    });
  });

  await t.test('freeze nhả khoá ngay; resume khi đang hiển thị thì vào lại', async () => {
    await withEnv(async (env) => {
      const signals: AbortSignal[] = [];
      const openStream: OpenStreamFn = ({ signal }) => {
        signals.push(signal);
        return pendingUntilAbort(signal);
      };
      await env.mount(createApi(() => Promise.resolve({ data: [] })), openStream);
      await settle();
      await act(async () => {
        env.dom.window.document.dispatchEvent(new env.dom.window.Event('freeze'));
      });
      assert.equal(signals[0].aborted, true);
      await act(async () => {
        env.dom.window.document.dispatchEvent(new env.dom.window.Event('resume'));
      });
      await settle();
      assert.equal(signals.length, 2);
    });
  });
});

test('HeaderNotifications — chống báo lặp cùng ID', async () => {
  await withEnv(async (env) => {
    let emit: ((item: NotificationItem) => void) | null = null;
    const openStream: OpenStreamFn = ({ signal, onNotification, onOpen }) => {
      emit = onNotification;
      onOpen?.();
      return pendingUntilAbort(signal);
    };
    const { container, root } = await env.mount(createApi(() => Promise.resolve({ data: [] })), openStream);
    await settle();

    await act(async () => emit!(makeItem(5, 'Mới 5')));
    await act(async () => emit!(makeItem(5, 'Mới 5 (phát lại)')));
    assert.equal(env.audioCount(), 1, 'cùng ID chỉ báo một lần');
    assert.equal(env.activeTimers(3000).length, 1, 'chỉ còn một timeout hiệu ứng');
    assert.match(container.textContent ?? '', /Mới 5 \(phát lại\)/);

    await act(async () => emit!(makeItem(6, 'Mới 6')));
    assert.equal(env.audioCount(), 2);
    assert.equal(env.activeTimers(3000).length, 1, 'timeout cũ được thay, không chồng');

    await act(async () => root.unmount());
    assert.equal(env.activeTimers(3000).length, 0, 'unmount dọn timeout hiệu ứng');
  });
});

test('HeaderNotifications — hai tab cùng scope', async (t) => {
  const SERVER = [makeItem(1, 'Tin 1'), makeItem(2, 'Tin 2')];

  async function mountTwoTabs(env: Env) {
    const failFirstStream = deferred<void>();
    let opens1 = 0;
    let opens2 = 0;
    const api1 = createApi(({ n }) => Promise.resolve({ data: n === 1 ? [] : SERVER }));
    const api2 = createApi(() => Promise.resolve({ data: [] }));
    const open1: OpenStreamFn = ({ signal, onOpen }) => {
      opens1 += 1;
      if (opens1 === 1) {
        onOpen?.();
        return failFirstStream.promise.then(() => {
          throw new streamHelper.StreamHttpError(401);
        });
      }
      onOpen?.();
      return pendingUntilAbort(signal);
    };
    const open2: OpenStreamFn = ({ signal }) => {
      opens2 += 1;
      return pendingUntilAbort(signal);
    };
    const tab1 = await env.mount(api1, open1);
    await settle();
    const tab2 = await env.mount(api2, open2);
    await settle();
    return { tab1, tab2, api1, api2, failFirstStream, opens2: () => opens2 };
  }

  await t.test('tab phụ hỏi trạng thái khi gia nhập và hiện nhãn Real-time; không tự mở SSE', async () => {
    await withEnv(async (env) => {
      const { tab2, opens2 } = await mountTwoTabs(env);
      assert.match(tab2.container.textContent ?? '', /Real-time/);
      assert.equal(opens2(), 0);
    });
  });

  await t.test('GET bù ở tab chủ được phát sang tab phụ, im lặng (không âm thanh)', async () => {
    await withEnv(async (env) => {
      const { tab1, tab2, api2, failFirstStream } = await mountTwoTabs(env);
      assert.doesNotMatch(tab2.container.textContent ?? '', /Tin 1/);

      failFirstStream.resolve(); // stream của chủ báo 401 -> GET refresh ở chủ -> phát sync
      await settle(60);
      assert.match(tab1.container.textContent ?? '', /Tin 1/);
      assert.match(tab2.container.textContent ?? '', /Tin 1/);
      assert.match(tab2.container.textContent ?? '', /Tin 2/);
      assert.equal(badge(tab2.container), '2');
      assert.equal(api2.getCalls(), 1, 'tab phụ không tự GET thêm');
      assert.equal(env.audioCount(), 0, 'đồng bộ không phát âm thanh');
    });
  });

  await t.test('đọc một mục ở tab phụ → tab chủ cập nhật; đọc hết ở tab chủ → tab phụ cập nhật', async () => {
    await withEnv(async (env) => {
      const { tab1, tab2, api1, api2, failFirstStream } = await mountTwoTabs(env);
      failFirstStream.resolve();
      await settle(60);
      assert.equal(badge(tab1.container), '2');
      assert.equal(badge(tab2.container), '2');

      await act(async () => {
        (tab2.container.querySelector('li') as HTMLElement).click();
      });
      await settle();
      assert.deepEqual(api2.posts, ['/notifications/1/read']);
      assert.equal(badge(tab2.container), '1');
      assert.equal(badge(tab1.container), '1', 'tab chủ nhận sự kiện đã đọc');

      await act(async () => {
        (tab1.container.querySelector('button') as HTMLElement).click();
      });
      await settle();
      assert.deepEqual(api1.posts, ['/notifications/read-all']);
      assert.equal(badge(tab1.container), '0');
      assert.equal(badge(tab2.container), '0', 'tab phụ nhận sự kiện đọc hết');
      assert.equal(env.audioCount(), 0);
    });
  });
});

test('Đổi storage trước lúc cấp khoá A, chỉ mở SSE trong khoá B', async () => {
  await withEnv(async (env) => {
    const scope = () => streamLeader.readNotificationAuthScope(env.storage, 'localhost').scopeName!;
    const a = scope();
    const gate = deferred<void>();
    const blocker = env.locks.request(a, {}, () => gate.promise);
    const opened: unknown[] = [];
    await env.mount(createApi(async () => ({ data: [] })), ({ token, signal }) => {
      opened.push([token, env.locks.held.has(scope())]);
      return pendingUntilAbort(signal);
    });
    assert.equal(env.locks.pending(a), 1);
    env.storage.setItem('user', JSON.stringify({ id: 43 }));
    env.storage.setItem('token', demoSession(43));
    await act(async () => {
      gate.resolve();
      await blocker;
    });
    assert.deepEqual(opened, [[demoSession(43), true]]);
    assert.equal(env.locks.held.has(a), false);
  });
});

test('GET cùng phiên trả ngược thứ tự sau 401, chỉ nhận phản hồi mới nhất', async () => {
  await withEnv(async (env) => {
    const first = deferred<{ data: NotificationItem[] }>();
    const api = createApi(({ n }) => n === 1 ? first.promise : Promise.resolve({ data: [makeItem(1, 'Mới')] }));
    let opens = 0;
    const { container } = await env.mount(api, async ({ signal }) => {
      if (++opens === 1) throw new streamHelper.StreamHttpError(401);
      return pendingUntilAbort(signal);
    });
    assert.equal(api.getCalls(), 2);
    assert.match(container.textContent!, /Mới/);
    await act(async () => first.resolve({ data: [makeItem(2, 'Cũ')] }));
    assert.doesNotMatch(container.textContent!, /Cũ/);
    assert.equal(badge(container), '1');
  });
});

test('GET đủ 50 mục giữ SSE mới và cờ đã đọc khi sync sang tab phụ', async () => {
  await withEnv(async (env) => {
    const pending = deferred<{ data: NotificationItem[] }>();
    let emit!: (item: NotificationItem) => void;
    const leader = await env.mount(createApi(() => pending.promise), ({ signal, onNotification }) => {
      emit = onNotification;
      return pendingUntilAbort(signal);
    });
    const follower = await env.mount(createApi(async () => ({ data: [] })), neverOpens);
    await act(async () => emit({ ...makeItem(51, 'Vừa đến'), created_at: '2026-12-27T11:00:00Z' }));
    await act(async () => follower.container.querySelector('li')!.click());
    const data = Array.from({ length: 50 }, (_, i) => makeItem(i + 1, 'Tin ' + (i + 1)));
    await act(async () => pending.resolve({ data }));
    for (const { container } of [leader, follower]) {
      assert.equal(container.querySelectorAll('li').length, 50);
      assert.match(container.querySelector('li')!.textContent!, /Vừa đến/);
      assert.equal(badge(container), '49');
    }
  });
});

for (const beforeUpdate of [true, false]) {
  test(`Đọc hết từ tab ${beforeUpdate ? 'phụ' : 'chủ'}, SSE ${beforeUpdate ? 'trước' : 'sau'} UPDATE`, { timeout: 5000 }, async () => {
    await withEnv(async (env) => {
      let server = [makeItem(1, 'Ban đầu')];
      const initial = async () => ({ data: server });
      const api = createApi(initial);
      const secondary = createApi(initial);
      const clicked = beforeUpdate ? secondary : api;
      const done = deferred<{ data: unknown }>();
      clicked.setPostImpl(() => done.promise);
      let emit!: (item: NotificationItem) => void;
      const leader = await env.mount(api, ({ signal, onNotification }) => {
        emit = onNotification;
        return pendingUntilAbort(signal);
      });
      const follower = await env.mount(secondary, neverOpens);
      const tab = beforeUpdate ? follower : leader;
      await act(async () => tab.container.querySelector('button')!.click());
      assert.deepEqual(clicked.posts, ['/notifications/read-all']);
      const incoming = makeItem(2, 'Tin mới');
      const update = () => { server = server.map(item => ({ ...item, is_read: true })); };
      if (!beforeUpdate) update();
      server = [incoming, ...server];
      await act(async () => emit(incoming));
      if (beforeUpdate) update();
      await act(async () => done.resolve({ data: {} }));
      assert.equal(api.getCalls(), 2);
      assert.equal(secondary.getCalls(), 1);
      for (const { container } of [leader, follower]) {
        assert.match(container.textContent ?? '', /Tin mới/);
        assert.equal(badge(container), beforeUpdate ? '0' : '1');
      }
    });
  });
}

test('Token B trước khi cấp khoá A, user B ghi sau cùng tenant', { timeout: 5000 }, async () => {
  await withEnv(async (env) => {
    const scope = streamLeader.readNotificationAuthScope(env.storage).scopeName!;
    const gate = deferred<void>();
    const blocker = env.locks.request(scope, {}, () => gate.promise);
    const observer = new env.Channel(scope);
    const messages: unknown[] = [];
    const opened: unknown[] = [];
    try {
      await env.mount(createApi(async () => ({ data: [] })), ({ signal, token, onNotification }) => {
        opened.push(token);
        onNotification(makeItem(1, 'Tin B'));
        return pendingUntilAbort(signal);
      });
      assert.equal(env.locks.pending(scope), 1);
      observer.onmessage = event => messages.push(event.data);
      env.storage.setItem('token', demoSession(43));
      await act(async () => {
        gate.resolve();
        await blocker;
      });
      assert.deepEqual(opened, []);
      assert.deepEqual(messages, []);
      env.storage.setItem('user', JSON.stringify({ id: 43 }));
      await act(async () => {
        env.dom.window.dispatchEvent(new env.dom.window.StorageEvent('storage', { key: 'user' }));
      });
      assert.deepEqual(opened, [demoSession(43)]);
      assert.deepEqual(messages, []);
    } finally {
      gate.resolve();
      observer.close();
    }
  });
});

test('A → B → A trước render khởi động lại phiên đã huỷ', { timeout: 5000 }, async () => {
  await withEnv(async (env) => {
    const streams: Parameters<OpenStreamFn>[0][] = [];
    const { container } = await env.mount(createApi(async () => ({ data: [] })), opts => {
      streams.push(opts);
      return pendingUntilAbort(opts.signal);
    });
    await act(async () => {
      env.storage.setItem('token', demoSession(43));
      env.storage.setItem('user', JSON.stringify({ id: 43 }));
      streams[0].onNotification(makeItem(1, 'Cũ'));
      env.storage.setItem('token', demoSession(42));
      env.storage.setItem('user', JSON.stringify({ id: 42 }));
    });
    assert.equal(streams[0].signal.aborted, true);
    assert.equal(streams.length, 2);
    await act(async () => streams[1].onNotification(makeItem(2, 'Mới')));
    assert.equal(badge(container), '1');
    assert.match(container.textContent ?? '', /Mới/);
    assert.doesNotMatch(container.textContent ?? '', /Cũ/);
  });
});

test('SSE phát lại ID đã đọc không tăng badge hai tab', { timeout: 5000 }, async () => {
  await withEnv(async (env) => {
    const initial = async () => ({ data: [makeItem(1, 'Đã đọc', true)] });
    let emit!: (item: NotificationItem) => void;
    const leader = await env.mount(createApi(initial), ({ signal, onNotification }) => {
      emit = onNotification;
      return pendingUntilAbort(signal);
    });
    const follower = await env.mount(createApi(initial), neverOpens);
    await act(async () => emit(makeItem(1, 'Phát lại', false)));
    for (const { container } of [leader, follower]) {
      assert.match(container.textContent ?? '', /Phát lại/);
      assert.equal(badge(container), '0');
    }
  });
});

test('pagehide, freeze, resume ẩn, pageshow persisted nhường khoá cho tab đang chờ', async () => {
  await withEnv(async (env) => {
    const win = env.dom.window;
    const api = createApi(async () => ({ data: [] }));
    await env.mount(api, neverOpens);
    const [name] = env.locks.held;
    const gate = deferred<void>();
    let acquired = false;
    const other = env.locks.request(name, {}, () => {
      acquired = true;
      return gate.promise;
    });
    assert.equal(env.locks.pending(name), 1);
    env.setHidden(true);
    await act(async () => {
      win.dispatchEvent(new win.Event('pagehide'));
      win.document.dispatchEvent(new win.Event('freeze'));
      win.document.dispatchEvent(new win.Event('resume'));
      win.dispatchEvent(new win.PageTransitionEvent('pageshow', { persisted: true }));
    });
    assert.equal(acquired, true);
    assert.equal(env.locks.pending(name), 0);
    gate.resolve();
    await other;
    assert.equal(env.locks.held.size, 0);
    env.setHidden(false);
    await act(async () => { win.document.dispatchEvent(new win.Event('visibilitychange')); });
    assert.equal(env.locks.held.has(name), true);
    assert.equal(api.getCalls(), 2);
  });
});
