import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as streamHelper from '../../utils/notificationStreamHelper.ts';
import * as streamLeader from '../../utils/notificationStreamLeader.ts';

const noop = () => {};

function createStorageMock(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

async function setupHeaderNotifications(
  openNotificationStreamImpl: typeof streamHelper.openNotificationStream,
) {
  const source = await readFile(new URL('../HeaderNotifications.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const { createElement } = React;
  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const antd = {
    Badge: Box,
    Popover: Box,
    List: Object.assign(Box, { Item: Object.assign(Box, { Meta: Box }) }),
    Avatar: Box,
    Button: Box,
    Typography: { Text: Box },
    Empty: Object.assign(Box, { PRESENTED_IMAGE_SIMPLE: 'simple' }),
    Spin: Box,
  };
  const icons = {
    BellOutlined: Box,
    CheckCircleOutlined: Box,
    InfoCircleOutlined: Box,
    WarningOutlined: Box,
  };
  const dayjsMock = Object.assign(() => ({ fromNow: () => 'vừa xong' }), {
    extend: noop,
  });

  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    'react-router-dom': { useNavigate: () => noop },
    '../utils/api': { get: async () => ({ data: [] }), post: async () => ({ data: {} }) },
    '../config': { API_URL: 'http://localhost:3999/api' },
    dayjs: dayjsMock,
    'dayjs/plugin/relativeTime': {},
    '../utils/notificationStreamHelper': {
      ...streamHelper,
      openNotificationStream: openNotificationStreamImpl,
    },
    '../utils/notificationStreamLeader': streamLeader,
  };

  const compiled = { exports: { default: null } };
  new Function('module', 'require', code)(compiled, (id: string) => {
    if (!(id in modules)) {
      throw new Error(`Unexpected module import in test: ${id}`);
    }
    return modules[id];
  });

  return compiled.exports.default as unknown as React.ComponentType;
}

async function withDomEnv(
  run: (ctx: {
    dom: JSDOM;
    errorLogs: unknown[][];
    warnLogs: unknown[][];
  }) => Promise<void>,
) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const globals = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
    localStorage?: Storage;
    window?: Window & typeof globalThis;
    document?: Document;
  };
  const prevAct = globals.IS_REACT_ACT_ENVIRONMENT;
  const prevWindow = globals.window;
  const prevDocument = globals.document;
  const prevLocalStorage = globals.localStorage;
  const prevConsoleError = console.error;
  const prevConsoleWarn = console.warn;

  const errorLogs: unknown[][] = [];
  const warnLogs: unknown[][] = [];
  console.error = (...args: unknown[]) => errorLogs.push(args);
  console.warn = (...args: unknown[]) => warnLogs.push(args);

  globals.window = dom.window as unknown as Window & typeof globalThis;
  globals.document = dom.window.document;
  globals.localStorage = createStorageMock({
    user: JSON.stringify({ id: 42 }),
  }) as unknown as Storage;
  globals.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    await run({ dom, errorLogs, warnLogs });
  } finally {
    console.error = prevConsoleError;
    console.warn = prevConsoleWarn;
    if (prevWindow === undefined) Reflect.deleteProperty(globals, 'window');
    else globals.window = prevWindow;
    if (prevDocument === undefined) Reflect.deleteProperty(globals, 'document');
    else globals.document = prevDocument;
    if (prevLocalStorage === undefined) Reflect.deleteProperty(globals, 'localStorage');
    else globals.localStorage = prevLocalStorage;
    globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

test('HeaderNotifications does not call console.error when stream is aborted on unmount, pagehide, or AbortError', async (t) => {
  await t.test('unmount aborts active stream without calling console.error', async () => {
    await withDomEnv(async ({ dom, errorLogs, warnLogs }) => {
      let capturedSignal: AbortSignal | undefined;
      const HeaderNotifications = await setupHeaderNotifications(({ signal }) => {
        capturedSignal = signal;
        return new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new DOMException('The user aborted a request.', 'AbortError'));
          });
        });
      });

      const root = createRoot(dom.window.document.getElementById('root')!);
      await act(async () => {
        root.render(React.createElement(HeaderNotifications));
      });
      assert.equal(capturedSignal?.aborted, false);

      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });

      assert.equal(capturedSignal?.aborted, true);
      assert.equal(errorLogs.length, 0);
      assert.equal(warnLogs.length, 0);
    });
  });

  await t.test('pagehide navigation aborts stream without calling console.error', async () => {
    await withDomEnv(async ({ dom, errorLogs, warnLogs }) => {
      let capturedSignal: AbortSignal | undefined;
      const HeaderNotifications = await setupHeaderNotifications(({ signal }) => {
        capturedSignal = signal;
        return new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new TypeError('Failed to fetch'));
          });
        });
      });

      const root = createRoot(dom.window.document.getElementById('root')!);
      await act(async () => {
        root.render(React.createElement(HeaderNotifications));
      });

      await act(async () => {
        dom.window.dispatchEvent(new dom.window.Event('pagehide'));
        await Promise.resolve();
      });

      assert.equal(capturedSignal?.aborted, true);
      assert.equal(errorLogs.length, 0);
      assert.equal(warnLogs.length, 0);

      await act(async () => {
        root.unmount();
      });
    });
  });

  await t.test('AbortError from stream rejects without calling console.error even before unmount', async () => {
    await withDomEnv(async ({ dom, errorLogs, warnLogs }) => {
      const HeaderNotifications = await setupHeaderNotifications(async () => {
        throw new DOMException('BodyStreamBuffer was aborted', 'AbortError');
      });

      const root = createRoot(dom.window.document.getElementById('root')!);
      await act(async () => {
        root.render(React.createElement(HeaderNotifications));
        await Promise.resolve();
      });

      assert.equal(errorLogs.length, 0);
      assert.equal(warnLogs.length, 0);

      await act(async () => {
        root.unmount();
      });
    });
  });

  await t.test('transient network error logs console.warn instead of console.error', async () => {
    await withDomEnv(async ({ dom, errorLogs, warnLogs }) => {
      const HeaderNotifications = await setupHeaderNotifications(async () => {
        throw new TypeError('Failed to fetch');
      });

      const root = createRoot(dom.window.document.getElementById('root')!);
      await act(async () => {
        root.render(React.createElement(HeaderNotifications));
        await Promise.resolve();
      });

      assert.equal(warnLogs.length, 1);
      assert.equal(errorLogs.length, 0);

      await act(async () => {
        root.unmount();
      });
    });
  });

  await t.test('non-transient HTTP 404 stream error still calls console.error', async () => {
    await withDomEnv(async ({ dom, errorLogs, warnLogs }) => {
      const HeaderNotifications = await setupHeaderNotifications(async () => {
        throw new streamHelper.StreamHttpError(404);
      });

      const root = createRoot(dom.window.document.getElementById('root')!);
      await act(async () => {
        root.render(React.createElement(HeaderNotifications));
        await Promise.resolve();
      });

      assert.equal(errorLogs.length, 1);
      assert.equal(warnLogs.length, 0);

      await act(async () => {
        root.unmount();
      });
    });
  });
});
