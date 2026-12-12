import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import * as esbuild from 'esbuild';
import {
    findProductionOrdersForPlan,
    getCurrentStepIndex,
    getWorkOrderStepAntdStatus,
    normalizeProductionOrders,
    normalizeWorkOrders,
    resolveProductionStatusError,
    sortWorkOrderSteps,
} from '../productionStatusHelpers.ts';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendSrcDir = path.resolve(__dirname, '../../../');

async function loadProductionStatusTabBundle() {
    const externalPkgs = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'react-router-dom', 'axios']);
    const antdStub = `
        import React from 'react';
        export const Alert = ({ type, message, description, action }) =>
            React.createElement('div', { 'data-antd': 'Alert', 'data-type': type },
                React.createElement('div', { 'data-alert-message': 'true' }, message),
                description ? React.createElement('div', { 'data-alert-description': 'true' }, description) : null,
                action ? React.createElement('div', { 'data-alert-action': 'true' }, action) : null
            );
        export const Button = ({ children, onClick, disabled, ...rest }) =>
            React.createElement('button', { type: 'button', onClick, disabled, 'data-antd': 'Button' }, children);
        export const Card = ({ title, children }) =>
            React.createElement('div', { 'data-antd': 'Card' },
                React.createElement('div', { 'data-card-title': 'true' }, title),
                React.createElement('div', { 'data-card-body': 'true' }, children)
            );
        export const Steps = ({ items = [], current }) =>
            React.createElement('div', { 'data-antd': 'Steps', 'data-current': String(current) },
                items.map((item, idx) =>
                    React.createElement('div', { key: idx, 'data-step-status': item.status },
                        React.createElement('span', { 'data-step-title': 'true' }, item.title),
                        item.description
                    )
                )
            );
        export const Spin = () => React.createElement('div', { 'data-antd': 'Spin' }, 'Loading...');
        export const Space = ({ children }) => React.createElement('div', { 'data-antd': 'Space' }, children);
        export const Tag = ({ children }) => React.createElement('span', { 'data-antd': 'Tag' }, children);
        export const Popconfirm = ({ children }) => React.createElement('span', { 'data-antd': 'Popconfirm' }, children);
        export const message = { success: () => {}, error: () => {}, warning: () => {} };
    `;
    const iconsStub = `
        import React from 'react';
        const Icon = () => React.createElement('span');
        export const DeleteOutlined = Icon;
        export const PlusOutlined = Icon;
    `;

    const stubPlugin: esbuild.Plugin = {
        name: 'production-status-test-stubs',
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
                return null;
            });
            build.onLoad({ filter: /^antd-stub$/, namespace: 'stub' }, () => ({
                contents: antdStub,
                loader: 'js',
                resolveDir: frontendSrcDir,
            }));
            build.onLoad({ filter: /^icons-stub$/, namespace: 'stub' }, () => ({
                contents: iconsStub,
                loader: 'js',
                resolveDir: frontendSrcDir,
            }));
        },
    };

    const result = await esbuild.build({
        stdin: {
            contents: `
                export { default as ProductionStatusTab } from './components/planning/ProductionStatusTab.tsx';
                export { default as api } from './utils/api.ts';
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
    return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

async function waitFor<T>(probe: () => T | null | undefined, timeoutMs = 4000): Promise<T | null | undefined> {
    const deadline = Date.now() + timeoutMs;
    let value = probe();
    while (!value && Date.now() < deadline) {
        await flush();
        value = probe();
    }
    return value;
}

function installDom(permissions: Array<Record<string, unknown>>) {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
        url: 'https://example.com/planning',
    });
    const storageMap = new Map<string, string>([
        ['token', 'test-token'],
        ['user', JSON.stringify({ id: 1, username: 'planner', permissions })],
    ]);
    const localStorageMock = {
        getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
        setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
        removeItem: (k: string) => { storageMap.delete(k); },
        clear: () => { storageMap.clear(); },
    };

    Object.defineProperty(dom.window, 'localStorage', { value: localStorageMock, configurable: true });
    Object.defineProperty(dom.window, 'matchMedia', {
        value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
        configurable: true,
    });

    const prev = {
        window: (globalThis as any).window,
        document: (globalThis as any).document,
        navigator: (globalThis as any).navigator,
        localStorage: (globalThis as any).localStorage,
        Event: (globalThis as any).Event,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        localStorage: localStorageMock,
        Event: dom.window.Event,
    });
    Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });

    return {
        dom,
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

const fullProductionPerms = [
    {
        module_code: 'PRODUCTION',
        can_view: true,
        can_create: true,
        can_update: true,
        can_delete: true,
        view_cost_price: false,
    },
];

describe('productionStatusHelpers', () => {
    it('normalizes work order arrays and wrapped payloads safely', () => {
        const wo = { id: 10, code: 'WO-001', product_sku: 'SKU-A', steps: [] };
        assert.deepEqual(normalizeWorkOrders([wo]), [wo]);
        assert.deepEqual(normalizeWorkOrders({ workOrders: [wo] }), [wo]);
        assert.deepEqual(normalizeWorkOrders(null), []);
        assert.deepEqual(normalizeWorkOrders({}), []);
    });

    it('normalizes production orders and matches active orders by planId', () => {
        const orders = [
            { id: 1, code: 'LSX-01', pfo_id: 5, status: 'PLANNED' },
            { id: 2, code: 'LSX-02', pfo_id: 5, status: 'CANCELLED' },
            { id: 3, code: 'LSX-03', pfo: { id: 8 }, status: 'IN_PROGRESS' },
        ];
        assert.equal(normalizeProductionOrders(orders).length, 3);
        assert.equal(normalizeProductionOrders({ orders }).length, 3);
        assert.deepEqual(findProductionOrdersForPlan(orders, 5).map((o) => o.code), ['LSX-01']);
        assert.deepEqual(findProductionOrdersForPlan(orders, 8).map((o) => o.code), ['LSX-03']);
        assert.deepEqual(findProductionOrdersForPlan(orders, 99), []);
    });

    it('resolves 403, 404, 5xx load errors distinctly', () => {
        const err403 = resolveProductionStatusError({ response: { status: 403, data: {} } });
        assert.equal(err403.status, 403);
        assert.ok(err403.title.includes('403'));

        const err404 = resolveProductionStatusError({ response: { status: 404, data: {} } });
        assert.equal(err404.status, 404);
        assert.ok(err404.title.includes('404'));

        const err500 = resolveProductionStatusError({ response: { status: 500, data: {} } });
        assert.equal(err500.status, 500);
        assert.ok(err500.title.includes('500'));
    });

    it('sorts work order steps by order_index ascending without mutating input', () => {
        const input = [
            { id: 3, step_name: 'Đóng gói', order_index: 3, status: 'PENDING' },
            { id: 1, step_name: 'Cắt vải', order_index: 1, status: 'COMPLETED' },
            { id: 2, step_name: 'May', order_index: 2, status: 'IN_PROGRESS' },
        ];
        const sorted = sortWorkOrderSteps(input);
        assert.deepEqual(sorted.map((s) => s.id), [1, 2, 3]);
        assert.deepEqual(input.map((s) => s.id), [3, 1, 2]);
        assert.deepEqual(sortWorkOrderSteps(undefined), []);
    });

    it('maps step status and computes current step index', () => {
        assert.equal(getWorkOrderStepAntdStatus('COMPLETED'), 'finish');
        assert.equal(getWorkOrderStepAntdStatus('IN_PROGRESS'), 'process');
        assert.equal(getWorkOrderStepAntdStatus('PENDING'), 'wait');

        assert.equal(getCurrentStepIndex([]), 0);
        assert.equal(
            getCurrentStepIndex([
                { id: 1, step_name: 'A', order_index: 1, status: 'COMPLETED' },
                { id: 2, step_name: 'B', order_index: 2, status: 'IN_PROGRESS' },
            ]),
            1,
        );
        assert.equal(
            getCurrentStepIndex([
                { id: 1, step_name: 'A', order_index: 1, status: 'COMPLETED' },
                { id: 2, step_name: 'B', order_index: 2, status: 'COMPLETED' },
            ]),
            2,
        );
    });
});

describe('ProductionStatusTab component API flow', () => {
    it('200 empty without LSX shows Create button, and reload after LSX creation runs once without looping', async () => {
        const { ProductionStatusTab, api } = await loadProductionStatusTabBundle();
        const React = await import('react');
        const { createRoot } = await import('react-dom/client');
        const { MemoryRouter } = await import('react-router-dom');

        const env = installDom(fullProductionPerms);
        const origAdapter = api.defaults.adapter;
        const requestedUrls: string[] = [];
        let phase: 'empty' | 'created_no_wo' = 'empty';

        api.defaults.adapter = async (config: any) => {
            requestedUrls.push(config.url);
            if (config.url === '/production/work-orders/plan/10') {
                return { status: 200, statusText: 'OK', data: [], headers: {}, config };
            }
            if (config.url === '/production/orders') {
                assert.deepEqual(config.params, { pfo_id: 10 });
                const data = phase === 'empty'
                    ? []
                    : [{ id: 55, code: 'LSX-261207-01', pfo_id: 10, status: 'PLANNED' }];
                return { status: 200, statusText: 'OK', data, headers: {}, config };
            }
            throw new Error(`Unexpected API call: ${config.url}`);
        };

        const root = createRoot(env.dom.window.document.getElementById('root')!);
        try {
            const renderTab = (refreshKey: number) => {
                root.render(
                    React.createElement(
                        MemoryRouter,
                        null,
                        React.createElement(ProductionStatusTab, {
                            planId: 10,
                            refreshKey,
                            onCreateProductionOrder: async () => {
                                phase = 'created_no_wo';
                            },
                        }),
                    ),
                );
            };

            renderTab(0);
            const createBtn = await waitFor(() =>
                Array.from(env.dom.window.document.querySelectorAll('button')).find((b) =>
                    b.textContent?.includes('Tạo Lệnh SX'),
                ),
            );
            assert.ok(createBtn, 'Expected "Tạo Lệnh SX" button on 200 empty response');
            assert.ok(env.dom.window.document.body.textContent?.includes('Kế hoạch này chưa có Lệnh Sản Xuất / WorkOrder'));
            assert.deepEqual(requestedUrls, ['/production/work-orders/plan/10', '/production/orders']);

            // Trigger async create -> reloads once, does not loop
            createBtn!.click();
            const routingAlert = await waitFor(() =>
                env.dom.window.document.body.textContent?.includes('Lệnh SX đã tạo nhưng sản phẩm chưa có quy trình công đoạn')
                    ? true
                    : null,
            );
            assert.ok(routingAlert);
            await flush();
            assert.deepEqual(requestedUrls, [
                '/production/work-orders/plan/10',
                '/production/orders',
                '/production/work-orders/plan/10',
                '/production/orders',
            ]);
            const buttonsAfter = Array.from(env.dom.window.document.querySelectorAll('button')).filter((b) =>
                b.textContent?.includes('Tạo Lệnh SX'),
            );
            assert.equal(buttonsAfter.length, 0, 'Must hide Create button once LSX exists');

            // Incrementing refreshKey (e.g. after PlanningPage finishes creating LSX) triggers exactly 1 reload
            renderTab(1);
            await flush();
            await flush();
            assert.deepEqual(requestedUrls, [
                '/production/work-orders/plan/10',
                '/production/orders',
                '/production/work-orders/plan/10',
                '/production/orders',
                '/production/work-orders/plan/10',
                '/production/orders',
            ]);
        } finally {
            root.unmount();
            await flush();
            api.defaults.adapter = origAdapter;
            env.cleanup();
        }
    });

    it('403 / 404 / 500 show corresponding error notice and never show Create button', async () => {
        const { ProductionStatusTab, api } = await loadProductionStatusTabBundle();
        const React = await import('react');
        const { createRoot } = await import('react-dom/client');
        const { MemoryRouter } = await import('react-router-dom');

        for (const status of [403, 404, 500]) {
            const env = installDom(fullProductionPerms);
            const origAdapter = api.defaults.adapter;
            const requestedUrls: string[] = [];

            api.defaults.adapter = async (config: any) => {
                requestedUrls.push(config.url);
                const err: any = new Error(`HTTP ${status}`);
                err.config = config;
                err.response = {
                    status,
                    statusText: 'Error',
                    data: status === 403 ? { message: 'Forbidden resource' } : {},
                    headers: {},
                    config,
                };
                throw err;
            };

            const origConsoleError = console.error;
            console.error = () => {};
            const root = createRoot(env.dom.window.document.getElementById('root')!);
            try {
                root.render(
                    React.createElement(
                        MemoryRouter,
                        null,
                        React.createElement(ProductionStatusTab, {
                            planId: 10,
                            onCreateProductionOrder: () => {},
                        }),
                    ),
                );
                const alertEl = await waitFor(() =>
                    env.dom.window.document.querySelector('[data-antd="Alert"][data-type="error"]'),
                );
                assert.ok(alertEl, `Expected error Alert for HTTP ${status}`);
                assert.ok(
                    alertEl!.textContent?.includes(String(status)),
                    `Expected HTTP ${status} status in alert: ${alertEl!.textContent}`,
                );
                assert.equal(
                    env.dom.window.document.body.textContent?.includes('Tạo Lệnh SX'),
                    false,
                    `Must not show "Tạo Lệnh SX" on HTTP ${status}`,
                );
                assert.equal(
                    env.dom.window.document.body.textContent?.includes('Kế hoạch này chưa có Lệnh Sản Xuất'),
                    false,
                    `Must not show empty state on HTTP ${status}`,
                );
                assert.deepEqual(requestedUrls, ['/production/work-orders/plan/10']);
            } finally {
                console.error = origConsoleError;
                root.unmount();
                await flush();
                api.defaults.adapter = origAdapter;
                env.cleanup();
            }
        }
    });

    it('already has LSX with 0 WO hides Create button and shows routing guidance + /routes link', async () => {
        const { ProductionStatusTab, api } = await loadProductionStatusTabBundle();
        const React = await import('react');
        const { createRoot } = await import('react-dom/client');
        const { MemoryRouter } = await import('react-router-dom');

        const env = installDom(fullProductionPerms);
        const origAdapter = api.defaults.adapter;
        const requestedUrls: string[] = [];

        api.defaults.adapter = async (config: any) => {
            requestedUrls.push(config.url);
            if (config.url === '/production/work-orders/plan/22') {
                return { status: 200, statusText: 'OK', data: [], headers: {}, config };
            }
            if (config.url === '/production/orders') {
                assert.deepEqual(config.params, { pfo_id: 22 });
                return {
                    status: 200,
                    statusText: 'OK',
                    data: [{ id: 88, code: 'LSX-NO-ROUTE', pfo_id: 22, status: 'PLANNED' }],
                    headers: {},
                    config,
                };
            }
            throw new Error(`Unexpected API call: ${config.url}`);
        };

        const root = createRoot(env.dom.window.document.getElementById('root')!);
        try {
            root.render(
                React.createElement(
                    MemoryRouter,
                    null,
                    React.createElement(ProductionStatusTab, {
                        planId: 22,
                        onCreateProductionOrder: () => {},
                    }),
                ),
            );

            const warningEl = await waitFor(() =>
                env.dom.window.document.querySelector('[data-antd="Alert"][data-type="warning"]'),
            );
            assert.ok(warningEl, 'Expected warning Alert when LSX exists without WO');
            assert.ok(warningEl!.textContent?.includes('Lệnh SX đã tạo nhưng sản phẩm chưa có quy trình công đoạn'));
            assert.ok(warningEl!.textContent?.includes('LSX-NO-ROUTE'));
            const routeLink = warningEl!.querySelector('a[href="/routes"]');
            assert.ok(routeLink, 'Expected link to /routes routing screen');
            assert.equal(env.dom.window.document.body.textContent?.includes('Tạo Lệnh SX'), false);
            assert.deepEqual(requestedUrls, ['/production/work-orders/plan/22', '/production/orders']);
        } finally {
            root.unmount();
            await flush();
            api.defaults.adapter = origAdapter;
            env.cleanup();
        }
    });

    it('renders WorkOrder cards and steps when WO list is non-empty', async () => {
        const { ProductionStatusTab, api } = await loadProductionStatusTabBundle();
        const React = await import('react');
        const { createRoot } = await import('react-dom/client');
        const { MemoryRouter } = await import('react-router-dom');

        const env = installDom(fullProductionPerms);
        const origAdapter = api.defaults.adapter;
        const requestedUrls: string[] = [];

        api.defaults.adapter = async (config: any) => {
            requestedUrls.push(config.url);
            if (config.url === '/production/work-orders/plan/33') {
                return {
                    status: 200,
                    statusText: 'OK',
                    data: [
                        {
                            id: 101,
                            code: 'WO-LSX-01',
                            product_sku: 'SKU-DEMO-01',
                            production_order: { id: 77, code: 'LSX-01' },
                            steps: [
                                { id: 2, step_name: 'May', order_index: 2, status: 'IN_PROGRESS', assigned_to: 'Xưởng B' },
                                { id: 1, step_name: 'Cắt vải', order_index: 1, status: 'COMPLETED', assigned_to: 'Xưởng A' },
                            ],
                        },
                    ],
                    headers: {},
                    config,
                };
            }
            throw new Error(`Unexpected API call: ${config.url}`);
        };

        const root = createRoot(env.dom.window.document.getElementById('root')!);
        try {
            root.render(
                React.createElement(
                    MemoryRouter,
                    null,
                    React.createElement(ProductionStatusTab, {
                        planId: 33,
                        onCreateProductionOrder: () => {},
                    }),
                ),
            );

            const card = await waitFor(() => env.dom.window.document.querySelector('[data-antd="Card"]'));
            assert.ok(card, 'Expected WorkOrder Card when WO exists');
            assert.ok(card!.textContent?.includes('SKU-DEMO-01'));
            assert.ok(card!.textContent?.includes('WO #101: WO-LSX-01'));
            assert.ok(card!.textContent?.includes('LSX #77: LSX-01'));
            const stepTitles = Array.from(card!.querySelectorAll('[data-step-title="true"]')).map((n) => n.textContent);
            assert.deepEqual(stepTitles, ['Cắt vải', 'May']);
            assert.equal(env.dom.window.document.body.textContent?.includes('Tạo Lệnh SX'), false);
            assert.deepEqual(requestedUrls, ['/production/work-orders/plan/33']);
        } finally {
            root.unmount();
            await flush();
            api.defaults.adapter = origAdapter;
            env.cleanup();
        }
    });
});
