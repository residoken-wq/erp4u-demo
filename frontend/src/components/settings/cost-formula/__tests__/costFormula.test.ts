import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build, transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { COST_FORMULA_TEMPLATES as BACKEND_TEMPLATES_TYPE } from '../../../../../../src/inventory/cost-formula/cost-formula.catalog.ts';
import type { evaluateFormulaDetailed as BACKEND_EVALUATOR } from '../../../../../../src/inventory/cost-formula/cost-formula.evaluator.ts';
import {
  astToTokens,
  formatTokensReadable,
  makeToken,
  tokensToAst,
} from '../formulaConverter.ts';
import type { CostFormulaAstNode } from '../types.ts';

async function loadBackendModule<T>(file: string): Promise<T> {
  const path = new URL(`../../../../../../src/inventory/cost-formula/${file}`, import.meta.url);
  const res = await build({
    entryPoints: [path.pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
  });
  const mod = { exports: {} as T };
  new Function('module', 'exports', 'require', res.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
  return mod.exports;
}

async function loadBackendTemplates() {
  const catalog = await loadBackendModule<{ COST_FORMULA_TEMPLATES: typeof BACKEND_TEMPLATES_TYPE }>('cost-formula.catalog.ts');
  return catalog.COST_FORMULA_TEMPLATES;
}

test('astToTokens <-> tokensToAst round-trips all backend templates', async () => {
  const templates = await loadBackendTemplates();
  assert.ok(templates.length >= 4);
  for (const tpl of templates) {
    const tokens = astToTokens(tpl.ast as CostFormulaAstNode);
    const parsed = tokensToAst(tokens);
    assert.equal(parsed.valid, true, `Template ${tpl.code} failed: ${parsed.errors[0]?.message}`);
    assert.deepEqual(parsed.ast, tpl.ast, `Round-trip mismatch for ${tpl.code}`);
  }
});

test('WAC built from editor tokens previews signed stock and keeps cost at a non-positive balance', async () => {
  const templates = await loadBackendTemplates();
  const template = templates.find(({ code }) => code === 'WAC_EXCL_VAT')!;
  const parsed = tokensToAst(astToTokens(template.ast as CostFormulaAstNode));
  assert.ok(parsed.valid && parsed.ast);
  const { evaluateFormulaDetailed } = await loadBackendModule<{ evaluateFormulaDetailed: typeof BACKEND_EVALUATOR }>('cost-formula.evaluator.ts');
  const values = {
    stock_before: -5,
    receipt_qty: 10,
    current_cost: 40000,
    unit_price: 50000,
    conversion_factor: 1,
    shipping_fee_allocated: 0,
  };
  assert.equal(evaluateFormulaDetailed(parsed.ast, values).value, 60000);
  for (const stock_before of [-10, -20]) {
    const preview = evaluateFormulaDetailed(parsed.ast, { ...values, stock_before });
    assert.equal(preview.value, 40000);
    assert.equal(preview.fallbackUsed, true);
    assert.match(preview.warnings.join(' '), /stock_before \+ receipt_qty/);
  }
});

test('astToTokens <-> tokensToAst preserves precedence, associativity, unary minus, and round precision', () => {
  const cases: CostFormulaAstNode[] = [
    {
      type: 'binary',
      op: '-',
      left: { type: 'var', code: 'unit_price' },
      right: {
        type: 'binary',
        op: '-',
        left: { type: 'var', code: 'current_cost' },
        right: { type: 'literal', value: 1000 },
      },
    },
    {
      type: 'binary',
      op: '/',
      left: { type: 'var', code: 'unit_price' },
      right: {
        type: 'binary',
        op: '/',
        left: { type: 'var', code: 'conversion_factor' },
        right: { type: 'literal', value: 2 },
      },
    },
    {
      type: 'unary',
      op: '-',
      arg: {
        type: 'binary',
        op: '+',
        left: { type: 'var', code: 'stock_before' },
        right: { type: 'literal', value: 5 },
      },
    },
    {
      type: 'call',
      fn: 'round',
      args: [
        { type: 'call', fn: 'abs', args: [{ type: 'var', code: 'stock_before' }] },
        { type: 'literal', value: 2 },
      ],
    },
  ];

  for (const ast of cases) {
    const tokens = astToTokens(ast);
    const parsed = tokensToAst(tokens);
    assert.equal(parsed.valid, true, parsed.errors[0]?.message);
    assert.deepEqual(parsed.ast, ast);
  }

  const readable = formatTokensReadable(
    [
      makeToken({ kind: 'var', code: 'unit_price' }),
      makeToken({ kind: 'op', op: '/' }),
      makeToken({ kind: 'var', code: 'conversion_factor' }),
    ],
    {
      unit_price: 'Đơn giá nhập lần này',
      conversion_factor: 'Hệ số quy đổi',
    },
  );
  assert.equal(readable, 'Đơn giá nhập lần này ÷ Hệ số quy đổi');
});

test('tokensToAst reports clear syntax and semantic errors on invalid expressions', () => {
  const empty = tokensToAst([]);
  assert.equal(empty.valid, false);
  assert.equal(empty.errors[0]?.code, 'EMPTY_FORMULA');

  const trailingOp = tokensToAst([
    makeToken({ kind: 'var', code: 'unit_price' }),
    makeToken({ kind: 'op', op: '+' }),
  ]);
  assert.equal(trailingOp.valid, false);
  assert.equal(trailingOp.errors[0]?.code, 'MISSING_OPERAND');

  const leadingOp = tokensToAst([
    makeToken({ kind: 'op', op: '*' }),
    makeToken({ kind: 'var', code: 'current_cost' }),
  ]);
  assert.equal(leadingOp.valid, false);
  assert.equal(leadingOp.errors[0]?.code, 'UNEXPECTED_OPERATOR');

  const doubleOp = tokensToAst([
    makeToken({ kind: 'var', code: 'unit_price' }),
    makeToken({ kind: 'op', op: '+' }),
    makeToken({ kind: 'op', op: '/' }),
    makeToken({ kind: 'var', code: 'receipt_qty' }),
  ]);
  assert.equal(doubleOp.valid, false);
  assert.equal(doubleOp.errors[0]?.code, 'UNEXPECTED_OPERATOR');

  const unclosedParen = tokensToAst([
    makeToken({ kind: 'paren', value: '(' }),
    makeToken({ kind: 'var', code: 'unit_price' }),
  ]);
  assert.equal(unclosedParen.valid, false);
  assert.equal(unclosedParen.errors[0]?.code, 'UNCLOSED_PAREN');

  const badArity = tokensToAst([
    makeToken({ kind: 'fn', fn: 'min' }),
    makeToken({ kind: 'var', code: 'stock_before' }),
    makeToken({ kind: 'paren', value: ')' }),
  ]);
  assert.equal(badArity.valid, false);
  assert.equal(badArity.errors[0]?.code, 'INVALID_ARITY');

  const missingOpBetweenVars = tokensToAst([
    makeToken({ kind: 'var', code: 'unit_price' }),
    makeToken({ kind: 'var', code: 'current_cost' }),
  ]);
  assert.equal(missingOpBetweenVars.valid, false);
  assert.equal(missingOpBetweenVars.errors[0]?.code, 'MISSING_OPERATOR');

  const wrongScopeVar = tokensToAst(
    [makeToken({ kind: 'var', code: 'bom_cost' })],
    {
      allowedVariables: new Set(['unit_price', 'current_cost']),
      varLabels: { bom_cost: 'Chi phí NVL theo BOM' },
    },
  );
  assert.equal(wrongScopeVar.valid, false);
  assert.equal(wrongScopeVar.errors[0]?.code, 'VARIABLE_NOT_ALLOWED_IN_CONTEXT');
});

test('FormulaPreviewPanel submits preview via parent handler and renders steps + VND output', async () => {
  const source = await readFile(new URL('../FormulaPreviewPanel.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const { createElement } = React;
  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const antd = {
    Alert: ({ message, description }: { message?: React.ReactNode; description?: React.ReactNode }) =>
      createElement('div', null, message, description),
    Button: ({ children, onClick, disabled }: React.PropsWithChildren<{ onClick?: () => void; disabled?: boolean }>) =>
      createElement('button', { type: 'button', onClick, disabled }, children),
    Card: ({ title, extra, children }: React.PropsWithChildren<{ title?: React.ReactNode; extra?: React.ReactNode }>) =>
      createElement('div', null, title, extra, children),
    Col: Box,
    Divider: () => createElement('hr'),
    Input: ({ value, onChange }: { value?: string; onChange?: (e: { target: { value: string } }) => void }) =>
      createElement('input', {
        value: value ?? '',
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange?.({ target: { value: e.target.value } }),
      }),
    InputNumber: ({
      value,
      onChange,
      'aria-label': ariaLabel,
    }: {
      value?: number;
      onChange?: (val: number | null) => void;
      'aria-label'?: string;
    }) =>
      createElement('input', {
        type: 'number',
        'aria-label': ariaLabel,
        value: String(value ?? 0),
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange?.(Number(e.target.value)),
      }),
    Row: Box,
    Select: ({ value }: { value?: string }) => createElement('span', null, value),
    Space: Box,
    Statistic: ({ title, value }: { title?: React.ReactNode; value?: React.ReactNode }) =>
      createElement('div', null, title, ':', value),
    Table: ({ dataSource = [], columns = [] }: { dataSource?: any[]; columns?: any[] }) =>
      createElement(
        'table',
        null,
        createElement(
          'tbody',
          null,
          dataSource.map((row, rIdx) =>
            createElement(
              'tr',
              { key: rIdx },
              columns.map((col, cIdx) =>
                createElement(
                  'td',
                  { key: cIdx },
                  col.render ? col.render(col.dataIndex ? row[col.dataIndex] : undefined, row) : row[col.dataIndex],
                ),
              ),
            ),
          ),
        ),
      ),
    Tag: Box,
    Typography: { Text: Box },
  };
  const modules = {
    react: React,
    antd,
    '@ant-design/icons': { PlayCircleOutlined: Box, WarningOutlined: Box, CheckCircleOutlined: Box },
    '../../../utils/alertsHelper': {
      formatCurrencyVND: (amount?: number | null) => `${(Number(amount) || 0).toLocaleString('vi-VN')} ₫`,
    },
  };
  const compiled = { exports: { FormulaPreviewPanel: null as unknown } };
  new Function('module', 'exports', 'require', code)(
    compiled,
    compiled.exports,
    (id: keyof typeof modules) => modules[id],
  );
  const FormulaPreviewPanel = compiled.exports.FormulaPreviewPanel as React.ComponentType<any>;

  const dom = new JSDOM('<div id="root"></div>');
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prevAct = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.window = dom.window as unknown as Window & typeof globalThis;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  let runCount = 0;
  try {
    await act(async () =>
      root.render(
        createElement(FormulaPreviewPanel, {
          variables: [
            { code: 'unit_price', label: 'Đơn giá nhập lần này', source: 'PO', unit: 'đ / ĐVT', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
            { code: 'receipt_qty', label: 'Số lượng nhập lần này', source: 'GR', unit: 'ĐVT kho', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
          ],
          referencedVariables: ['unit_price', 'receipt_qty'],
          sampleItemName: 'NVL Demo 01',
          onSampleItemNameChange: () => {},
          sampleValues: { unit_price: 50000, receipt_qty: 100 },
          onSampleValueChange: () => {},
          roundingMode: 'ROUND_VND',
          onRoundingModeChange: () => {},
          zeroDivPolicy: 'FALLBACK_CURRENT',
          onZeroDivPolicyChange: () => {},
          canRunPreview: true,
          canPreviewPermission: true,
          previewLoading: false,
          previewResult: {
            valid: true,
            expression_text: 'round(unit_price)',
            result: 49000,
            fallback_used: false,
            warnings: [],
            referenced_variables: ['unit_price'],
            steps: [{ step: 1, node_type: 'call', expression: 'round(unit_price)', value: 49000 }],
            dry_run_results: [{ caseName: 'Nhập bình thường', vars: {}, ok: true, result: 49000 }],
          },
          previewError: null,
          onRunPreview: () => {
            runCount += 1;
          },
        }),
      ),
    );
    assert.match(container.textContent!, /NVL Demo 01/);
    assert.match(container.textContent!, /49\.000 ₫|49,000 ₫/);
    await act(async () => container.querySelector('button')!.click());
    assert.equal(runCount, 1);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});

test('CostFormulaSettingsTab calls POST /settings/cost-formulas/preview and enforces COST_FORMULA permissions', async () => {
  const entryPath = new URL('../CostFormulaSettingsTab.tsx', import.meta.url);
  const bundled = await build({
    entryPoints: [entryPath.pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    plugins: [
      {
        name: 'externalize-deps',
        setup(b) {
          b.onResolve({ filter: /^(react|react-dom|antd|@ant-design\/icons|@dnd-kit\/.*|dayjs)$/ }, (args) => ({
            path: args.path,
            external: true,
          }));
          b.onResolve({ filter: /\/utils\/(api|alertsHelper)$/ }, (args) => ({
            path: args.path,
            external: true,
          }));
          b.onResolve({ filter: /\/hooks\/usePermission$/ }, (args) => ({
            path: args.path,
            external: true,
          }));
        },
      },
    ],
  });

  const code = bundled.outputFiles[0].text;
  const { createElement } = React;
  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const apiCalls: Array<{ method: string; url: string; payload?: any }> = [];
  const templates = await loadBackendTemplates();

  const mockApi = {
    get: async (url: string) => {
      apiCalls.push({ method: 'GET', url });
      if (url === '/settings/cost-formulas/templates') {
        return {
          data: {
            scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
            variables: [
              { code: 'unit_price', label: 'Đơn giá nhập lần này', source: 'PO', unit: 'đ', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
              { code: 'receipt_qty', label: 'Số lượng nhập lần này', source: 'GR', unit: 'kg', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
              { code: 'stock_before', label: 'Tồn kho trước nhập', source: 'Stock', unit: 'kg', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
              { code: 'current_cost', label: 'Giá vốn hiện tại', source: 'Mat', unit: 'đ', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
              { code: 'shipping_fee_allocated', label: 'Phí vận chuyển phân bổ', source: 'GR', unit: 'đ', scopes: ['MATERIAL_PURCHASE'], availability: 'ALLOCATED' },
              { code: 'conversion_factor', label: 'Hệ số quy đổi', source: 'Mat', unit: 'hệ số', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
              { code: 'vat_rate', label: 'Thuế suất VAT đầu vào', source: 'PO', unit: '%', scopes: ['MATERIAL_PURCHASE'], availability: 'DIRECT' },
            ],
            templates,
          },
        };
      }
      if (url === '/settings/cost-formulas') return { data: [] };
      if (url === '/lookups/categories') return { data: [{ id: 1, code: 'CAT1', name: 'Vải' }] };
      return { data: {} };
    },
    post: async (url: string, payload?: any) => {
      apiCalls.push({ method: 'POST', url, payload });
      if (url === '/settings/cost-formulas/preview') {
        return {
          data: {
            valid: true,
            expression_text: 'round(...)',
            result: 49000,
            fallback_used: false,
            warnings: [],
            referenced_variables: ['unit_price'],
            steps: [{ step: 1, node_type: 'call', expression: 'round(...)', value: 49000 }],
            dry_run_results: [],
          },
        };
      }
      return { data: {} };
    },
    patch: async (url: string, payload?: any) => {
      apiCalls.push({ method: 'PATCH', url, payload });
      return { data: {} };
    },
  };

  const mockPerms = { canView: true, canCreate: false, canUpdate: false, canDelete: false, canViewCost: false };
  let canUpdateSystem = false;

  const antd = {
    Alert: ({ message, description }: { message?: React.ReactNode; description?: React.ReactNode }) =>
      createElement('div', null, message, description),
    Button: ({ children, onClick, disabled }: React.PropsWithChildren<{ onClick?: () => void; disabled?: boolean }>) =>
      createElement('button', { type: 'button', onClick, disabled }, children),
    Card: ({ title, extra, children }: React.PropsWithChildren<{ title?: React.ReactNode; extra?: React.ReactNode }>) =>
      createElement('div', null, title, extra, children),
    Col: Box,
    DatePicker: () => createElement('input'),
    Divider: () => createElement('hr'),
    Drawer: ({ open, children }: React.PropsWithChildren<{ open?: boolean }>) => (open ? createElement('div', null, children) : null),
    Input: ({ value, disabled }: { value?: string; disabled?: boolean }) =>
      createElement('input', { value: value ?? '', disabled, readOnly: true }),
    InputNumber: ({ value }: { value?: number }) => createElement('input', { type: 'number', value: String(value ?? 0), readOnly: true }),
    Modal: ({ open, children }: React.PropsWithChildren<{ open?: boolean }>) => (open ? createElement('div', null, children) : null),
    Row: Box,
    Select: ({ value }: { value?: string }) => createElement('span', null, value),
    Space: Object.assign(Box, { Compact: Box }),
    Statistic: ({ title, value }: { title?: React.ReactNode; value?: React.ReactNode }) =>
      createElement('div', null, title, ':', value),
    Switch: ({ checked, disabled, onChange, 'aria-label': label }: {
      checked?: boolean;
      disabled?: boolean;
      onChange?: (checked: boolean) => void;
      'aria-label'?: string;
    }) => createElement('input', {
      type: 'checkbox',
      checked,
      disabled,
      'aria-label': label,
      readOnly: !onChange,
      onChange: onChange ? (event) => onChange(event.currentTarget.checked) : undefined,
    }),
    Table: () => createElement('table'),
    Tag: Box,
    Tooltip: Box,
    Typography: { Title: Box, Text: Box },
    message: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} },
  };

  const fakeHook = () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, transition: undefined, isDragging: false, isOver: false });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    dayjs: () => ({ format: () => '09/12/2026', toISOString: () => '2026-12-09T00:00:00.000Z' }),
    '@ant-design/icons': new Proxy({}, { get: () => Box }),
    '@dnd-kit/core': {
      DndContext: Box,
      DragOverlay: Box,
      KeyboardSensor: function KeyboardSensor() {},
      PointerSensor: function PointerSensor() {},
      closestCenter: () => [],
      useSensor: () => ({}),
      useSensors: () => [],
      useDraggable: fakeHook,
      useDroppable: fakeHook,
    },
    '@dnd-kit/sortable': {
      SortableContext: Box,
      arrayMove: (arr: unknown[]) => arr,
      rectSortingStrategy: () => {},
      sortableKeyboardCoordinates: () => ({ x: 0, y: 0 }),
      useSortable: fakeHook,
    },
    '@dnd-kit/utilities': { CSS: { Transform: { toString: () => undefined }, Translate: { toString: () => undefined } } },
    // esbuild platform=node dùng ngữ nghĩa Node cho default import: default = cả module, nên mock phải tự dùng được.
    '../../../utils/api': Object.assign(Object.create(mockApi), { default: mockApi }),
    '../../../utils/alertsHelper': {
      formatCurrencyVND: (amount?: number | null) => `${(Number(amount) || 0).toLocaleString('vi-VN')} ₫`,
    },
    '../../../hooks/usePermission': (module: string) => module === 'SYSTEM'
      ? { ...mockPerms, canUpdate: canUpdateSystem }
      : mockPerms,
  };

  const compiled = { exports: { CostFormulaSettingsTab: null as unknown } };
  new Function('module', 'exports', 'require', code)(
    compiled,
    compiled.exports,
    (id: string) => {
      if (id in modules) return modules[id];
      throw new Error(`Unexpected require: ${id}`);
    },
  );
  const CostFormulaSettingsTab = compiled.exports.CostFormulaSettingsTab as React.ComponentType;

  const dom = new JSDOM('<div id="root"></div>');
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prevAct = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.window = dom.window as unknown as Window & typeof globalThis;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => root.render(createElement(CostFormulaSettingsTab)));
    await act(async () => new Promise((r) => setTimeout(r, 20)));

    const buttons = Array.from(container.querySelectorAll('button'));
    // View-only user: "Tạo công thức mới" is hidden, "Lưu công thức nháp" is disabled, "Chạy xem trước" is enabled
    assert.equal(buttons.some((b) => b.textContent?.includes('Tạo công thức mới')), false);
    const saveBtn = buttons.find((b) => b.textContent?.includes('Lưu công thức nháp'));
    assert.ok(saveBtn?.disabled, 'Expected save draft button to be disabled for view-only user');

    const previewBtn = buttons.find((b) => b.textContent?.includes('Chạy xem trước'));
    assert.ok(previewBtn && !previewBtn.disabled, 'Expected preview button to be enabled');
    await act(async () => previewBtn!.click());
    await act(async () => new Promise((r) => setTimeout(r, 10)));

    const previewCall = apiCalls.find((c) => c.method === 'POST' && c.url === '/settings/cost-formulas/preview');
    assert.ok(previewCall, 'Expected POST /settings/cost-formulas/preview to be called');
    assert.equal(previewCall.payload.target_scope, 'MATERIAL_PURCHASE');
    assert.equal(previewCall.payload.variables.unit_price, 50000);
    assert.equal(previewCall.payload.variables.receipt_qty, 100);
    assert.equal(previewCall.payload.variables.stock_before, 50);
    assert.equal(previewCall.payload.variables.current_cost, 45000);
    assert.equal(previewCall.payload.variables.shipping_fee_allocated, 200000);
    assert.equal(previewCall.payload.variables.vat_rate, 10);
    assert.match(container.textContent!, /49\.000 ₫|49,000 ₫/);

    const vatSwitch = container.querySelector<HTMLInputElement>('[aria-label="Tính VAT vào đơn giá nhập"]')!;
    assert.ok(apiCalls.some((call) => call.method === 'GET' && call.url === '/system/config/COST_FORMULA_VAT_MODE'));
    assert.equal(vatSwitch.checked, false);
    assert.equal(vatSwitch.disabled, true);

    canUpdateSystem = true;
    await act(async () => root.render(createElement(CostFormulaSettingsTab)));
    assert.equal(vatSwitch.disabled, false);
    await act(async () => vatSwitch.click());
    assert.equal(vatSwitch.checked, true);
    await act(async () => vatSwitch.click());
    assert.equal(vatSwitch.checked, false);
    const vatSaves = apiCalls.filter((call) => call.method === 'POST' && call.url === '/system/config');
    assert.deepEqual(vatSaves.map(({ payload }) => [payload.key, payload.value]), [
      ['COST_FORMULA_VAT_MODE', 'INCLUDE'],
      ['COST_FORMULA_VAT_MODE', 'EXCLUDE'],
    ]);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});
