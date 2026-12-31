import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';
import { PUBLIC_AUTH_PATH_RE, PUBLIC_PORTAL_PATH_RE, isPublicAppRoute, readAppSession } from '../authSession.ts';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendSrcDir = path.resolve(__dirname, '../..');

test('authSession public route checks exclude auth/activation/portal routes case-insensitively (F-03, N-05)', () => {
  const publicPaths = [
    '/forgot-password',
    '/forgot-password/',
    '/reset-password',
    '/reset-password/',
    '/activate',
    '/activate/',
    '/portal',
    '/portal/',
    '/portal/quote/123',
    '/Portal/quote/123',
    '/PORTAL/login',
  ];

  for (const p of publicPaths) {
    assert.equal(isPublicAppRoute(p), true, `Expected isPublicAppRoute to be true for ${p}`);
  }
  assert.equal(PUBLIC_AUTH_PATH_RE.test('/activate/'), true);
  assert.equal(PUBLIC_PORTAL_PATH_RE.test('/Portal/quote/123'), true);

  for (const appPath of ['/', '/login', '/sales', '/users', '/reset-password/extra', '/portal-admin']) {
    assert.equal(isPublicAppRoute(appPath), false, `Expected isPublicAppRoute to be false for ${appPath}`);
  }
});

async function loadRealAppBundle() {
  const externalPkgs = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'react-router-dom', 'axios']);
  const reactImport = 'react';
  const antdStub = `
    import React from '${reactImport}';
    const Box = (name) => ({ children, ...props }) => React.createElement('div', { 'data-antd': name }, children);
    export const ConfigProvider = Object.assign(Box('ConfigProvider'), { config: () => {} });
    export const Layout = Object.assign(Box('Layout'), {
      Header: Box('Header'),
      Content: Box('Content'),
      Footer: Box('Footer'),
      Sider: Box('Sider'),
    });
    export const Menu = Box('Menu');
    export const theme = { useToken: () => ({ token: { colorBgContainer: '#fff', borderRadiusLG: 8 } }) };
    export const Button = Box('Button');
    export const Avatar = Box('Avatar');
    export const Dropdown = Box('Dropdown');
    export const Modal = Box('Modal');
    export const Form = Object.assign(Box('Form'), { Item: Box('FormItem'), useForm: () => [{ resetFields: () => {}, submit: () => {} }] });
    export const Input = Object.assign(Box('Input'), { Password: Box('Password') });
    export const message = { success: () => {}, error: () => {}, warning: () => {} };
    export const Alert = Box('Alert');
    export const Drawer = Box('Drawer');
    export const Grid = { useBreakpoint: () => ({ md: true }) };
  `;
  const iconsStub = `
    import React from '${reactImport}';
    const Icon = () => React.createElement('span');
    export default new Proxy({}, { get: () => Icon });
    export const DesktopOutlined = Icon;
    export const PieChartOutlined = Icon;
    export const TeamOutlined = Icon;
    export const ShopOutlined = Icon;
    export const DropboxOutlined = Icon;
    export const CloudOutlined = Icon;
    export const CloudUploadOutlined = Icon;
    export const SettingOutlined = Icon;
    export const UserOutlined = Icon;
    export const LogoutOutlined = Icon;
    export const BankOutlined = Icon;
    export const CalendarOutlined = Icon;
    export const ShoppingCartOutlined = Icon;
    export const QuestionCircleOutlined = Icon;
    export const CodeOutlined = Icon;
    export const MenuOutlined = Icon;
    export const IdcardOutlined = Icon;
    export const LinkOutlined = Icon;
    export const RocketOutlined = Icon;
    export const FacebookOutlined = Icon;
    export const NotificationOutlined = Icon;
    export const FolderOutlined = Icon;
    export const MessageOutlined = Icon;
    export const GlobalOutlined = Icon;
    export const PrinterOutlined = Icon;
    export const ExperimentOutlined = Icon;
    export const RobotOutlined = Icon;
    export const SafetyCertificateOutlined = Icon;
    export const AlertOutlined = Icon;
    export const BarChartOutlined = Icon;
  `;

  const stubPlugin: esbuild.Plugin = {
    name: 'test-stubs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (externalPkgs.has(args.path)) {
          return { path: pathToFileURL(require.resolve(args.path)).href, external: true };
        }
        if (args.path === 'antd') {
          return { path: 'antd-stub', namespace: 'stub' };
        }
        if (args.path === '@ant-design/icons') {
          return { path: 'icons-stub', namespace: 'stub' };
        }
        if (args.resolveDir && (args.path.startsWith('./pages/') || args.path.startsWith('./components/'))) {
          return { path: path.basename(args.path), namespace: 'ui-stub' };
        }
        return null;
      });
      build.onLoad({ filter: /^antd-stub$/, namespace: 'stub' }, () => ({ contents: antdStub, loader: 'js', resolveDir: frontendSrcDir }));
      build.onLoad({ filter: /^icons-stub$/, namespace: 'stub' }, () => ({ contents: iconsStub, loader: 'js', resolveDir: frontendSrcDir }));
      build.onLoad({ filter: /.*/, namespace: 'ui-stub' }, (args) => ({
        contents: `
          import React from '${reactImport}';
          export default function StubPage() { React.useLayoutEffect(() => {
            if ('${args.path}' === 'PortalQuotePage') window.dispatchEvent(new Event('n05:portal-committed'));
          }, []);
          return React.createElement('div', { 'data-page': '${args.path}' }, '${args.path}'); }
          export const LanguageSwitcher = () => null;
        `,
        loader: 'js',
        resolveDir: frontendSrcDir,
      }));
    },
  };

  const result = await esbuild.build({
    stdin: {
      contents: `
        export { default as App } from './App.tsx';
        export { default as api } from './utils/api.ts';
        export { resetEntitlementsCache } from './hooks/useEntitlements.ts';
        export { resetSubscriptionCache } from './hooks/useSubscription.tsx';
      `,
      resolveDir: frontendSrcDir,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'transform',
    define: {
      'import.meta.env.DEV': 'false',
      'import.meta.env.VITE_API_URL': '""',
    },
    plugins: [stubPlugin],
  });

  const code = result.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  return mod;
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 40));
// Chờ có điều kiện (trang lazy-load có thể chậm trên CI) thay vì số lần flush cố định
async function waitFor<T>(probe: () => T | null | undefined, timeoutMs = 3000): Promise<T | null | undefined> {
  const deadline = Date.now() + timeoutMs;
  let value = probe();
  while (!value && Date.now() < deadline) {
    await flush();
    value = probe();
  }
  return value;
}

