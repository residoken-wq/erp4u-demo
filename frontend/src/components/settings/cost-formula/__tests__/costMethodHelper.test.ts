import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import type { COST_FORMULA_TEMPLATES as BACKEND_TEMPLATES_TYPE } from '../../../../../../src/inventory/cost-formula/cost-formula.catalog.ts';
import type { evaluateFormulaDetailed as BACKEND_EVALUATOR } from '../../../../../../src/inventory/cost-formula/cost-formula.evaluator.ts';
import {
  areAstNodesEqual,
  buildCostExampleText,
  computeCostMethodChanges,
  detectCostMethod,
  evaluateCostAstForExample,
  generateCostFormulaCode,
  getPresetMeta,
  getPresetsForScope,
  listActiveCategoryOverrides,
  pickEffectiveFormula,
} from '../costMethodHelper.ts';
import type {
  CostFormulaAstNode,
  CostFormulaDefinitionItem,
  CostFormulaTemplate,
} from '../types.ts';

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
  new Function('module', 'exports', 'require', res.outputFiles[0].text)(
    mod,
    mod.exports,
    createRequire(import.meta.url),
  );
  return mod.exports;
}

function makeDefinition(
  overrides: Partial<CostFormulaDefinitionItem> & { ast_json?: CostFormulaAstNode },
): CostFormulaDefinitionItem {
  const ast = overrides.ast_json ?? { type: 'literal', value: 1000 };
  return {
    id: overrides.id ?? 1,
    code: overrides.code ?? 'TEST_CODE',
    name: overrides.name ?? 'Công thức test',
    target_scope: overrides.target_scope ?? 'MATERIAL_PURCHASE',
    category_id: overrides.category_id ?? null,
    category: overrides.category ?? null,
    current_version_id: overrides.current_version_id ?? 10,
    is_active: overrides.is_active ?? true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    current_version:
      overrides.current_version === undefined
        ? {
            id: 10,
            formula_id: overrides.id ?? 1,
            version_no: 1,
            ast_json: ast,
            expression_text: '...',
            rounding_mode: 'ROUND_VND',
            zero_div_policy: 'FALLBACK_CURRENT',
            effective_from: '2026-12-01T00:00:00.000Z',
            status: 'ACTIVE',
            created_by: 'admin',
            created_at: '2026-12-01T00:00:00.000Z',
          }
        : overrides.current_version,
  };
}

test('getPresetsForScope returns only backend-compatible templates for each scope', () => {
  assert.deepEqual(
    getPresetsForScope('MATERIAL_PURCHASE').map((p) => p.code),
    ['WAC_EXCL_VAT', 'LAST_PURCHASE_PRICE'],
  );
  assert.deepEqual(
    getPresetsForScope('PRODUCT_OUTSOURCING').map((p) => p.code),
    ['WAC_EXCL_VAT', 'LAST_PURCHASE_PRICE', 'STANDARD_BOM_COST'],
  );
  assert.deepEqual(
    getPresetsForScope('PRODUCT_PRODUCTION').map((p) => p.code),
    ['STANDARD_BOM_COST'],
  );
});

test('detectCostMethod matches preset ASTs, reports KEEP_CURRENT when missing, and treats vat_rate or custom formulas as CUSTOM', async () => {
  const { COST_FORMULA_TEMPLATES } = await loadBackendModule<{
    COST_FORMULA_TEMPLATES: typeof BACKEND_TEMPLATES_TYPE;
  }>('cost-formula.catalog.ts');
  const templates = COST_FORMULA_TEMPLATES as unknown as CostFormulaTemplate[];

  const wacTpl = templates.find((t) => t.code === 'WAC_EXCL_VAT')!;
  const wacVatTpl = templates.find((t) => t.code === 'WAC_INCL_VAT')!;
  const lastTpl = templates.find((t) => t.code === 'LAST_PURCHASE_PRICE')!;
  const stdTpl = templates.find((t) => t.code === 'STANDARD_BOM_COST')!;

  // No formula -> KEEP_CURRENT
  const missing = detectCostMethod(null, templates, 'PRODUCT_PRODUCTION');
  assert.equal(missing.choice, 'KEEP_CURRENT');
  assert.equal(missing.label, 'Giữ nguyên giá vốn hiện có');

  // Matching WAC_EXCL_VAT (even with reordered object keys)
  const reorderedAst = JSON.parse(
    JSON.stringify(wacTpl.ast, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).reverse())
        : v,
    ),
  ) as CostFormulaAstNode;
  assert.equal(areAstNodesEqual(wacTpl.ast, reorderedAst), true);
  const wacDetected = detectCostMethod(
    makeDefinition({ target_scope: 'PRODUCT_OUTSOURCING', ast_json: reorderedAst }),
    templates,
    'PRODUCT_OUTSOURCING',
  );
  assert.equal(wacDetected.choice, 'WAC_EXCL_VAT');
  assert.equal(wacDetected.label, 'Bình quân tồn kho');

  // LAST_PURCHASE_PRICE
  const lastDetected = detectCostMethod(
    makeDefinition({ target_scope: 'MATERIAL_PURCHASE', ast_json: lastTpl.ast }),
    templates,
    'MATERIAL_PURCHASE',
  );
  assert.equal(lastDetected.choice, 'LAST_PURCHASE_PRICE');

  // STANDARD_BOM_COST
  const stdDetected = detectCostMethod(
    makeDefinition({ target_scope: 'PRODUCT_PRODUCTION', ast_json: stdTpl.ast }),
    templates,
    'PRODUCT_PRODUCTION',
  );
  assert.equal(stdDetected.choice, 'STANDARD_BOM_COST');

  // Formula containing vat_rate (like WAC_INCL_VAT) must be detected as CUSTOM, never overwritten
  const vatCustomDetected = detectCostMethod(
    makeDefinition({
      name: 'Bình quân gồm VAT riêng',
      target_scope: 'MATERIAL_PURCHASE',
      ast_json: wacVatTpl.ast,
    }),
    templates,
    'MATERIAL_PURCHASE',
  );
  assert.equal(vatCustomDetected.choice, 'CUSTOM');
  assert.equal(vatCustomDetected.label, 'Công thức riêng: Bình quân gồm VAT riêng');
});

