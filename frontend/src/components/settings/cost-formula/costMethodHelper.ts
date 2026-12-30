import type {
  CategoryOption,
  CostFormulaAstNode,
  CostFormulaDefinitionItem,
  CostFormulaScope,
  CostFormulaTemplate,
} from './types';
import type { CostFormulaVatMode } from './api';

export type CostMethodPresetCode =
  | 'WAC_EXCL_VAT'
  | 'LAST_PURCHASE_PRICE'
  | 'STANDARD_BOM_COST';

export type CostMethodChoice = CostMethodPresetCode | 'KEEP_CURRENT' | 'CUSTOM';

export interface CostScopeMeta {
  scope: CostFormulaScope;
  label: string;
  description: string;
  noFormulaLabel: string;
  noFormulaDescription: string;
}

export interface CostMethodPresetMeta {
  code: CostMethodPresetCode;
  label: string;
  description: string;
  scopes: readonly CostFormulaScope[];
  sampleVars: Record<string, number>;
}

export interface DetectedScopeMethod {
  scope: CostFormulaScope;
  choice: CostMethodChoice;
  label: string;
  formula: CostFormulaDefinitionItem | null;
}

export interface CostMethodChangeItem {
  key: string;
  kind: 'SCOPE' | 'VAT';
  scope?: CostFormulaScope;
  label: string;
  fromLabel: string;
  toLabel: string;
  targetChoice?: CostMethodPresetCode | 'KEEP_CURRENT';
  targetVatMode?: CostFormulaVatMode;
}

export const COST_SCOPE_ORDER: readonly CostFormulaScope[] = [
  'MATERIAL_PURCHASE',
  'PRODUCT_OUTSOURCING',
  'PRODUCT_PRODUCTION',
] as const;

export const COST_SCOPE_META: Record<CostFormulaScope, CostScopeMeta> = {
  MATERIAL_PURCHASE: {
    scope: 'MATERIAL_PURCHASE',
    label: 'Nguyên vật liệu mua vào',
    description: 'Áp dụng khi nhập kho nguyên vật liệu hoặc hàng hoá từ nhà cung cấp.',
    noFormulaLabel: 'Giữ nguyên giá vốn hiện có',
    noFormulaDescription:
      'Chưa bật cách tính tự động — khi nhập kho hệ thống giữ nguyên giá vốn hiện tại.',
  },
  PRODUCT_OUTSOURCING: {
    scope: 'PRODUCT_OUTSOURCING',
    label: 'Hàng gia công ngoài',
    description: 'Áp dụng khi nhập kho thành phẩm hoặc bán thành phẩm từ đơn gia công ngoài.',
    noFormulaLabel: 'Giữ nguyên giá vốn hiện có',
    noFormulaDescription:
      'Chưa bật cách tính tự động — khi nhập kho hệ thống giữ nguyên giá vốn hiện tại.',
  },
  PRODUCT_PRODUCTION: {
    scope: 'PRODUCT_PRODUCTION',
    label: 'Hàng tự sản xuất',
    description: 'Áp dụng khi hoàn tất lệnh và nhập thành phẩm tự sản xuất vào kho.',
    noFormulaLabel: 'Giữ nguyên giá vốn hiện có',
    noFormulaDescription:
      'Chưa bật cách tính tự động — khi nhập thành phẩm hệ thống giữ nguyên giá vốn hiện tại.',
  },
};

export const COST_METHOD_PRESETS: readonly CostMethodPresetMeta[] = [
  {
    code: 'WAC_EXCL_VAT',
    label: 'Bình quân tồn kho',
    description:
      'Chia đều tổng giá trị tồn cũ và lô hàng mới nhập (cộng phí vận chuyển phân bổ nếu có).',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    sampleVars: {
      stock_before: 100,
      current_cost: 10000,
      receipt_qty: 50,
      unit_price: 13000,
      conversion_factor: 1,
      shipping_fee_allocated: 0,
      vat_rate: 10,
    },
  },
  {
    code: 'LAST_PURCHASE_PRICE',
    label: 'Theo giá nhập gần nhất',
    description:
      'Cập nhật giá vốn bằng đơn giá lần nhập kho gần nhất (cộng phí vận chuyển phân bổ nếu có).',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    sampleVars: {
      stock_before: 100,
      current_cost: 10000,
      receipt_qty: 50,
      unit_price: 13000,
      conversion_factor: 1,
      shipping_fee_allocated: 0,
      vat_rate: 10,
    },
  },
  {
    code: 'STANDARD_BOM_COST',
    label: 'Theo giá thành định mức',
    description:
      'Cộng chi phí nguyên vật liệu theo định mức, công đoạn gia công, vận chuyển và bán thành phẩm.',
    scopes: ['PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    sampleVars: {
      bom_cost: 50000,
      routing_cost: 20000,
      logistics_cost: 5000,
      btp_cost: 0,
      receipt_qty: 10,
      stock_before: 20,
      current_cost: 70000,
    },
  },
] as const;

