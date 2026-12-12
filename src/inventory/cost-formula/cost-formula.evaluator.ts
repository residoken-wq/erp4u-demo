import { isDeepStrictEqual } from 'node:util';
import { getVariableDefinition, LEGACY_WAC_TEMPLATES, WAC_DENOMINATOR } from './cost-formula.catalog';
import {
  CostFormulaAstNode,
  CostFormulaBinaryOp,
  CostFormulaEvaluationError,
  EvaluateFormulaDetailedResult,
  EvaluateFormulaOptions,
} from './cost-formula.types';
import {
  ALLOWED_BINARY_OPS,
  ALLOWED_FUNCTIONS,
  COST_FORMULA_MAX_DEPTH,
  COST_FORMULA_MAX_NODES,
  FORBIDDEN_AST_KEYS,
  findForbiddenOwnKey,
  isPlainAstObject,
} from './cost-formula.validator';

const ZERO_DIV_EPSILON = 1e-9;

class CostFallbackSignal {
  constructor(readonly message: string, readonly preserveCurrentCost = false) {}
}

const reversedWacDenominator = {
  type: 'binary',
  op: '+',
  left: { type: 'var', code: 'receipt_qty' },
  right: { type: 'var', code: 'stock_before' },
};

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function ensureFiniteNumber(value: number, contextLabel: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CostFormulaEvaluationError(
      'NON_FINITE_RESULT',
      `Kết quả ${contextLabel} không phải số hữu hạn (NaN/Infinity).`,
    );
  }
  return value;
}

function readVarValue(
  vars: Record<string, number>,
  code: string,
  missingErrorCode: 'MISSING_VARIABLE' | 'INVALID_VARIABLE_VALUE' = 'MISSING_VARIABLE',
): number {
  if (FORBIDDEN_AST_KEYS.has(code)) {
    throw new CostFormulaEvaluationError(
      'INVALID_AST',
      `Tên biến '${code}' bị cấm sử dụng.`,
    );
  }
  if (!vars || !Object.prototype.hasOwnProperty.call(vars, code)) {
    throw new CostFormulaEvaluationError(
      missingErrorCode,
      `Thiếu giá trị biến '${code}' khi tính công thức giá vốn.`,
    );
  }
  const value = vars[code];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CostFormulaEvaluationError(
      'INVALID_VARIABLE_VALUE',
      `Giá trị biến '${code}' phải là số hữu hạn.`,
    );
  }
  return value;
}

function applyRounding(value: number, mode: 'ROUND_VND' | 'NONE'): number {
  const rounded = mode === 'ROUND_VND' ? Math.round(value) : value;
  return normalizeZero(ensureFiniteNumber(rounded, 'làm tròn'));
}

export function evaluateFormula(
  ast: CostFormulaAstNode,
  vars: Record<string, number>,
  opts?: EvaluateFormulaOptions,
): number {
  return evaluateFormulaDetailed(ast, vars, opts).value;
}

export function getEffectiveCostFormulaAst(ast: CostFormulaAstNode): CostFormulaAstNode {
  return LEGACY_WAC_TEMPLATES.find(({ oldAst }) => isDeepStrictEqual(ast, oldAst))?.ast ?? ast;
}

