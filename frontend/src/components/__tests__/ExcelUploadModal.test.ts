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
    '/upload/suppliers': {
      count: 2,
      errors: [],
      warnings: [{ row: 3, code: 'NCC-01', warning: 'Nhà cung cấp đã có, bỏ qua cột công nợ' }],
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
    '../utils/alertsHelper': await import('../../utils/alertsHelper.ts'),
    '../utils/salesImportPreview': await import('../../utils/salesImportPreview.ts'),
  };
  const compiled = { exports: { default: null } };
  new Function('module', 'require', code)(compiled, (id: keyof typeof modules) => modules[id]);
  const Modal = compiled.exports.default as unknown as React.ComponentType<{
    open: boolean;
    type: 'customers' | 'suppliers' | 'sales';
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
    for (const type of ['customers', 'suppliers', 'sales'] as const) {
      await act(async () => root.render(createElement(Modal, { key: type, open: true, type, onClose: () => {} })));
      await act(async () => container.querySelector('button')!.click());
      if (type === 'customers') {
        assert.match(container.textContent!, /Thành công: 1 dòng/);
        assert.match(container.textContent!, /\[Dòng 3\] Thiếu mã/);
        assert.match(container.textContent!, /Chi tiết cảnh báo:\[Dòng 2\] \[KH-DEMO\] Trùng SĐT/);
      } else if (type === 'suppliers') {
        assert.match(container.textContent!, /Thành công: 2 dòng/);
        assert.match(container.textContent!, /Chi tiết cảnh báo:\[Dòng 3\] \[NCC-01\] Nhà cung cấp đã có, bỏ qua cột công nợ/);
      } else {
        assert.match(container.textContent!, /Thành công: 2 đơn/);
        assert.doesNotMatch(container.textContent!, /Chi tiết cảnh báo/);
      }
    }
    assert.deepEqual(alerts, ['Đã import thành công 1 dòng!', 'Đã import thành công 2 dòng!', 'Đã import thành công 2 đơn!']);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    globals.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    dom.window.close();
  }
});

