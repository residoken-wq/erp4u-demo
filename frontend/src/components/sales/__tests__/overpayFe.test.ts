import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import dayjs from 'dayjs';
import {
  isPosTransferReceipt,
  isTransferPaymentMethod,
  resolveApprovalAccountState,
} from '../../../utils/orderPayment.ts';

async function setupDom() {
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
  const Box = ({ children }: any) => createElement('div', null, children);
  const Span = ({ children }: any) => createElement('span', null, children);

  const Button = ({ children, onClick, disabled, ...rest }: any) =>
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

  const InputNumber = ({ value, onChange, disabled }: any) =>
    createElement('input', {
      type: 'number',
      value: value ?? '',
      disabled: Boolean(disabled),
      onChange: (e: any) => {
        const raw = e.target.value;
        onChange?.(raw === '' ? null : Number(raw));
      },
    });

  const RadioContext = React.createContext<{ value?: any; onChange?: (e: any) => void; disabled?: boolean }>({});
  const Radio = Object.assign(
    ({ value, children, disabled }: any) => {
      const ctx = React.useContext(RadioContext);
      const isDisabled = Boolean(disabled || ctx.disabled);
      return createElement(
        'label',
        null,
        createElement('input', {
          type: 'radio',
          checked: ctx.value === value,
          disabled: isDisabled,
          onChange: () => !isDisabled && ctx.onChange?.({ target: { value } }),
        }),
        children,
      );
    },
    {
      Group: ({ value, onChange, disabled, children }: any) =>
        createElement(RadioContext.Provider, { value: { value, onChange, disabled } }, createElement('div', null, children)),
      Button: ({ value, children }: any) => {
        const ctx = React.useContext(RadioContext);
        return createElement(
          'button',
          { type: 'button', onClick: () => ctx.onChange?.({ target: { value } }) },
          children,
        );
      },
    },
  );

  const Select = Object.assign(
    ({ children, value, onChange, options, placeholder, disabled }: any) =>
      createElement(
        'select',
        {
          'data-placeholder': placeholder,
          value: value ?? '',
          disabled: Boolean(disabled),
          onChange: (e: any) => {
            const raw = e.target.value;
            onChange?.(raw === '' ? undefined : Number(raw));
          },
        },
        createElement('option', { value: '' }, placeholder || '--'),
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

  const Modal = ({ open, title, children, footer, okText, cancelText, okButtonProps, onOk, onCancel }: any) =>
    open
      ? createElement(
          'div',
          { 'data-modal': 'true' },
          createElement('div', { 'data-modal-title': 'true' }, title),
          children,
          footer ?? [
            cancelText ? createElement('button', { key: 'c', type: 'button', onClick: onCancel }, cancelText) : null,
            okText
              ? createElement(
                  'button',
                  {
                    key: 'o',
                    type: 'button',
                    disabled: Boolean(okButtonProps?.disabled),
                    onClick: () => !okButtonProps?.disabled && onOk?.(),
                  },
                  okText,
                )
              : null,
          ],
        )
      : null;

  const Table = ({ dataSource = [], columns = [], rowKey = 'id' }: any) =>
    createElement(
      'table',
      null,
      createElement(
        'tbody',
        null,
        dataSource.map((row: any, rowIdx: number) =>
          createElement(
            'tr',
            { key: row[rowKey] ?? rowIdx, 'data-row-id': row[rowKey] },
            columns.map((col: any, colIdx: number) =>
              createElement(
                'td',
                { key: col.key || col.dataIndex || colIdx },
                col.render
                  ? col.render(col.dataIndex ? row[col.dataIndex] : row, row, rowIdx)
                  : col.dataIndex
                    ? row[col.dataIndex]
                    : null,
              ),
            ),
          ),
        ),
      ),
    );

  const Form = Object.assign(
    ({ children }: any) => createElement('form', null, children),
    {
      Item: ({ label, children }: any) => createElement('div', null, label ? createElement('label', null, label) : null, children),
    },
  );

  const antd = {
    Alert: ({ message, action }: any) => createElement('div', { role: 'alert' }, message, action),
    Button,
    Col: Box,
    DatePicker: ({ disabled }: any) =>
      createElement('input', { type: 'text', 'data-testid': 'date-input', disabled: Boolean(disabled) }),
    Divider: () => createElement('hr'),
    Dropdown: ({ children }: any) => createElement('div', null, children),
    Form,
    Input,
    InputNumber,
    Modal,
    Popconfirm: ({ children }: any) => createElement('span', null, children),
    Radio,
    Row: Box,
    Select,
    Space: Box,
    Spin: () => createElement('div', null, 'Loading'),
    Statistic: ({ title, value }: any) => createElement('div', null, title, ': ', value),
    Table,
    Tag: Span,
    Tooltip: ({ title, children }: any) => createElement('span', { title }, children),
    message: {
      success: (text: any) => messageCalls.push({ type: 'success', text: String(text?.content ?? text) }),
      error: (text: any) => messageCalls.push({ type: 'error', text: String(text?.content ?? text) }),
      warning: (text: any) => messageCalls.push({ type: 'warning', text: String(text?.content ?? text) }),
    },
  };

  const icons = new Proxy({}, { get: () => Span });
  return { antd, icons };
}

async function compileTsxModule(fileUrl: URL, modules: Record<string, unknown>) {
  const source = await readFile(fileUrl, 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const compiled = { exports: { default: null as any } };
  new Function('module', 'require', 'React', code)(compiled, (id: string) => {
    if (!(id in modules)) {
      throw new Error(`Missing mock module for import "${id}"`);
    }
    return modules[id];
  }, React);
  return fileUrl.pathname.endsWith('/CashAccountSelect.tsx') ? compiled.exports : compiled.exports.default;
}

const SAMPLE_ACCOUNTS = [
  { id: 1, code: 'CASH-1', name: 'Quỹ tiền mặt', type: 'CASH', is_default: true, is_active: true },
  { id: 2, code: 'BANK-1', name: 'Techcombank', type: 'BANK', bank_name: 'TCB', is_active: true },
  { id: 3, code: 'BANK-2', name: 'Vietcombank', type: 'BANK', bank_name: 'VCB', is_active: true },
];

test('helpers: nhận diện phương thức CK POS, lọc tài khoản BANK và quyền lập lại phiếu đã huỷ', () => {
  for (const method of ['TRANSFER', 'BANK', 'QR', 'CHUYEN', 'BANK_TRANSFER', 'Chuyển khoản']) {
    assert.equal(isTransferPaymentMethod(method), true);
    assert.equal(isPosTransferReceipt({ payment_method: method, pos_shift_id: 10 }), true);
    assert.equal(isPosTransferReceipt({ payment_method: method, pos_shift_id: null }), false);
  }
  assert.equal(isTransferPaymentMethod('CASH'), false);
  assert.equal(isPosTransferReceipt({ payment_method: 'CASH', pos_shift_id: 10 }), false);

  const cashSaved = resolveApprovalAccountState(
    { payment_method: 'TRANSFER', pos_shift_id: 10, cash_account_id: 1 },
    SAMPLE_ACCOUNTS,
  );
  assert.equal(cashSaved.requiresBankAccount, true);
  assert.deepEqual(cashSaved.accounts.map((a) => a.id), [2, 3]);
  assert.equal(cashSaved.initialAccountId, undefined);

  const bankSaved = resolveApprovalAccountState(
    { payment_method: 'QR', pos_shift_id: 10, cash_account_id: 3 },
    SAMPLE_ACCOUNTS,
  );
  assert.equal(bankSaved.initialAccountId, 3);

  const normalRow = resolveApprovalAccountState(
    { payment_method: 'CASH', pos_shift_id: 10, cash_account_id: 1 },
    SAMPLE_ACCOUNTS,
  );
  assert.equal(normalRow.requiresBankAccount, false);
  assert.deepEqual(normalRow.accounts.map((a) => a.id), [1, 2, 3]);
  assert.equal(normalRow.initialAccountId, 1);

});

test('ReceiptActions lọc chỉ tài khoản BANK và xoá lựa chọn tiền mặt khi duyệt phiếu CK POS', async () => {
  const { dom, container, root, cleanup } = await setupDom();
  const messageCalls: { type: string; text: string }[] = [];
  const { antd } = createAntdMocks(messageCalls);
  const putCalls: { url: string; payload: any }[] = [];

  const apiMock = {
    get: async () => ({ data: SAMPLE_ACCOUNTS }),
    put: async (url: string, payload: any) => {
      putCalls.push({ url, payload });
      return { data: { success: true } };
    },
  };

  const CashAccountSelect = await compileTsxModule(
    new URL('../../finance/CashAccountSelect.tsx', import.meta.url),
    {
      '../../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => true }) },
      '../../config/packages': await import('../../../config/packages.ts'),
      '../common/EmptyOptionsHint': () => null,
      '../../hooks/usePermission': () => ({}),
      react: React,
      antd,
      '../../utils/api': apiMock,
      '../../utils/cashAccountHelpers': await import('../../../utils/cashAccountHelpers.ts'),
    },
  );

  const ReceiptActions = await compileTsxModule(
    new URL('../../finance/ReceiptActions.tsx', import.meta.url),
    {
      react: React,
      antd,
      '../../utils/api': apiMock,
      '../../hooks/useMobile': () => false,
      './CashAccountSelect': CashAccountSelect,
      '../../utils/cashAccountHelpers': await import('../../../utils/cashAccountHelpers.ts'),
      '../../utils/orderPayment': await import('../../../utils/orderPayment.ts'),
    },
  );

  try {
    let succeeded = 0;
    await act(async () => {
      root.render(
        React.createElement(ReceiptActions, {
          row: {
            id: 77,
            amount: 300000,
            cash_account_id: 1, // Quỹ tiền mặt
            payment_method: 'TRANSFER',
            pos_shift_id: 9,
          },
          accounts: SAMPLE_ACCOUNTS,
          onSuccess: () => {
            succeeded += 1;
          },
        }),
      );
    });

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Đã nhận tiền',
    );
    assert.ok(approveBtn);
    await act(async () => approveBtn.click());

    const select = container.querySelector('select') as HTMLSelectElement;
    assert.ok(select);
    const optionValues = Array.from(select.options).map((o) => o.value).filter(Boolean);
    assert.deepEqual(optionValues, ['2', '3']); // Chỉ liệt kê tài khoản BANK
    assert.equal(select.value, ''); // Tiền mặt bị xoá, bắt chọn lại

    // Bấm xác nhận khi chưa chọn lại -> cảnh báo, không gọi API
    const confirmBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Xác nhận',
    )!;
    await act(async () => confirmBtn.click());
    assert.equal(putCalls.length, 0);
    assert.ok(messageCalls.some((m) => m.type === 'warning'));

    // Chọn tài khoản BANK rồi xác nhận
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, '2');
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => confirmBtn.click());

    assert.equal(putCalls.length, 1);
    assert.equal(putCalls[0].url, '/finance/transactions/77/approve');
    assert.deepEqual(putCalls[0].payload, { cash_account_id: 2 });
    assert.equal(succeeded, 1);
  } finally {
    await cleanup();
  }
});

