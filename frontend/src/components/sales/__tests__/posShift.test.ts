import * as dateUtils from '../../../utils/dateUtils.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import {
  calculateDenominationsTotal,
  calculateShiftDifference,
  generatePosShiftRequestKey,
  getPosCheckoutShiftBlockReason,
  isPosShiftCheckoutError,
  isShiftFromPreviousDay,
  shiftBusinessDateVN,
} from '../../../utils/posShiftHelpers.ts';

async function setupDomEnvironment() {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const globals = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
    localStorage?: Storage;
  };
  const prevWindow = globals.window;
  const prevDocument = (globals as any).document;
  const prevAct = globals.IS_REACT_ACT_ENVIRONMENT;
  const prevLocalStorage = globals.localStorage;

  globals.window = dom.window as unknown as Window & typeof globalThis;
  (globals as any).document = dom.window.document;
  globals.localStorage = dom.window.localStorage;
  globals.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  return {
    dom,
    container,
    root,
    cleanup: async () => {
      await act(async () => root.unmount());
      if (prevWindow !== undefined) globals.window = prevWindow;
      else Reflect.deleteProperty(globals, 'window');
      if (prevDocument !== undefined) (globals as any).document = prevDocument;
      else Reflect.deleteProperty(globals, 'document');
      if (prevLocalStorage !== undefined) globals.localStorage = prevLocalStorage;
      else Reflect.deleteProperty(globals, 'localStorage');
      globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

function createAntdMocks(messageCalls: { type: string; text: string }[] = []) {
  const { createElement } = React;
  const Box = ({ children }: React.PropsWithChildren<any>) => createElement('div', null, children);
  const Span = ({ children }: React.PropsWithChildren<any>) => createElement('span', null, children);

  const Button = ({
    children,
    onClick,
    disabled,
    ...rest
  }: React.PropsWithChildren<{
    onClick?: () => void;
    disabled?: boolean;
    [key: string]: unknown;
  }>) =>
    createElement(
      'button',
      {
        type: 'button',
        disabled: Boolean(disabled),
        onClick: () => !disabled && onClick?.(),
        'data-testid': rest['data-testid'],
      },
      children,
    );

  const Input = Object.assign(
    ({ value, onChange, placeholder }: any) =>
      createElement('input', {
        value: value ?? '',
        placeholder,
        onChange: (e: any) => onChange?.(e),
      }),
    {
      TextArea: ({ value, onChange, placeholder }: any) =>
        createElement('textarea', {
          value: value ?? '',
          placeholder,
          onChange: (e: any) => onChange?.(e),
        }),
    },
  );

  const InputNumber = ({ value, onChange, disabled, 'aria-label': ariaLabel }: any) =>
    createElement('input', {
      type: 'number',
      value: value ?? '',
      disabled: Boolean(disabled),
      'aria-label': ariaLabel,
      onChange: (e: any) => {
        const raw = e.target.value;
        onChange?.(raw === '' ? null : Number(raw));
      },
    });

  const Alert = ({ message, description, action }: any) =>
    createElement('div', { role: 'alert' }, message, description, action);

  const Modal = ({ open, title, children, footer, cancelText, onCancel }: any) =>
    open ? createElement('div', { 'data-modal': 'true' }, title, children, footer,
      cancelText && createElement('button', { onClick: onCancel }, cancelText)) : null;

  const Drawer = ({ open, title, children }: any) =>
    open ? createElement('div', { 'data-drawer': 'true' }, title, children) : null;

  const Select = Object.assign(
    ({ children, value, onChange, options }: any) =>
      createElement(
        'select',
        {
          value: value ?? '',
          onChange: (e: any) => onChange?.(e.target.value),
        },
        options
          ? options.map((opt: any) =>
              createElement('option', { key: opt.value, value: opt.value }, opt.label),
            )
          : children,
      ),
    {
      Option: ({ children, value }: any) => createElement('option', { value }, children),
    },
  );

  const Descriptions = Object.assign(
    ({ title, children }: any) => createElement('div', null, title, children),
    {
      Item: ({ label, children }: any) => createElement('div', null, label, ': ', children),
    },
  );

  const FormContext = React.createContext<Record<string, any>>({});
  const Form = Object.assign(
    ({ form, children }: any) =>
      createElement(FormContext.Provider, { value: form?.__store ?? {} }, children),
    {
      useForm: () => {
        const storeRef = React.useRef<Record<string, any>>({});
        return [
          {
            __store: storeRef.current,
            setFieldsValue: (vals: Record<string, any>) => {
              Object.assign(storeRef.current, vals);
            },
            validateFields: async () => ({ ...storeRef.current }),
          },
        ];
      },
      Item: ({ name, label, children }: any) => {
        const store = React.useContext(FormContext);
        return createElement(
          'label',
          null,
          label,
          React.isValidElement(children)
            ? React.cloneElement(children as React.ReactElement<any>, {
                value: store[name],
                onChange: (valOrEvent: any) => {
                  const val =
                    valOrEvent && typeof valOrEvent === 'object' && 'target' in valOrEvent
                      ? valOrEvent.target.value
                      : valOrEvent;
                  store[name] = val;
                },
              })
            : children,
        );
      },
    },
  );

  const antd = {
    Layout: Object.assign(Box, { Header: Box, Content: Box }),
    Row: Box,
    Col: Box,
    Card: ({ children, onClick }: any) => createElement('div', { onClick }, children),
    Input,
    InputNumber,
    Button,
    List: Object.assign(
      ({ dataSource = [], renderItem }: any) =>
        createElement('div', null, dataSource.map((item: any, i: number) => createElement(Box, { key: i }, renderItem(item)))),
      { Item: Object.assign(Box, { Meta: ({ title, description }: any) => createElement(Box, null, title, description) }) },
    ),
    Avatar: Box,
    Badge: Box,
    Select,
    Typography: { Title: Box, Text: Span },
    Statistic: Box,
    Divider: Box,
    Empty: ({ description }: any) => createElement('div', null, description),
    Tag: Span,
    Drawer,
    Modal,
    FloatButton: Box,
    Space: Object.assign(Box, { Compact: Box }),
    Alert,
    Tooltip: ({ title, children }: any) => createElement('div', { title }, children),
    Form,
    Descriptions,
    Spin: ({ tip }: any) => createElement('div', null, tip),
    Switch: ({ checked, onChange }: any) =>
      createElement('input', {
        type: 'checkbox',
        checked: Boolean(checked),
        onChange: (e: any) => onChange?.(e.target.checked),
      }),
    Table: Box,
    Radio: Object.assign(Box, { Group: Box, Button }),
    DatePicker: Object.assign(Box, { RangePicker: Box }),
    message: {
      success: (text: any) => messageCalls.push({ type: 'success', text: String(text?.content ?? text) }),
      error: (text: any) => messageCalls.push({ type: 'error', text: String(text?.content ?? text) }),
      warning: (text: any) => messageCalls.push({ type: 'warning', text: String(text?.content ?? text) }),
    },
  };

  const icons = new Proxy(
    {},
    {
      get: () => Span,
    },
  );

  return { antd, icons };
}

async function compileTsxModule(fileUrl: URL, modules: Record<string, unknown>) {
  const source = await readFile(fileUrl, 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const compiled = { exports: { default: null as any } };
  new Function('module', 'require', code)(compiled, (id: string) => {
    if (!(id in modules)) {
      throw new Error(`Missing mock module for import "${id}"`);
    }
    return modules[id];
  });
  return fileUrl.pathname.endsWith('/CashAccountSelect.tsx') ? compiled.exports : compiled.exports.default;
}

test('PosReturnModal reconciles lost responses across reload, shifts and tabs, and clears drafts on logout', async () => {
  const { dom, container, root, cleanup } = await setupDomEnvironment();
  const { antd, icons } = createAntdMocks();
  const drafts = await import('../../../utils/posReturn.ts');
  const { clearStoredSession } = await import('../../../utils/authSession.ts');
  const key = drafts.posReturnDraftKey(7, 42)!;
  const nextKey = drafts.posReturnDraftKey(7, 43)!;
  const receipt = 'SO-DEMO-01';
  const preview = {
    order_id: 1, order_code: receipt, items: [{ order_item_id: 3, sku: 'DEMO', returnable_quantity: 4 }],
    eligible: true, refund_amount: 10000,
  };
  const result = { order_code: receipt, return_code: 'RET-DEMO-01', refund_amount: 10000, replayed: true };
  const sent: string[] = [];
  const checked: string[] = [];
  const list = ({ header, dataSource, renderItem, rowKey }: any) => React.createElement(
    'div', null, header, dataSource.map((row: any) => React.cloneElement(renderItem(row), { key: row[rowKey] })),
  );
  const listItem = ({ children, actions }: any) => React.createElement('div', null, children, actions);
  const modal = await compileTsxModule(new URL('../PosReturnModal.tsx', import.meta.url), {
    react: React,
    antd: {
      ...antd,
      Input: {
        Search: ({ onSearch }: any) => React.createElement('button', { onClick: () => onSearch() }, 'Tra biên nhận'),
        TextArea: ({ onChange }: any) => React.createElement('button', {
          onClick: () => onChange({ target: { value: 'Demo reason' } }),
        }, 'Nhập lý do'),
      },
      List: Object.assign(list, { Item: Object.assign(listItem, { Meta: () => null }) }),
    },
    '@ant-design/icons': icons,
    axios: { isAxiosError: () => false },
    '../../utils/api': {
      get: async (url: string, options?: { params?: { request_key: string } }) => {
        if (url.endsWith('/lookup')) return { data: preview };
        assert.equal(url, '/sales/pos-returns/pending');
        if (options?.params) checked.push(options.params.request_key);
        return { data: sent.map(request_key => ({ request_key, recorded: true, result })) };
      },
      post: async (url: string, payload: { request_key: string }) => {
        if (url.endsWith('/preview')) return { data: preview };
        sent.push(payload.request_key);
        throw new Error('Lost response');
      },
    },
    '../../utils/alertsHelper': await import('../../../utils/alertsHelper.ts'),
    '../../utils/posShiftHelpers': await import('../../../utils/posShiftHelpers.ts'),
    '../../utils/posReturn': drafts,
  });
  const mount = (shiftId: number, draftKey: string, instance: string) => act(async () => {
    root.render(React.createElement(modal, {
      key: instance, shiftId, draftKey, onClose() {}, async onRefreshShift() {},
    }));
  });
  const click = async (label: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(node => node.textContent === label);
    assert.ok(button && !button.disabled, label);
    await act(async () => button.click());
  };

  try {
    drafts.writePosReturnDraft(localStorage, key, { receipt, quantities: { 3: 1 } });
    await mount(42, key, 'original');
    await click('Tra biên nhận');
    await click('Nhập lý do');
    await click('Tính tiền hoàn');
    await click('Xác nhận hoàn tiền');
    assert.equal(sent.length, 1);
    assert.equal(drafts.readPosReturnDraft(localStorage, key)?.request_key, sent[0]);
    assert.doesNotMatch(localStorage.getItem(key)!, /Demo reason|10000/);

    await mount(42, key, 'reload');
    await click('Đối soát yêu cầu');
    assert.deepEqual(checked, [sent[0]]);
    assert.match(container.textContent!, /RET-DEMO-01/);
    assert.equal(sent.length, 1);

    await mount(43, nextKey, 'next-shift');
    await click('Đối soát');
    assert.deepEqual(checked, [sent[0], sent[0]]);

    await mount(43, nextKey, 'second-tab');
    drafts.writePosReturnDraft(localStorage, nextKey, { receipt, quantities: { 3: 1 }, request_key: sent[0] });
    await act(async () => dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: nextKey })));
    await click('Đối soát yêu cầu');
    assert.deepEqual(checked, [sent[0], sent[0], sent[0]]);
    assert.equal(sent.length, 1);

    await mount(43, nextKey, 'logout');
    drafts.writePosReturnDraft(localStorage, nextKey, { receipt, quantities: { 3: 1 } });
    localStorage.setItem('token', 'demo-session');
    localStorage.setItem('user', '{"id":7}');
    clearStoredSession();
    assert.equal(localStorage.getItem(nextKey), null);
    assert.equal(localStorage.getItem('token'), null);
    assert.equal(localStorage.getItem('user'), null);
  } finally {
    await cleanup();
  }
});