function installDom(urlStr: string, storageInit: Record<string, string>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: urlStr,
  });
  let currentHref = urlStr;
  const storageMap = new Map<string, string>(Object.entries(storageInit));
  const localStorageMock = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
    removeItem: (k: string) => { storageMap.delete(k); },
    clear: () => { storageMap.clear(); },
  };
  const locationMock = {
    get href() { return currentHref; },
    set href(v: string) { currentHref = v.startsWith('http') ? v : new URL(v, currentHref).href; },
    get pathname() { return new URL(currentHref).pathname; },
    get hash() { return new URL(currentHref).hash; },
    get search() { return new URL(currentHref).search; },
    assign(v: string) { this.href = v; },
    replace(v: string) { this.href = v; },
  };

  Object.defineProperty(dom.window, 'localStorage', { value: localStorageMock, configurable: true });
  Object.defineProperty(dom.window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    configurable: true,
  });

  const origPushState = dom.window.history.pushState.bind(dom.window.history);
  dom.window.history.pushState = (state: any, title: string, url?: string | URL | null) => {
    origPushState(state, title, url);
    currentHref = dom.window.location.href;
  };

  const windowProxy = new Proxy({} as any, {
    get(_target, prop) {
      if (prop === 'location') return locationMock;
      if (prop === 'localStorage') return localStorageMock;
      const val = Reflect.get(dom.window, prop, dom.window);
      return typeof val === 'function' ? val.bind(dom.window) : val;
    },
    set(_target, prop, value) {
      return Reflect.set(dom.window, prop, value, dom.window);
    },
    has(_target, prop) {
      return prop in dom.window;
    },
  });

  const prev = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    navigator: (globalThis as any).navigator,
    localStorage: (globalThis as any).localStorage,
    Event: (globalThis as any).Event,
  };
  Object.assign(globalThis, {
    window: windowProxy,
    document: dom.window.document,
    localStorage: localStorageMock,
    Event: dom.window.Event,
  });
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });

  return {
    dom,
    storageMap,
    getHref: () => currentHref,
    cleanup: () => {
      dom.window.close();
      Object.assign(globalThis, {
        window: prev.window,
        document: prev.document,
        localStorage: prev.localStorage,
        Event: prev.Event,
      });
      Object.defineProperty(globalThis, 'navigator', { value: prev.navigator, configurable: true });
    },
  };
}