export function getPresetsForScope(scope: CostFormulaScope): CostMethodPresetMeta[] {
  return COST_METHOD_PRESETS.filter((preset) => preset.scopes.includes(scope));
}

export function getPresetMeta(code: CostMethodPresetCode): CostMethodPresetMeta | undefined {
  return COST_METHOD_PRESETS.find((preset) => preset.code === code);
}

export function areAstNodesEqual(
  a: CostFormulaAstNode | null | undefined,
  b: CostFormulaAstNode | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  switch (a.type) {
    case 'literal':
      return b.type === 'literal' && Object.is(a.value, b.value);
    case 'var':
      return b.type === 'var' && a.code === b.code;
    case 'unary':
      return b.type === 'unary' && a.op === b.op && areAstNodesEqual(a.arg, b.arg);
    case 'binary':
      return (
        b.type === 'binary' &&
        a.op === b.op &&
        areAstNodesEqual(a.left, b.left) &&
        areAstNodesEqual(a.right, b.right)
      );
    case 'call':
      return (
        b.type === 'call' &&
        a.fn === b.fn &&
        a.args.length === b.args.length &&
        a.args.every((arg, index) => areAstNodesEqual(arg, b.args[index]))
      );
  }
}

export function astReferencesVariable(
  node: CostFormulaAstNode | null | undefined,
  variableCode: string,
): boolean {
  if (!node) return false;
  switch (node.type) {
    case 'literal':
      return false;
    case 'var':
      return node.code === variableCode;
    case 'unary':
      return astReferencesVariable(node.arg, variableCode);
    case 'binary':
      return (
        astReferencesVariable(node.left, variableCode) ||
        astReferencesVariable(node.right, variableCode)
      );
    case 'call':
      return node.args.some((arg) => astReferencesVariable(arg, variableCode));
  }
}

export function pickEffectiveFormula(
  formulas: readonly CostFormulaDefinitionItem[],
  scope: CostFormulaScope,
  categoryId: number | null,
  nowMs: number = Date.now(),
): CostFormulaDefinitionItem | null {
  const candidates = formulas.filter((formula) => {
    if (formula.target_scope !== scope) return false;
    if ((formula.category_id ?? null) !== (categoryId ?? null)) return false;
    if (!formula.is_active) return false;
    const version = formula.current_version;
    if (!version || version.status !== 'ACTIVE' || !version.effective_from) return false;
    const effectiveMs = new Date(version.effective_from).getTime();
    return Number.isFinite(effectiveMs) && effectiveMs <= nowMs;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const effA = new Date(a.current_version!.effective_from!).getTime();
    const effB = new Date(b.current_version!.effective_from!).getTime();
    if (effB !== effA) return effB - effA;
    const verA = a.current_version!.version_no;
    const verB = b.current_version!.version_no;
    if (verB !== verA) return verB - verA;
    return b.current_version!.id - a.current_version!.id;
  });

  return candidates[0];
}

export function detectCostMethod(
  formula: CostFormulaDefinitionItem | null,
  templates: readonly CostFormulaTemplate[],
  scope: CostFormulaScope,
): DetectedScopeMethod {
  const scopeMeta = COST_SCOPE_META[scope];
  const version = formula?.current_version;
  if (!formula || !version) {
    return {
      scope,
      choice: 'KEEP_CURRENT',
      label: scopeMeta.noFormulaLabel,
      formula: null,
    };
  }

  const ast = version.ast_json;
  if (!astReferencesVariable(ast, 'vat_rate')) {
    const allowedPresets = getPresetsForScope(scope);
    for (const preset of allowedPresets) {
      const tpl = templates.find((item) => item.code === preset.code);
      if (tpl && areAstNodesEqual(ast, tpl.ast)) {
        return {
          scope,
          choice: preset.code,
          label: preset.label,
          formula,
        };
      }
    }
  }

  return {
    scope,
    choice: 'CUSTOM',
    label: `Công thức riêng: ${formula.name}`,
    formula,
  };
}