test('ExcelUploadModal (supportsPreview) kiểm tra dryRun, chặn gửi hai lần, biên nhận và CSV lỗi', async () => {
  const source = await readFile(new URL('../ExcelUploadModal.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const previewHelpers = await import('../../utils/salesImportPreview.ts');
  const alertsHelper = await import('../../utils/alertsHelper.ts');
  const { createElement } = React;
  const posts: Array<{ url: string; params?: Record<string, unknown> }> = [];
  let releaseImport: () => void = () => {};
  const importGate = new Promise<void>((resolve) => { releaseImport = resolve; });
  const previewData = {
    dryRun: true,
    validOrderCount: 1,
    errorRowCount: 1,
    orders: [{ key: 'k1', rows: [2, 3], customer_code: 'KH-TEST-01', customer_name: 'Khách Test 01', order_date: '2026-08-25', line_count: 2, total_quantity: 5, estimated_total: 160000, existing_order_codes: [] }],
    errors: [{ row: 4, error: 'Dòng 4: Sản phẩm TEST-OFF đã ngừng kinh doanh' }],
    warnings: [
      { type: 'duplicate_row', rows: [2, 5], message: 'Dòng 2, 5 giống hệt nhau' },
      { type: 'unknown_sku', rows: [3], message: 'Dòng 3: SKU TEST-NEW chưa có trong danh mục — sẽ tạo dòng không gắn sản phẩm' },
    ],
  };
  const importData = { count: 1, errors: [{ row: 4, error: 'Dòng 4: Sản phẩm TEST-OFF đã ngừng kinh doanh' }], errorRowCount: 1 };
  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const Btn = ({ children, onClick, disabled }: React.PropsWithChildren<{ onClick?: () => void; disabled?: boolean }>) =>
    createElement('button', { onClick, disabled, 'data-btn': '1' }, children);
  const antd = {
    Modal: Box,
    Button: Btn,
    Progress: Box,
    Space: Box,
    Typography: { Text: Box },
    Alert: ({ message, description }: { message: React.ReactNode; description: React.ReactNode }) => createElement('div', null, message, description),
    Table: ({ dataSource, columns }: { dataSource: any[]; columns: any[] }) =>
      createElement('div', null, dataSource.map((row, i) => createElement('div', { key: i }, columns.map((c, j) =>
        createElement('span', { key: j }, c.render ? c.render(undefined, row) : String(row[c.dataIndex] ?? '')))))),
    List: Object.assign(
      ({ dataSource, renderItem }: { dataSource: unknown[]; renderItem: (item: unknown) => React.ReactNode }) =>
        dataSource.map((item, index) => createElement(Box, { key: index }, renderItem(item))),
      { Item: Box },
    ),
    Upload: {
      Dragger: ({ beforeUpload }: { beforeUpload: (file: File) => void }) =>
        createElement('button', { id: 'dragger', onClick: () => beforeUpload(new File(['x'], 'test.xlsx')) }, 'Upload'),
    },
    message: { success: () => {}, warning: () => {}, error: () => {} },
  };
  const icons = new Proxy({}, { get: () => Box });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    '../utils/alertsHelper': alertsHelper,
    '../utils/salesImportPreview': previewHelpers,
    '../utils/api': {
      post: async (url: string, _body: unknown, config?: { params?: Record<string, unknown> }) => {
        posts.push({ url, params: config?.params });
        if (config?.params?.dryRun) return { data: previewData };
        await importGate;
        return { data: importData };
      },
    },
  };
  const compiled = { exports: { default: null } };
  new Function('module', 'require', code)(compiled, (id: string) => modules[id]);
  const Modal = compiled.exports.default as unknown as React.ComponentType<{
    open: boolean;
    type: 'sales';
    supportsPreview?: boolean;
    onClose: () => void;
    onSuccess?: () => void;
  }>;

  const dom = new JSDOM('<div id="root"></div>');
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousActEnvironment = globals.IS_REACT_ACT_ENVIRONMENT;
  let csvBlob: Blob | null = null;
  (dom.window.URL as any).createObjectURL = (blob: Blob) => { csvBlob = blob; return 'blob:test'; };
  (dom.window.URL as any).revokeObjectURL = () => {};
  globals.window = dom.window as unknown as Window & typeof globalThis;
  (globals as any).document = dom.window.document;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  const findButton = (label: RegExp) =>
    Array.from(container.querySelectorAll('button[data-btn]')).find((b) => label.test(b.textContent || '')) as HTMLButtonElement | undefined;
  let successCalls = 0;
  try {
    await act(async () => root.render(createElement(Modal, { open: true, type: 'sales', supportsPreview: true, onClose: () => {}, onSuccess: () => { successCalls++; } })));
    await act(async () => (container.querySelector('#dragger') as HTMLButtonElement).click());
    assert.deepEqual(posts, [{ url: '/upload/sales', params: { dryRun: 1 } }]);
    const text = container.textContent!;
    assert.match(text, /chưa ghi dữ liệu/);
    assert.match(text, /Đơn hợp lệ sẽ tạo: 1/);
    assert.match(text, /Dòng lỗi: 1/);
    assert.match(text, /Cảnh báo trùng: 1/);
    assert.match(text, /KH-TEST-01 - Khách Test 01/);
    assert.match(text, /160\.000/);
    assert.match(text, /\[Dòng 4\] Dòng 4: Sản phẩm TEST-OFF đã ngừng kinh doanh/);
    assert.match(text, /Dòng 2, 5 giống hệt nhau/);
    assert.match(text, /SKU chưa có trong danh mục \(vẫn nhập, dòng không gắn sản phẩm\): 1/);
    assert.match(text, /Dòng 3: SKU TEST-NEW chưa có trong danh mục — sẽ tạo dòng không gắn sản phẩm/);
    assert.ok(findButton(/Chọn file khác/));

    const confirm = findButton(/Nhập 1 đơn hợp lệ/)!;
    assert.equal(confirm.disabled, false);
    await act(async () => { confirm.click(); confirm.click(); });
    assert.equal(findButton(/Nhập 1 đơn hợp lệ/)!.disabled, true);
    await act(async () => { releaseImport(); await importGate; });
    assert.equal(posts.filter((p) => !p.params).length, 1, 'chỉ gửi nhập thật một lần');
    assert.equal(successCalls, 1);
    const receipt = container.textContent!;
    assert.match(receipt, /Biên nhận nhập đơn hàng/);
    assert.match(receipt, /Đã tạo: 1 đơn hàng/);
    assert.match(receipt, /Dòng lỗi \(không nhập\): 1/);

    await act(async () => findButton(/Tải danh sách lỗi \(CSV\)/)!.click());
    assert.ok(csvBlob);
    const bytes = new Uint8Array(await (csvBlob as unknown as Blob).arrayBuffer());
    assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    assert.match(new TextDecoder().decode(bytes), /"4","Dòng 4: Sản phẩm TEST-OFF đã ngừng kinh doanh"/);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    Reflect.deleteProperty(globals, 'document');
    globals.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    dom.window.close();
  }
});