export function evaluateFormulaDetailed(
  ast: CostFormulaAstNode,
  vars: Record<string, number>,
  opts?: EvaluateFormulaOptions,
): EvaluateFormulaDetailedResult {
  const zeroDivPolicy = opts?.zero_div_policy ?? 'FALLBACK_CURRENT';
  const roundingMode = opts?.rounding_mode ?? 'ROUND_VND';
  const maxDepth = opts?.maxDepth ?? COST_FORMULA_MAX_DEPTH;
  const maxNodes = opts?.maxNodes ?? COST_FORMULA_MAX_NODES;
  const warnings: string[] = [];

  if (!isPlainAstObject(vars)) {
    throw new CostFormulaEvaluationError(
      'INVALID_VARIABLE_VALUE',
      'Đối tượng biến đầu vào phải là object hợp lệ.',
    );
  }
  const forbiddenVarsKey = findForbiddenOwnKey(vars);
  if (forbiddenVarsKey) {
    throw new CostFormulaEvaluationError(
      'INVALID_AST',
      `Phát hiện thuộc tính bị cấm '${forbiddenVarsKey}' trong biến đầu vào.`,
    );
  }

  let nodeCount = 0;
  const ancestors = new WeakSet<object>();

  const evalNode = (node: unknown, depth: number): number => {
    nodeCount += 1;
    if (nodeCount > maxNodes) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        `Số lượng node vượt quá giới hạn tối đa (${maxNodes}).`,
      );
    }
    if (depth > maxDepth) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        `Độ sâu công thức vượt quá giới hạn tối đa (${maxDepth}).`,
      );
    }
    if (!isPlainAstObject(node)) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        'Node AST phải là đối tượng JSON hợp lệ.',
      );
    }
    const forbiddenKey = findForbiddenOwnKey(node);
    if (forbiddenKey) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        `Phát hiện thuộc tính bị cấm '${forbiddenKey}' trong cây AST.`,
      );
    }
    if (ancestors.has(node)) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        'Phát hiện tham chiếu vòng trong cây AST.',
      );
    }

    ancestors.add(node);
    try {
      const nodeType = node.type;

      if (nodeType === 'literal') {
        if (typeof node.value !== 'number' || !Number.isFinite(node.value)) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            'Giá trị hằng số phải là số hữu hạn.',
          );
        }
        return node.value;
      }

      if (nodeType === 'var') {
        if (typeof node.code !== 'string' || node.code.trim().length === 0) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            'Mã biến phải là chuỗi không rỗng.',
          );
        }
        const varDef = getVariableDefinition(node.code);
        if (!varDef) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            `Biến '${node.code}' không nằm trong danh sách biến được phép.`,
          );
        }
        if (opts?.context && !varDef.scopes.includes(opts.context)) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            `Biến '${node.code}' không hợp lệ cho ngữ cảnh '${opts.context}'.`,
          );
        }
        return readVarValue(vars, node.code);
      }

      if (nodeType === 'unary') {
        if (node.op !== '-') {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            `Toán tử một ngôi '${String(node.op)}' không được hỗ trợ.`,
          );
        }
        const argVal = evalNode(node.arg, depth + 1);
        return normalizeZero(ensureFiniteNumber(-argVal, 'phép đảo dấu'));
      }

      if (nodeType === 'binary') {
        if (
          typeof node.op !== 'string' ||
          !ALLOWED_BINARY_OPS.has(node.op as CostFormulaBinaryOp)
        ) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            `Toán tử '${String(node.op)}' không được hỗ trợ.`,
          );
        }
        const isWacDivision = node.op === '/' &&
          (isDeepStrictEqual(node.right, WAC_DENOMINATOR) ||
            isDeepStrictEqual(node.right, reversedWacDenominator));
        const wacDenominator = isWacDivision ? evalNode(node.right, depth + 1) : undefined;
        if (wacDenominator !== undefined && wacDenominator <= 0) {
          throw new CostFallbackSignal(
            'Tổng tồn trước nhập và số lượng nhập (stock_before + receipt_qty) không lớn hơn 0.',
            true,
          );
        }
        const left = evalNode(node.left, depth + 1);
        const right = wacDenominator ?? evalNode(node.right, depth + 1);

        let result: number;
        switch (node.op as CostFormulaBinaryOp) {
          case '+':
            result = left + right;
            break;
          case '-':
            result = left - right;
            break;
          case '*':
            result = left * right;
            break;
          case '/':
            if (Math.abs(right) < ZERO_DIV_EPSILON) {
              const msg =
                'Phát hiện chia cho 0 trong công thức tính giá vốn.';
              if (zeroDivPolicy === 'ERROR') {
                throw new CostFormulaEvaluationError('ZERO_DIVISION', msg);
              }
              throw new CostFallbackSignal(msg);
            }
            result = left / right;
            break;
        }
        return normalizeZero(ensureFiniteNumber(result, `phép toán '${node.op}'`));
      }

      if (nodeType === 'call') {
        if (
          typeof node.fn !== 'string' ||
          !ALLOWED_FUNCTIONS.has(node.fn as 'min' | 'max' | 'round' | 'abs')
        ) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            `Hàm '${String(node.fn)}' không được hỗ trợ.`,
          );
        }
        if (!Array.isArray(node.args) || findForbiddenOwnKey(node.args)) {
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            'Tham số hàm không hợp lệ.',
          );
        }
        const evaluatedArgs = node.args.map((arg) => evalNode(arg, depth + 1));

        switch (node.fn) {
          case 'min':
            if (evaluatedArgs.length < 2) {
              throw new CostFormulaEvaluationError(
                'INVALID_AST',
                `Hàm 'min' cần ít nhất 2 tham số.`,
              );
            }
            return normalizeZero(Math.min(...evaluatedArgs));
          case 'max':
            if (evaluatedArgs.length < 2) {
              throw new CostFormulaEvaluationError(
                'INVALID_AST',
                `Hàm 'max' cần ít nhất 2 tham số.`,
              );
            }
            return normalizeZero(Math.max(...evaluatedArgs));
          case 'abs':
            if (evaluatedArgs.length !== 1) {
              throw new CostFormulaEvaluationError(
                'INVALID_AST',
                `Hàm 'abs' cần đúng 1 tham số.`,
              );
            }
            return normalizeZero(
              ensureFiniteNumber(Math.abs(evaluatedArgs[0]), 'hàm abs'),
            );
          case 'round': {
            if (evaluatedArgs.length !== 1 && evaluatedArgs.length !== 2) {
              throw new CostFormulaEvaluationError(
                'INVALID_AST',
                `Hàm 'round' cần 1 hoặc 2 tham số.`,
              );
            }
            const target = evaluatedArgs[0];
            if (evaluatedArgs.length === 1) {
              return normalizeZero(
                ensureFiniteNumber(Math.round(target), 'hàm round'),
              );
            }
            const decimals = evaluatedArgs[1];
            if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) {
              throw new CostFormulaEvaluationError(
                'INVALID_AST',
                'Số chữ số thập phân của hàm round phải là số nguyên từ 0 đến 10.',
              );
            }
            const factor = Math.pow(10, decimals);
            return normalizeZero(
              ensureFiniteNumber(
                Math.round(target * factor) / factor,
                'hàm round',
              ),
            );
          }
        }
      }

      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        `Loại node '${String(nodeType)}' không được hỗ trợ.`,
      );
    } finally {
      ancestors.delete(node);
    }
  };

  try {
    const rawValue = evalNode(getEffectiveCostFormulaAst(ast), 1);
    ensureFiniteNumber(rawValue, 'cuối cùng');
    if (rawValue < 0) {
      throw new CostFormulaEvaluationError(
        'NEGATIVE_RESULT',
        `Giá vốn sau tính toán (${rawValue}) không được âm.`,
      );
    }
    const finalValue = applyRounding(rawValue, roundingMode);
    if (finalValue < 0) {
      throw new CostFormulaEvaluationError(
        'NEGATIVE_RESULT',
        `Giá vốn sau làm tròn (${finalValue}) không được âm.`,
      );
    }
    return {
      value: finalValue,
      fallbackUsed: false,
      warnings,
    };
  } catch (err) {
    if (err instanceof CostFallbackSignal) {
      const fallbackRaw = readVarValue(vars, 'current_cost', 'MISSING_VARIABLE');
      if (fallbackRaw < 0) {
        throw new CostFormulaEvaluationError(
          'NEGATIVE_RESULT',
          `Không thể fallback về current_cost (${fallbackRaw}) vì giá vốn hiện tại âm.`,
        );
      }
      const fallbackValue = err.preserveCurrentCost ? fallbackRaw : applyRounding(fallbackRaw, roundingMode);
      const warnMsg = `${err.message} Đã sử dụng giá vốn hiện tại (current_cost = ${fallbackValue}).`;
      warnings.push(warnMsg);
      opts?.onWarning?.(warnMsg);
      return {
        value: fallbackValue,
        fallbackUsed: true,
        warnings,
      };
    }
    throw err;
  }
}