test('evaluateCostAstForExample matches backend evaluator for all presets and VAT modes', async () => {
  const { COST_FORMULA_TEMPLATES } = await loadBackendModule<{
    COST_FORMULA_TEMPLATES: typeof BACKEND_TEMPLATES_TYPE;
  }>('cost-formula.catalog.ts');
  const { evaluateFormulaDetailed } = await loadBackendModule<{
    evaluateFormulaDetailed: typeof BACKEND_EVALUATOR;
  }>('cost-formula.evaluator.ts');
  const { getCostFormulaUnitPrice } = await loadBackendModule<{
    getCostFormulaUnitPrice: (
      ast: unknown,
      unitPrice: number,
      vatRate: number,
      mode: 'EXCLUDE' | 'INCLUDE',
    ) => number;
  }>('cost-formula-apply.helper.ts');

  for (const presetCode of ['WAC_EXCL_VAT', 'LAST_PURCHASE_PRICE', 'STANDARD_BOM_COST'] as const) {
    const preset = getPresetMeta(presetCode)!;
    const tpl = COST_FORMULA_TEMPLATES.find((t) => t.code === presetCode)!;
    const scope = preset.scopes[0];

    for (const vatMode of ['EXCLUDE', 'INCLUDE'] as const) {
      const feVal = evaluateCostAstForExample(
        tpl.ast as CostFormulaAstNode,
        preset.sampleVars,
        scope,
        vatMode,
      );
      const beVars = { ...preset.sampleVars };
      if (scope !== 'PRODUCT_PRODUCTION' && Number.isFinite(beVars.unit_price)) {
        beVars.unit_price = getCostFormulaUnitPrice(
          tpl.ast,
          beVars.unit_price,
          beVars.vat_rate ?? 0,
          vatMode,
        );
      }
      const beVal = evaluateFormulaDetailed(tpl.ast, beVars, {
        context: scope,
        rounding_mode: 'ROUND_VND',
        zero_div_policy: 'FALLBACK_CURRENT',
      }).value;

      assert.equal(feVal, beVal, `Mismatch for ${presetCode} (${vatMode})`);
      const text = buildCostExampleText(presetCode, feVal, preset.sampleVars, vatMode);
      assert.ok(text.includes(Math.round(beVal).toLocaleString('vi-VN')));
    }
  }
});

