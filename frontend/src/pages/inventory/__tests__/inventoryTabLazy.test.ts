import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as tabState from '../inventoryTabState.ts';
import * as stateGuards from '../../../utils/stateGuards.ts';
import * as lookups from '../../../utils/lookups.ts';
import * as receiptQuantity from '../../../utils/receiptQuantity.ts';
import * as inventoryStockValue from '../../../utils/inventoryStockValue.ts';
import * as paymentRequestId from '../../../utils/paymentRequestId.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

function createDeferred<T = any>() {
    let resolve!: (val: T) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

test('inventoryTabState helpers handle tab resources, badge skipping, and count parsing', () => {
    assert.deepEqual(
        tabState.getTabRequiredResources('ALL_STOCKS', { canViewPurchasing: true, canViewPlanning: true }),
        [],
    );
    assert.deepEqual(
        tabState.getTabRequiredResources('KHO_TP', { canViewPurchasing: true, canViewPlanning: true }),
        [],
    );
    assert.deepEqual(
        tabState.getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing: true, canViewPlanning: true }),
        ['goodsIssues', 'suppliers', 'purchaseOrders', 'productionPlans'],
    );
    assert.deepEqual(
        tabState.getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing: false, canViewPlanning: false }),
        ['goodsIssues', 'suppliers', 'purchaseReferences'],
    );
    assert.deepEqual(
        tabState.getTabRequiredResources('RECEIPTS', { canViewPurchasing: false, canViewPlanning: true }),
        ['pendingReceipts', 'purchaseReferences'],
    );

    assert.equal(tabState.getBadgesToFetchForTab('ALL_STOCKS').length, 6);
    assert.ok(!tabState.getBadgesToFetchForTab('RECEIPTS').includes('RECEIPTS'));
    assert.ok(!tabState.getBadgesToFetchForTab('EXPORT_REQUESTS').includes('EXPORT_REQUESTS'));
    assert.ok(!tabState.getBadgesToFetchForTab('GOODS_ISSUE').includes('GOODS_ISSUE'));

    assert.equal(tabState.parseCountResponse({ count: 5 }), 5);
    assert.equal(tabState.parseCountResponse({ count: 0 }), 0);
    assert.equal(tabState.parseCountResponse({}), null);
    assert.equal(tabState.parseCountResponse(null), null);
    assert.equal(tabState.parseCountResponse({ count: '5' }), null);

    assert.equal(tabState.shouldFetchResource({ loaded: false, loading: true, stale: false, error: null }), false);
    assert.equal(tabState.shouldFetchResource({ loaded: true, loading: false, stale: false, error: null }), false);
    assert.equal(tabState.shouldFetchResource({ loaded: true, loading: false, stale: true, error: null }), true);
    assert.equal(tabState.shouldFetchResource({ loaded: false, loading: false, stale: false, error: 'err' }), true);
});

