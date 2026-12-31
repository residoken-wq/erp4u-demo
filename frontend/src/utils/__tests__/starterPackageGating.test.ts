import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import dayjs from 'dayjs';
import { PackageKey } from '../../config/packages.ts';
import { getTabRequiredResources } from '../../pages/inventory/inventoryTabState.ts';
import * as dateUtils from '../dateUtils.ts';
import * as salesPageHelper from '../salesPage.ts';
import * as salesDetailLookup from '../salesDetailLookup.ts';
import * as salesListState from '../salesListState.ts';
import * as salesOrderStatus from '../salesOrderStatus.ts';
import * as orderMoneyDisplay from '../orderMoneyDisplay.ts';
import * as salesOrderFilters from '../salesOrderFilters.ts';
import * as requestGuard from '../requestGuard.ts';
import * as salesRefresh from '../salesRefresh.ts';
import * as salesReturnHelper from '../salesReturnHelper.ts';
import * as layoutConfig from '../../config/layout.ts';

const __filename = fileURLToPath(import.meta.url);
const frontendRoot = resolve(dirname(__filename), '../../..');
const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

const STARTER_PACKAGES = new Set<PackageKey>([
    PackageKey.CORE,
    PackageKey.SALES,
    PackageKey.INVENTORY,
    PackageKey.FINANCE,
]);