test('ReceiptActions: danh sách BANK rỗng với phiếu CK POS -> hiện cảnh báo và khoá nút xác nhận', async () => {
  const { container, root, cleanup } = await setupDom();
  const { antd } = createAntdMocks();
  const putCalls: { url: string; payload: any }[] = [];

  const apiMock = {
    get: async () => ({ data: [SAMPLE_ACCOUNTS[0]] }),
    put: async (url: string, payload: any) => {
      putCalls.push({ url, payload });
      return { data: { success: true } };
    },
  };

  const CashAccountSelect = await compileTsxModule(
    new URL('../../finance/CashAccountSelect.tsx', import.meta.url),
    {
      '../../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => true }) },
      '../../config/packages': await import('../../../config/packages.ts'),
      '../common/EmptyOptionsHint': () => null,
      '../../hooks/usePermission': () => ({}),
      react: React,
      antd,
      '../../utils/api': apiMock,
      '../../utils/cashAccountHelpers': await import('../../../utils/cashAccountHelpers.ts'),
    },
  );

  const ReceiptActions = await compileTsxModule(
    new URL('../../finance/ReceiptActions.tsx', import.meta.url),
    {
      react: React,
      antd,
      '../../utils/api': apiMock,
      '../../hooks/useMobile': () => false,
      './CashAccountSelect': CashAccountSelect,
      '../../utils/cashAccountHelpers': await import('../../../utils/cashAccountHelpers.ts'),
      '../../utils/orderPayment': await import('../../../utils/orderPayment.ts'),
    },
  );

  try {
    await act(async () => {
      root.render(
        React.createElement(ReceiptActions, {
          row: {
            id: 78,
            amount: 300000,
            cash_account_id: 1,
            payment_method: 'TRANSFER',
            pos_shift_id: 9,
          },
          accounts: [SAMPLE_ACCOUNTS[0]],
          onSuccess: () => {},
        }),
      );
    });

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Đã nhận tiền',
    )!;
    await act(async () => approveBtn.click());

    const modal = container.querySelector('[data-modal="true"]')!;
    assert.ok(modal);
    assert.ok(
      (modal.textContent || '').includes(
        'Chưa có tài khoản ngân hàng. Vào Tài chính, mục Quỹ & Phân bổ để tạo.',
      ),
    );
    const confirmBtn = Array.from(modal.querySelectorAll('button')).find(
      (b) => b.textContent === 'Xác nhận',
    ) as HTMLButtonElement;
    assert.ok(confirmBtn);
    assert.equal(confirmBtn.disabled, true);
    await act(async () => confirmBtn.click());
    assert.equal(putCalls.length, 0);
  } finally {
    await cleanup();
  }
});