async function loadInventoryPage(opts: {
    api: any;
    search: { v: string };
    perms: { inventory: any; purchase: any; production: any };
}) {
    const source = await readFile(new URL('../../InventoryPage.tsx', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

    const Form: any = ({ children }: any) => h('form', null, children);
    Form.Item = Box;
    Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, getFieldValue() {}, validateFields: async () => ({}), submit() {} }];
    Form.useWatch = () => undefined;

    const Table = ({ dataSource = [], columns = [], loading }: any) =>
        h(
            'div',
            { 'data-table': 'true', 'data-loading': String(Boolean(loading)), 'data-rows': String((dataSource || []).length) },
            (dataSource || []).map((row: any, rIdx: number) =>
                h(
                    'div',
                    { key: row.id ?? row.key ?? rIdx, 'data-row': String(row.code || row.id || rIdx) },
                    columns.map((col: any, cIdx: number) => {
                        const val = col.dataIndex
                            ? Array.isArray(col.dataIndex)
                                ? col.dataIndex.reduce((o: any, k: string) => o?.[k], row)
                                : row[col.dataIndex]
                            : row;
                        return h('span', { key: cIdx }, col.render ? col.render(val, row, rIdx) : val);
                    }),
                ),
            ),
        );

    const Button = ({ children, onClick, disabled, loading }: any) =>
        h('button', { type: 'button', onClick, disabled: Boolean(disabled), 'data-loading': String(Boolean(loading)) }, children);

    const Tabs: any = ({ activeKey, onChange, children }: any) => {
        const panes: any[] = [];
        React.Children.forEach(children, (child: any) => {
            if (Array.isArray(child)) {
                child.forEach((c: any) => { if (c && c.key != null) panes.push(c); });
            } else if (child && child.key != null) {
                panes.push(child);
            }
        });
        const rawKey = (k: unknown) => String(k ?? '').replace(/^.*?\$/, '');
        return h(
            'div',
            { 'data-active-tab': activeKey },
            h(
                'div',
                { 'data-tab-headers': 'true' },
                panes.map((p: any) => {
                    const k = rawKey(p.key);
                    return h(
                        'button',
                        { key: k, type: 'button', 'data-tab-btn': k, onClick: () => onChange?.(k) },
                        p.props.tab,
                    );
                }),
            ),
            panes.map((p: any) => {
                const k = rawKey(p.key);
                return k === activeKey ? h('section', { key: k, 'data-tab-panel': k }, p.props.children) : null;
            }),
        );
    };
    Tabs.TabPane = ({ children }: any) => h('div', null, children);

    const Input: any = ({ value, onChange }: any) => h('input', { value: value || '', onChange });
    Input.Search = () => null;
    Input.TextArea = () => null;
    const Select: any = ({ children }: any) => h('select', null, children);
    Select.Option = ({ children, value }: any) => h('option', { value }, children);
    const Badge = ({ count }: any) => (count > 0 ? h('span', { 'data-badge': String(count) }, String(count)) : null);
    const Tag = ({ children }: any) => h('span', { 'data-tag': 'true' }, children);
    const Alert = ({ message: msg, action }: any) => h('div', { 'data-alert': String(msg) }, msg, action);
    const Popconfirm = ({ children }: any) => h('span', null, children);
    const Tooltip = ({ title, children }: any) => h('span', { 'data-tooltip': title || '' }, children);

    const antd = {
        Table,
        Button,
        message: { success() {}, error() {}, warning() {} },
        Card: ({ title, extra, children }: any) => h('div', null, title, extra, children),
        Modal: ({ open, children }: any) => (open ? h('div', null, children) : null),
        Form,
        Input,
        Select,
        InputNumber: () => null,
        Row: Box,
        Col: Box,
        Tabs,
        Tag,
        Statistic: ({ title, value }: any) => h('div', null, title, ':', String(value)),
        Radio: { Group: Box, Button: Box },
        Divider: () => null,
        Space: Box,
        Badge,
        Checkbox: Box,
        Popconfirm,
        DatePicker: () => null,
        Alert,
        Tooltip,
    };

    const icons = new Proxy({}, { get: () => () => null });
    const modules: Record<string, unknown> = {
        react: React,
        antd,
        '@ant-design/icons': icons,
        dayjs,
        'react-router-dom': {
            useSearchParams: () => [new URLSearchParams(opts.search.v)],
            Link: Box,
        },
        '../utils/inventoryStockValue': inventoryStockValue,
        '../utils/receiptQuantity': receiptQuantity,
        '../hooks/usePendingActions': {
            default: () => ({ pending: new Set(), start: () => true, finish() {} }),
            __esModule: true,
        },
        '../utils/paymentRequestId': paymentRequestId,
        '../utils/api': { default: opts.api, __esModule: true },
        '../utils/lookups': lookups,
        '../hooks/useResponsiveModalWidth': { default: () => 800, __esModule: true },
        '../hooks/useMobile': { default: () => false, __esModule: true },
        '../components/documents/DocumentScanButton': { default: () => null, __esModule: true },
        '../components/documents/ScanReviewGoodsReceiptModal': { default: () => null, __esModule: true },
        '../components/documents/OriginalDocumentLink': { default: () => null, __esModule: true },
        '../components/inventory/InventorySalesReturnsTab': {
            default: ({ refreshSignal }: any) => h('div', { 'data-sales-returns': String(refreshSignal) }),
            __esModule: true,
        },
        '../components/purchasing/CreatePurchaseReturnModal': { default: () => null, __esModule: true },
        '../components/purchasing/PurchaseReturnListPanel': {
            default: ({ refreshTrigger }: any) => h('div', { 'data-purchase-returns': String(refreshTrigger) }),
            __esModule: true,
        },
        '../components/inventory/InventoryAdjustmentRequestsPanel': {
            default: ({ refreshKey }: any) => h('div', { 'data-adjust-panel': String(refreshKey) }),
            __esModule: true,
        },
        '../hooks/useAiScan': { default: () => {}, __esModule: true },
        '../hooks/usePermission': {
            default: (mod: string) => {
                if (mod === 'PURCHASE') return opts.perms.purchase;
                if (mod === 'PRODUCTION') return opts.perms.production;
                return opts.perms.inventory;
            },
            __esModule: true,
        },
        '../components/common/catalogStatus': { CatalogInactiveTag: () => null },
        '../utils/stateGuards': stateGuards,
        './inventory/inventoryTabState': tabState,
    };

    const compiled: any = { exports: {} };
    new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
        return modules[id];
    });
    return compiled.exports.default as React.ComponentType;
}