export function listActiveCategoryOverrides(
  formulas: readonly CostFormulaDefinitionItem[],
  templates: readonly CostFormulaTemplate[],
  nowMs: number = Date.now(),
): Array<{
  scope: CostFormulaScope;
  categoryId: number;
  categoryName: string;
  detected: DetectedScopeMethod;
  formula: CostFormulaDefinitionItem;
}> {
  const seenSlots = new Set<string>();
  const rows: Array<{
    scope: CostFormulaScope;
    categoryId: number;
    categoryName: string;
    detected: DetectedScopeMethod;
    formula: CostFormulaDefinitionItem;
  }> = [];

  for (const formula of formulas) {
    if (formula.category_id == null) continue;
    const slotKey = `${formula.target_scope}:${formula.category_id}`;
    if (seenSlots.has(slotKey)) continue;
    seenSlots.add(slotKey);

    const active = pickEffectiveFormula(
      formulas,
      formula.target_scope,
      formula.category_id,
      nowMs,
    );
    if (!active) continue;

    rows.push({
      scope: active.target_scope,
      categoryId: formula.category_id,
      categoryName: active.category?.name || `Nhóm hàng #${formula.category_id}`,
      detected: detectCostMethod(active, templates, active.target_scope),
      formula: active,
    });
  }

  rows.sort((a, b) => {
    const scopeDiff =
      COST_SCOPE_ORDER.indexOf(a.scope) - COST_SCOPE_ORDER.indexOf(b.scope);
    if (scopeDiff !== 0) return scopeDiff;
    return a.categoryName.localeCompare(b.categoryName, 'vi');
  });

  return rows;
}

const ZERO_DIV_EPSILON = 1e-9;

function evaluateAstNode(
  node: CostFormulaAstNode,
  vars: Record<string, number>,
): number {
  switch (node.type) {
    case 'literal':
      return node.value;
    case 'var': {
      const value = vars[node.code];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`Thiếu giá trị biến ${node.code}`);
      }
      return value;
    }
    case 'unary':
      return -evaluateAstNode(node.arg, vars);
    case 'binary': {
      const left = evaluateAstNode(node.left, vars);
      const right = evaluateAstNode(node.right, vars);
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          if (Math.abs(right) < ZERO_DIV_EPSILON) {
            throw new Error('DIV_ZERO');
          }
          return left / right;
      }
    }
    case 'call': {
      const args = node.args.map((arg) => evaluateAstNode(arg, vars));
      switch (node.fn) {
        case 'min':
          return Math.min(...args);
        case 'max':
          return Math.max(...args);
        case 'abs':
          return Math.abs(args[0]);
        case 'round': {
          if (args.length === 1) return Math.round(args[0]);
          const factor = Math.pow(10, args[1]);
          return Math.round(args[0] * factor) / factor;
        }
      }
    }
  }
}

export function evaluateCostAstForExample(
  ast: CostFormulaAstNode,
  baseVars: Record<string, number>,
  scope: CostFormulaScope,
  vatMode: CostFormulaVatMode,
): number | null {
  try {
    const vars = { ...baseVars };
    if (
      scope !== 'PRODUCT_PRODUCTION' &&
      !astReferencesVariable(ast, 'vat_rate') &&
      Number.isFinite(vars.unit_price)
    ) {
      const vatRate = Number.isFinite(vars.vat_rate) ? vars.vat_rate : 0;
      vars.unit_price =
        vatMode === 'INCLUDE'
          ? vars.unit_price + (vars.unit_price * vatRate) / 100
          : vars.unit_price;
    }
    const raw = evaluateAstNode(ast, vars);
    if (!Number.isFinite(raw) || raw < 0) {
      return null;
    }
    const rounded = Math.round(raw);
    return rounded === 0 ? 0 : rounded;
  } catch (err) {
    if (err instanceof Error && err.message === 'DIV_ZERO') {
      const fallback = baseVars.current_cost;
      return Number.isFinite(fallback) ? Math.round(fallback) : null;
    }
    return null;
  }
}

export function formatMoneyVndPlain(value: number): string {
  return `${Math.round(value).toLocaleString('vi-VN')}đ`;
}

export function buildCostExampleText(
  presetCode: CostMethodPresetCode,
  computedValue: number | null,
  vars: Record<string, number>,
  vatMode: CostFormulaVatMode,
): string {
  if (computedValue == null) {
    return 'Chưa tính được ví dụ minh hoạ.';
  }
  const resultText = formatMoneyVndPlain(computedValue);
  if (presetCode === 'WAC_EXCL_VAT') {
    const vatNote = vatMode === 'INCLUDE' ? ` (chưa VAT, cộng ${vars.vat_rate ?? 0}% VAT)` : '';
    return `Tồn ${vars.stock_before} giá ${formatMoneyVndPlain(vars.current_cost)}, nhập ${vars.receipt_qty} giá ${formatMoneyVndPlain(vars.unit_price)}${vatNote}, giá vốn thành ${resultText}`;
  }
  if (presetCode === 'LAST_PURCHASE_PRICE') {
    const vatNote = vatMode === 'INCLUDE' ? ` (giá ${formatMoneyVndPlain(vars.unit_price)} + ${vars.vat_rate ?? 0}% VAT)` : '';
    return `Nhập giá ${formatMoneyVndPlain(vars.unit_price)}${vatNote}, giá vốn thành ${resultText}`;
  }
  return `NVL định mức ${formatMoneyVndPlain(vars.bom_cost)}, gia công ${formatMoneyVndPlain(vars.routing_cost)}, vận chuyển ${formatMoneyVndPlain(vars.logistics_cost)}, giá vốn thành ${resultText}`;
}

