import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

test('ExcelUploadModal renders warnings and uses the sales order unit', async () => {
  const source = await readFile(new URL('../ExcelUploadModal.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const { createElement } = React;
  const alerts: string[] = [];
  const uploadResults = {
    '/upload/customers': {
      count: 1,
      errors: [{ row: 3, error: 'Thiếu mã' }],
      warnings: [{ row: 2, code: 'KH-DEMO', warning: 'Trùng SĐT' }],
    },
    '/upload/sales': { count: 2, errors: [] },
  };
  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const antd = {
    Modal: Box,
    Button: Box,
    Progress: Box,
    Typography: { Text: Box },
    Alert: ({ description }: { description: React.ReactNode }) => description,
    List: Object.assign(
      ({ dataSource, renderItem }: { dataSource: unknown[]; renderItem: (item: unknown) => React.ReactNode }) =>
        dataSource.map((item, index) => createElement(Box, { key: index }, renderItem(item))),
      { Item: Box },
    ),
    Upload: {
      Dragger: ({ beforeUpload }: { beforeUpload: (file: File) => void }) =>
        createElement('button', { onClick: () => beforeUpload(new File([], 'demo.xlsx')) }, 'Upload'),
    },
    message: { success: (text: string) => alerts.push(text) },
  };
  const modules = {
    react: React,
    antd,
    '@ant-design/icons': { CheckCircleOutlined: Box, CloseCircleOutlined: Box, InboxOutlined: Box },
    '../utils/api': { post: async (url: keyof typeof uploadResults) => ({ data: uploadResults[url] }) },
  };
  const compiled = { exports: { default: null } };
  new Function('module', 'require', code)(compiled, (id: keyof typeof modules) => modules[id]);
  const Modal = compiled.exports.default as unknown as React.ComponentType<{
    open: boolean;
    type: 'customers' | 'sales';
    onClose: () => void;
  }>;

  const dom = new JSDOM('<div id="root"></div>');
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousActEnvironment = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.window = dom.window as unknown as Window & typeof globalThis;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    for (const type of ['customers', 'sales'] as const) {
      await act(async () => root.render(createElement(Modal, { key: type, open: true, type, onClose: () => {} })));
      await act(async () => container.querySelector('button')!.click());
      if (type === 'customers') {
        assert.match(container.textContent!, /Thành công: 1 dòng/);
        assert.match(container.textContent!, /\[Dòng 3\] Thiếu mã/);
        assert.match(container.textContent!, /Chi tiết cảnh báo:\[Dòng 2\] \[KH-DEMO\] Trùng SĐT/);
      } else {
        assert.match(container.textContent!, /Thành công: 2 đơn/);
        assert.doesNotMatch(container.textContent!, /Chi tiết cảnh báo/);
      }
    }
    assert.deepEqual(alerts, ['Đã import thành công 1 dòng!', 'Đã import thành công 2 đơn!']);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    globals.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    dom.window.close();
  }
});