async function renderSalesPage(opts: { productionEnabled: boolean; isMobile?: boolean; checkLookups?: boolean }) {
    const lookups: string[] = [];
    const source = await readFile(resolve(frontendRoot, 'src/pages/SalesPage.tsx'), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

    const Button = ({ children, onClick }: any) => h('button', { type: 'button', onClick }, children);
    const Dropdown = ({ menu, children }: any) =>
        h(
            'div',
            null,
            children,
            (menu?.items || []).map((it: any) =>
                h('button', { key: it.key, type: 'button', 'data-dropdown-item': it.key, onClick: it.onClick }, it.label),
            ),
        );
    const Select: any = ({ children }: any) => h('select', null, children);
    Select.Option = ({ children }: any) => h('option', null, children);
    const Input: any = () => h('input');
    Input.Search = () => h('input');
    const DatePicker: any = () => null;
    DatePicker.RangePicker = () => null;

    const antd = {
        Table: () => h('div'),
        Button,
        Card: ({ title, extra, children }: any) => h('div', null, title, extra, children),
        Tag: ({ children }: any) => h('span', null, children),
        Progress: () => null,
        Statistic: () => null,
        List: () => null,
        FloatButton: () => null,
        Avatar: () => null,
        Input,
        DatePicker,
        Space: Box,
        message: { success() {}, error() {}, warning() {}, info() {} },
        Tooltip: Box,
        Dropdown,
        Select,
        Segmented: () => null,
        Alert: () => null,
    };

    const icons = new Proxy({}, { get: () => () => null });
    const modules: Record<string, unknown> = {
        react: React,
        antd,
        '@ant-design/icons': icons,
        dayjs,
        'react-router-dom': {
            useNavigate: () => () => {},
            useSearchParams: () => [new URLSearchParams(), () => {}],
        },
        '../utils/api': {
            default: {
                get: async (url: string) => {
                    if (url === '/customers?lite=1' || url === '/lookups/users') lookups.push(url);
                    if (url.startsWith('/sales')) return { data: { items: [], groups: [], total: 0 } };
                    return { data: [] };
                },
            },
            __esModule: true,
        },
        '../components/common/ColumnVisibilityPicker': {
            default: () => null,
            useColumnVisibility: (_key: string, cols: any[]) => ({ visibleColumns: cols, pickerProps: {} }),
            __esModule: true,
        },
        '../components/QuickTaskModal': { default: () => null, __esModule: true },
        '../components/SalesOrderDetail': {
            default: ({ open, onReloadCustomers, onClose }: any) => open && h('div', null,
                h(Button, { onClick: onReloadCustomers }, 'Tải lại khách'),
                h(Button, { onClick: onClose }, 'Đóng đơn')),
            __esModule: true,
        },
        '../components/sales/SalesKpiDashboard': { SalesKpiDashboard: () => null },
        '../components/sales/SalesReturnListPanel': { default: () => null, __esModule: true },
        '../components/sales/PostCreateAttentionAlert': { default: () => null, __esModule: true },
        '../hooks/useMobile': { default: () => Boolean(opts.isMobile), __esModule: true },
        '../hooks/usePermission': {
            default: () => ({ canCreate: true, canUpdate: true, canView: true, canDelete: true }),
            __esModule: true,
        },
        '../hooks/useEntitlements': {
            useEntitlements: () => ({
                loading: false,
                mode: opts.productionEnabled ? 'all' : 'db',
                isEnabled: (pkg: PackageKey) => (opts.productionEnabled ? true : STARTER_PACKAGES.has(pkg)),
                isAddonInstalled: () => false,
                addons: {},
            }),
        },
        '../hooks/useSalesProductCatalog': {
            default: () => ({
                products: [],
                loading: false,
                error: false,
                ensureLoaded: async () => {},
                invalidate: () => {},
            }),
            __esModule: true,
        },
        '../config/packages': { PackageKey },
        '../config/layout': layoutConfig,
        '../utils/dateUtils': dateUtils,
        '../utils/salesPage': salesPageHelper,
        '../utils/salesDetailLookup': salesDetailLookup,
        '../utils/salesListState': salesListState,
        '../utils/salesOrderStatus': salesOrderStatus,
        '../utils/orderMoneyDisplay': orderMoneyDisplay,
        '../utils/salesOrderFilters': salesOrderFilters,
        '../utils/requestGuard': requestGuard,
        '../utils/salesRefresh': salesRefresh,
        '../utils/salesReturnHelper': salesReturnHelper,
        './SalesPage.css': {},
    };

    const compiled: any = { exports: {} };
    new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected import in SalesPage: ${id}`);
        return modules[id];
    });
    const SalesPage = compiled.exports.default as React.ComponentType;

    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
    const g = globalThis as any;
    const prev = { window: g.window, document: g.document, localStorage: g.localStorage, sessionStorage: g.sessionStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.sessionStorage = dom.window.sessionStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(dom.window.document.getElementById('root')!);
    try {
        await act(async () => { root.render(opts.checkLookups ? h(React.StrictMode, null, h(SalesPage)) : h(SalesPage)); });
        if (opts.checkLookups) {
            const click = async (label: string) => {
                const button = Array.from(dom.window.document.querySelectorAll('button')).find(b => b.textContent === label);
                assert.ok(button, label);
                await act(async () => { button.click(); });
            };
            await click('Làm mới');
            assert.deepEqual(lookups, []);
            await click('Tạo Đơn Mới');
            assert.deepEqual(lookups, ['/customers?lite=1', '/lookups/users']);
            await click('Đóng đơn');
            await click('Làm mới');
            await click('Tạo Đơn Mới');
            assert.equal(lookups.length, 2);
            await click('Tải lại khách');
            assert.deepEqual(lookups, ['/customers?lite=1', '/lookups/users', '/customers?lite=1']);
        }
        return dom.window.document.body.textContent || '';
    } finally {
        await act(async () => { root.unmount(); });
        g.window = prev.window;
        g.document = prev.document;
        g.localStorage = prev.localStorage;
        g.sessionStorage = prev.sessionStorage;
        g.IS_REACT_ACT_ENVIRONMENT = prev.act;
        if (prev.window === undefined) delete g.window;
        if (prev.document === undefined) delete g.document;
        if (prev.localStorage === undefined) delete g.localStorage;
        if (prev.sessionStorage === undefined) delete g.sessionStorage;
        dom.window.close();
    }
}

test('Item 1 & 3 (SalesOrderDetail): Tạo Dự án gated by PROJECTS and Bắt đầu sản xuất gated by PRODUCTION', () => {
    const src = readFileSync(resolve(frontendRoot, 'src/components/SalesOrderDetail.tsx'), 'utf8');
    assert.ok(src.includes('const isProjectsEnabled = !entitlementsLoading && isEnabled(PackageKey.PROJECTS);'));
    assert.ok(src.includes('const isProductionEnabled = !entitlementsLoading && isEnabled(PackageKey.PRODUCTION);'));
    assert.ok(src.includes('if (!isProjectsEnabled || !canCreateProject) return;'));
    assert.ok(src.includes("if (isProjectsEnabled && canCreateProject) actions.push({ key: 'proj', label: 'Tạo Dự án'"));
    assert.ok(src.includes("if (action === 'start-production' && !isProductionEnabled) return;"));
    assert.ok(src.includes("!lockedQuote && isProductionEnabled && canUpdateSales"));
});

test('Item 2 (inventoryTabState): GOODS_ISSUE excludes productionPlans when isProductionEnabled is false', () => {
    assert.deepEqual(
        getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing: true, canViewPlanning: true, isProductionEnabled: true }),
        ['goodsIssues', 'suppliers', 'purchaseOrders', 'productionPlans'],
    );
    assert.deepEqual(
        getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing: true, canViewPlanning: true, isProductionEnabled: false }),
        ['goodsIssues', 'suppliers', 'purchaseOrders'],
    );
});

test('SalesPage loads lookups once on open and reloads only customers on demand', async () => {
    await renderSalesPage({ productionEnabled: false, checkLookups: true });
});

test('Item 3 (SalesPage): hides Tạo Đơn Nhập Kho (Nội Bộ) on Starter and shows it when PRODUCTION is enabled', async () => {
    const starterDesktop = await renderSalesPage({ productionEnabled: false, isMobile: false });
    assert.ok(!starterDesktop.includes('Tạo Đơn Nhập Kho (Nội Bộ)'), 'Starter desktop must hide internal production order button');
    assert.ok(starterDesktop.includes('Tạo Đơn Mới'), 'Starter desktop keeps regular order creation');

    const starterMobile = await renderSalesPage({ productionEnabled: false, isMobile: true });
    assert.ok(!starterMobile.includes('Tạo Nhập Kho (NB)'), 'Starter mobile must hide internal production order menu item');

    const fullDesktop = await renderSalesPage({ productionEnabled: true, isMobile: false });
    assert.ok(fullDesktop.includes('Tạo Đơn Nhập Kho (Nội Bộ)'), 'Full package desktop shows internal production order button');

    const fullMobile = await renderSalesPage({ productionEnabled: true, isMobile: true });
    assert.ok(fullMobile.includes('Tạo Nhập Kho (NB)'), 'Full package mobile shows internal production order menu item');
});

test('Item 4 (PurchasingPage & FinancePage): gates PROJECTS, DESIGN, PRODUCTION, and HR lookups/UI', () => {
    const purchasingSrc = readFileSync(resolve(frontendRoot, 'src/pages/PurchasingPage.tsx'), 'utf8');
    assert.ok(purchasingSrc.includes('const isDesignEnabled = !entitlementsLoading && isEnabled(PackageKey.DESIGN);'));
    assert.ok(purchasingSrc.includes('const isProjectsEnabled = !entitlementsLoading && isEnabled(PackageKey.PROJECTS);'));
    assert.ok(purchasingSrc.includes('const isProductionEnabled = !entitlementsLoading && isEnabled(PackageKey.PRODUCTION);'));
    assert.ok(purchasingSrc.includes('if (!projectId || !isProjectsEnabled)'));
    assert.ok(purchasingSrc.includes('if (!isProductionEnabled || !pfoIds || pfoIds.length === 0) return [];'));
    assert.ok(purchasingSrc.includes("...(isDesignEnabled ? [{"));

    const financeSrc = readFileSync(resolve(frontendRoot, 'src/pages/FinancePage.tsx'), 'utf8');
    assert.ok(financeSrc.includes('const isProjectsEnabled = !entitlementsLoading && isEnabled(PackageKey.PROJECTS);'));
    assert.ok(financeSrc.includes('const canViewPayroll = canCreate && !entitlementsLoading && isEnabled(PackageKey.HR);'));
    // Chỉ một nơi tải dự án, và nơi đó phải kiểm tra gói trước (tránh fetchData ghi đè danh sách).
    assert.equal(financeSrc.split('/lookups/projects').length - 1, 1);
    assert.match(financeSrc, /if \(!isProjectsEnabled\) \{[\s\S]{0,200}?return;\s*\}\s*api\.get\(`\/lookups\/projects`\)/);
    assert.ok(financeSrc.includes('{isProjectsEnabled && ('));
});