export function formatChoiceLabel(
  choice: CostMethodChoice,
  scope: CostFormulaScope,
  customName?: string,
): string {
  if (choice === 'KEEP_CURRENT') {
    return COST_SCOPE_META[scope].noFormulaLabel;
  }
  if (choice === 'CUSTOM') {
    return customName ? `Công thức riêng: ${customName}` : 'Công thức riêng';
  }
  return getPresetMeta(choice)?.label ?? choice;
}

export function formatVatModeLabel(mode: CostFormulaVatMode): string {
  return mode === 'INCLUDE' ? 'Có (gồm VAT)' : 'Không (chưa VAT)';
}

export function computeCostMethodChanges(params: {
  detectedByScope: Record<CostFormulaScope, DetectedScopeMethod>;
  draftChoices: Record<CostFormulaScope, CostMethodChoice>;
  savedVatMode: CostFormulaVatMode | null;
  draftVatMode: CostFormulaVatMode | null;
}): CostMethodChangeItem[] {
  const changes: CostMethodChangeItem[] = [];

  for (const scope of COST_SCOPE_ORDER) {
    const current = params.detectedByScope[scope];
    const nextChoice = params.draftChoices[scope];
    if (!current || nextChoice === current.choice) continue;
    if (nextChoice === 'CUSTOM') continue;

    changes.push({
      key: `scope:${scope}`,
      kind: 'SCOPE',
      scope,
      label: COST_SCOPE_META[scope].label,
      fromLabel: current.label,
      toLabel: formatChoiceLabel(nextChoice, scope),
      targetChoice: nextChoice,
    });
  }

  if (
    params.savedVatMode !== null &&
    params.draftVatMode !== null &&
    params.savedVatMode !== params.draftVatMode
  ) {
    changes.push({
      key: 'vat',
      kind: 'VAT',
      label: 'Giá vốn có gồm VAT?',
      fromLabel: formatVatModeLabel(params.savedVatMode),
      toLabel: formatVatModeLabel(params.draftVatMode),
      targetVatMode: params.draftVatMode,
    });
  }

  return changes;
}

const SCOPE_CODE_PREFIX: Record<CostFormulaScope, string> = {
  MATERIAL_PURCHASE: 'NVL',
  PRODUCT_OUTSOURCING: 'GC',
  PRODUCT_PRODUCTION: 'SX',
};

const PRESET_SHORT_CODE: Record<CostMethodPresetCode, string> = {
  WAC_EXCL_VAT: 'BINH_QUAN',
  LAST_PURCHASE_PRICE: 'GIA_NHAP',
  STANDARD_BOM_COST: 'DINH_MUC',
};

export function generateCostFormulaCode(
  scope: CostFormulaScope,
  presetCode: CostMethodPresetCode,
  categoryId: number | null,
  existingCodes: ReadonlySet<string>,
  nowMs: number = Date.now(),
): string {
  const scopePart = SCOPE_CODE_PREFIX[scope];
  const catPart = categoryId != null ? `NH${categoryId}` : 'CHUNG';
  const presetPart = PRESET_SHORT_CODE[presetCode];
  const stamp = Math.max(0, Math.floor(nowMs)).toString(36).toUpperCase();
  const base = `${scopePart}_${catPart}_${presetPart}_${stamp}`
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 72);

  if (!existingCodes.has(base)) {
    return base;
  }
  let suffix = 1;
  while (existingCodes.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`.slice(0, 80);
}

export function findDefinitionsForSlot(
  formulas: readonly CostFormulaDefinitionItem[],
  scope: CostFormulaScope,
  categoryId: number | null,
): CostFormulaDefinitionItem[] {
  return formulas.filter(
    (formula) =>
      formula.target_scope === scope &&
      (formula.category_id ?? null) === (categoryId ?? null),
  );
}

export function formatCategoryOptionLabel(category: CategoryOption): string {
  return category.code ? `${category.code} - ${category.name}` : category.name;
}
