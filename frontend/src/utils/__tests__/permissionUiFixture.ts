import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { Route, Routes } from 'react-router-dom';
import ts from 'typescript';
import * as permissions from '../permissions.ts';
import * as authSession from '../authSession.ts';
import * as importPermissions from '../importPermissions.ts';
import * as purchaseReturns from '../purchaseReturnHelper.ts';
import * as portalLinkHelper from '../portalLinkHelper.ts';
import * as posResponsive from '../posResponsive.ts';

type Element = React.ReactElement<Record<string, any>>;
type User = { permissions: { module_code: string; can_view?: boolean; can_create?: boolean;
    can_update?: boolean; can_delete?: boolean }[] };

const require = createRequire(import.meta.url);
const noOp = () => {};
const component = () => null;
const Form = Object.assign(() => null, { useForm: () => [{}], Item: component });
const ConfigProvider = Object.assign(() => null, { config: noOp });
const Menu = () => null;
const Tabs = () => null;
const Table = () => null;
const Button = () => null;
const antd = new Proxy({
    Form, ConfigProvider, Menu, Tabs, Table, Button, Card: () => null,
    Input: Object.assign(() => null, { Password: component, TextArea: component }),
    Radio: Object.assign(() => null, { Button: component, Group: component }),
    List: Object.assign(() => null, { Item: component }),
    DatePicker: Object.assign(() => null, { RangePicker: component }),
    Layout: Object.assign(() => null, { Header: component, Content: component, Footer: component, Sider: component }),
    theme: { useToken: () => ({ token: {} }) },
    Typography: { Title: component, Text: component, Paragraph: component },
}, { get: (target, name) => Reflect.get(target, name) ?? component });
const icons = new Proxy<Record<string, () => null>>({}, {
    get: (target, name: string) => target[name] ?? (target[name] = () => null),
});
const react = {
    ...React,
    useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, noOp],
    useMemo: (compute: () => unknown) => compute(),
    useEffect: noOp,
    useRef: () => ({ current: null }),
};

const compiledFiles = new Map<string, string>();

// Node's test runner cannot load TSX directly. Compile the real modules and
// supply test doubles for hooks with side effects and unrelated UI dependencies.
function load(file: string, imports: Record<string, unknown>, user?: User) {
    let code = compiledFiles.get(file);
    if (code === undefined) {
        code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
            fileName: file,
            compilerOptions: {
                target: ts.ScriptTarget.ES2020,
                module: ts.ModuleKind.CommonJS,
                jsx: ts.JsxEmit.React,
                esModuleInterop: true,
            },
        }).outputText.replace(/\bimport\.meta\.env\b/g, 'viteEnv');
        compiledFiles.set(file, code);
    }
    const exports: Record<string, any> = {};
    runInNewContext(code, {
        exports,
        require: (name: string) => imports[name] ?? component,
        window: { location: { pathname: '/' } },
        localStorage: {
            getItem: (key: string) => key === 'token' ? 'demo-token' : key === 'user' ? JSON.stringify(user) : null,
        },
        URLSearchParams,
        viteEnv: { DEV: false },
    }, { filename: file });
    return exports;
}

export function groupUser(name: string): User {
    const catalog = load('../../../../src/auth/permission-catalog.ts', {});
    const templates = load('../../../../src/auth/default-group-templates.ts', { './permission-catalog': catalog });
    const group = templates.DEFAULT_GROUP_TEMPLATES.find((template: { name: string }) => template.name === name);
    assert.ok(group, name);
    return { permissions: group.permissions };
}

function elements(node: unknown): Element[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement<Record<string, any>>(node)) return [];
    return [node, ...elements(node.props.children)];
}

function findElement(node: unknown, type: unknown): Element {
    const element = elements(node).find((candidate) => candidate.type === type);
    assert.ok(element);
    return element;
}

export function inventoryUi(user: User) {
    const router = require('react-router-dom');
    const config = load('../../config/packages.ts', {});
    const { default: App } = load('../../App.tsx', {
        react, antd, '@ant-design/icons': icons, 'react-router-dom': router,
        './theme/brand': { brandColors: {} },
        './config/packages': config,
        './utils/permissions': permissions,
        './utils/authSession': authSession,
        './utils/importPermissions': importPermissions,
        './utils/posResponsive': posResponsive,
        './components/common/LanguageSwitcher': { LanguageSwitcher: component },
        './hooks/useMobile': () => false,
        './hooks/useDemoMode': () => false,
        './hooks/useEntitlements': { useEntitlements: () => ({
            isEnabled: () => true, isAddonInstalled: () => true,
        }) },
        './hooks/useSubscription': { useSubscription: () => ({}) },
    }, user);
    const shell = elements(App()).find((element) => element.props.isAuthenticated === true
        && element.props.currentUser);
    assert.ok(shell);
    const tree = (shell.type as (props: Element['props']) => Element)(shell.props);
    const layout = elements(findElement(tree, Routes).props.children)
        .find((element) => element.type === Route && element.props.path === '*')?.props.element;
    const routes = findElement(layout, Routes);
    const menu = findElement(layout, Menu);
    const menuPaths = (items: { label: unknown; children?: any[] }[]): string[] => items.flatMap(
        (item) => item.children ? menuPaths(item.children) : elements(item.label).map((label) => label.props.to),
    );

    return {
        canOpen: (path: string) => router.matchRoutes(router.createRoutesFromChildren(routes.props.children), path)
            ?.at(-1)?.route.path === path,
        menuPaths: menuPaths(menu.props.items),
    };
}

