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

test('historyPageParams and hasActiveHistoryFilter build query params cleanly', () => {
    assert.deepEqual(
        tabState.historyPageParams({ page: 1, limit: 20, q: '' }),
        { page: '1', limit: '20' },
    );
    assert.deepEqual(
        tabState.historyPageParams({
            page: 2,
            limit: 50,
            q: '  PNK-01  ',
            type: 'IMPORT',
            warehouse: 'KHO_TP',
            from: '2026-12-01',
            to: '2026-12-31',
        }),
        {
            page: '2',
            limit: '50',
            q: 'PNK-01',
            type: 'IMPORT',
            warehouse: 'KHO_TP',
            from: '2026-12-01',
            to: '2026-12-31',
        },
    );
    assert.equal(tabState.hasActiveHistoryFilter({ q: '   ' }), false);
    assert.equal(tabState.hasActiveHistoryFilter({ q: 'SP', type: undefined }), true);
    assert.equal(tabState.hasActiveHistoryFilter({ q: '', type: 'EXPORT' }), true);
    assert.equal(tabState.hasActiveHistoryFilter({ q: '', warehouse: 'KHO_TP' }), true);
    assert.equal(tabState.hasActiveHistoryFilter({ q: '', from: '2026-12-01' }), true);
});

async function loadInventoryPageForHistory(api: any, search = '?tab=HISTORY', isMobile = false) {
    const source = await readFile(new URL('../../InventoryPage.tsx', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

    const Form: any = ({ children }: any) => h('form', null, children);
    Form.Item = Box;
    Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, getFieldValue() {}, validateFields: async () => ({}), submit() {} }];
    Form.useWatch = () => undefined;

    const Table = ({ dataSource = [], columns = [], loading, pagination, locale }: any) =>
        h(
            'div',
            {
                'data-table': 'true',
                'data-loading': String(Boolean(loading)),
                'data-rows': String((dataSource || []).length),
                'data-page': pagination ? String(pagination.current) : '',
                'data-total': pagination ? String(pagination.total) : '',
                'data-show-total': pagination?.showTotal ? String(pagination.showTotal(pagination.total)) : '',
                'data-empty-text': typeof locale?.emptyText === 'string' ? locale.emptyText : '',
            },
            (dataSource || []).map((row: any, rIdx: number) =>
                h(
                    'div',
                    { key: row.id ?? row.key ?? rIdx, 'data-row': String(row.item_code || row.code || row.id || rIdx) },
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
    Input.Search = ({ value, onChange, onSearch, placeholder, style }: any) =>
        h(
            'div',
            { 'data-search-wrap': placeholder || 'search', 'data-width': String(style?.width ?? '') },
            h('input', {
                'data-search': placeholder || 'search',
                value: value || '',
                readOnly: true,
            }),
            h('button', {
                type: 'button',
                'data-search-type': 'SP01',
                onClick: () => onChange?.({ target: { value: 'SP01' } }),
            }),
            h('button', {
                type: 'button',
                'data-search-clear': 'true',
                onClick: () => onSearch?.(''),
            }),
        );
    Input.TextArea = () => null;
    const Select: any = ({ children, placeholder, value, onChange, style }: any) =>
        h(
            'select',
            {
                'data-select': placeholder || 'select',
                'data-width': String(style?.width ?? ''),
                value: value || '',
                onChange: (e: any) => onChange?.(e.target.value || undefined),
            },
            children,
        );
    Select.Option = ({ children, value }: any) => h('option', { value }, children);
    const DatePicker = ({ placeholder, onChange, style }: any) =>
        h(
            'div',
            { 'data-date-wrap': placeholder || 'date', 'data-width': String(style?.width ?? '') },
            h('button', {
                type: 'button',
                'data-date-pick': placeholder || 'date',
                onClick: () => onChange?.(dayjs(placeholder === 'Từ ngày' ? '2026-12-01' : '2026-12-31')),
            }),
            h('button', {
                type: 'button',
                'data-date-clear': placeholder || 'date',
                onClick: () => onChange?.(null),
            }),
        );
    const Badge = ({ count }: any) => (count > 0 ? h('span', { 'data-badge': String(count) }, String(count)) : null);
    const Popconfirm = ({ children }: any) => h('span', null, children);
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
        DatePicker,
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
        '../hooks/useMobile': { default: () => isMobile, __esModule: true },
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

test('InventoryPage HISTORY tab: paging, 300ms debounce, filters reset to page 1, stale gate, retreat, empty text, mobile layout', async (t) => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
    const g = globalThis as any;
    const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const root = createRoot(dom.window.document.getElementById('root')!);
    try {
        await t.test('filters, 300ms search debounce, page reset, stale drop, retreat, and empty filter message', async () => {
            const historyCalls: { params: any; signal?: AbortSignal }[] = [];
            let holdNextHistory = false;
            const slowDeferred = createDeferred<any>();
            let returnEmptyOnPage2 = false;

            const api = {
                get: async (url: string, config?: any) => {
                    if (url === '/inventory/history') {
                        historyCalls.push({ params: config?.params, signal: config?.signal });
                        if (holdNextHistory) {
                            holdNextHistory = false;
                            return slowDeferred.promise;
                        }
                        const p = config?.params || {};
                        if (p.q === 'SP01' && p.type === 'IMPORT' && p.warehouse === 'KHO_TP' && p.from === '2026-12-01' && p.to === '2026-12-31') {
                            return { data: { items: [], total: 0 } };
                        }
                        if (p.page === '2') {
                            return returnEmptyOnPage2
                                ? { data: { items: [], total: 20 } }
                                : { data: { items: [{ id: 21, item_code: 'SP-P2', type: 'IMPORT', warehouse: 'KHO_TP', quantity: 1, balance_after: 1 }], total: 25 } };
                        }
                        return {
                            data: {
                                items: [{ id: 1, item_code: 'SP-P1', type: 'IMPORT', warehouse: 'KHO_TP', quantity: 2, balance_after: 2 }],
                                total: returnEmptyOnPage2 ? 20 : 25,
                            },
                        };
                    }
                    if (url === '/inventory/warehouses') {
                        return { data: [{ code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true }] };
                    }
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };

            const Page = await loadInventoryPageForHistory(api, '?tab=HISTORY', false);
            await act(async () => { root.render(h(Page, { key: 'h1' })); });

            // Initial fetch sends page=1, limit=20 and renders "Tổng 25 giao dịch"
            assert.equal(historyCalls.length, 1);
            assert.deepEqual(historyCalls[0].params, { page: '1', limit: '20' });
            const getTable = () => dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-table="true"]');
            assert.equal(getTable()?.getAttribute('data-show-total'), 'Tổng 25 giao dịch');

            // Go to page 2
            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-next-page]') as HTMLButtonElement).click();
            });
            assert.deepEqual(historyCalls[1].params, { page: '2', limit: '20' });
            assert.equal(getTable()?.getAttribute('data-page'), '2');

            // Start slow page 3 request, then type in search box -> aborts slow request, debounces 300ms, resets to page 1
            holdNextHistory = true;
            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-next-page]') as HTMLButtonElement).click();
            });
            assert.equal(historyCalls.length, 3);
            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-search-type="SP01"]') as HTMLButtonElement).click();
            });
            assert.equal(historyCalls[2].signal?.aborted, true, 'typing must abort prior in-flight request');
            assert.equal(historyCalls.length, 3, 'must wait 300ms before firing debounced search');

            await act(async () => { await new Promise(r => setTimeout(r, 340)); });
            assert.equal(historyCalls.length, 4);
            assert.deepEqual(historyCalls[3].params, { page: '1', limit: '20', q: 'SP01' });

            // Late slow response must be ignored and not overwrite page 1
            await act(async () => { slowDeferred.resolve({ data: { items: [{ id: 99, item_code: 'OLD' }], total: 99 } }); });
            assert.equal(getTable()?.getAttribute('data-page'), '1');
            assert.equal(dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-row="OLD"]'), null);

            // Apply type, warehouse, from, to -> each resets to page 1; full combination returns 0 rows & filtered emptyText
            const typeSelect = dom.window.document.querySelector('[data-tab-panel="HISTORY"] select[data-select="Loại giao dịch"]') as HTMLSelectElement;
            await act(async () => {
                typeSelect.value = 'IMPORT';
                typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            });
            assert.deepEqual(historyCalls[4].params, { page: '1', limit: '20', q: 'SP01', type: 'IMPORT' });

            const whSelect = dom.window.document.querySelector('[data-tab-panel="HISTORY"] select[data-select="Tất cả kho"]') as HTMLSelectElement;
            await act(async () => {
                whSelect.value = 'KHO_TP';
                whSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            });
            assert.deepEqual(historyCalls[5].params, { page: '1', limit: '20', q: 'SP01', type: 'IMPORT', warehouse: 'KHO_TP' });

            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-date-pick="Từ ngày"]') as HTMLButtonElement).click();
            });
            assert.deepEqual(historyCalls[6].params, { page: '1', limit: '20', q: 'SP01', type: 'IMPORT', warehouse: 'KHO_TP', from: '2026-12-01' });

            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-date-pick="Đến ngày"]') as HTMLButtonElement).click();
            });
            assert.deepEqual(historyCalls[7].params, { page: '1', limit: '20', q: 'SP01', type: 'IMPORT', warehouse: 'KHO_TP', from: '2026-12-01', to: '2026-12-31' });
            assert.equal(getTable()?.getAttribute('data-rows'), '0');
            assert.equal(getTable()?.getAttribute('data-empty-text'), 'Không có giao dịch phù hợp bộ lọc');

            // Clear filters -> go to page 2 -> empty page 2 with total=20 retreats to page 1
            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-search-clear]') as HTMLButtonElement).click();
            });
            returnEmptyOnPage2 = true;
            await act(async () => {
                (dom.window.document.querySelector('[data-tab-panel="HISTORY"] [data-next-page]') as HTMLButtonElement).click();
            });
            const lastTwo = historyCalls.slice(-2);
            assert.equal(lastTwo[0].params.page, '2');
            assert.equal(lastTwo[1].params.page, '1');
            assert.equal(getTable()?.getAttribute('data-page'), '1');
            assert.equal(getTable()?.getAttribute('data-show-total'), 'Tổng 20 giao dịch');
        });

        await t.test('mobile 390px layout uses wrapping flex filter controls', async () => {
            const api = {
                get: async (url: string) => {
                    if (url === '/inventory/history') return { data: { items: [], total: 0 } };
                    if (url.includes('count_only=1')) return { data: { count: 0 } };
                    return { data: [] };
                },
                post: async () => ({ data: {} }),
                put: async () => ({ data: {} }),
                delete: async () => ({ data: {} }),
            };
            const Page = await loadInventoryPageForHistory(api, '?tab=HISTORY', true);
            await act(async () => { root.render(h(Page, { key: 'h-mobile' })); });

            const panel = dom.window.document.querySelector('[data-tab-panel="HISTORY"]')!;
            assert.equal(panel.querySelector('[data-search-wrap]')?.getAttribute('data-width'), '100%');
            assert.equal(panel.querySelector('select[data-select="Loại giao dịch"]')?.getAttribute('data-width'), 'calc(50% - 4px)');
            assert.equal(panel.querySelector('select[data-select="Tất cả kho"]')?.getAttribute('data-width'), 'calc(50% - 4px)');
            assert.equal(panel.querySelector('[data-date-wrap="Từ ngày"]')?.getAttribute('data-width'), 'calc(50% - 4px)');
            assert.equal(panel.querySelector('[data-date-wrap="Đến ngày"]')?.getAttribute('data-width'), 'calc(50% - 4px)');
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