test('Mounting real App/AppShell on /Portal/quote/123#demo with expired JWT skips auth APIs, avoids 401 redirect, and allows navigating to /login (N-05)', async () => {
  const { App, api, resetEntitlementsCache, resetSubscriptionCache } = await loadRealAppBundle();
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');

  const env = installDom('https://example.com/Portal/quote/123#demo', {
    token: 'expired-jwt-token',
    user: JSON.stringify({ id: 1, username: 'demo', permissions: [] }),
  });

  const requestedUrls: string[] = [];
  const origAdapter = api.defaults.adapter;
  api.defaults.adapter = async (config: any) => {
    requestedUrls.push(config.url);
    if (config.url === '/public/meta') {
      return { status: 200, statusText: 'OK', data: { isDemo: false }, headers: {}, config };
    }
    const err: any = new Error('Request failed with status code 401');
    err.config = config;
    err.response = { status: 401, statusText: 'Unauthorized', data: { message: 'Unauthorized' }, headers: {}, config };
    throw err;
  };

  resetEntitlementsCache();
  resetSubscriptionCache();
  const root = createRoot(env.dom.window.document.getElementById('root')!);

  try {
    const authEndpoints = ['/auth/me', '/me/entitlements', '/system/subscription', '/alerts/summary'];
    let portal: { href: string; token: string | undefined } | undefined;
    env.dom.window.addEventListener('n05:portal-committed', () => {
      portal = { href: env.getHref(), token: env.storageMap.get('token') };
      // Change the URL before mount effects run, then notify the router after its listener is installed.
      env.dom.window.history.pushState({}, '', '/login');
      queueMicrotask(() => {
        React.startTransition(() => {
          env.dom.window.dispatchEvent(new env.dom.window.PopStateEvent('popstate'));
        });
      });
    }, { once: true });
    root.render(React.createElement(App));

    assert.ok(await waitFor(() => portal, 15_000), 'Expected the public portal page to commit');
    assert.equal(portal!.href, 'https://example.com/Portal/quote/123#demo');
    assert.equal(portal!.token, 'expired-jwt-token');
    assert.ok(await waitFor(
      () => env.dom.window.document.querySelector('[data-page="LoginPage"]'), 15_000,
    ), `Expected LoginPage at ${env.getHref()}, requests: ${JSON.stringify(requestedUrls)}`);
    assert.deepEqual(requestedUrls.filter((url) => authEndpoints.includes(url)), []);
    assert.equal(env.storageMap.get('token'), 'expired-jwt-token');
  } finally {
    root.unmount();
    await flush();
    api.defaults.adapter = origAdapter;
    env.cleanup();
  }

  // On non-public /sales, mounting App DOES fire auth API calls and hits real 401 interceptor -> clears session and redirects to /login
  const salesEnv = installDom('https://example.com/sales', {
    token: 'expired-jwt-token',
    user: JSON.stringify({ id: 1, username: 'demo', permissions: [] }),
  });

  const salesRequested: string[] = [];
  api.defaults.adapter = async (config: any) => {
    salesRequested.push(config.url);
    if (config.url === '/public/meta') {
      return { status: 200, statusText: 'OK', data: { isDemo: false }, headers: {}, config };
    }
    const err: any = new Error('Request failed with status code 401');
    err.config = config;
    err.response = { status: 401, statusText: 'Unauthorized', data: { message: 'Unauthorized' }, headers: {}, config };
    throw err;
  };
  resetEntitlementsCache();
  resetSubscriptionCache();
  const salesRoot = createRoot(salesEnv.dom.window.document.getElementById('root')!);
  try {
    salesRoot.render(React.createElement(App));
    for (let i = 0; i < 10 && salesEnv.getHref() !== 'https://example.com/login'; i++) {
      await flush();
    }

    assert.ok(
      salesRequested.some((u) => ['/auth/me', '/me/entitlements', '/system/subscription'].includes(u)),
      `Expected authenticated route /sales to trigger auth API calls, got: ${JSON.stringify(salesRequested)}`,
    );
    assert.equal(salesEnv.storageMap.get('token'), undefined, 'Expected 401 interceptor to clear token');
    assert.equal(salesEnv.getHref(), 'https://example.com/login');
  } finally {
    salesRoot.unmount();
    await flush();
    api.defaults.adapter = origAdapter;
    salesEnv.cleanup();
  }

  assert.deepEqual(readAppSession('/sales', { getItem: (k) => (k === 'token' ? 't' : '{"id":1}') }), { user: '{"id":1}' });
  assert.equal(readAppSession('/Portal/quote/123', { getItem: () => 't' }), null);
});
