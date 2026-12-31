import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as dateUtils from '../../../utils/dateUtils.ts';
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

test('inventory pending paging helpers build params and parse both array and { items, total }', () => {
    assert.equal(tabState.PENDING_PAGE_SIZE, 20);
    assert.deepEqual(tabState.pendingPageParams({ page: 2, limit: 20, q: '' }), { page: '2', limit: '20' });
    assert.deepEqual(tabState.pendingPageParams({ page: 1, limit: 50, q: '  PNK-01  ' }), {
        page: '1',
        limit: '50',
        q: 'PNK-01',
    });
    assert.deepEqual(tabState.readPendingPageResponse({ items: [{ id: 1 }], total: 25 }), {
        items: [{ id: 1 }],
        total: 25,
    });
    assert.deepEqual(tabState.readPendingPageResponse([{ id: 1 }, { id: 2 }]), {
        items: [{ id: 1 }, { id: 2 }],
        total: 2,
    });
    assert.deepEqual(tabState.readPendingPageResponse(null), { items: [], total: 0 });
});

async function loadInventoryPageWithPaging(api: any, search = '') {
    const source = await readFile(new URL('../../InventoryPage.tsx', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

    const Form: any = ({ children }: any) => h('form', null, children);
    Form.Item = Box;
    Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, getFieldValue() {}, validateFields: async () => ({}), submit() {} }];
    Form.useWatch = () => undefined;

    const Table = ({ dataSource = [], columns = [], loading, pagination }: any) =>
        h(
            'div',
            {
                'data-table': 'true',
                'data-loading': String(Boolean(loading)),
                'data-rows': String((dataSource || []).length),
                'data-page': pagination ? String(pagination.current) : '',
                'data-total': pagination ? String(pagination.total) : '',
            },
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
            pagination && pagination.onChange
                ? h(
                      'div',
                      { 'data-pager': 'true' },
                      h(
                          'button',
                          {
                              type: 'button',
                              'data-next-page': 'true',
                              onClick: () => pagination.onChange((pagination.current || 1) + 1, pagination.pageSize),
                          },
                          'NextPage',
                      ),
                  )
                : null,
        );

    const Button = ({ children, onClick, disabled }: any) =>
        h('button', { type: 'button', onClick, disabled: Boolean(disabled) }, children);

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
                    return h('button', { key: k, type: 'button', 'data-tab-btn': k, onClick: () => onChange?.(k) }, p.props.tab);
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
    Input.Search = ({ value, onChange, onSearch, placeholder }: any) =>
        h(
            'div',
            null,
            h('input', {
                'data-search': placeholder || 'search',
                value: value || '',
                readOnly: true,
            }),
            h('button', {
                type: 'button',
                'data-search-type': 'tim',
                onClick: () => onChange?.({ target: { value: 'tim' } }),
            }),
            h('button', {
                type: 'button',
                'data-search-enter': 'tim',
                onClick: () => onSearch?.('tim'),
            }),
        );
    Input.TextArea = () => null;
    const Select: any = ({ children }: any) => h('select', null, children);
    Select.Option = ({ children, value }: any) => h('option', { value }, children);
    const Badge = ({ count }: any) => (count > 0 ? h('span', { 'data-badge': String(count) }, String(count)) : null);
    const Popconfirm = ({ children, disabled, onConfirm }: any) =>
        h('span', { onClick: () => { if (!disabled) onConfirm?.(); } }, children);
    const Tooltip = ({ children }: any) => h('span', null, children);

    const antd = {
        Table,
        Button,
        message: { success() {}, error() {}, warning() {} },
        Card: ({ title, extra, children }: any) => h('div', null, title, extra, children),
        Modal: ({ open, children }: any) => (open ? h('div', null, children) : null),
        Form,
        Input,
        Select,
        Segmented: () => null,
        InputNumber: () => null,
        Row: Box,
        Col: Box,
        Tabs,
        Tag: Box,
        Statistic: () => null,
        Radio: { Group: Box, Button: Box },
        Divider: () => null,
        Space: Box,
        Badge,
        Checkbox: Box,
        Popconfirm,
        DatePicker: () => null,
        Alert: ({ message: msg, action }: any) => h('div', { 'data-alert': String(msg) }, msg, action),
        Tooltip,
    };

    const icons = new Proxy({}, { get: () => () => null });
    const modules: Record<string, unknown> = {
        react: React,
        antd,
        '@ant-design/icons': icons,
        '../utils/dateUtils': dateUtils,
        dayjs,
        'react-router-dom': { useSearchParams: () => [new URLSearchParams(search)], Link: Box },
        '../utils/inventoryStockValue': inventoryStockValue,
        '../utils/receiptQuantity': receiptQuantity,
        '../utils/salesPayStockHelpers': salesPayStockHelpers,
        '../hooks/usePendingActions': { default: usePendingActions, __esModule: true },
        '../utils/paymentRequestId': paymentRequestId,
        '../utils/api': { default: api, __esModule: true },
        '../utils/lookups': lookups,
        '../hooks/useResponsiveModalWidth': { default: () => 800, __esModule: true },
        '../hooks/useMobile': { default: () => false, __esModule: true },
        '../components/documents/DocumentScanButton': { default: () => null, __esModule: true },
        '../components/documents/ScanReviewGoodsReceiptModal': { default: () => null, __esModule: true },
        '../components/documents/OriginalDocumentLink': { default: () => null, __esModule: true },
        '../components/inventory/InventorySalesReturnsTab': { default: () => null, __esModule: true },
        '../components/purchasing/CreatePurchaseReturnModal': { default: () => null, __esModule: true },
        '../components/purchasing/PurchaseReturnListPanel': { default: () => null, __esModule: true },
        '../components/inventory/InventoryAdjustmentRequestsPanel': { default: () => null, __esModule: true },
        '../hooks/useAiScan': { default: () => {}, __esModule: true },
        '../hooks/usePermission': {
            default: () => ({ canView: true, canCreate: true, canUpdate: true, canDelete: true, canViewCost: true }),
            __esModule: true,
        },
        '../hooks/useEntitlements': {
            useEntitlements: () => ({
                loading: false,
                mode: 'all',
                isEnabled: () => true,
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

test('InventoryPage pending tabs: debounce 300ms, stale gate, retreat on delete/confirm, and badge sync', async (t) => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
    const g = globalThis as any;
    const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const root = createRoot(dom.window.document.getElementById('root')!);
    try {
        await t.test('RECEIPTS: paginates, debounces search 300ms, drops stale response, and retreats from empty page 2 on delete', async () => {
            const receiptCalls: { params: any; signal?: AbortSignal }[] = [];
            let globalReceiptCount = 21;
            let deletedId21 = false;
            const slowOldSearch = createDeferred<any>();
            let holdNextReceipt = false;

            const api = {
                get: async (url: string, config?: any) => {
                    if (url === '/inventory/goods-receipt/pending') {
                        receiptCalls.push({ params: config?.params, signal: config?.signal });
                        if (holdNextReceipt) {
                            holdNextReceipt = false;
                            return slowOldSearch.promise;
                        }
                        const p = config?.params || {};
                        if (p.q === 'tim') {
                            return { data: { items: [{ id: 5, code: 'PNK-TIM', items: [] }], total: 1 } };
                        }
                        if (p.page === '2') {
                            return deletedId21
                                ? { data: { items: [], total: 20 } }
                                : { data: { items: [{ id: 21, code: 'PNK-21', items: [] }], total: 21 } };
                        }
                        return {
                            data: {
                                items: [{ id: 1, code: 'PNK-01', items: [] }, { id: 2, code: 'PNK-02', items: [] }],
                                total: globalReceiptCount,
                            },
                        };
                    }
                    if (url === '/inventory/goods-receipt/pending?count_only=1') {
                        return { data: { count: globalReceiptCount } };
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async (url: string) => {
                    if (url === '/inventory/goods-receipt/21') {
                        deletedId21 = true;
                        globalReceiptCount = 20;
                    }
                    return { data: {} };
                },
            };

            const Page = await loadInventoryPageWithPaging(api, '?tab=RECEIPTS');
            await act(async () => { root.render(h(Page, { key: 'r1' })); });

            // Initial load sends page=1&limit=20, sets badge from total (21)
            assert.equal(receiptCalls.length, 1);
            assert.deepEqual(receiptCalls[0].params, { page: '1', limit: '20' });
            assert.equal(dom.window.document.querySelector('[data-tab-btn="RECEIPTS"] [data-badge]')?.textContent, '21');

            // Go to page 2
            const nextBtn = dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-next-page]') as HTMLButtonElement;
            await act(async () => { nextBtn.click(); });
            assert.deepEqual(receiptCalls[1].params, { page: '2', limit: '20' });
            assert.ok(dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-row="PNK-21"]'));

            // Delete last item on page 2 -> reloads page 2 -> receives empty + total 20 -> retreats to page 1 & updates badge to 20
            const delBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="RECEIPTS"] button')]
                .find(b => (b.textContent || '').includes('Xóa')) as HTMLButtonElement;
            await act(async () => { delBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            assert.equal(receiptCalls[2].params.page, '2');
            assert.equal(receiptCalls[3].params.page, '1');
            const table = dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-table]');
            assert.equal(table?.getAttribute('data-page'), '1');
            assert.equal(table?.getAttribute('data-total'), '20');
            assert.equal(dom.window.document.querySelector('[data-tab-btn="RECEIPTS"] [data-badge]')?.textContent, '20');

            // Start slow page 2 request, then type in search box -> old request aborted & ignored after 300ms debounce
            holdNextReceipt = true;
            await act(async () => { (dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-next-page]') as HTMLButtonElement).click(); });
            const typeBtn = dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-search-type="tim"]') as HTMLButtonElement;
            await act(async () => { typeBtn.click(); });
            // Immediately after typing (before 300ms), no search call yet and previous signal is aborted
            assert.equal(receiptCalls[4].signal?.aborted, true);
            assert.equal(receiptCalls.length, 5);

            // Wait >300ms for debounce
            await act(async () => { await new Promise(r => setTimeout(r, 340)); });
            assert.equal(receiptCalls.length, 6);
            assert.deepEqual(receiptCalls[5].params, { page: '1', limit: '20', q: 'tim' });

            // Resolving slow old response must not overwrite filtered row PNK-TIM, and badge keeps global 20
            await act(async () => { slowOldSearch.resolve({ data: { items: [{ id: 99, code: 'PNK-OLD', items: [] }], total: 99 } }); });
            assert.ok(dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-row="PNK-TIM"]'));
            assert.equal(dom.window.document.querySelector('[data-tab-panel="RECEIPTS"] [data-row="PNK-OLD"]'), null);
            assert.equal(dom.window.document.querySelector('[data-tab-btn="RECEIPTS"] [data-badge]')?.textContent, '20');
        });

        await t.test('EXPORT_REQUESTS: paginates, confirms last item on page 2, retreats to page 1, and updates badge', async () => {
            const deliveryCalls: any[] = [];
            let exported21 = false;

            const api = {
                get: async (url: string, config?: any) => {
                    if (url === '/inventory/deliveries/pending') {
                        deliveryCalls.push(config?.params);
                        if (config?.params?.page === '2') {
                            return exported21
                                ? { data: { items: [], total: 20 } }
                                : { data: { items: [{ id: 21, code: 'DO-21', sales_order: { order_code: 'SO-21' }, items: [] }], total: 21 } };
                        }
                        return {
                            data: {
                                items: [{ id: 1, code: 'DO-01', sales_order: { order_code: 'SO-01' }, items: [] }],
                                total: exported21 ? 20 : 21,
                            },
                        };
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async (url: string) => {
                    if (url === '/inventory/deliveries/21/confirm') exported21 = true;
                    return { data: {} };
                },
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPageWithPaging(api, '?tab=EXPORT_REQUESTS');
            await act(async () => { root.render(h(Page, { key: 'd1' })); });

            assert.deepEqual(deliveryCalls[0], { page: '1', limit: '20' });
            assert.equal(dom.window.document.querySelector('[data-tab-btn="EXPORT_REQUESTS"] [data-badge]')?.textContent, '21');

            const nextBtn = dom.window.document.querySelector('[data-tab-panel="EXPORT_REQUESTS"] [data-next-page]') as HTMLButtonElement;
            await act(async () => { nextBtn.click(); });
            assert.deepEqual(deliveryCalls[1], { page: '2', limit: '20' });

            const exportBtn = [...dom.window.document.querySelectorAll('[data-tab-panel="EXPORT_REQUESTS"] button')]
                .find(b => (b.textContent || '').includes('Xuất Kho')) as HTMLButtonElement;
            await act(async () => { exportBtn.click(); });
            await act(async () => { await Promise.resolve(); });

            assert.equal(deliveryCalls[2].page, '2');
            assert.equal(deliveryCalls[3].page, '1');
            assert.ok(dom.window.document.querySelector('[data-tab-panel="EXPORT_REQUESTS"] [data-row="DO-01"]'));
            assert.equal(dom.window.document.querySelector('[data-tab-btn="EXPORT_REQUESTS"] [data-badge]')?.textContent, '20');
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
