import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

test('CreatePurchaseReturnModal shows PO con + unit price for POOLED PO and selects exact child PO line without overwriting with first item', async () => {
  const source = await readFile(new URL('../CreatePurchaseReturnModal.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const helperMod = await import('../../../utils/purchaseReturnHelper.ts');
  const { createElement } = React;
  const postedPayloads: any[] = [];

  const returnableResponse = {
    po_id: 100,
    po_code: 'POOLED-100',
    po_type: 'POOLED',
    is_pooled: true,
    supplier_id: 1,
    supplier_name: 'NCC Demo 01',
    eligible: true,
    child_pos: [
      {
        id: 101,
        po_code: 'PO-CON-1',
        items: [
          {
            child_po_id: 101,
            child_po_code: 'PO-CON-1',
            po_item_id: 111,
            material_id: 20,
            unit_price: 20000,
            po_unit_price: 20000,
            received_quantity: 10,
            returnable_quantity: 10,
          },
        ],
      },
      {
        id: 102,
        po_code: 'PO-CON-2',
        items: [
          {
            child_po_id: 102,
            child_po_code: 'PO-CON-2',
            po_item_id: 112,
            material_id: 20,
            unit_price: 25000,
            po_unit_price: 25000,
            received_quantity: 6,
            returnable_quantity: 6,
          },
        ],
      },
    ],
    po_items: [
      { child_po_id: 101, child_po_code: 'PO-CON-1', po_item_id: 111, material_id: 20, unit_price: 20000, returnable_quantity: 10 },
      { child_po_id: 102, child_po_code: 'PO-CON-2', po_item_id: 112, material_id: 20, unit_price: 25000, returnable_quantity: 6 },
    ],
    receipt_items: [
      {
        goods_receipt_id: 201,
        goods_receipt_code: 'PNK-POOL-1',
        goods_receipt_item_id: 301,
        child_po_id: null,
        child_po_code: null,
        po_item_id: null,
        material_id: 20,
        material_code: 'VAI-20',
        material_name: 'Vải Cotton Demo',
        received_quantity: 8,
        committed_quantity: 0,
        returnable_quantity: 8,
        unit_price: 0,
        default_warehouse_code: 'KHO_NPL',
      },
    ],
  };

  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const Btn = ({ children, onClick, disabled }: React.PropsWithChildren<{ onClick?: () => void; disabled?: boolean }>) =>
    createElement('button', { type: 'button', onClick, disabled }, children);
  const antd = {
    Alert: ({ message, description }: any) => createElement('div', null, message, description),
    Button: Btn,
    Checkbox: ({ checked, disabled, onChange }: any) =>
      createElement('input', {
        type: 'checkbox',
        'data-testid': 'line-check',
        checked: Boolean(checked),
        disabled,
        onChange: (e: any) => onChange?.({ target: { checked: e.target.checked } }),
      }),
    DatePicker: () => createElement('input', { type: 'text' }),
    Input: Object.assign(
      ({ value, onChange, placeholder }: any) =>
        createElement('input', {
          placeholder,
          value: value ?? '',
          onInput: (e: any) => onChange?.({ target: { value: e.target.value } }),
          onChange: (e: any) => onChange?.({ target: { value: e.target.value } }),
        }),
      { TextArea: ({ value, onChange }: any) => createElement('textarea', { value: value ?? '', onChange: (e: any) => onChange?.({ target: { value: e.target.value } }) }) },
    ),
    InputNumber: ({ value, max, onChange, disabled }: any) =>
      createElement('input', {
        type: 'number',
        'data-max': String(max ?? ''),
        disabled,
        value: value ?? 0,
        onChange: (e: any) => onChange?.(Number(e.target.value)),
      }),
    Modal: ({ open, children, footer }: any) => (open ? createElement('div', null, children, footer) : null),
    Radio: Object.assign(({ children, value }: any) => createElement('label', null, value, children), {
      Group: ({ children }: any) => createElement('div', null, children),
    }),
    Select: ({ value, options = [], onChange, disabled }: any) =>
      createElement(
        'select',
        {
          disabled,
          value: value ?? '',
          onChange: (e: any) => {
            const raw = e.target.value;
            const num = Number(raw);
            onChange?.(Number.isNaN(num) || raw === '' ? raw : num);
          },
        },
        createElement('option', { value: '' }, '--'),
        options.map((opt: any) =>
          createElement('option', { key: String(opt.value), value: String(opt.value) }, opt.label),
        ),
      ),
    Space: Box,
    Spin: Box,
    Table: ({ dataSource = [], columns = [] }: any) =>
      createElement(
        'div',
        null,
        dataSource.map((row: any, rIdx: number) =>
          createElement(
            'div',
            { key: row.key || rIdx, 'data-row': row.key },
            columns.map((col: any, cIdx: number) =>
              createElement(
                'span',
                { key: cIdx },
                col.render ? col.render(row[col.dataIndex], row) : String(row[col.dataIndex] ?? ''),
              ),
            ),
          ),
        ),
      ),
    Tag: Box,
    Typography: { Text: Box },
    message: { error: (m: string) => postedPayloads.push({ error: m }), warning: (m: string) => postedPayloads.push({ warning: m }), success: () => {} },
  };
  const icons = new Proxy({}, { get: () => Box });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    dayjs: Object.assign(() => ({ format: () => '2026-12-30' }), {}),
    '../../utils/api': {
      get: async () => ({ data: returnableResponse }),
      post: async (_url: string, payload: any) => {
        postedPayloads.push(payload);
        return { data: { id: 1, code: 'PTH-01' } };
      },
    },
    '../../utils/purchaseReturnHelper': helperMod,
    '../../utils/dateUtils': { vnCalendarDay: () => ({ format: () => '2026-12-30' }) },
  };

  const compiled = { exports: { default: null } };
  new Function('module', 'require', code)(compiled, (id: string) => modules[id]);
  const Modal = compiled.exports.default as unknown as React.ComponentType<any>;

  const dom = new JSDOM('<div id="root"></div>');
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean; crypto?: any };
  const prevAct = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.window = dom.window as any;
  (globals as any).document = dom.window.document;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  if (!globals.crypto?.randomUUID) {
    globals.crypto = { randomUUID: () => '11111111-1111-4111-8111-111111111111' };
  }

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(createElement(Modal, { open: true, returnType: 'VENDOR_RETURN', poId: 100, onClose: () => {} }));
    });
    await act(async () => {});

    const rowEl = container.querySelector('[data-row="gri-301"]')!;
    const selects = Array.from(rowEl.querySelectorAll('select'));
    const childSelect = selects[0] as HTMLSelectElement;
    const optionTexts = Array.from(childSelect.options).map((o) => o.textContent || '');
    assert.ok(optionTexts.some((t) => t.includes('PO-CON-1') && t.includes('20.000')), `Missing PO-CON-1 + price in ${optionTexts.join(', ')}`);
    assert.ok(optionTexts.some((t) => t.includes('PO-CON-2') && t.includes('25.000')), `Missing PO-CON-2 + price in ${optionTexts.join(', ')}`);

    // Chọn PO-CON-2 (po_item_id = 112, đơn giá 25.000, còn trả 6) -> không bị gán nhầm PO-CON-1
    await act(async () => {
      childSelect.value = '112';
      childSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });

    const qtyInput = rowEl.querySelector('input[type="number"]') as HTMLInputElement;
    assert.equal(qtyInput.getAttribute('data-max'), '6', 'returnable_quantity phải giới hạn theo PO con 2 (6)');
    assert.match(container.textContent || '', /150\.000|25\.000/);

    // Chọn checkbox & nhập lý do rồi submit -> payload phải gửi child_po_id=102, po_item_id=112
    const checkbox = rowEl.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => {
      checkbox.click();
    });
    const reasonInput = container.querySelector('input[placeholder*="Vải lỗi"]') as HTMLInputElement;
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
      valueSetter.call(reasonInput, 'Lỗi màu');
      reasonInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      /Lưu nháp/.test(b.textContent || ''),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    assert.equal(postedPayloads.length, 1, `Unexpected payloads/warnings: ${JSON.stringify(postedPayloads)}`);
    assert.deepEqual(postedPayloads[0].items[0], {
      child_po_id: 102,
      po_item_id: 112,
      goods_receipt_item_id: 301,
      material_id: 20,
      product_id: null,
      warehouse_code: 'KHO_NPL',
      quantity: 6,
      packing_data: undefined,
      note: undefined,
    });
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    Reflect.deleteProperty(globals, 'document');
    globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});