export function apiKeysUi(user: User) {
    const permissionHook = load('../../hooks/usePermission.ts', { react }, user);
    const { ApiKeysTab } = load('../../pages/settings/ApiKeysTab.tsx', {
        react, antd, '@ant-design/icons': icons,
        '../../hooks/usePermission': permissionHook,
    }, user);
    const { default: Settings } = load('../../pages/SystemSettingsPage.tsx', {
        react, antd: { ...antd, Grid: { useBreakpoint: () => ({ md: true }) } }, '@ant-design/icons': icons,
        'react-router-dom': { useLocation: () => ({ search: '?tab=api_keys' }), useNavigate: () => noOp },
        './settings/ApiKeysTab': { ApiKeysTab },
        '../hooks/usePermission': permissionHook,
        '../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => false, loading: false }) },
        '../config/packages': load('../../config/packages.ts', {}),
        '../utils/systemSettingsAccess': load('../systemSettingsAccess.ts', {}),
        '../components/settings/ZnsConfigTab': { ZnsConfigTab: component },
        '../components/system/ChatbotConfigTab': { ChatbotConfigTab: component },
        '../utils/premiumGuards': { canRenderSystemSettingsPackageTab: () => false },
        '../components/copilot/voice/voiceStateMachine': { canAccessAiAdminSettings: () => false },
    }, user);
    const page = Settings();
    const menuItems = findElement(page, Menu).props.items as { children: { key: string }[] }[];
    if (!menuItems.some(({ children }) => children.some(({ key }) => key === 'api_keys'))) return null;

    const tree = (findElement(page, ApiKeysTab).type as () => Element)();
    const { columns } = findElement(tree, Table).props;
    const action = columns.find(({ key }: { key: string }) => key === 'action');
    const activeToken = { id: 1, is_active: true };
    const buttons = [...elements(tree), ...elements(action?.render(null, activeToken))]
        .filter((element) => element.type === Button)
        .map((element) => element.props.children);
    return { buttons };
}

export function inventoryWriteControls(user: User) {
    const permissionHook = load('../../hooks/usePermission.ts', { react }, user);
    const imports = {
        react, antd, '@ant-design/icons': icons, dayjs: require('dayjs'),
        '../hooks/usePermission': permissionHook,
        '../hooks/useMobile': () => false,
        '../utils/purchaseReturnHelper': purchaseReturns,
        '../utils/portalLinkHelper': portalLinkHelper,
        '../hooks/usePendingActions': () => ({ pending: new Map(), start: () => true, finish: noOp }),
    };
    const page = (name: string) => load(`../../pages/${name}.tsx`, imports, user).default();
    const materials = page('MaterialsPage');
    const suppliers = page('SuppliersPage');
    const deliveries = page('DeliveriesManagementPage');
    const firstTab = (tree: Element) => findElement(tree, Tabs).props.items[0].children;
    const actions = (tree: Element, key: string, row: object) => {
        const column = findElement(tree, Table).props.columns.find((item: { key: string }) => item.key === key);
        assert.ok(column);
        return elements(column.render(null, row));
    };
    const hasButton = (nodes: Element[], icon: string) => nodes.some(
        (node) => node.type === Button && node.props.icon?.type === icons[icon],
    );
    const materialActions = actions(firstTab(materials), 'action', { id: 1 });
    const supplierActions = actions(firstTab(suppliers), 'act', { id: 1 });
    const deliveryActions = actions(deliveries, 'actions', { id: 1, shipping_provider: 'GHTK', tracking_code: 'DEMO' });
    return {
        materials: [
            hasButton(elements(findElement(materials, antd.Card).props.extra), 'PlusOutlined'),
            hasButton(materialActions, 'EditOutlined'),
            hasButton(materialActions, 'DeleteOutlined'),
        ],
        suppliers: [
            hasButton(elements(suppliers), 'PlusOutlined'),
            hasButton(supplierActions, 'EditOutlined'),
            hasButton(supplierActions, 'DeleteOutlined'),
        ],
        deliveries: [hasButton(deliveryActions, 'SyncOutlined')],
    };
}