test('SalesPayments: CREDIT một bước không gọi /credits, REFUND giữ 2 bước, lọc BANK khi duyệt, lập lại phiếu huỷ', async () => {
  const { dom, container, root, cleanup } = await setupDom();
  const messageCalls: { type: string; text: string }[] = [];
  const { antd, icons } = createAntdMocks(messageCalls);

  const apiCalls: { method: string; url: string; payload?: any }[] = [];
  let failRefundStep = false;
  let mockAccounts = SAMPLE_ACCOUNTS;
  let fetchHistoryCount = 0;

  const apiMock = {
    get: async (url: string) => {
      apiCalls.push({ method: 'GET', url });
      if (url === '/lookups/cash-accounts') return { data: mockAccounts };
      if (url.includes('/payment-summary')) {
        return { data: { total_amount: 100000, paid_amount: 0, remaining_amount: 100000 } };
      }
      if (url.includes('/credit-offsets/customer/')) {
        return { data: { credit_balance: 0, order_offsets: [] } };
      }
      return { data: {} };
    },
    post: async (url: string, payload: any) => {
      apiCalls.push({ method: 'POST', url, payload });
      if (failRefundStep && url === '/finance/transactions') {
        throw { response: { data: { message: 'Lỗi tạo phiếu hoàn' } } };
      }
      return { data: { success: true } };
    },
    put: async (url: string, payload: any) => {
      apiCalls.push({ method: 'PUT', url, payload });
      return { data: { success: true } };
    },
    delete: async (url: string) => {
      apiCalls.push({ method: 'DELETE', url });
      return { data: { success: true } };
    },
  };

  const orderPaymentMod = await import('../../../utils/orderPayment.ts');
  const cashAccountHelpersMod = await import('../../../utils/cashAccountHelpers.ts');

  const CashAccountSelect = await compileTsxModule(
    new URL('../../finance/CashAccountSelect.tsx', import.meta.url),
    {
      '../../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => true }) },
      '../../config/packages': await import('../../../config/packages.ts'),
      '../common/EmptyOptionsHint': () => null,
      '../../hooks/usePermission': () => ({}),
      react: React,
      antd,
      '../../utils/api': apiMock,
      '../../utils/cashAccountHelpers': cashAccountHelpersMod,
    },
  );

  const ReceiptActions = await compileTsxModule(
    new URL('../../finance/ReceiptActions.tsx', import.meta.url),
    {
      react: React,
      antd,
      '../../utils/api': apiMock,
      '../../hooks/useMobile': () => false,
      './CashAccountSelect': CashAccountSelect,
      '../../utils/cashAccountHelpers': cashAccountHelpersMod,
      '../../utils/orderPayment': orderPaymentMod,
    },
  );

  const SalesPayments = await compileTsxModule(
    new URL('../SalesPayments.tsx', import.meta.url),
    {
      react: React,
      antd,
      '@ant-design/icons': icons,
      dayjs,
      '../finance/ReceiptActions': ReceiptActions,
      '../../utils/orderPayment': orderPaymentMod,
      '../../utils/orderPayment.ts': orderPaymentMod,
      '../ExternalOrderVouchers': () => null,
      '../../hooks/usePendingActions': (await import('../../../hooks/usePendingActions.ts')).default,
      '../../utils/paymentVoucherNumber': await import('../../../utils/paymentVoucherNumber.ts'),
      '../../hooks/usePermission': () => ({ canView: true, canCreate: true, canUpdate: true, canDelete: true }),
      '../../hooks/useEntitlements': { useEntitlements: () => ({ isEnabled: () => true, loading: false }) },
      '../../config/packages': await import('../../../config/packages.ts'),
      '../../utils/api': apiMock,
      '../common/AttachmentUpload': () => null,
      '../../hooks/useMobile': () => false,
      '../../utils/companyBankHelper': await import('../../../utils/companyBankHelper.ts'),
      '../../utils/printPaymentRequest': { handlePrintPaymentRequest: () => {} },
      '../finance/CashAccountSelect': CashAccountSelect,
      '../../utils/cashAccountHelpers': cashAccountHelpersMod,
      '../../utils/paymentRequestId.ts': await import('../../../utils/paymentRequestId.ts'),
      '../../utils/alertsHelper': await import('../../../utils/alertsHelper.ts'),
      '../../utils/overpaymentNote': await import('../../../utils/overpaymentNote.ts'),
      '../../utils/dateUtils': await import('../../../utils/dateUtils.ts'),
      '../../utils/salesPayStockHelpers': await import('../../../utils/salesPayStockHelpers.ts'),
      '../../utils/paymentSummaryGuard': await import('../../../utils/paymentSummaryGuard.ts'),
      '../../utils/paymentCreditGuard': await import('../../../utils/paymentCreditGuard.ts'),
    },
  );

  const draftPosTransfer = {
    id: 101,
    type: 'INCOME',
    status: 'DRAFT',
    reference_type: 'SALES',
    reference_code: 'SO-DEMO-1',
    amount: 150000,
    description: '[THANH TOÁN] Chuyển khoản POS',
    cash_account_id: 1, // Tiền mặt -> phải xoá khi duyệt phiếu CK POS
    payment_method: 'QR',
    pos_shift_id: 12,
  };

  const cancelledPosTransfer = {
    id: 202,
    type: 'INCOME',
    status: 'CANCELLED',
    reference_type: 'SALES',
    reference_code: 'SO-DEMO-1',
    amount: 85000,
    description: '[THANH TOÁN] CK POS đã huỷ',
    cash_account_id: 1,
    payment_method: 'TRANSFER',
    pos_shift_id: 12,
  };

  const cancelledNonPos = {
    id: 203,
    type: 'INCOME',
    status: 'CANCELLED',
    reference_type: 'SALES',
    reference_code: 'SO-DEMO-1',
    amount: 50000,
    payment_method: 'TRANSFER',
    pos_shift_id: null,
  };

  const renderSalesPayments = async (opts?: { customerId?: number; mountKey?: number }) => {
    await act(async () => {
      root.render(
        React.createElement(SalesPayments, {
          key: opts?.mountKey ?? 1,
          orderId: 1,
          orderCode: 'SO-DEMO-1',
          totalAmount: 100000,
          paidAmount: 0,
          customerName: 'Khách hàng Demo 01',
          customerId: opts && 'customerId' in opts ? opts.customerId : 99,
          orderStatus: 'CONFIRMED',
          payments: {
            loaded: true,
            failed: false,
            history: [draftPosTransfer, cancelledPosTransfer, cancelledNonPos],
            refundHistory: [],
            externalVouchers: [],
            setHistory: () => {},
            fetchHistory: async () => {
              fetchHistoryCount += 1;
            },
          },
          onSuccess: () => {},
        }),
      );
    });
  };

  const assertModalControlsLocked = (locked: boolean) => {
    const modal = container.querySelector('[data-modal="true"]')!;
    assert.ok(modal, 'Modal should be open');
    const numInput = modal.querySelector('input[type="number"]') as HTMLInputElement;
    const dateInput = modal.querySelector('[data-testid="date-input"]') as HTMLInputElement;
    const select = modal.querySelector('select') as HTMLSelectElement;
    const radios = Array.from(modal.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    assert.equal(numInput.disabled, locked);
    assert.equal(dateInput.disabled, locked);
    assert.equal(select.disabled, locked);
    assert.ok(radios.length >= 2);
    for (const radio of radios) {
      assert.equal(radio.disabled, locked);
    }
  };

  const clickButton = async (label: string, scope: ParentNode = container) => {
    const btn = Array.from(scope.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes(label),
    );
    assert.ok(btn, `Expected button "${label}"`);
    await act(async () => btn.click());
  };

  const setAmountInput = async (val: number) => {
    const modal = container.querySelector('[data-modal="true"]')!;
    const numInput = modal.querySelector('input[type="number"]') as HTMLInputElement;
    assert.ok(numInput);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(numInput, String(val));
      numInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
  };

  const selectModalAccount = async (accountId: string) => {
    const modal = container.querySelector('[data-modal="true"]')!;
    const select = modal.querySelector('select') as HTMLSelectElement;
    assert.ok(select);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, accountId);
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
  };

  const clickRadio = async (labelText: string) => {
    const modal = container.querySelector('[data-modal="true"]')!;
    const label = Array.from(modal.querySelectorAll('label')).find((l) =>
      (l.textContent || '').includes(labelText),
    );
    assert.ok(label, `Expected radio "${labelText}"`);
    const input = label.querySelector('input[type="radio"]') as HTMLInputElement;
    await act(async () => input.click());
  };

  try {
    await renderSalesPayments();

    // 3. Tạo thanh toán mới thu dư (150000 > remaining 100000) chọn CREDIT -> gửi overpayment_to_credit: true, KHÔNG allow_overpayment, KHÔNG gọi /credits
    apiCalls.length = 0;
    await clickButton('Tạo thanh toán');
    await setAmountInput(150000);
    await clickRadio('Tạo Credit');
    await clickButton('Đã nhận tiền, ghi nhận luôn');
    const creditPost = apiCalls.find((c) => c.method === 'POST' && c.url === '/finance/payment');
    assert.ok(creditPost);
    assert.equal(creditPost.payload.status, 'COMPLETED');
    assert.equal(creditPost.payload.overpayment_to_credit, true);
    assert.equal('allow_overpayment' in creditPost.payload, false);
    assert.equal(apiCalls.some((c) => c.url.includes('/credits')), false);

    // 3b. Tạo thanh toán mới thu dư chọn REFUND -> gửi allow_overpayment: true và gọi POST /finance/transactions
    apiCalls.length = 0;
    await clickButton('Tạo thanh toán');
    await setAmountInput(140000);
    await clickRadio('Hoàn tiền mặt');
    await clickButton('Đã nhận tiền, ghi nhận luôn');
    const refundNewPost = apiCalls.find((c) => c.method === 'POST' && c.url === '/finance/payment');
    assert.ok(refundNewPost);
    assert.equal(refundNewPost.payload.allow_overpayment, true);
    assert.equal('overpayment_to_credit' in refundNewPost.payload, false);
    const refundNewTx = apiCalls.find((c) => c.method === 'POST' && c.url === '/finance/transactions');
    assert.ok(refundNewTx);
    assert.equal(refundNewTx.payload.reference_type, 'SALES_REFUND');
    assert.equal(refundNewTx.payload.amount, 40000);

    // 4. Mở sửa/duyệt phiếu nháp CK POS #101 -> chỉ liệt kê BANK, cash_account_id tiền mặt bị xoá, duyệt CREDIT 1 bước
    apiCalls.length = 0;
    const row101 = container.querySelector('tr[data-row-id="101"]')!;
    const editBtn = row101.querySelector('span[title="Sửa và gửi lại"] button') as HTMLButtonElement;
    assert.ok(editBtn);
    await act(async () => editBtn.click());
    const editModal = container.querySelector('[data-modal="true"]')!;
    const editSelect = editModal.querySelector('select') as HTMLSelectElement;
    assert.deepEqual(Array.from(editSelect.options).map((o) => o.value).filter(Boolean), ['2', '3']);
    assert.equal(editSelect.value, ''); // Tiền mặt bị để trống bắt chọn lại
    await selectModalAccount('2');
    await clickRadio('Tạo Credit');
    await clickButton('Đã nhận tiền, ghi nhận luôn', editModal);
    const approveCreditPut = apiCalls.find((c) => c.method === 'PUT' && c.url === '/finance/transactions/101/approve');
    assert.ok(approveCreditPut);
    assert.equal(approveCreditPut.payload.overpayment_to_credit, true);
    assert.equal('allow_overpayment' in approveCreditPut.payload, false);
    assert.equal(apiCalls.some((c) => c.url.includes('/credits')), false);

    // 5. Duyệt nháp với REFUND -> bước 2 lỗi -> khoá lựa chọn, hiện Alert, bấm lại chỉ gọi bước hoàn với cùng client_request_id -> xong form đóng
    apiCalls.length = 0;
    failRefundStep = true;
    await act(async () => editBtn.click());
    await selectModalAccount('3');
    await clickRadio('Hoàn tiền mặt');
    await clickButton('Đã nhận tiền, ghi nhận luôn');
    assert.equal(
      apiCalls.filter((c) => c.method === 'PUT' && c.url === '/finance/transactions/101/approve').length,
      1,
    );
    const firstApprove = apiCalls.find((c) => c.method === 'PUT' && c.url === '/finance/transactions/101/approve')!;
    assert.equal(firstApprove.payload.allow_overpayment, true);
    assert.equal('overpayment_to_credit' in firstApprove.payload, false);
    const firstApproveRefund = apiCalls.filter((c) => c.method === 'POST' && c.url === '/finance/transactions');
    assert.equal(firstApproveRefund.length, 1);
    assertModalControlsLocked(true);
    const approveModal = container.querySelector('[data-modal="true"]')!;
    assert.ok(
      (approveModal.textContent || '').includes(
        'Khoản thu đã ghi nhận. Còn bước hoàn tiền 50.000 ₫ cho khách. Bấm lại để làm nốt.',
      ),
    );
    assert.ok(
      Array.from(approveModal.querySelectorAll('button')).some((b) =>
        (b.textContent || '').includes('Ghi nhận hoàn tiền'),
      ),
    );

    // Bấm lại lần 2 khi bước hoàn tiền hết lỗi: KHÔNG gọi lại /approve, chỉ gọi POST /finance/transactions với cùng client_request_id
    failRefundStep = false;
    apiCalls.length = 0;
    await clickButton('Ghi nhận hoàn tiền');
    assert.equal(
      apiCalls.filter((c) => c.method === 'PUT' && c.url === '/finance/transactions/101/approve').length,
      0,
    );
    const retryRefund = apiCalls.find((c) => c.method === 'POST' && c.url === '/finance/transactions');
    assert.ok(retryRefund);
    assert.equal(retryRefund.payload.reference_type, 'SALES_REFUND');
    assert.equal(retryRefund.payload.amount, 50000);
    assert.equal(retryRefund.payload.cash_account_id, 3);
    assert.equal(retryRefund.payload.client_request_id, firstApproveRefund[0].payload.client_request_id);
    assert.equal(container.querySelector('[data-modal="true"]'), null);

    // 5b. Tạo mới với REFUND -> bước 2 lỗi -> khoá lựa chọn -> bấm lại chỉ gọi bước hoàn với cùng client_request_id -> xong form đóng
    apiCalls.length = 0;
    failRefundStep = true;
    await clickButton('Tạo thanh toán');
    await setAmountInput(140000);
    await selectModalAccount('2');
    await clickRadio('Hoàn tiền mặt');
    await clickButton('Đã nhận tiền, ghi nhận luôn');
    assert.equal(apiCalls.filter((c) => c.method === 'POST' && c.url === '/finance/payment').length, 1);
    const firstCreateRefund = apiCalls.filter((c) => c.method === 'POST' && c.url === '/finance/transactions');
    assert.equal(firstCreateRefund.length, 1);
    assertModalControlsLocked(true);
    const createModal = container.querySelector('[data-modal="true"]')!;
    assert.ok(
      (createModal.textContent || '').includes(
        'Khoản thu đã ghi nhận. Còn bước hoàn tiền 40.000 ₫ cho khách. Bấm lại để làm nốt.',
      ),
    );

    failRefundStep = false;
    apiCalls.length = 0;
    await clickButton('Ghi nhận hoàn tiền');
    assert.equal(apiCalls.filter((c) => c.method === 'POST' && c.url === '/finance/payment').length, 0);
    const retryCreateRefund = apiCalls.find((c) => c.method === 'POST' && c.url === '/finance/transactions');
    assert.ok(retryCreateRefund);
    assert.equal(retryCreateRefund.payload.amount, 40000);
    assert.equal(retryCreateRefund.payload.cash_account_id, 2);
    assert.equal(retryCreateRefund.payload.client_request_id, firstCreateRefund[0].payload.client_request_id);
    assert.equal(container.querySelector('[data-modal="true"]'), null);

    // 5c. Đóng form ở trạng thái chờ hoàn tiền -> tải lại lịch sử, xoá state và cảnh báo
    failRefundStep = true;
    fetchHistoryCount = 0;
    messageCalls.length = 0;
    await clickButton('Tạo thanh toán');
    await setAmountInput(130000);
    await clickRadio('Hoàn tiền mặt');
    await clickButton('Đã nhận tiền, ghi nhận luôn');
    assertModalControlsLocked(true);
    await clickButton('Hủy');
    assert.equal(container.querySelector('[data-modal="true"]'), null);
    assert.equal(fetchHistoryCount, 1);
    assert.ok(
      messageCalls.some(
        (m) =>
          m.type === 'warning' &&
          m.text === 'Khoản hoàn tiền chưa ghi. Vào Tài chính để lập phiếu chi hoàn tiền.',
      ),
    );
    // Mở lại form -> state cũ đã xoá, không còn bị khoá
    await clickButton('Tạo thanh toán');
    await setAmountInput(130000);
    assertModalControlsLocked(false);
    await clickButton('Hủy');
    failRefundStep = false;

    // 5d. SalesPayments: danh sách BANK rỗng khi duyệt phiếu CK POS -> hiện cảnh báo và khoá nút xác nhận
    mockAccounts = [SAMPLE_ACCOUNTS[0]]; // Chỉ có CASH, không có BANK
    await renderSalesPayments({ mountKey: 2 });
    const row101EmptyBank = container.querySelector('tr[data-row-id="101"]')!;
    const editBtnEmptyBank = row101EmptyBank.querySelector('span[title="Sửa và gửi lại"] button') as HTMLButtonElement;
    await act(async () => editBtnEmptyBank.click());
    const emptyBankModal = container.querySelector('[data-modal="true"]')!;
    assert.ok(
      (emptyBankModal.textContent || '').includes(
        'Chưa có tài khoản ngân hàng. Vào Tài chính, mục Quỹ & Phân bổ để tạo.',
      ),
    );
    const confirmEmptyBankBtn = Array.from(emptyBankModal.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('Đã nhận tiền, ghi nhận luôn'),
    ) as HTMLButtonElement;
    assert.ok(confirmEmptyBankBtn);
    assert.equal(confirmEmptyBankBtn.disabled, true);
    await clickButton('Hủy');
    mockAccounts = SAMPLE_ACCOUNTS;
    await renderSalesPayments({ mountKey: 3 });

    // 6. Đơn không có khách + thu dư chọn CREDIT -> báo lỗi trước khi gửi, không gọi API
    await renderSalesPayments({ customerId: undefined });
    apiCalls.length = 0;
    messageCalls.length = 0;
    await clickButton('Tạo thanh toán');
    await setAmountInput(150000);
    await clickRadio('Tạo Credit');
    await clickButton('Đã nhận tiền, ghi nhận luôn');
    assert.equal(apiCalls.some((c) => c.method === 'POST' || c.method === 'PUT'), false);
    assert.ok(messageCalls.some((m) => m.type === 'warning' && m.text.includes('khách hàng')));
  } finally {
    await cleanup();
  }
});