test('posShiftHelpers computes denominations, differences, and checkout block reasons accurately', () => {
  const total = calculateDenominationsTotal([
    { denomination: 500000, count: 2 },
    { denomination: 200000, count: 1 },
    { denomination: 50000, count: 3 },
    { denomination: 1000, count: 5 },
  ]);
  assert.equal(total, 1355000);
  assert.equal(calculateShiftDifference(1355000, 1200000), 155000);
  assert.equal(calculateShiftDifference(950000, 1000000), -50000);
  assert.equal(calculateShiftDifference(null, 1000000), null);

  assert.match(
    getPosCheckoutShiftBlockReason({ currentShift: null, shiftLoading: false, canViewShift: true }) || '',
    /Chưa mở ca thu ngân/,
  );
  assert.equal(
    getPosCheckoutShiftBlockReason({
      currentShift: null,
      shiftLoading: false,
      canViewShift: true,
      shiftRequired: false,
    }),
    null,
  );
  assert.equal(
    getPosCheckoutShiftBlockReason({
      currentShift: { id: 10, status: 'OPEN' } as any,
      shiftLoading: false,
      canViewShift: true,
    }),
    null,
  );

  assert.equal(
    isShiftFromPreviousDay({ status: 'OPEN', business_date: '2026-12-08' }, '2026-12-09'),
    true,
  );
  assert.equal(
    isShiftFromPreviousDay({ status: 'OPEN', business_date: '2026-12-09' }, '2026-12-09'),
    false,
  );
  // API trả thời điểm UTC của 00:30 VN ngày 01/03 vẫn là ca hôm nay.
  assert.equal(shiftBusinessDateVN('2026-02-28T17:30:00Z'), '2026-03-01');
  assert.equal(shiftBusinessDateVN('2026-03-01T00:30:00+07:00'), '2026-03-01');
  assert.equal(shiftBusinessDateVN('2026-03-01'), '2026-03-01');
  assert.equal(shiftBusinessDateVN(new Date('2026-02-28T17:30:00Z')), '2026-03-01');
  assert.equal(isShiftFromPreviousDay({ status: 'OPEN', business_date: '2026-02-28T17:30:00Z' }, '2026-03-01'), false);
  assert.equal(isPosShiftCheckoutError(400, 'Chưa mở ca thu ngân. Vui lòng mở ca'), true);
  assert.equal(isPosShiftCheckoutError(400, 'Sản phẩm hết tồn kho'), false);
  assert.match(generatePosShiftRequestKey('close-shift'), /^[A-Za-z0-9_-]{1,64}$/);
});

