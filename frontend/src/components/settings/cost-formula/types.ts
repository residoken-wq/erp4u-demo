export type CostFormulaScope =
  | 'MATERIAL_PURCHASE'
  | 'PRODUCT_OUTSOURCING'
  | 'PRODUCT_PRODUCTION';

export type CostFormulaBinaryOp = '+' | '-' | '*' | '/';

export type CostFormulaUnaryOp = '-';

export type CostFormulaFunctionName = 'min' | 'max' | 'round' | 'abs';

export type CostFormulaAstNode =
  | { type: 'literal'; value: number }
  | { type: 'var'; code: string }
  | { type: 'unary'; op: CostFormulaUnaryOp; arg: CostFormulaAstNode }
  | {
      type: 'binary';
      op: CostFormulaBinaryOp;
      left: CostFormulaAstNode;
      right: CostFormulaAstNode;
    }
  | { type: 'call'; fn: CostFormulaFunctionName; args: CostFormulaAstNode[] };

export type RoundingMode = 'ROUND_VND' | 'NONE';

export type ZeroDivisionPolicy = 'FALLBACK_CURRENT' | 'ERROR';

export type CostFormulaVersionStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

export interface CostFormulaVariableDefinition {
  code: string;
  label: string;
  source: string;
  unit: string;
  scopes: readonly CostFormulaScope[];
  availability: 'DIRECT' | 'ALLOCATED';
}

export interface CostFormulaTemplate {
  code: string;
  name: string;
  description: string;
  scope: CostFormulaScope;
  ast: CostFormulaAstNode;
  expression_text?: string;
}

export interface CostFormulaTemplatesResponse {
  scopes: CostFormulaScope[];
  variables: CostFormulaVariableDefinition[];
  templates: CostFormulaTemplate[];
}

export interface CostFormulaVersionItem {
  id: number;
  formula_id: number;
  version_no: number;
  ast_json: CostFormulaAstNode;
  expression_text: string;
  rounding_mode: RoundingMode;
  zero_div_policy: ZeroDivisionPolicy;
  effective_from: string | null;
  status: CostFormulaVersionStatus;
  created_by: string | null;
  created_at: string;
}

export interface CategoryOption {
  id: number;
  code?: string;
  name: string;
}

export interface CostFormulaDefinitionItem {
  id: number;
  code: string;
  name: string;
  target_scope: CostFormulaScope;
  category_id: number | null;
  category?: CategoryOption | null;
  current_version_id: number | null;
  current_version?: CostFormulaVersionItem | null;
  is_active: boolean;
  versions?: CostFormulaVersionItem[];
  created_at: string;
  updated_at: string;
}

export interface CostFormulaValidationError {
  path: string;
  code: string;
  message: string;
}

export interface CostFormulaPreviewStep {
  step: number;
  node_type: 'unary' | 'binary' | 'call';
  expression: string;
  value: number;
}

export interface CostFormulaDryRunCaseResult {
  caseName: string;
  vars: Record<string, number>;
  ok: boolean;
  result?: number;
  warning?: string;
}

export interface CostFormulaPreviewResult {
  valid: boolean;
  expression_text: string;
  result: number;
  fallback_used: boolean;
  warnings: string[];
  referenced_variables: string[];
  steps: CostFormulaPreviewStep[];
  dry_run_results: CostFormulaDryRunCaseResult[];
}

export interface CostFormulaHistoryResponse {
  formula: CostFormulaDefinitionItem;
  versions: CostFormulaVersionItem[];
}

export const SCOPE_LABELS: Record<CostFormulaScope, string> = {
  MATERIAL_PURCHASE: 'Nhập kho NPL / Hàng hóa',
  PRODUCT_OUTSOURCING: 'Nhập kho gia công',
  PRODUCT_PRODUCTION: 'Nhập thành phẩm SX',
};

export const SCOPE_OPTIONS: { value: CostFormulaScope; label: string }[] = [
  { value: 'MATERIAL_PURCHASE', label: SCOPE_LABELS.MATERIAL_PURCHASE },
  { value: 'PRODUCT_OUTSOURCING', label: SCOPE_LABELS.PRODUCT_OUTSOURCING },
  { value: 'PRODUCT_PRODUCTION', label: SCOPE_LABELS.PRODUCT_PRODUCTION },
];

export const DEFAULT_PREVIEW_SAMPLE_VALUES: Record<string, number> = {
  unit_price: 50000,
  receipt_qty: 100,
  stock_before: 50,
  current_cost: 45000,
  shipping_fee_total: 200000,
  shipping_fee_allocated: 200000,
  vat_rate: 10,
  conversion_factor: 1,
  preferred_supplier_price: 48000,
  bom_cost: 30000,
  routing_cost: 10000,
  logistics_cost: 5000,
  btp_cost: 15000,
};
