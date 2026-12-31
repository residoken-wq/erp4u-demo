import * as dateUtils from '../../../utils/dateUtils.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as tabState from '../inventoryTabState.ts';
import * as customerPaging from '../../../utils/customerPaging.ts';
import { PackageKey } from '../../../config/packages.ts';
import * as stateGuards from '../../../utils/stateGuards.ts';
import * as lookups from '../../../utils/lookups.ts';
import * as receiptQuantity from '../../../utils/receiptQuantity.ts';
import * as inventoryStockValue from '../../../utils/inventoryStockValue.ts';
import * as salesPayStockHelpers from '../../../utils/salesPayStockHelpers.ts';
import * as paymentRequestId from '../../../utils/paymentRequestId.ts';
import usePendingActions from '../../../hooks/usePendingActions.ts';
import * as salesReturnHelper from '../../../utils/salesReturnHelper.ts';
import * as inventoryReturnsQuery from '../../../utils/inventoryReturnsQuery.ts';
import * as purchaseReturnHelper from '../../../utils/purchaseReturnHelper.ts';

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
        tabState.getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing: true, canViewPlanning: true, isProductionEnabled: false }),
        ['goodsIssues', 'suppliers', 'purchaseOrders'],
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

async function compileComponent(relPath: string, modules: Record<string, unknown>) {
    const source = await readFile(new URL(relPath, import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
    const compiled: any = { exports: {} };
    new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected module import in ${relPath}: ${id}`);
        return modules[id];
    });
    return compiled.exports.default as React.ComponentType<any>;
}

async function loadInventoryPage(opts: {
    api: any;
    search: { v: string };
    perms: { inventory: any; purchase: any; production: any };
    productionEnabled?: boolean;
    keepVisitedMounted?: boolean;
    useRealPanels?: boolean;
    onCreatePurchaseReturnTrigger?: { trigger?: () => void };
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
        const visitedRef = React.useRef<Set<string>>(new Set([activeKey]));
        visitedRef.current.add(activeKey);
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
                if (opts.keepVisitedMounted) {
                    if (!visitedRef.current.has(k)) return null;
                    return h('section', { key: k, 'data-tab-panel': k, 'data-hidden': String(k !== activeKey) }, p.props.children);
                }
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
    const Segmented: any = ({ value, onChange, options = [] }: any) =>
        h(
            'div',
            { 'data-segmented': String(value) },
            options.map((opt: any) =>
                h('button', { key: opt.value, type: 'button', 'data-seg-btn': String(opt.value), onClick: () => onChange?.(opt.value) }, opt.label),
            ),
        );
    const Badge = ({ count }: any) => (count > 0 ? h('span', { 'data-badge': String(count) }, String(count)) : null);
    const Tag = ({ children }: any) => h('span', { 'data-tag': 'true' }, children);
    const Alert = ({ message: msg, action }: any) => h('div', { 'data-alert': String(msg) }, msg, action);
    const Popconfirm = ({ children, disabled, onConfirm }: any) =>
        h('span', { 'data-popconfirm-disabled': String(Boolean(disabled)), onClick: () => { if (!disabled) onConfirm?.(); } }, children);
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
        Segmented,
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
    const permProvider = (mod: string) => {
        if (mod === 'PURCHASE') return opts.perms.purchase;
        if (mod === 'PRODUCTION') return opts.perms.production;
        return opts.perms.inventory;
    };

    const panelModules: Record<string, unknown> = {
        react: React,
        antd,
        '@ant-design/icons': icons,
        '../../utils/dateUtils': dateUtils,
        dayjs,
        '../../utils/api': { default: opts.api, __esModule: true },
        '../../hooks/usePermission': { default: permProvider, __esModule: true },
        '../../utils/salesReturnHelper': salesReturnHelper,
        '../../utils/inventoryReturnsQuery': inventoryReturnsQuery,
        '../../utils/purchaseReturnHelper': purchaseReturnHelper,
        './PurchaseReturnConfirmStockModal': { default: () => null, __esModule: true },
        './PurchaseReturnDetailModal': { default: () => null, __esModule: true },
        './PurchaseReturnDebtOffsetButton': { default: () => null, __esModule: true },
        './PurchaseReturnSettleModal': { default: () => null, __esModule: true },
    };

    const RealAdjustmentPanel = opts.useRealPanels
        ? await compileComponent('../../../components/inventory/InventoryAdjustmentRequestsPanel.tsx', panelModules)
        : null;
    const RealSalesReturnsTab = opts.useRealPanels
        ? await compileComponent('../../../components/inventory/InventorySalesReturnsTab.tsx', panelModules)
        : null;
    const RealPurchaseReturnListPanel = opts.useRealPanels
        ? await compileComponent('../../../components/purchasing/PurchaseReturnListPanel.tsx', panelModules)
        : null;

    const modules: Record<string, unknown> = {
        react: React,
        antd,
        '@ant-design/icons': icons,
        '../utils/dateUtils': dateUtils,
        dayjs,
        'react-router-dom': {
            useSearchParams: () => [new URLSearchParams(opts.search.v)],
            Link: Box,
        },
        '../utils/inventoryStockValue': inventoryStockValue,
        '../utils/receiptQuantity': receiptQuantity,
        '../utils/salesPayStockHelpers': salesPayStockHelpers,
        '../hooks/usePendingActions': {
            default: usePendingActions,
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
            default: RealSalesReturnsTab || (({ refreshSignal }: any) => h('div', { 'data-sales-returns': String(refreshSignal) })),
            __esModule: true,
        },
        '../components/purchasing/CreatePurchaseReturnModal': {
            default: ({ onSuccess }: any) => {
                if (opts.onCreatePurchaseReturnTrigger) {
                    opts.onCreatePurchaseReturnTrigger.trigger = () => onSuccess?.();
                }
                return null;
            },
            __esModule: true,
        },
        '../components/purchasing/PurchaseReturnListPanel': {
            default: RealPurchaseReturnListPanel || (({ refreshTrigger }: any) => h('div', { 'data-purchase-returns': String(refreshTrigger) })),
            __esModule: true,
        },
        '../components/inventory/InventoryAdjustmentRequestsPanel': {
            default: RealAdjustmentPanel || (({ refreshKey }: any) => h('div', { 'data-adjust-panel': String(refreshKey) })),
            __esModule: true,
        },
        '../hooks/useAiScan': { default: () => {}, __esModule: true },
        '../hooks/usePermission': {
            default: permProvider,
            __esModule: true,
        },
        '../hooks/useEntitlements': {
            useEntitlements: () => ({
                loading: false,
                mode: opts.productionEnabled === false ? 'db' : 'all',
                isEnabled: (pkg: PackageKey) => (pkg === PackageKey.PRODUCTION ? opts.productionEnabled !== false : true),
                isAddonInstalled: () => false,
                addons: {},
            }),
        },
        '../config/packages': { PackageKey },
        '../components/common/EmptyOptionsHint': { default: () => null, __esModule: true },
        '../components/inventory/LowStockPanel': { default: () => null, __esModule: true },
        '../components/common/catalogStatus': { CatalogInactiveTag: () => null },
        '../utils/stateGuards': stateGuards,
        './inventory/inventoryTabState': tabState,
        '../utils/customerPaging': customerPaging,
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

        await t.test('INVTABS-FIX #1: adjustment requests tab does not loop GET with 0 rows or 500 rows', async () => {
            let adjGetCount = 0;
            let adjRows: any[] = [];
            let adjBadgeCount = 0;
            let adjBadgeGetCount = 0;

            const api = {
                get: async (url: string) => {
                    if (url === '/inventory/adjustment-requests') {
                        adjGetCount += 1;
                        return { data: adjRows };
                    }
                    if (url === '/inventory/adjustment-requests?status=PENDING&count_only=1') {
                        adjBadgeGetCount += 1;
                        return { data: { count: adjBadgeCount } };
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPage({
                api,
                search: { v: '' },
                keepVisitedMounted: true,
                useRealPanels: true,
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: false, canCreate: false },
                    production: { canView: false, canCreate: false },
                },
            });
            await act(async () => { root.render(h(Page, { key: 'fix1' })); });

            const adjBtn = dom.window.document.querySelector('[data-tab-btn="ADJUSTMENT_REQUESTS"]') as HTMLButtonElement;
            await act(async () => { adjBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            assert.equal(adjGetCount, 1, '0 rows must call adjustment-requests GET exactly once');

            // 500 rows path (calls onBadgeRefresh) must also not loop
            adjRows = Array.from({ length: 500 }, (_, i) => ({
                id: i + 1,
                code: `ADJ-${i + 1}`,
                adjust_type: 'IMPORT',
                item_type: 'PRODUCT',
                item_id: 1,
                warehouse_code: 'KHO_TP',
                quantity: 1,
                reason: 'test',
                status: 'PENDING',
                created_at: '2026-01-01T00:00:00Z',
            }));
            adjBadgeCount = 505;
            const badgeCallsBefore = adjBadgeGetCount;
            const reloadBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="ADJUSTMENT_REQUESTS"] button')]
                .find(b => (b.textContent || '').includes('Tải lại')) as HTMLButtonElement;
            await act(async () => { reloadBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            assert.equal(adjGetCount, 2, '500 rows reload must call adjustment-requests GET once');
            assert.equal(adjBadgeGetCount - badgeCallsBefore, 1, '500 rows triggers count_only badge refresh once');
            assert.equal(adjBtn.querySelector('[data-badge]')?.textContent, '505');
        });

        await t.test('INVTABS-FIX #2: failed list reload locks write actions, shows Alert+Retry, and updates badge via count_only fallback', async () => {
            let failDeliveriesList = false;
            let deliveriesList: any[] = [{ id: 1, code: 'PXK-01', sales_order: { order_code: 'SO-1' }, items: [] }];
            let deliveriesBadgeCount = 1;

            let failReceiptsList = true;
            let receiptsBadgeCount = 0;

            let failGiList = true;
            let giBadgeCount = 2;

            const api = {
                get: async (url: string) => {
                    if (url === '/inventory/deliveries/pending') {
                        if (failDeliveriesList) throw new Error('deliveries failed');
                        return { data: deliveriesList };
                    }
                    if (url === '/inventory/deliveries/pending?count_only=1') {
                        return { data: { count: deliveriesBadgeCount } };
                    }
                    if (url === '/inventory/goods-receipt/pending') {
                        if (failReceiptsList) throw new Error('receipts failed');
                        return { data: [] };
                    }
                    if (url === '/inventory/goods-receipt/pending?count_only=1') {
                        return { data: { count: receiptsBadgeCount } };
                    }
                    if (url === '/inventory/goods-issue?limit_mode=1') {
                        if (failGiList) throw new Error('gi failed');
                        return { data: { items: [], draft_count: 0, truncated: false } };
                    }
                    if (url === '/inventory/goods-issue?count_only=1') {
                        return { data: { count: giBadgeCount } };
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async (url: string) => {
                    if (url === '/inventory/deliveries/1/confirm') {
                        failDeliveriesList = true;
                        deliveriesBadgeCount = 0;
                    }
                    return { data: {} };
                },
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPage({
                api,
                search: { v: '?tab=EXPORT_REQUESTS' },
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: false, canCreate: false },
                    production: { canView: false, canCreate: false },
                },
            });
            await act(async () => { root.render(h(Page, { key: 'fix2a' })); });

            // Confirm export succeeds, then GET /inventory/deliveries/pending fails
            const exportBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="EXPORT_REQUESTS"] button')]
                .find(b => (b.textContent || '').includes('Xuất Kho')) as HTMLButtonElement;
            assert.equal(exportBtn.disabled, false);

            await act(async () => { exportBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            // Old row remains rendered, but Xuất Kho button MUST be locked, Alert+Retry shown, and badge updated to 0 via fallback count_only
            const exportBtnAfterErr = [...dom.window.document.querySelectorAll('[data-tab-panel="EXPORT_REQUESTS"] button')]
                .find(b => (b.textContent || '').includes('Xuất Kho')) as HTMLButtonElement;
            assert.equal(exportBtnAfterErr.disabled, true, 'stalled export button must be disabled when list reload fails');
            const exportAlert = dom.window.document.querySelector('[data-tab-panel="EXPORT_REQUESTS"] [data-alert]');
            assert.ok(exportAlert, 'error Alert must be shown on EXPORT_REQUESTS');
            assert.equal(
                dom.window.document.querySelector('[data-tab-btn="EXPORT_REQUESTS"] [data-badge]'),
                null,
                'EXPORT_REQUESTS badge must update to 0 via count_only fallback',
            );

            // Retry succeeds with empty list
            failDeliveriesList = false;
            deliveriesList = [];
            const retryBtn = [...exportAlert!.querySelectorAll('button')].find(b => (b.textContent || '').includes('Thử lại')) as HTMLButtonElement;
            await act(async () => { retryBtn.click(); });
            assert.equal(dom.window.document.querySelector('[data-tab-panel="EXPORT_REQUESTS"] [data-alert]'), null);

            // Check RECEIPTS and GOODS_ISSUE error state locks write buttons and uses fallback badge count
            failReceiptsList = false;
            failGiList = false;
            const Page2 = await loadInventoryPage({
                api: {
                    ...api,
                    get: async (url: string) => {
                        if (url === '/inventory/goods-receipt/pending') {
                            if (failReceiptsList) throw new Error('receipts reload failed');
                            return { data: [{ id: 10, code: 'PNK-10', items: [] }] };
                        }
                        if (url === '/inventory/goods-issue?limit_mode=1') {
                            if (failGiList) throw new Error('gi reload failed');
                            return { data: { items: [{ id: 20, code: 'PX-20', status: 'DRAFT', items: [] }], draft_count: 1, truncated: false } };
                        }
                        return api.get(url);
                    },
                },
                search: { v: '?tab=RECEIPTS' },
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: false, canCreate: false },
                    production: { canView: false, canCreate: false },
                },
            });
            await act(async () => { root.render(h(Page2, { key: 'fix2b' })); });

            // Trigger reload failure on RECEIPTS
            failReceiptsList = true;
            receiptsBadgeCount = 0;
            const refreshReceiptsBtn = [...dom.window.document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Làm mới')) as HTMLButtonElement;
            await act(async () => { refreshReceiptsBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            const importBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="RECEIPTS"] button')]
                .find(b => (b.textContent || '').includes('Nhập Kho')) as HTMLButtonElement;
            const deleteReceiptBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="RECEIPTS"] button')]
                .find(b => (b.textContent || '').includes('Xóa')) as HTMLButtonElement;
            assert.equal(importBtn.disabled, true, 'Nhập Kho must be disabled when receipts reload fails');
            assert.equal(deleteReceiptBtn.disabled, true, 'Xóa receipt must be disabled when receipts reload fails');
            assert.equal(dom.window.document.querySelector('[data-tab-btn="RECEIPTS"] [data-badge]'), null);

            // Switch to GOODS_ISSUE (loads successfully), then fail on refresh
            await act(async () => { (dom.window.document.querySelector('[data-tab-btn="GOODS_ISSUE"]') as HTMLButtonElement).click(); });
            failGiList = true;
            giBadgeCount = 2;
            const refreshGiBtn = [...dom.window.document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Làm mới')) as HTMLButtonElement;
            await act(async () => { refreshGiBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            const confirmGiBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Xác nhận xuất')) as HTMLButtonElement;
            const editGiBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Sửa')) as HTMLButtonElement;
            const delGiBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Xóa')) as HTMLButtonElement;
            assert.equal(confirmGiBtn.disabled, true);
            assert.equal(editGiBtn.disabled, true);
            assert.equal(delGiBtn.disabled, true);
            assert.equal(dom.window.document.querySelector('[data-tab-btn="GOODS_ISSUE"] [data-tag]')?.textContent, '2');
        });

        await t.test('INVTABS-FIX #3: stale return panel responses and pre-write callbacks do not overwrite fresh list or badgeSeq', async () => {
            const pr1 = createDeferred<any>();
            const pr2 = createDeferred<any>();
            let prCall = 0;
            let prCountDeferred = createDeferred<any>();
            let countCall = 0;
            const sr1 = createDeferred<any>();
            const sr2 = createDeferred<any>();
            let srCall = 0;
            const modalTrigger: { trigger?: () => void } = {};

            const api = {
                get: async (url: string) => {
                    if (url === '/inventory/purchase-returns') {
                        prCall += 1;
                        return prCall === 1 ? pr1.promise : pr2.promise;
                    }
                    if (url === '/inventory/purchase-returns?status=PENDING_STOCK&count_only=1') {
                        countCall += 1;
                        if (countCall === 1) return { data: { count: 0 } };
                        return prCountDeferred.promise;
                    }
                    if (url === '/inventory/sales-returns?limit_mode=1&statuses=APPROVED,RECEIVED,COMPLETED') {
                        srCall += 1;
                        return srCall === 1 ? sr1.promise : sr2.promise;
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPage({
                api,
                search: { v: '' },
                keepVisitedMounted: true,
                useRealPanels: true,
                onCreatePurchaseReturnTrigger: modalTrigger,
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: true, canCreate: true },
                    production: { canView: true, canCreate: true },
                },
            });
            await act(async () => { root.render(h(Page, { key: 'fix3' })); });

            // 1. Open PURCHASE_RETURNS -> starts slow pr1
            await act(async () => { (dom.window.document.querySelector('[data-tab-btn="PURCHASE_RETURNS"]') as HTMLButtonElement).click(); });
            assert.equal(prCall, 1);

            // 2. Switch to GOODS_ISSUE and simulate creating a return -> marks PURCHASE_RETURNS stale & fetches count_only #2
            await act(async () => { (dom.window.document.querySelector('[data-tab-btn="GOODS_ISSUE"]') as HTMLButtonElement).click(); });
            await act(async () => { modalTrigger.trigger?.(); });
            assert.equal(countCall, 2);

            // 3. Old pr1 resolves while PURCHASE_RETURNS is hidden & count_only #2 is still in flight
            await act(async () => { pr1.resolve({ data: [] }); });
            await act(async () => { prCountDeferred.resolve({ data: { count: 3 } }); });

            const prTabBtn = dom.window.document.querySelector('[data-tab-btn="PURCHASE_RETURNS"]');
            assert.equal(prTabBtn?.querySelector('[data-badge]')?.textContent, '3', 'old panel callback must not corrupt badgeSeq of fresh count_only');

            // 4. Switch back to PURCHASE_RETURNS -> starts pr2; also test SALES_RETURNS seq guard
            await act(async () => { (dom.window.document.querySelector('[data-tab-btn="PURCHASE_RETURNS"]') as HTMLButtonElement).click(); });
            assert.equal(prCall, 2);
            await act(async () => {
                pr2.resolve({ data: [{ id: 1, code: 'TH-1', status: 'PENDING_STOCK', return_type: 'VENDOR_RETURN', warehouse_code: 'KHO_NPL' }, { id: 2, code: 'TH-2', status: 'PENDING_STOCK', return_type: 'VENDOR_RETURN', warehouse_code: 'KHO_NPL' }] });
            });
            const prTable = dom.window.document.querySelector('[data-tab-panel="PURCHASE_RETURNS"] [data-table="true"]');
            assert.equal(prTable?.getAttribute('data-rows'), '2');

            // Sales returns: start sr1, click Làm mới to start sr2, resolve sr2 then sr1 late
            await act(async () => { (dom.window.document.querySelector('[data-tab-btn="SALES_RETURNS"]') as HTMLButtonElement).click(); });
            assert.equal(srCall, 1);
            const srReloadBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="SALES_RETURNS"] button')]
                .find(b => (b.textContent || '').includes('Làm mới')) as HTMLButtonElement;
            await act(async () => { srReloadBtn.click(); });
            assert.equal(srCall, 2);

            await act(async () => {
                sr2.resolve({ data: [{ id: 101, return_code: 'SR-101', status: 'APPROVED' }, { id: 102, return_code: 'SR-102', status: 'APPROVED' }] });
            });
            await act(async () => {
                sr1.resolve({ data: [{ id: 999, return_code: 'SR-OLD', status: 'APPROVED' }] });
            });
            const srTable = dom.window.document.querySelector('[data-tab-panel="SALES_RETURNS"] [data-table="true"]');
            assert.equal(srTable?.getAttribute('data-rows'), '2', 'late sr1 must not overwrite sr2 table rows');
            assert.equal(dom.window.document.querySelector('[data-tab-btn="SALES_RETURNS"] [data-badge]')?.textContent, '2');
        });

        await t.test('INVTABS-FIX #4: GI does not use stale productionPlans on planning GET failure; prefers attached po.pfo status', async () => {
            let failPlanning = false;
            let poPayload: any[] = [{ id: 10, status: 'ORDERED', pfo_id: 20 }];
            let planPayload: any[] = [{ id: 20, status: 'IN_PRODUCTION' }];

            const api = {
                get: async (url: string) => {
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
                    if (url === '/purchasing?lite=1') return { data: poPayload };
                    if (url === '/planning?lite=1') {
                        if (failPlanning) throw new Error('planning failed');
                        return { data: planPayload };
                    }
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
            await act(async () => { root.render(h(Page, { key: 'fix4' })); });

            const getConfirmBtn = () => [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Xác nhận xuất')) as HTMLButtonElement;
            assert.equal(getConfirmBtn().disabled, false, 'initially unlocked when PFO is IN_PRODUCTION');

            // Case A: refresh fails /planning?lite=1 and PO has no attached pfo status -> must lock (not reuse stale IN_PRODUCTION)
            failPlanning = true;
            const refreshBtn = [...dom.window.document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Làm mới')) as HTMLButtonElement;
            await act(async () => { refreshBtn.click(); });
            assert.equal(getConfirmBtn().disabled, true, 'must lock GI confirm when planning GET fails and no fresh pfo status exists');
            assert.ok(dom.window.document.querySelector('[data-tab-panel="GOODS_ISSUE"] [data-alert]'));

            // Case B: refresh fails /planning?lite=1, but fresh PO has attached pfo with CLOSED status -> locked with CLOSED reason
            poPayload = [{ id: 10, status: 'ORDERED', pfo_id: 20, pfo: { id: 20, status: 'CLOSED' } }];
            await act(async () => { refreshBtn.click(); });
            assert.equal(getConfirmBtn().disabled, true);
            const tooltip = getConfirmBtn().closest('[data-tooltip]')?.getAttribute('data-tooltip') || '';
            assert.ok(tooltip.includes('CLOSED'), `expected CLOSED block reason in tooltip, got: ${tooltip}`);

            // Case C: refresh fails /planning?lite=1, but fresh PO has attached pfo with IN_PRODUCTION status -> unlocked
            poPayload = [{ id: 10, status: 'ORDERED', pfo_id: 20, pfo: { id: 20, status: 'IN_PRODUCTION' } }];
            await act(async () => { refreshBtn.click(); });
            assert.equal(getConfirmBtn().disabled, false, 'fresh attached po.pfo with valid status unlocks GI confirm');
        });

        await t.test('Starter package (without PRODUCTION) skips GET /planning?lite=1 in GOODS_ISSUE tab and still works normally', async () => {
            const getCalls: string[] = [];
            const api = {
                get: async (url: string) => {
                    getCalls.push(url);
                    if (url.includes('count_only=1')) return { data: { count: 1 } };
                    if (url === '/inventory/warehouses') return { data: [{ code: 'KHO_TP', name: 'Kho TP', is_active: true }] };
                    if (url === '/inventory/goods-issue?limit_mode=1') {
                        return {
                            data: {
                                items: [{ id: 1, code: 'PXK-NPL-01', po_id: 10, pfo_id: 20, status: 'DRAFT', items: [] }],
                                truncated: false,
                                draft_count: 1,
                            },
                        };
                    }
                    if (url === '/purchasing?lite=1') return { data: [{ id: 10, status: 'ORDERED', pfo_id: 20 }] };
                    if (url === '/planning?lite=1') throw new Error('Should not call /planning when PRODUCTION package is disabled');
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPage({
                api,
                search: { v: '?tab=GOODS_ISSUE' },
                productionEnabled: false,
                perms: {
                    inventory: { canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true },
                    purchase: { canView: true, canCreate: true },
                    production: { canView: true, canCreate: true },
                },
            });
            await act(async () => { root.render(h(Page, { key: 'starter-no-prod' })); });

            assert.ok(!getCalls.includes('/planning?lite=1'), 'must not call GET /planning?lite=1 without PRODUCTION package');
            assert.ok(getCalls.includes('/inventory/goods-issue?limit_mode=1'), 'must still load goods issues');
            const confirmBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="GOODS_ISSUE"] button')]
                .find(b => (b.textContent || '').includes('Xác nhận xuất')) as HTMLButtonElement;
            assert.ok(confirmBtn, 'Xác nhận xuất button renders');
            assert.equal(confirmBtn.disabled, false, 'GOODS_ISSUE actions remain usable without PRODUCTION package');
            assert.equal(dom.window.document.querySelector('[data-tab-panel="GOODS_ISSUE"] [data-alert]'), null, 'no planning error alert shown');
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