function getPrecedence(node: CostFormulaAstNode): number {
  if (node.type === 'binary') {
    return node.op === '+' || node.op === '-' ? 1 : 2;
  }
  if (node.type === 'unary') {
    return 3;
  }
  return 4;
}

export function formatFormula(
  ast: CostFormulaAstNode,
  opts?: { maxDepth?: number; maxNodes?: number },
): string {
  const maxDepth = opts?.maxDepth ?? COST_FORMULA_MAX_DEPTH;
  const maxNodes = opts?.maxNodes ?? COST_FORMULA_MAX_NODES;
  let nodeCount = 0;
  const ancestors = new WeakSet<object>();

  const formatNode = (node: unknown, depth: number): string => {
    nodeCount += 1;
    if (nodeCount > maxNodes) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        `Số lượng node vượt quá giới hạn tối đa (${maxNodes}).`,
      );
    }
    if (depth > maxDepth) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        `Độ sâu công thức vượt quá giới hạn tối đa (${maxDepth}).`,
      );
    }
    if (!isPlainAstObject(node) || findForbiddenOwnKey(node)) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        'Node AST không hợp lệ để định dạng.',
      );
    }
    if (ancestors.has(node)) {
      throw new CostFormulaEvaluationError(
        'INVALID_AST',
        'Phát hiện tham chiếu vòng trong cây AST.',
      );
    }

    ancestors.add(node);
    try {
      const typed = node as CostFormulaAstNode;
      switch (typed.type) {
        case 'literal':
          if (typeof typed.value !== 'number' || !Number.isFinite(typed.value)) {
            throw new CostFormulaEvaluationError(
              'INVALID_AST',
              'Giá trị hằng số không hợp lệ.',
            );
          }
          return typed.value < 0 ? `(${typed.value})` : String(typed.value);
        case 'var':
          if (typeof typed.code !== 'string' || FORBIDDEN_AST_KEYS.has(typed.code)) {
            throw new CostFormulaEvaluationError(
              'INVALID_AST',
              'Mã biến không hợp lệ.',
            );
          }
          return typed.code;
        case 'unary': {
          const argStr = formatNode(typed.arg, depth + 1);
          const argPrec = getPrecedence(typed.arg);
          return argPrec < 3 ? `-(${argStr})` : `-${argStr}`;
        }
        case 'binary': {
          if (!ALLOWED_BINARY_OPS.has(typed.op)) {
            throw new CostFormulaEvaluationError(
              'INVALID_AST',
              `Toán tử '${String(typed.op)}' không hợp lệ.`,
            );
          }
          const parentPrec = getPrecedence(typed);
          const leftStr = formatNode(typed.left, depth + 1);
          const rightStr = formatNode(typed.right, depth + 1);
          const leftPrec = getPrecedence(typed.left);
          const rightPrec = getPrecedence(typed.right);

          const wrapLeft = leftPrec < parentPrec;
          const wrapRight =
            rightPrec < parentPrec ||
            (rightPrec === parentPrec && (typed.op === '-' || typed.op === '/'));

          const formattedLeft = wrapLeft ? `(${leftStr})` : leftStr;
          const formattedRight = wrapRight ? `(${rightStr})` : rightStr;
          return `${formattedLeft} ${typed.op} ${formattedRight}`;
        }
        case 'call': {
          if (
            typeof typed.fn !== 'string' ||
            !ALLOWED_FUNCTIONS.has(typed.fn) ||
            !Array.isArray(typed.args)
          ) {
            throw new CostFormulaEvaluationError(
              'INVALID_AST',
              'Biểu thức gọi hàm không hợp lệ.',
            );
          }
          const argsStr = typed.args.map((arg) => formatNode(arg, depth + 1)).join(', ');
          return `${typed.fn}(${argsStr})`;
        }
        default:
          throw new CostFormulaEvaluationError(
            'INVALID_AST',
            `Loại node '${String((node as { type?: unknown }).type)}' không được hỗ trợ.`,
          );
      }
    } finally {
      ancestors.delete(node);
    }
  };

  return formatNode(ast, 1);
}
