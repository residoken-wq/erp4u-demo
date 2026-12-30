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

test('CostFormulaSettingsTab enforces permissions, previews via API, preserves custom formulas, and handles partial save failures', async () => {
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
          b.onResolve({ filter: /\/hooks\/(usePermission|useResponsiveModalWidth)$/ }, (args) => ({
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
  const wacTpl = templates.find((t) => t.code === 'WAC_EXCL_VAT')!;
  const wacVatTpl = templates.find((t) => t.code === 'WAC_INCL_VAT')!;

  let failNextVatSave = false;
  let currentFormulas = [
    {
      id: 1,
      code: 'WAC_DEFAULT_MATERIAL',
      name: 'Bình quân gia quyền',
      target_scope: 'MATERIAL_PURCHASE',
      category_id: null,
      current_version_id: 11,
      is_active: true,
      current_version: {
        id: 11,
        formula_id: 1,
        version_no: 1,
        ast_json: wacTpl.ast,
        expression_text: 'round(...)',
        rounding_mode: 'ROUND_VND',
        zero_div_policy: 'FALLBACK_CURRENT',
        effective_from: '2026-12-01T00:00:00.000Z',
        status: 'ACTIVE',
        created_by: 'system',
        created_at: '2026-12-01T00:00:00.000Z',
      },
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 2,
      code: 'CUSTOM_OUT_VAT',
      name: 'Gia công có VAT riêng',
      target_scope: 'PRODUCT_OUTSOURCING',
      category_id: null,
      current_version_id: 21,
      is_active: true,
      current_version: {
        id: 21,
        formula_id: 2,
        version_no: 1,
        ast_json: wacVatTpl.ast,
        expression_text: 'round(...)',
        rounding_mode: 'ROUND_VND',
        zero_div_policy: 'FALLBACK_CURRENT',
        effective_from: '2026-12-01T00:00:00.000Z',
        status: 'ACTIVE',
        created_by: 'admin',
        created_at: '2026-12-01T00:00:00.000Z',
      },
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  ];

  const mockApi = {
    get: async (url: string) => {
      apiCalls.push({ method: 'GET', url });
      if (url === '/settings/cost-formulas/templates') {
        return {
          data: {
            scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
            variables: [
              { code: 'unit_price', label: 'Đơn giá nhập lần này', source: 'PO', unit: 'đ', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'], availability: 'DIRECT' },
              { code: 'receipt_qty', label: 'Số lượng nhập lần này', source: 'GR', unit: 'kg', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'], availability: 'DIRECT' },
              { code: 'stock_before', label: 'Tồn kho trước nhập', source: 'Stock', unit: 'kg', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'], availability: 'DIRECT' },
              { code: 'current_cost', label: 'Giá vốn hiện tại', source: 'Mat', unit: 'đ', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'], availability: 'DIRECT' },
              { code: 'shipping_fee_allocated', label: 'Phí vận chuyển phân bổ', source: 'GR', unit: 'đ', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'], availability: 'ALLOCATED' },
              { code: 'conversion_factor', label: 'Hệ số quy đổi', source: 'Mat', unit: 'hệ số', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'], availability: 'DIRECT' },
              { code: 'vat_rate', label: 'Thuế suất VAT đầu vào', source: 'PO', unit: '%', scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'], availability: 'DIRECT' },
            ],
            templates,
          },
        };
      }
      if (url === '/settings/cost-formulas') return { data: currentFormulas };
      if (url === '/settings/cost-formulas/1') return { data: { ...currentFormulas[0], versions: [currentFormulas[0].current_version] } };
      if (url === '/lookups/categories') return { data: [{ id: 1, code: 'CAT1', name: 'Vải' }] };
      if (url === '/system/config/COST_FORMULA_VAT_MODE') return { data: { value: 'EXCLUDE' } };
      return { data: {} };
    },
    post: async (url: string, payload?: any) => {
      apiCalls.push({ method: 'POST', url, payload });
      if (url === '/settings/cost-formulas/preview') {
        const isLast = payload.ast_json?.args?.[0]?.left?.op === '/';
        return {
          data: {
            valid: true,
            expression_text: 'round(...)',
            result: isLast ? 13000 : 11000,
            fallback_used: false,
            warnings: [],
            referenced_variables: ['unit_price'],
            steps: [],
            dry_run_results: [],
          },
        };
      }
      if (url === '/settings/cost-formulas/1/drafts') {
        return { data: { definition: currentFormulas[0], version: { id: 12, version_no: 2, status: 'DRAFT' } } };
      }
      if (url === '/settings/cost-formulas/1/activate') {
        currentFormulas = [
          {
            ...currentFormulas[0],
            name: 'Theo giá nhập gần nhất',
            current_version_id: 12,
            current_version: {
              ...currentFormulas[0].current_version,
              id: 12,
              version_no: 2,
              ast_json: templates.find((t) => t.code === 'LAST_PURCHASE_PRICE')!.ast,
            },
          },
          currentFormulas[1],
        ];
        return { data: { definition: currentFormulas[0], activated_version: { id: 12, version_no: 2 } } };
      }
      if (url === '/system/config' && failNextVatSave) {
        failNextVatSave = false;
        throw { response: { data: { message: 'Lỗi lưu VAT thử nghiệm' } } };
      }
      return { data: {} };
    },
    patch: async (url: string, payload?: any) => {
      apiCalls.push({ method: 'PATCH', url, payload });
      return { data: {} };
    },
  };

  let mockPerms = { canView: true, canCreate: false, canUpdate: false, canDelete: false, canViewCost: false };
  let canUpdateSystem = false;

  const RadioContext = React.createContext<{
    value: any;
    disabled?: boolean;
    onChange?: (e: { target: { value: any } }) => void;
  }>({ value: undefined });

  const antd = {
    Alert: ({ message, description }: { message?: React.ReactNode; description?: React.ReactNode }) =>
      createElement('div', { role: 'alert' }, message, description),
    Button: ({ children, onClick, disabled, 'aria-label': ariaLabel, 'aria-expanded': ariaExpanded }: React.PropsWithChildren<{
      onClick?: () => void;
      disabled?: boolean;
      'aria-label'?: string;
      'aria-expanded'?: boolean;
    }>) =>
      createElement('button', { type: 'button', onClick, disabled, 'aria-label': ariaLabel, 'aria-expanded': ariaExpanded }, children),
    Card: ({ title, extra, children }: React.PropsWithChildren<{ title?: React.ReactNode; extra?: React.ReactNode }>) =>
      createElement('div', null, title, extra, children),
    Col: Box,
    DatePicker: () => createElement('input'),
    Divider: () => createElement('hr'),
    Drawer: ({ open, children }: React.PropsWithChildren<{ open?: boolean }>) => (open ? createElement('div', null, children) : null),
    Input: ({ value, disabled }: { value?: string; disabled?: boolean }) =>
      createElement('input', { value: value ?? '', disabled, readOnly: true }),
    InputNumber: ({ value }: { value?: number }) => createElement('input', { type: 'number', value: String(value ?? 0), readOnly: true }),
    Modal: ({ open, title, okText, cancelText, onOk, onCancel, children }: React.PropsWithChildren<{
      open?: boolean;
      title?: React.ReactNode;
      okText?: string;
      cancelText?: string;
      onOk?: () => void;
      onCancel?: () => void;
    }>) =>
      open
        ? createElement(
            'div',
            { 'data-testid': 'modal' },
            title,
            children,
            createElement('button', { type: 'button', onClick: onOk }, okText || 'OK'),
            createElement('button', { type: 'button', onClick: onCancel }, cancelText || 'Huỷ'),
          )
        : null,
    Radio: Object.assign(
      ({ value, children }: React.PropsWithChildren<{ value: any }>) => {
        const ctx = React.useContext(RadioContext);
        return createElement(
          'label',
          null,
          createElement('input', {
            type: 'radio',
            value: String(value),
            checked: ctx.value === value,
            disabled: ctx.disabled,
            onChange: () => ctx.onChange?.({ target: { value } }),
          }),
          children,
        );
      },
      {
        Group: ({ value, disabled, onChange, 'aria-label': ariaLabel, children }: React.PropsWithChildren<{
          value?: any;
          disabled?: boolean;
          onChange?: (e: { target: { value: any } }) => void;
          'aria-label'?: string;
        }>) =>
          createElement(
            RadioContext.Provider,
            { value: { value, disabled, onChange } },
            createElement('div', { role: 'radiogroup', 'aria-label': ariaLabel }, children),
          ),
      },
    ),
    Row: Box,
    Select: ({ value }: { value?: string }) => createElement('span', null, value),
    Space: Object.assign(Box, { Compact: Box }),
    Spin: Box,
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
    '../../../utils/api': Object.assign(Object.create(mockApi), { default: mockApi }),
    '../../../utils/alertsHelper': {
      formatCurrencyVND: (amount?: number | null) => `${(Number(amount) || 0).toLocaleString('vi-VN')} ₫`,
    },
    '../../../hooks/usePermission': (module: string) => module === 'SYSTEM'
      ? { ...mockPerms, canUpdate: canUpdateSystem }
      : mockPerms,
    '../../../hooks/useResponsiveModalWidth': () => 760,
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
    await act(async () => new Promise((r) => setTimeout(r, 30)));

    const text = container.textContent || '';
    // View-only banner and disabled controls
    assert.match(text, /Bạn chỉ có quyền xem/);
    assert.match(text, /Công thức riêng: Gia công có VAT riêng/);
    assert.match(text, /Xem trong Nâng cao/);
    assert.match(text, /Giữ nguyên giá vốn hiện có/); // PRODUCT_PRODUCTION has no formula

    // Ensure forbidden technical jargon does not appear on primary screen
    for (const forbidden of ['WAC', 'scope', 'ngữ cảnh', 'snapshot', 'vat_rate', 'AST', 'effective_from', 'mã công thức', 'COST_FORMULA:view']) {
      assert.equal(text.includes(forbidden), false, `Forbidden term found in UI: ${forbidden}`);
    }

    // Preview API was called for expanded scope
    assert.ok(apiCalls.some((c) => c.method === 'POST' && c.url === '/settings/cost-formulas/preview'));

    // All radios & main save button disabled for view-only user
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu, áp dụng cho phiếu nhập từ bây giờ'),
    )!;
    assert.equal(saveBtn.disabled, true);
    const vatRadios = container.querySelectorAll<HTMLInputElement>('[aria-label="Giá vốn có gồm VAT?"] input[type="radio"]');
    assert.equal(vatRadios[0].disabled, true);

    // Enable update permissions & SYSTEM update permission
    mockPerms = { canView: true, canCreate: true, canUpdate: true, canDelete: false, canViewCost: false };
    canUpdateSystem = true;
    await act(async () => root.render(createElement(CostFormulaSettingsTab)));
    await act(async () => new Promise((r) => setTimeout(r, 20)));

    // Select LAST_PURCHASE_PRICE for MATERIAL_PURCHASE + INCLUDE VAT, then simulate partial failure on VAT
    const lastPurchaseRadio = container.querySelector<HTMLInputElement>('input[type="radio"][value="LAST_PURCHASE_PRICE"]')!;
    const includeVatRadio = container.querySelector<HTMLInputElement>('[aria-label="Giá vốn có gồm VAT?"] input[type="radio"][value="INCLUDE"]')!;
    await act(async () => lastPurchaseRadio.click());
    await act(async () => includeVatRadio.click());
    assert.equal(saveBtn.disabled, false);

    failNextVatSave = true;
    await act(async () => saveBtn.click());

    // Confirmation modal must show old -> new and "Chỉ áp dụng cho phiếu mới, không tính lại phiếu cũ."
    const modal = container.querySelector('[data-testid="modal"]')!;
    assert.ok(modal);
    assert.match(modal.textContent!, /Chỉ áp dụng cho phiếu mới, không tính lại phiếu cũ/);
    assert.match(modal.textContent!, /Bình quân tồn kho → Theo giá nhập gần nhất/);
    assert.match(modal.textContent!, /Không \(chưa VAT\) → Có \(gồm VAT\)/);

    const confirmBtn = Array.from(modal.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xác nhận lưu & áp dụng'),
    )!;
    await act(async () => confirmBtn.click());
    await act(async () => new Promise((r) => setTimeout(r, 30)));

    // Partial failure report lists saved and failed items and reloaded data
    assert.match(container.textContent!, /Đã lưu thành công:.*Nguyên vật liệu mua vào/);
    assert.match(container.textContent!, /Chưa lưu được:.*Giá vốn có gồm VAT\?/);
    // Custom formula on PRODUCT_OUTSOURCING was untouched
    assert.match(container.textContent!, /Công thức riêng: Gia công có VAT riêng/);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, 'window');
    globals.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
});