test('PosPage disables Thanh Toán when no shift is open, enables when open, sends pos_shift_id, and reloads shift on 400 error', async () => {
  const { container, root, cleanup } = await setupDomEnvironment();
  const { antd, icons } = createAntdMocks();

  globalThis.localStorage.setItem(
    'user',
    JSON.stringify({
      id: 7,
      permissions: [
        { module_code: 'SALES', can_view: true, can_create: true },
        { module_code: 'POS_SHIFT', can_view: true, can_create: true, can_update: true },
        { module_code: 'POS_RETURN', can_create: true },
      ],
    }),
  );

  let currentShiftResponse: any = { shift: null, summary: null };
  let currentShiftCalls = 0;
  let checkoutReturnError = false;
  const templateRequests: string[] = [];
  const templates = await import('../../../utils/print/system-templates.ts');
  const thermal = templates.SYSTEM_TEMPLATES.find(t => t.paper === 'K80')!;
  const postCalls: Array<{ url: string; payload: any }> = [];

  const apiMock = {
    get: async (url: string, config?: { params?: { doc_type: string } }) => {
      if (url === '/print-templates/default') {
        templateRequests.push(config?.params?.doc_type ?? '');
        if (templateRequests.length === 1) throw new Error('Offline');
        return { data: { id: 'demo', name: 'Demo K57', paper: 'K57', schema: { ...thermal.schema, paper: 'K57' } } };
      }
      if (url === '/products') {
        return {
          data: [{ id: 1, sku: 'SP-01', name: 'Ao Demo', base_price: 100000, quantity_in_stock: 10 }],
        };
      }
      if (url === '/customers?lite=1' || url === '/customers') return { data: [] };
      if (url === '/system/company/internal') return { data: {} };
      if (url === '/system/config/ALLOW_NEGATIVE_STOCK_POS') return { data: { value: 'false' } };
      if (url === '/system/config/POS_SHIFT_REQUIRED') return { data: { value: 'true' } };
      if (url === '/lookups/cash-accounts') {
        return {
          data: [{ id: 5, code: 'CASH-1', name: 'Quỹ tiền mặt', type: 'CASH', is_active: true, is_default: true }],
        };
      }
      if (url === '/sales/promotions/active') return { data: [] };
      if (url === '/sales/pos/shifts/current') {
        currentShiftCalls += 1;
        return { data: currentShiftResponse };
      }
      return { data: null };
    },
    post: async (url: string, payload: any) => {
      postCalls.push({ url, payload });
      if (url === '/sales/pos/checkout' && checkoutReturnError) {
        const err: any = new Error('Bad Request');
        err.response = { status: 400, data: { message: 'Ca thu ngân đã đóng' } };
        throw err;
      }
      return { data: { id: 99, order_code: 'SO-POS-99', items: [] } };
    },
  };

  const { createElement } = React;
  const DummyComp = () => createElement('div', null);
  const helpersModule = await import('../../../utils/posShiftHelpers.ts');
  const cashHelpersModule = await import('../../../utils/cashAccountHelpers.ts');
  const alertsHelperModule = await import('../../../utils/alertsHelper.ts');
  const permModule = await import('../../../hooks/usePermission.ts');
  const salesCalcModule = await import('../../../utils/salesCalculation.ts');
  const posReturnModule = await import('../../../utils/posReturn.ts');
  const posPaymentsModule = await import('../../../utils/posPayments.ts');
  const posManualDiscountModule = await import('../../../utils/posManualDiscount.ts');
  const posResponsiveModule = await import('../../../utils/posResponsive.ts');

  const PosPage = await compileTsxModule(new URL('../../../pages/PosPage.tsx', import.meta.url), {
    react: React,
    antd,
    '@ant-design/icons': icons,
    'react-router-dom': { useNavigate: () => () => {} },
    '../utils/dateUtils': dateUtils,
    dayjs: (d?: any) => ({ format: () => (d ? '09/12 08:00' : '09/12/2026 08:00') }),
    '../utils/api': apiMock,
    '../hooks/usePendingActions': () => ({
      pending: new Set(),
      start: () => true,
      finish: () => {},
    }),
    '../hooks/useMobile': () => false,
    '../hooks/usePermission': permModule.default,
    '../utils/salesCalculation': salesCalcModule,
    '../config': { API_URL: '/api' },
    '../utils/print/renderPrintHtml': await import('../../../utils/print/renderPrintHtml.ts'),
    '../utils/print/system-templates': templates,
    '../components/sales/PosReturnModal': ({ draftKey }: { draftKey?: string }) =>
      createElement('div', { 'data-return-draft': draftKey }),
    '../utils/posReturn': posReturnModule,
    '../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => true }) },
    '../config/packages': await import('../../../config/packages.ts'),
    '../components/common/EmptyOptionsHint': DummyComp,
    '../components/finance/CashAccountSelect': await compileTsxModule(
      new URL('../../finance/CashAccountSelect.tsx', import.meta.url), {
        react: React, antd,
        '../../utils/api': apiMock,
        '../../utils/cashAccountHelpers': cashHelpersModule,
        '../../hooks/usePermission': permModule.default,
        '../../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => true }) },
        '../../config/packages': await import('../../../config/packages.ts'),
        '../common/EmptyOptionsHint': DummyComp,
      },
    ),
    '../utils/cashAccountHelpers': cashHelpersModule,
    '../components/sales/OpenPosShiftModal': DummyComp,
    '../components/sales/PosShiftCashMovementModal': DummyComp,
    '../components/sales/ClosePosShiftModal': DummyComp,
    '../components/sales/PosShiftHistoryDrawer': DummyComp,
    '../utils/alertsHelper': alertsHelperModule,
    '../utils/posPayments': posPaymentsModule,
    '../utils/posManualDiscount': posManualDiscountModule,
    '../utils/posShiftHelpers': helpersModule,
    '../utils/optionSearch': await import('../../../utils/optionSearch.ts'),
    '../utils/posResponsive': posResponsiveModule,
  });

  try {
    // 1. No shift -> Thanh Toán disabled with reason and Mở ca button visible
    await act(async () => {
      root.render(createElement(PosPage));
    });
    await act(async () => {
      await Promise.resolve();
    });

    assert.match(container.textContent!, /Chưa có ca thu ngân đang mở/);
    assert.match(container.textContent!, /Mở ca/);
    assert.match(container.textContent!, /Vui lòng mở ca trước khi thanh toán/);

    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thêm'),
    )!;
    await act(async () => addBtn.click());

    const payBtnWhenClosed = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thanh Toán'),
    )!;
    assert.equal(payBtnWhenClosed.disabled, true);

    // 2. Open shift present -> Thanh Toán enabled & checkout sends pos_shift_id
    currentShiftResponse = {
      shift: {
        id: 42,
        shift_code: 'SHIFT-20261209-0001',
        register_code: 'QUAY-01',
        cashier_id: 7,
        cash_account_id: 5,
        business_date: helpersModule.getTodayVNDateString(),
        status: 'OPEN',
        opening_cash: 500000,
        cash_in_total: 0,
        cash_out_total: 0,
        expected_cash: 500000,
        actual_cash: null,
        difference_amount: null,
        opened_at: '2026-12-09T08:00:00.000Z',
      },
      summary: null,
    };

    const draftKey = posReturnModule.posReturnDraftKey(7, 42)!;
    posReturnModule.writePosReturnDraft(localStorage, draftKey, {
      receipt: 'SO-POS-99', quantities: { 1: 1 },
    });
    await act(async () => {
      root.render(createElement(PosPage, { key: 'with-shift' }));
    });
    // Wait for effect
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(container.querySelector('[data-return-draft]')?.getAttribute('data-return-draft'), draftKey);

    const addBtn2 = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thêm'),
    )!;
    await act(async () => addBtn2.click());

    const payBtnWhenOpen = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thanh Toán'),
    )!;
    assert.equal(payBtnWhenOpen.disabled, false);

    // Test 400 shift error reloads shift status
    checkoutReturnError = true;
    const callsBefore = currentShiftCalls;
    await act(async () => payBtnWhenOpen.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(postCalls[0].url, '/sales/pos/checkout');
    assert.equal(postCalls[0].payload.pos_shift_id, 42);
    assert.ok(currentShiftCalls > callsBefore, '400 shift error must reload current shift');

    // A user with SALES:view can fill the cart but cannot pay, even with an open shift.
    const viewer = JSON.parse(globalThis.localStorage.getItem('user')!);
    viewer.permissions[0].can_create = false;
    globalThis.localStorage.setItem('user', JSON.stringify(viewer));
    await act(async () => {
      window.dispatchEvent(new window.Event('erp4u:auth-updated'));
    });
    const payBtnForViewer = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thanh Toán'),
    )!;
    assert.equal(payBtnForViewer.disabled, true);
    assert.match(payBtnForViewer.closest('[title]')?.getAttribute('title') ?? '', /SALES:create/);
    await act(async () => payBtnForViewer.click());
    assert.equal(postCalls.length, 1);

    viewer.permissions[0].can_create = true;
    globalThis.localStorage.setItem('user', JSON.stringify(viewer));
    await act(async () => {
      window.dispatchEvent(new window.Event('erp4u:auth-updated'));
    });
    const payBtnRestored = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thanh Toán'),
    )!;
    checkoutReturnError = false;
    await act(async () => payBtnRestored.click());
    assert.deepEqual(templateRequests, ['POS_RECEIPT']);
    const { qrSvgDataUrl } = await import('../../../utils/qr/qrEncoder.ts');
    const bill = container.querySelector('iframe[title="In bill POS"]')?.getAttribute('srcdoc') || '';
    assert.match(bill, /size: 80mm/);
    assert.ok(bill.includes(qrSvgDataUrl('ERP4U:POS:V1:SO-POS-99')));
    assert.equal(container.querySelector('iframe[title="Xem trước bill POS"]')?.getAttribute('srcdoc'), bill);

    // Retry after the offline bill, then reuse the successful response.
    for (let i = 0; i < 2; i++) {
      const close = Array.from(container.querySelectorAll('[data-modal] button')).find(b => b.textContent === 'Đóng')!;
      await act(async () => (close as HTMLButtonElement).click());
      assert.equal(container.querySelector('iframe[title="In bill POS"]'), null);
      await act(async () => addBtn2.click());
      await act(async () => payBtnRestored.click());
      assert.deepEqual(templateRequests, ['POS_RECEIPT', 'POS_RECEIPT']);
      const printed = container.querySelector('iframe[title="In bill POS"]')?.getAttribute('srcdoc') || '';
      assert.match(printed, /size: 57mm/);
      assert.equal(container.querySelector('iframe[title="Xem trước bill POS"]')?.getAttribute('srcdoc'), printed);
    }
  } finally {
    await cleanup();
  }
});

