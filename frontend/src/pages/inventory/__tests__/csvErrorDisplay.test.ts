import * as dateUtils from '../../../utils/dateUtils.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as inventoryCsvLimits from '../../../utils/inventoryCsvLimits.ts';
import * as openingStockHelpers from '../../../utils/openingStockHelpers.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

async function compileOpeningStockPage(api: any) {
  const source = await readFile(new URL('../OpeningStockPage.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const Form: any = ({ children }: any) => h('form', null, children);
  Form.Item = Box;
  Form.useForm = () => [
    {
      setFieldsValue() {},
      resetFields() {},
      validateFields: async () => ({}),
    },
  ];

  const Alert = ({ message: msg, description }: any) =>
    h(
      'div',
      { 'data-alert': String(msg || '') },
      h('div', { 'data-alert-message': 'true' }, msg),
      h('div', { 'data-alert-description': 'true' }, description),
    );

  const Button = ({ children, onClick, disabled, loading }: any) =>
    h(
      'button',
      { type: 'button', onClick, disabled: Boolean(disabled), 'data-loading': String(Boolean(loading)) },
      children,
    );

  const Input: any = ({ value, onChange }: any) =>
    h('input', { value: value || '', onChange, readOnly: !onChange });
  const Select: any = () => null;
  const Table = () => null;

  const antd = {
    Alert,
    Button,
    Card: ({ title, extra, children }: any) => h('div', null, title, extra, children),
    Col: Box,
    DatePicker: () => null,
    Divider: () => null,
    Form,
    Input,
    InputNumber: () => null,
    Modal: ({ open, children }: any) => (open ? h('div', { 'data-modal': 'true' }, children) : null),
    Popconfirm: Box,
    Row: Box,
    Select,
    Space: Box,
    Statistic: () => null,
    Table,
    Tag: Box,
    Tooltip: Box,
    Typography: { Title: Box, Text: Box },
    message: { success() {}, error() {}, warning() {} },
  };

  const icons = new Proxy({}, { get: () => () => null });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    'react-router-dom': { Link: Box },
    '../../utils/dateUtils': dateUtils,
    dayjs,
    '../../utils/api': { default: api, __esModule: true },
    '../../hooks/usePermission': {
      default: () => ({ canCreate: true, canUpdate: true, canDelete: true, canViewCost: true }),
      __esModule: true,
    },
    '../../utils/inventoryCsvLimits': inventoryCsvLimits,
    '../../utils/openingStockHelpers': openingStockHelpers,
  };

  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import: ${id}`);
    return modules[id];
  });
  return compiled.exports.default as React.ComponentType;
}

test('OpeningStockPage displays all CSV errors in a scrollable container and looks up missing codes via API', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    act: g.IS_REACT_ACT_ENVIRONMENT,
  };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const lookupQueries: Array<{ url: string; params: any }> = [];
  const api = {
    get: async (url: string, config?: any) => {
      if (url === '/lookups/products' && config?.params?.q) {
        lookupQueries.push({ url, params: config.params });
        if (config.params.q === 'SP-5001') {
          return { data: [{ id: 5001, sku: 'SP-5001', name: 'San pham 5001', unit: 'cái' }] };
        }
        return { data: [] };
      }
      if (url === '/lookups/materials' && config?.params?.q) {
        lookupQueries.push({ url, params: config.params });
        return { data: [] };
      }
      if (url === '/lookups/products') {
        return { data: [{ id: 1, sku: 'SP-0001', name: 'San pham 1', unit: 'cái' }] };
      }
      if (url === '/lookups/warehouses?includeInactive=true') {
        return { data: [{ code: 'KHO_TP', name: 'Kho TP', is_active: true }] };
      }
      return { data: [] };
    },
    post: async () => ({ data: {} }),
    patch: async () => ({ data: {} }),
    delete: async () => ({ data: {} }),
  };

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    const Page = await compileOpeningStockPage(api);
    await act(async () => {
      root.render(h(Page));
    });

    const openBtn = [...dom.window.document.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('Lập phiếu tồn đầu kỳ'),
    ) as HTMLButtonElement;
    assert.ok(openBtn);
    await act(async () => {
      openBtn.click();
    });

    const fileInput = dom.window.document.querySelector('input[type="file"]') as HTMLInputElement;
    assert.ok(fileInput);

    const csvText = [
      'item_type,code,quantity,unit_cost,note',
      'PRODUCT,SP-5001,5,10000,Ngoai 5000 dong',
      'PRODUCT,MISSING-1,1,100,e1',
      'PRODUCT,MISSING-2,1,100,e2',
      'PRODUCT,MISSING-3,1,100,e3',
      'PRODUCT,MISSING-4,1,100,e4',
      'PRODUCT,MISSING-5,1,100,e5',
      'PRODUCT,MISSING-6,1,100,e6',
    ].join('\n');

    const fakeFile = {
      size: csvText.length,
      text: async () => csvText,
    };
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [fakeFile],
    });

    await act(async () => {
      fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(
      lookupQueries.some((q) => q.url === '/lookups/products' && q.params?.q === 'SP-5001'),
      'expected fallback lookup for SP-5001',
    );

    const alertDesc = dom.window.document.querySelector(
      '[data-alert="Có 6 dòng CSV bị bỏ qua"] [data-alert-description="true"]',
    );
    assert.ok(alertDesc, 'expected CSV errors alert');
    const scrollBox = alertDesc.firstElementChild as HTMLElement;
    assert.equal(scrollBox.style.overflowY, 'auto');
    const renderedLines = [...scrollBox.children].map((el) => el.textContent || '');
    assert.equal(renderedLines.length, 6, 'all 6 error lines must be displayed, not sliced to 5');
    assert.ok(renderedLines.some((t) => t.includes('MISSING-6')));
    assert.ok(!renderedLines.some((t) => t.includes('SP-5001')));
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
  }
});