test('InventoryPage: lazy tab loading, badge counts, race safety, error preservation, and refresh', async (t) => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
    const g = globalThis as any;
    const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const root = createRoot(dom.window.document.getElementById('root')!);
    try {
        await t.test('default mount calls only 4 shared + 6 badge GETs (10 total) even with PURCHASE & PRODUCTION view', async () => {
            const getCalls: string[] = [];
            const api = {
                get: async (url: string) => {
                    getCalls.push(url);
                    if (url.includes('count_only=1')) return { data: { count: 3 } };
                    if (url === '/inventory/warehouses') return { data: [{ code: 'KHO_TP', name: 'Kho TP', is_active: true }] };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };
            const Page = await loadInventoryPage({
                api,
                search: { v: '' },
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: true, canCreate: true },
                    production: { canView: true, canCreate: true },
                },
            });
            await act(async () => { root.render(h(Page, { key: 't1' })); });

            assert.equal(getCalls.length, 10);
            const expected = [
                '/products',
                '/materials',
                '/inventory/stocks',
                '/inventory/warehouses',
                '/inventory/goods-receipt/pending?count_only=1',
                '/inventory/deliveries/pending?count_only=1',
                '/inventory/goods-issue?count_only=1',
                '/inventory/sales-returns?status=APPROVED&count_only=1',
                '/inventory/purchase-returns?status=PENDING_STOCK&count_only=1',
                '/inventory/adjustment-requests?status=PENDING&count_only=1',
            ];
            for (const url of expected) {
                assert.ok(getCalls.includes(url), `expected mount GET ${url}`);
            }
            assert.ok(!getCalls.includes('/inventory/history'));
            assert.ok(!getCalls.includes('/purchasing?lite=1'));
            assert.ok(!getCalls.includes('/planning?lite=1'));
        });

        await t.test('rapid tab switch deduplicates in-flight GET; stale late response is discarded after refresh', async () => {
            const getCalls: string[] = [];
            let historyDeferred1 = createDeferred<any>();
            let historyDeferred2 = createDeferred<any>();
            let historyCallCount = 0;

            const api = {
                get: async (url: string) => {
                    getCalls.push(url);
                    if (url === '/inventory/history') {
                        historyCallCount += 1;
                        return historyCallCount === 1 ? historyDeferred1.promise : historyDeferred2.promise;
                    }
                    if (url.includes('count_only=1')) return { data: { count: 1 } };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };
            const Page = await loadInventoryPage({
                api,
                search: { v: '' },
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: false, canCreate: false },
                    production: { canView: false, canCreate: false },
                },
            });
            await act(async () => { root.render(h(Page, { key: 't2' })); });

            const clickTab = async (key: string) => {
                const btn = dom.window.document.querySelector(`[data-tab-btn="${key}"]`) as HTMLButtonElement;
                assert.ok(btn, `tab button ${key}`);
                await act(async () => { btn.click(); });
            };

            // Switch HISTORY -> ALL_STOCKS -> HISTORY while first /inventory/history is pending
            await clickTab('HISTORY');
            await clickTab('ALL_STOCKS');
            await clickTab('HISTORY');
            assert.equal(historyCallCount, 1, 'rapid switch must deduplicate in-flight history GET');

            // Trigger Refresh while history #1 is still in flight -> starts history #2
            const refreshBtn = [...dom.window.document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Làm mới'));
            assert.ok(refreshBtn, 'refresh button');
            await act(async () => { refreshBtn!.click(); });
            assert.equal(historyCallCount, 2, 'refresh forces a new history GET');

            // Resolve #2 first with 2 rows, then resolve #1 late with 1 row
            await act(async () => { historyDeferred2.resolve({ data: [{ id: 10 }, { id: 11 }] }); });
            await act(async () => { historyDeferred1.resolve({ data: [{ id: 99 }] }); });

            const historyTable = dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-table="true"]');
            assert.equal(historyTable?.getAttribute('data-rows'), '2', 'late stale response must not overwrite fresh data');

            // Refresh on ALL_STOCKS marks HISTORY stale (does not fetch it while hidden), then switching back reloads it
            await clickTab('ALL_STOCKS');
            const callsBeforeRefresh = getCalls.length;
            await act(async () => { refreshBtn!.click(); });
            assert.equal(getCalls.slice(callsBeforeRefresh).includes('/inventory/history'), false);
            assert.equal(getCalls.slice(callsBeforeRefresh).includes('/inventory/shipping-carriers'), false);

            await clickTab('HISTORY');
            assert.equal(historyCallCount, 3, 'reopening stale HISTORY tab reloads it');
        });

        await t.test('badge error keeps previous count (and stays hidden on first error); PO/plan loading locks GI buttons', async () => {
            let failBadges = false;
            let countVal = 4;
            const poDeferred = createDeferred<any>();
            const planDeferred = createDeferred<any>();

            const api = {
                get: async (url: string) => {
                    if (url === '/inventory/goods-receipt/pending?count_only=1') {
                        if (failBadges) throw new Error('network');
                        return { data: { count: countVal } };
                    }
                    if (url === '/inventory/deliveries/pending?count_only=1') {
                        throw new Error('initial failure');
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    if (url === '/inventory/goods-issue?limit_mode=1') {
                        return {
                            data: {
                                items: [{ id: 1, code: 'PX-01', po_id: 10, pfo_id: 20, status: 'DRAFT', items: [] }],
                                draft_count: 1,
                                truncated: false,
                            },
                        };
                    }
                    if (url === '/purchasing?lite=1') return poDeferred.promise;
                    if (url === '/planning?lite=1') return planDeferred.promise;
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPage({
                api,
                search: { v: '?tab=GOODS_ISSUE' },
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: true, canCreate: true },
                    production: { canView: true, canCreate: true },
                },
            });
            await act(async () => { root.render(h(Page, { key: 't3' })); });

            // Initial RECEIPTS badge should be 4, EXPORT_REQUESTS failed on first load so no badge shown
            const receiptsBtn = dom.window.document.querySelector('[data-tab-btn="RECEIPTS"]');
            assert.equal(receiptsBtn?.querySelector('[data-badge]')?.textContent, '4');
            const exportBtn = dom.window.document.querySelector('[data-tab-btn="EXPORT_REQUESTS"]');
            assert.equal(exportBtn?.querySelector('[data-badge]'), null);

            // While PO/Planning are loading, GI action buttons (Xác nhận xuất, Sửa) must be disabled
            const confirmBtnWhileLoading = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Xác nhận xuất')) as HTMLButtonElement;
            const editBtnWhileLoading = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Sửa')) as HTMLButtonElement;
            assert.equal(confirmBtnWhileLoading?.disabled, true);
            assert.equal(editBtnWhileLoading?.disabled, true);

            // Resolve PO and Planning with active statuses -> buttons unlock
            await act(async () => {
                poDeferred.resolve({ data: [{ id: 10, status: 'ORDERED', pfo_id: 20 }] });
                planDeferred.resolve({ data: [{ id: 20, status: 'IN_PRODUCTION' }] });
            });
            const confirmBtnReady = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Xác nhận xuất')) as HTMLButtonElement;
            assert.equal(confirmBtnReady?.disabled, false);

            // Refresh when RECEIPTS badge errors -> keeps previous count 4 instead of resetting to 0
            failBadges = true;
            countVal = 0;
            const refreshBtn = [...dom.window.document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Làm mới'));
            await act(async () => { refreshBtn!.click(); });
            assert.equal(receiptsBtn?.querySelector('[data-badge]')?.textContent, '4');
        });
    } finally {
        await act(async () => { root.unmount(); });
        g.window = prev.window;
        g.document = prev.document;
        g.localStorage = prev.localStorage;
        g.IS_REACT_ACT_ENVIRONMENT = prev.act;
        if (prev.window === undefined) delete g.window;
        if (prev.document === undefined) delete g.document;
        if (prev.localStorage === undefined) delete g.localStorage;
        dom.window.close();
    }
});