test('OpenPosShiftModal calls POST /sales/pos/shifts/open with form values', async () => {
  const { container, root, cleanup } = await setupDomEnvironment();
  const { antd, icons } = createAntdMocks();
  const postRequests: Array<{ url: string; body: any }> = [];
  let succeededSummary: any = null;

  const cashHelpersModule = await import('../../../utils/cashAccountHelpers.ts');
  const OpenPosShiftModal = await compileTsxModule(
    new URL('../OpenPosShiftModal.tsx', import.meta.url),
    {
      react: React,
      antd,
      '@ant-design/icons': icons,
      '../../utils/api': {
        post: async (url: string, body: any) => {
          postRequests.push({ url, body });
          return { data: { shift: { id: 12, shift_code: 'SHIFT-20261209-0002' } } };
        },
      },
      '../finance/CashAccountSelect': () => React.createElement('div', null, 'CashAccountSelect'),
      '../../utils/cashAccountHelpers': cashHelpersModule,
      '../../utils/posShiftHelpers': await import('../../../utils/posShiftHelpers.ts'),
    },
  );

  try {
    await act(async () => {
      root.render(
        React.createElement(OpenPosShiftModal, {
          open: true,
          cashAccounts: [{ id: 5, code: 'TM', name: 'Quỹ TM', type: 'CASH', is_active: true, is_default: true }],
          canCreate: true,
          onClose: () => {},
          onSuccess: (summary: any) => {
            succeededSummary = summary;
          },
        }),
      );
    });

    const submitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xác nhận mở ca'),
    )!;
    await act(async () => submitBtn.click());
    await act(async () => {
      await Promise.resolve();
    });

    assert.equal(postRequests.length, 1);
    assert.equal(postRequests[0].url, '/sales/pos/shifts/open');
    assert.equal(postRequests[0].body.register_code, 'QUAY-01');
    assert.equal(postRequests[0].body.cash_account_id, 5);
    assert.equal(postRequests[0].body.opening_cash, 0);
    assert.equal(succeededSummary?.shift?.id, 12);
  } finally {
    await cleanup();
  }
});

