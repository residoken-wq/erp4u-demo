import {
  COST_FORMULA_SCOPES,
  getVariableDefinition,
  getVariablesForScope,
} from './cost-formula.catalog';
import {
  CostFormulaAstNode,
  CostFormulaBinaryOp,
  CostFormulaDryRunCaseResult,
  CostFormulaFunctionName,
  CostFormulaScope,
  CostFormulaValidationError,
  CostFormulaValidationResult,
} from './cost-formula.types';
import { evaluateFormula } from './cost-formula.evaluator';

export const COST_FORMULA_MAX_DEPTH = 12;
export const COST_FORMULA_MAX_NODES = 200;

export const FORBIDDEN_AST_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const ALLOWED_BINARY_OPS: ReadonlySet<CostFormulaBinaryOp> = new Set([
  '+',
  '-',
  '*',
  '/',
]);

export const ALLOWED_FUNCTIONS: ReadonlySet<CostFormulaFunctionName> = new Set([
  'min',
  'max',
  'round',
  'abs',
]);

export function isPlainAstObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function findForbiddenOwnKey(obj: object): string | undefined {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_AST_KEYS.has(key)) {
      return key;
    }
  }
  return undefined;
}

export interface ValidateFormulaOptions {
  maxDepth?: number;
  maxNodes?: number;
  dryRun?: boolean;
}

