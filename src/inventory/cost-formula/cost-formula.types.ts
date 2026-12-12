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
}

export interface CostFormulaValidationError {
  path: string;
  code: string;
  message: string;
}

export interface CostFormulaDryRunCaseResult {
  caseName: string;
  vars: Record<string, number>;
  ok: boolean;
  result?: number;
  warning?: string;
}

export interface CostFormulaValidationResult {
  valid: boolean;
  errors: CostFormulaValidationError[];
  warnings: string[];
  nodeCount: number;
  maxDepth: number;
  referencedVariables: string[];
  dryRunResults: CostFormulaDryRunCaseResult[];
}

export type ZeroDivisionPolicy = 'FALLBACK_CURRENT' | 'ERROR';

export type RoundingMode = 'ROUND_VND' | 'NONE';

export interface EvaluateFormulaOptions {
  zero_div_policy?: ZeroDivisionPolicy;
  rounding_mode?: RoundingMode;
  context?: CostFormulaScope;
  maxDepth?: number;
  maxNodes?: number;
  onWarning?: (message: string) => void;
}

export interface EvaluateFormulaDetailedResult {
  value: number;
  fallbackUsed: boolean;
  warnings: string[];
}

export type CostFormulaErrorCode =
  | 'INVALID_AST'
  | 'MISSING_VARIABLE'
  | 'INVALID_VARIABLE_VALUE'
  | 'ZERO_DIVISION'
  | 'NEGATIVE_RESULT'
  | 'NON_FINITE_RESULT';

export class CostFormulaEvaluationError extends Error {
  readonly code: CostFormulaErrorCode;

  constructor(code: CostFormulaErrorCode, message: string) {
    super(message);
    this.name = 'CostFormulaEvaluationError';
    this.code = code;
  }
}