test('ClosePosShiftModal calculates difference from denominations, sends close_request_key, and shows DRAFT adjustment alert', async () => {
  const { container, root, cleanup } = await setupDomEnvironment();
  const { antd, icons } = createAntdMocks();
  const postRequests: Array<{ url: string; body: any }> = [];

  const summaryPayload = {
    shift: {
      id: 21,
      shift_code: 'SHIFT-20261209-0003',
      register_code: 'QUAY-01',
      cashier_id: 7,
      cash_account_id: 5,
      business_date: '2026-12-09',
      status: 'OPEN',
      opening_cash: 500000,
      cash_in_total: 100000,
      cash_out_total: 0,
      expected_cash: 1000000,
      actual_cash: null,
      difference_amount: null,
      opened_at: '2026-12-09T08:00:00.000Z',
    },
    orders_count: 3,
    sales_total: 400000,
    revenue_by_method: { cash: 400000, transfer: 0, other: 0, total: 400000 },
    cash_sales_total: 400000,
    cash_refunds_total: 0,
    refunds_total: 0,
    returns_count: 0,
    returns_total: 0,
    opening_cash: 500000,
    cash_in_total: 100000,
    cash_out_total: 0,
    expected_cash: 1000000,
    actual_cash: null,
    difference_amount: null,
    cash_movements: [],
    difference_transaction: null,
  };

  const ClosePosShiftModal = await compileTsxModule(
    new URL('../ClosePosShiftModal.tsx', import.meta.url),
    {
      react: React,
      antd,
      '@ant-design/icons': icons,
      '../../utils/dateUtils': dateUtils,
      dayjs: () => ({ format: () => '09/12/2026 08:00' }),
      '../../utils/api': {
        get: async () => ({ data: summaryPayload }),
        post: async (url: string, body: any) => {
          postRequests.push({ url, body });
          return {
            data: {
              ...summaryPayload,
              shift: { ...summaryPayload.shift, status: 'CLOSED', actual_cash: body.actual_cash, difference_amount: 100000 },
              actual_cash: body.actual_cash,
              difference_amount: 100000,
              difference_transaction: { id: 888, type: 'INCOME', status: 'DRAFT', amount: 100000 },
            },
          };
        },
      },
      '../../utils/alertsHelper': await import('../../../utils/alertsHelper.ts'),
      '../../utils/posShiftHelpers': await import('../../../utils/posShiftHelpers.ts'),
    },
  );

  try {
    await act(async () => {
      root.render(
        React.createElement(ClosePosShiftModal, {
          open: true,
          shiftId: 21,
          canClose: true,
          onClose: () => {},
        }),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // Number inputs: index 0 is checkbox (Switch), then denomination inputs 500k, 200k, 100k...
    const numInputs = Array.from(container.querySelectorAll('input[type="number"]')) as HTMLInputElement[];
    assert.equal(numInputs.length, 9);

    const setInputValue = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(domGlobalInputPrototype(input), 'value')?.set;
      setter?.call(input, value);
      input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
      input.dispatchEvent(new input.ownerDocument.defaultView!.Event('change', { bubbles: true }));
    };

    // 2 * 500.000 + 1 * 100.000 = 1.100.000 (expected 1.000.000 => thừa +100.000 ₫)
    await act(async () => {
      setInputValue(numInputs[0], '2');
      setInputValue(numInputs[2], '1');
    });

    assert.match(container.textContent!, /1\.100\.000/);
    assert.match(container.textContent!, /Thừa \+100\.000 ₫/);

    const closeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xác nhận đóng ca'),
    )!;
    await act(async () => closeBtn.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    assert.equal(postRequests.length, 1);
    assert.equal(postRequests[0].url, '/sales/pos/shifts/21/close');
    assert.equal(postRequests[0].body.actual_cash, 1100000);
    assert.match(postRequests[0].body.close_request_key, /^close-shift-/);
    assert.deepEqual(postRequests[0].body.denominations, [
      { denomination: 500000, count: 2 },
      { denomination: 100000, count: 1 },
    ]);
    assert.match(container.textContent!, /NHÁP \(DRAFT\) chờ duyệt/);
  } finally {
    await cleanup();
  }
});

function domGlobalInputPrototype(input: HTMLInputElement) {
  return input.ownerDocument.defaultView!.HTMLInputElement.prototype;
}