export function validateFormula(
  ast: unknown,
  context: CostFormulaScope,
  opts?: ValidateFormulaOptions,
): CostFormulaValidationResult {
  const maxDepthLimit = opts?.maxDepth ?? COST_FORMULA_MAX_DEPTH;
  const maxNodesLimit = opts?.maxNodes ?? COST_FORMULA_MAX_NODES;
  const runDryRun = opts?.dryRun ?? true;

  const errors: CostFormulaValidationError[] = [];
  const warnings: string[] = [];
  const referencedVars = new Set<string>();
  const ancestors = new WeakSet<object>();

  let nodeCount = 0;
  let observedMaxDepth = 0;

  const isValidContext = COST_FORMULA_SCOPES.includes(context);
  if (!isValidContext) {
    errors.push({
      path: 'root',
      code: 'INVALID_CONTEXT',
      message: `Ngữ cảnh áp dụng '${String(context)}' không hợp lệ.`,
    });
  }

  const visit = (node: unknown, path: string, depth: number): void => {
    nodeCount += 1;
    if (depth > observedMaxDepth) {
      observedMaxDepth = depth;
    }

    if (nodeCount > maxNodesLimit) {
      if (nodeCount === maxNodesLimit + 1) {
        errors.push({
          path,
          code: 'MAX_NODES_EXCEEDED',
          message: `Số lượng node vượt quá giới hạn tối đa (${maxNodesLimit}).`,
        });
      }
      return;
    }

    if (depth > maxDepthLimit) {
      errors.push({
        path,
        code: 'MAX_DEPTH_EXCEEDED',
        message: `Độ sâu công thức vượt quá giới hạn tối đa (${maxDepthLimit}).`,
      });
      return;
    }

    if (!isPlainAstObject(node)) {
      errors.push({
        path,
        code: 'INVALID_NODE_OBJECT',
        message: 'Node AST phải là đối tượng JSON hợp lệ.',
      });
      return;
    }

    const forbiddenKey = findForbiddenOwnKey(node);
    if (forbiddenKey) {
      errors.push({
        path: `${path}.${forbiddenKey}`,
        code: 'FORBIDDEN_KEY',
        message: `Phát hiện thuộc tính bị cấm '${forbiddenKey}' trong cây AST.`,
      });
      return;
    }

    if (ancestors.has(node)) {
      errors.push({
        path,
        code: 'CYCLIC_AST',
        message: 'Phát hiện tham chiếu vòng trong cây AST.',
      });
      return;
    }

    ancestors.add(node);
    try {
      const nodeType = node.type;
      if (nodeType === 'literal') {
        if (typeof node.value !== 'number' || !Number.isFinite(node.value)) {
          errors.push({
            path: `${path}.value`,
            code: 'INVALID_LITERAL',
            message: 'Giá trị hằng số phải là số hữu hạn.',
          });
        }
        return;
      }

      if (nodeType === 'var') {
        if (typeof node.code !== 'string' || node.code.trim().length === 0) {
          errors.push({
            path: `${path}.code`,
            code: 'INVALID_VAR_CODE',
            message: 'Mã biến phải là chuỗi không rỗng.',
          });
          return;
        }
        if (FORBIDDEN_AST_KEYS.has(node.code)) {
          errors.push({
            path: `${path}.code`,
            code: 'FORBIDDEN_VAR_CODE',
            message: `Tên biến '${node.code}' bị cấm sử dụng.`,
          });
          return;
        }
        const varDef = getVariableDefinition(node.code);
        if (!varDef) {
          errors.push({
            path: `${path}.code`,
            code: 'UNKNOWN_VARIABLE',
            message: `Biến '${node.code}' không nằm trong danh sách biến hệ thống cho phép.`,
          });
          return;
        }
        if (isValidContext && !varDef.scopes.includes(context)) {
          errors.push({
            path: `${path}.code`,
            code: 'VARIABLE_NOT_ALLOWED_IN_CONTEXT',
            message: `Biến '${node.code}' (${varDef.label}) không hợp lệ trong ngữ cảnh '${context}'.`,
          });
          return;
        }
        referencedVars.add(node.code);
        return;
      }

      if (nodeType === 'unary') {
        if (node.op !== '-') {
          errors.push({
            path: `${path}.op`,
            code: 'UNSUPPORTED_UNARY_OP',
            message: `Toán tử một ngôi '${String(node.op)}' không được hỗ trợ.`,
          });
        }
        visit(node.arg, `${path}.arg`, depth + 1);
        return;
      }

      if (nodeType === 'binary') {
        if (
          typeof node.op !== 'string' ||
          !ALLOWED_BINARY_OPS.has(node.op as CostFormulaBinaryOp)
        ) {
          errors.push({
            path: `${path}.op`,
            code: 'UNSUPPORTED_BINARY_OP',
            message: `Toán tử '${String(node.op)}' không được phép. Chỉ hỗ trợ +, -, *, /.`,
          });
        }
        visit(node.left, `${path}.left`, depth + 1);
        visit(node.right, `${path}.right`, depth + 1);
        return;
      }

      if (nodeType === 'call') {
        const fnName = node.fn;
        if (
          typeof fnName !== 'string' ||
          !ALLOWED_FUNCTIONS.has(fnName as CostFormulaFunctionName)
        ) {
          errors.push({
            path: `${path}.fn`,
            code: 'UNSUPPORTED_FUNCTION',
            message: `Hàm '${String(fnName)}' không nằm trong danh sách cho phép (min, max, round, abs).`,
          });
        }
        if (!Array.isArray(node.args)) {
          errors.push({
            path: `${path}.args`,
            code: 'INVALID_ARGS',
            message: 'Danh sách tham số hàm phải là một mảng.',
          });
          return;
        }
        const forbiddenArgKey = findForbiddenOwnKey(node.args);
        if (forbiddenArgKey) {
          errors.push({
            path: `${path}.args.${forbiddenArgKey}`,
            code: 'FORBIDDEN_KEY',
            message: `Phát hiện thuộc tính bị cấm '${forbiddenArgKey}' trong danh sách tham số.`,
          });
          return;
        }

        if (fnName === 'min' || fnName === 'max') {
          if (node.args.length < 2) {
            errors.push({
              path: `${path}.args`,
              code: 'INVALID_ARITY',
              message: `Hàm '${fnName}' cần ít nhất 2 tham số.`,
            });
          }
        } else if (fnName === 'abs') {
          if (node.args.length !== 1) {
            errors.push({
              path: `${path}.args`,
              code: 'INVALID_ARITY',
              message: `Hàm 'abs' cần đúng 1 tham số.`,
            });
          }
        } else if (fnName === 'round') {
          if (node.args.length !== 1 && node.args.length !== 2) {
            errors.push({
              path: `${path}.args`,
              code: 'INVALID_ARITY',
              message: `Hàm 'round' cần 1 hoặc 2 tham số.`,
            });
          } else if (node.args.length === 2 && isPlainAstObject(node.args[1])) {
            const precisionNode = node.args[1];
            if (
              precisionNode.type === 'literal' &&
              (typeof precisionNode.value !== 'number' ||
                !Number.isInteger(precisionNode.value) ||
                precisionNode.value < 0 ||
                precisionNode.value > 10)
            ) {
              errors.push({
                path: `${path}.args[1].value`,
                code: 'INVALID_ROUND_PRECISION',
                message: 'Số chữ số thập phân của hàm round phải là số nguyên từ 0 đến 10.',
              });
            }
          }
        }

        for (let i = 0; i < node.args.length; i += 1) {
          visit(node.args[i], `${path}.args[${i}]`, depth + 1);
        }
        return;
      }

      errors.push({
        path: `${path}.type`,
        code: 'UNKNOWN_NODE_TYPE',
        message: `Loại node '${String(nodeType)}' không được hỗ trợ.`,
      });
    } finally {
      ancestors.delete(node);
    }
  };

  visit(ast, 'root', 1);

  const dryRunResults: CostFormulaDryRunCaseResult[] = [];
  if (errors.length === 0 && runDryRun && isValidContext) {
    const dryCases = buildDryRunSampleCases(context);
    for (const sample of dryCases) {
      try {
        const result = evaluateFormula(ast as CostFormulaAstNode, sample.vars, {
          zero_div_policy: 'ERROR',
          rounding_mode: 'ROUND_VND',
          context,
          maxDepth: maxDepthLimit,
          maxNodes: maxNodesLimit,
        });
        dryRunResults.push({
          caseName: sample.caseName,
          vars: sample.vars,
          ok: true,
          result,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push(`Cảnh báo kiểm thử biên [${sample.caseName}]: ${reason}`);
        dryRunResults.push({
          caseName: sample.caseName,
          vars: sample.vars,
          ok: false,
          warning: reason,
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    nodeCount,
    maxDepth: observedMaxDepth,
    referencedVariables: Array.from(referencedVars),
    dryRunResults,
  };
}

function buildDryRunSampleCases(
  scope: CostFormulaScope,
): Array<{ caseName: string; vars: Record<string, number> }> {
  const baseValues: Record<string, number> = {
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

  const allowedCodes = new Set(getVariablesForScope(scope).map((v) => v.code));
  const pickScoped = (overrides: Record<string, number>): Record<string, number> => {
    const merged = { ...baseValues, ...overrides };
    const result: Record<string, number> = {};
    for (const code of allowedCodes) {
      result[code] = merged[code];
    }
    return result;
  };

  return [
    {
      caseName: 'Nhập bình thường',
      vars: pickScoped({}),
    },
    {
      caseName: 'Tồn trước nhập bằng 0',
      vars: pickScoped({ stock_before: 0 }),
    },
    {
      caseName: 'Số lượng nhập bằng 0',
      vars: pickScoped({
        stock_before: 0,
        receipt_qty: 0,
        shipping_fee_total: 0,
        shipping_fee_allocated: 0,
      }),
    },
    {
      caseName: 'Tồn trước nhập âm',
      vars: pickScoped({ stock_before: -20, receipt_qty: 10 }),
    },
  ];
}