test('pickEffectiveFormula and listActiveCategoryOverrides respect active status, effective_from, and sorting', async () => {
  const { COST_FORMULA_TEMPLATES } = await loadBackendModule<{
    COST_FORMULA_TEMPLATES: typeof BACKEND_TEMPLATES_TYPE;
  }>('cost-formula.catalog.ts');
  const templates = COST_FORMULA_TEMPLATES as unknown as CostFormulaTemplate[];
  const wacAst = templates.find((t) => t.code === 'WAC_EXCL_VAT')!.ast;
  const lastAst = templates.find((t) => t.code === 'LAST_PURCHASE_PRICE')!.ast;

  const now = new Date('2026-12-30T10:00:00.000Z').getTime();
  const formulas: CostFormulaDefinitionItem[] = [
    makeDefinition({
      id: 1,
      is_active: false,
      target_scope: 'MATERIAL_PURCHASE',
      category_id: null,
      ast_json: lastAst,
    }),
    makeDefinition({
      id: 2,
      is_active: true,
      target_scope: 'MATERIAL_PURCHASE',
      category_id: null,
      ast_json: wacAst,
    }),
    makeDefinition({
      id: 3,
      is_active: true,
      target_scope: 'MATERIAL_PURCHASE',
      category_id: 7,
      category: { id: 7, name: 'Vải dệt' },
      ast_json: lastAst,
    }),
    makeDefinition({
      id: 4,
      is_active: true,
      target_scope: 'PRODUCT_OUTSOURCING',
      category_id: 8,
      category: { id: 8, name: 'Áo sơ mi' },
      current_version: {
        id: 40,
        formula_id: 4,
        version_no: 1,
        ast_json: lastAst,
        expression_text: '...',
        rounding_mode: 'ROUND_VND',
        zero_div_policy: 'FALLBACK_CURRENT',
        effective_from: '2027-01-01T00:00:00.000Z', // future effective_from -> not active yet
        status: 'ACTIVE',
        created_by: 'admin',
        created_at: '2026-12-01T00:00:00.000Z',
      },
    }),
  ];

  const general = pickEffectiveFormula(formulas, 'MATERIAL_PURCHASE', null, now);
  assert.equal(general?.id, 2);

  const overrides = listActiveCategoryOverrides(formulas, templates, now);
  assert.equal(overrides.length, 1);
  assert.equal(overrides[0].categoryId, 7);
  assert.equal(overrides[0].detected.choice, 'LAST_PURCHASE_PRICE');
});

test('computeCostMethodChanges includes only genuinely modified scopes and VAT mode', () => {
  const detectedByScope = {
    MATERIAL_PURCHASE: {
      scope: 'MATERIAL_PURCHASE' as const,
      choice: 'WAC_EXCL_VAT' as const,
      label: 'Bình quân tồn kho',
      formula: null,
    },
    PRODUCT_OUTSOURCING: {
      scope: 'PRODUCT_OUTSOURCING' as const,
      choice: 'CUSTOM' as const,
      label: 'Công thức riêng: Gia công đặc biệt',
      formula: null,
    },
    PRODUCT_PRODUCTION: {
      scope: 'PRODUCT_PRODUCTION' as const,
      choice: 'KEEP_CURRENT' as const,
      label: 'Giữ nguyên giá vốn hiện có',
      formula: null,
    },
  };

  // No changes
  assert.deepEqual(
    computeCostMethodChanges({
      detectedByScope,
      draftChoices: {
        MATERIAL_PURCHASE: 'WAC_EXCL_VAT',
        PRODUCT_OUTSOURCING: 'CUSTOM',
        PRODUCT_PRODUCTION: 'KEEP_CURRENT',
      },
      savedVatMode: 'EXCLUDE',
      draftVatMode: 'EXCLUDE',
    }),
    [],
  );

  // Changed MATERIAL_PURCHASE + VAT; PRODUCT_OUTSOURCING stays CUSTOM untouched
  const changes = computeCostMethodChanges({
    detectedByScope,
    draftChoices: {
      MATERIAL_PURCHASE: 'LAST_PURCHASE_PRICE',
      PRODUCT_OUTSOURCING: 'CUSTOM',
      PRODUCT_PRODUCTION: 'KEEP_CURRENT',
    },
    savedVatMode: 'EXCLUDE',
    draftVatMode: 'INCLUDE',
  });
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[0], {
    key: 'scope:MATERIAL_PURCHASE',
    kind: 'SCOPE',
    scope: 'MATERIAL_PURCHASE',
    label: 'Nguyên vật liệu mua vào',
    fromLabel: 'Bình quân tồn kho',
    toLabel: 'Theo giá nhập gần nhất',
    targetChoice: 'LAST_PURCHASE_PRICE',
  });
  assert.deepEqual(changes[1], {
    key: 'vat',
    kind: 'VAT',
    label: 'Giá vốn có gồm VAT?',
    fromLabel: 'Không (chưa VAT)',
    toLabel: 'Có (gồm VAT)',
    targetVatMode: 'INCLUDE',
  });
});

test('generateCostFormulaCode builds valid unique backend-compatible codes', () => {
  const existing = new Set<string>(['NVL_CHUNG_BINH_QUAN_123']);
  const code1 = generateCostFormulaCode(
    'MATERIAL_PURCHASE',
    'WAC_EXCL_VAT',
    null,
    existing,
    1700000000000,
  );
  assert.match(code1, /^[A-Za-z0-9][A-Za-z0-9_-]*$/);
  assert.ok(code1.length <= 80);

  existing.add(code1);
  const code2 = generateCostFormulaCode(
    'MATERIAL_PURCHASE',
    'WAC_EXCL_VAT',
    null,
    existing,
    1700000000000,
  );
  assert.notEqual(code1, code2);
  assert.match(code2, /^[A-Za-z0-9][A-Za-z0-9_-]*$/);
  assert.ok(code2.length <= 80);
});
