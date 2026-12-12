import type {
  CostFormulaAstNode,
  CostFormulaBinaryOp,
  CostFormulaFunctionName,
} from './types';

export type FormulaChipToken =
  | { id: string; kind: 'var'; code: string }
  | { id: string; kind: 'number'; value: number }
  | { id: string; kind: 'op'; op: CostFormulaBinaryOp }
  | { id: string; kind: 'fn'; fn: CostFormulaFunctionName }
  | { id: string; kind: 'paren'; value: '(' | ')' }
  | { id: string; kind: 'comma' };

export type FormulaChipInput =
  | { kind: 'var'; code: string }
  | { kind: 'number'; value: number }
  | { kind: 'op'; op: CostFormulaBinaryOp }
  | { kind: 'fn'; fn: CostFormulaFunctionName }
  | { kind: 'paren'; value: '(' | ')' }
  | { kind: 'comma' };

export interface TokenParseError {
  tokenIndex: number;
  code: string;
  message: string;
}

export interface TokenToAstResult {
  valid: boolean;
  ast: CostFormulaAstNode | null;
  errors: TokenParseError[];
  warnings: string[];
  expressionText: string;
  readableText: string;
  nodeCount: number;
  maxDepth: number;
  referencedVariables: string[];
}

export const COST_FORMULA_MAX_DEPTH = 12;
export const COST_FORMULA_MAX_NODES = 200;

const OP_DISPLAY: Record<CostFormulaBinaryOp, string> = {
  '+': '+',
  '-': '-',
  '*': '×',
  '/': '÷',
};

let tokenSeq = 0;

export function createTokenId(prefix = 'tok'): string {
  tokenSeq += 1;
  return `${prefix}_${tokenSeq}_${Math.random().toString(36).slice(2, 7)}`;
}

export function makeToken(input: FormulaChipInput): FormulaChipToken {
  return { id: createTokenId(input.kind), ...input };
}

export function formatBinaryOpDisplay(op: CostFormulaBinaryOp): string {
  return OP_DISPLAY[op];
}

export function formatTokenLabel(
  token: FormulaChipToken,
  varLabels?: Record<string, string>,
): string {
  switch (token.kind) {
    case 'var':
      return varLabels?.[token.code] || token.code;
    case 'number':
      return String(token.value);
    case 'op':
      return OP_DISPLAY[token.op];
    case 'fn':
      return `${token.fn}(`;
    case 'paren':
      return token.value;
    case 'comma':
      return ',';
  }
}

export function formatTokensReadable(
  tokens: readonly FormulaChipToken[],
  varLabels?: Record<string, string>,
): string {
  if (tokens.length === 0) return '';
  let out = '';
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const text = formatTokenLabel(tok, varLabels);

    if (i === 0) {
      out += text;
      continue;
    }

    if (tok.kind === 'comma' || (tok.kind === 'paren' && tok.value === ')')) {
      out += text;
    } else if (prev?.kind === 'fn' || (prev?.kind === 'paren' && prev.value === '(')) {
      out += text;
    } else {
      out += ` ${text}`;
    }
  }
  return out;
}

function getAstPrecedence(node: CostFormulaAstNode): number {
  if (node.type === 'binary') {
    return node.op === '+' || node.op === '-' ? 1 : 2;
  }
  if (node.type === 'unary') {
    return 3;
  }
  return 4;
}

export function formatAstExpression(
  ast: CostFormulaAstNode,
  varLabels?: Record<string, string>,
): string {
  switch (ast.type) {
    case 'literal':
      return ast.value < 0 ? `(${ast.value})` : String(ast.value);
    case 'var':
      return varLabels?.[ast.code] || ast.code;
    case 'unary': {
      const argStr = formatAstExpression(ast.arg, varLabels);
      return getAstPrecedence(ast.arg) < 3 ? `-(${argStr})` : `-${argStr}`;
    }
    case 'binary': {
      const parentPrec = getAstPrecedence(ast);
      const leftStr = formatAstExpression(ast.left, varLabels);
      const rightStr = formatAstExpression(ast.right, varLabels);
      const leftPrec = getAstPrecedence(ast.left);
      const rightPrec = getAstPrecedence(ast.right);
      const wrapLeft = leftPrec < parentPrec;
      const wrapRight =
        rightPrec < parentPrec ||
        rightPrec === parentPrec /* giữ ngoặc vế phải cùng bậc để khứ hồi đúng cấu trúc AST */;
      const leftOut = wrapLeft ? `(${leftStr})` : leftStr;
      const rightOut = wrapRight ? `(${rightStr})` : rightStr;
      const opOut = varLabels ? OP_DISPLAY[ast.op] : ast.op;
      return `${leftOut} ${opOut} ${rightOut}`;
    }
    case 'call':
      return `${ast.fn}(${ast.args.map((a) => formatAstExpression(a, varLabels)).join(', ')})`;
  }
}

export function astToTokens(ast: CostFormulaAstNode): FormulaChipToken[] {
  const result: FormulaChipToken[] = [];

  const emit = (node: CostFormulaAstNode): void => {
    switch (node.type) {
      case 'literal':
        result.push(makeToken({ kind: 'number', value: node.value }));
        return;
      case 'var':
        result.push(makeToken({ kind: 'var', code: node.code }));
        return;
      case 'unary': {
        result.push(makeToken({ kind: 'op', op: '-' }));
        const needsWrap =
          node.arg.type === 'binary' ||
          node.arg.type === 'unary' ||
          (node.arg.type === 'literal' && node.arg.value < 0);
        if (needsWrap) {
          result.push(makeToken({ kind: 'paren', value: '(' }));
          emit(node.arg);
          result.push(makeToken({ kind: 'paren', value: ')' }));
        } else {
          emit(node.arg);
        }
        return;
      }
      case 'binary': {
        const parentPrec = getAstPrecedence(node);
        const leftPrec = getAstPrecedence(node.left);
        const rightPrec = getAstPrecedence(node.right);
        const wrapLeft = leftPrec < parentPrec;
        const wrapRight =
          rightPrec < parentPrec ||
          rightPrec === parentPrec /* giữ ngoặc vế phải cùng bậc để khứ hồi đúng cấu trúc AST */;

        if (wrapLeft) {
          result.push(makeToken({ kind: 'paren', value: '(' }));
          emit(node.left);
          result.push(makeToken({ kind: 'paren', value: ')' }));
        } else {
          emit(node.left);
        }

        result.push(makeToken({ kind: 'op', op: node.op }));

        if (wrapRight) {
          result.push(makeToken({ kind: 'paren', value: '(' }));
          emit(node.right);
          result.push(makeToken({ kind: 'paren', value: ')' }));
        } else {
          emit(node.right);
        }
        return;
      }
      case 'call': {
        result.push(makeToken({ kind: 'fn', fn: node.fn }));
        node.args.forEach((arg, idx) => {
          if (idx > 0) {
            result.push(makeToken({ kind: 'comma' }));
          }
          emit(arg);
        });
        result.push(makeToken({ kind: 'paren', value: ')' }));
        return;
      }
    }
  };

  emit(ast);
  return result;
}

class ParseSyntaxError extends Error {
  readonly tokenIndex: number;
  readonly code: string;

  constructor(tokenIndex: number, code: string, message: string) {
    super(message);
    this.tokenIndex = tokenIndex;
    this.code = code;
  }
}

export interface TokensToAstOptions {
  allowedVariables?: ReadonlySet<string>;
  varLabels?: Record<string, string>;
  maxDepth?: number;
  maxNodes?: number;
}

export function tokensToAst(
  tokens: readonly FormulaChipToken[],
  options?: TokensToAstOptions,
): TokenToAstResult {
  const maxDepthLimit = options?.maxDepth ?? COST_FORMULA_MAX_DEPTH;
  const maxNodesLimit = options?.maxNodes ?? COST_FORMULA_MAX_NODES;
  const varLabels = options?.varLabels;
  const readableText = formatTokensReadable(tokens, varLabels);

  if (tokens.length === 0) {
    return {
      valid: false,
      ast: null,
      errors: [
        {
          tokenIndex: 0,
          code: 'EMPTY_FORMULA',
          message:
            'Vùng lắp công thức đang trống. Hãy kéo hoặc nhấn chip biến, số hoặc mẫu công thức để bắt đầu.',
        },
      ],
      warnings: [],
      expressionText: '',
      readableText: '',
      nodeCount: 0,
      maxDepth: 0,
      referencedVariables: [],
    };
  }

  let cursor = 0;

  const peek = (): FormulaChipToken | undefined => tokens[cursor];
  const posLabel = (index: number): string => `vị trí ${index + 1}`;

  const describeToken = (tok: FormulaChipToken): string => {
    switch (tok.kind) {
      case 'var':
        return varLabels?.[tok.code] || tok.code;
      case 'number':
        return String(tok.value);
      case 'op':
        return OP_DISPLAY[tok.op];
      case 'fn':
        return `${tok.fn}(`;
      case 'paren':
        return tok.value;
      case 'comma':
        return ',';
    }
  };

  const parseExpression = (): CostFormulaAstNode => {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (tok && tok.kind === 'op' && (tok.op === '+' || tok.op === '-')) {
        const opIndex = cursor;
        cursor += 1;
        const nextTok = peek();
        if (!nextTok || (nextTok.kind === 'paren' && nextTok.value === ')') || nextTok.kind === 'comma') {
          throw new ParseSyntaxError(
            opIndex,
            'MISSING_OPERAND',
            `Thiếu toán hạng sau toán tử "${OP_DISPLAY[tok.op]}" tại ${posLabel(opIndex)}.`,
          );
        }
        const right = parseTerm();
        left = { type: 'binary', op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): CostFormulaAstNode => {
    let left = parseUnary();
    while (true) {
      const tok = peek();
      if (tok && tok.kind === 'op' && (tok.op === '*' || tok.op === '/')) {
        const opIndex = cursor;
        cursor += 1;
        const nextTok = peek();
        if (!nextTok || (nextTok.kind === 'paren' && nextTok.value === ')') || nextTok.kind === 'comma') {
          throw new ParseSyntaxError(
            opIndex,
            'MISSING_OPERAND',
            `Thiếu toán hạng sau toán tử "${OP_DISPLAY[tok.op]}" tại ${posLabel(opIndex)}.`,
          );
        }
        const right = parseUnary();
        left = { type: 'binary', op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): CostFormulaAstNode => {
    const tok = peek();
    if (tok && tok.kind === 'op' && tok.op === '-') {
      const opIndex = cursor;
      cursor += 1;
      const nextTok = peek();
      if (!nextTok || (nextTok.kind === 'paren' && nextTok.value === ')') || nextTok.kind === 'comma') {
        throw new ParseSyntaxError(
          opIndex,
          'MISSING_OPERAND',
          `Dấu âm "-" cần có biểu thức đứng sau tại ${posLabel(opIndex)}.`,
        );
      }
      const arg = parseUnary();
      return { type: 'unary', op: '-', arg };
    }
    return parsePrimary();
  };

  const parsePrimary = (): CostFormulaAstNode => {
    const tok = peek();
    const index = cursor;

    if (!tok) {
      throw new ParseSyntaxError(
        index,
        'MISSING_OPERAND',
        `Thiếu toán hạng ở cuối công thức (${posLabel(Math.max(0, index - 1))}).`,
      );
    }

    if (tok.kind === 'var') {
      cursor += 1;
      if (!tok.code || !tok.code.trim()) {
        throw new ParseSyntaxError(index, 'INVALID_VAR', `Biến không hợp lệ tại ${posLabel(index)}.`);
      }
      return { type: 'var', code: tok.code };
    }

    if (tok.kind === 'number') {
      cursor += 1;
      if (typeof tok.value !== 'number' || !Number.isFinite(tok.value)) {
        throw new ParseSyntaxError(
          index,
          'INVALID_NUMBER',
          `Hằng số không hợp lệ tại ${posLabel(index)}.`,
        );
      }
      return { type: 'literal', value: tok.value };
    }

    if (tok.kind === 'paren' && tok.value === '(') {
      cursor += 1;
      const innerStart = peek();
      if (innerStart && innerStart.kind === 'paren' && innerStart.value === ')') {
        throw new ParseSyntaxError(
          index,
          'EMPTY_PAREN',
          `Cặp ngoặc "()" không có biểu thức bên trong tại ${posLabel(index)}.`,
        );
      }
      const inner = parseExpression();
      const closing = peek();
      if (!closing || closing.kind !== 'paren' || closing.value !== ')') {
        throw new ParseSyntaxError(
          index,
          'UNCLOSED_PAREN',
          `Thiếu dấu ngoặc đóng ")" cho dấu "(" tại ${posLabel(index)}.`,
        );
      }
      cursor += 1;
      return inner;
    }

    if (tok.kind === 'fn') {
      cursor += 1;
      const next = peek();
      if (next && next.kind === 'paren' && next.value === ')') {
        throw new ParseSyntaxError(
          index,
          'EMPTY_CALL',
          `Hàm "${tok.fn}()" cần có tham số bên trong tại ${posLabel(index)}.`,
        );
      }
      if (!next) {
        throw new ParseSyntaxError(
          index,
          'UNCLOSED_CALL',
          `Thiếu tham số và dấu ngoặc đóng ")" cho hàm "${tok.fn}(" tại ${posLabel(index)}.`,
        );
      }

      const args: CostFormulaAstNode[] = [];
      args.push(parseExpression());

      while (true) {
        const sep = peek();
        if (sep && sep.kind === 'comma') {
          const commaIdx = cursor;
          cursor += 1;
          const afterComma = peek();
          if (
            !afterComma ||
            afterComma.kind === 'comma' ||
            (afterComma.kind === 'paren' && afterComma.value === ')')
          ) {
            throw new ParseSyntaxError(
              commaIdx,
              'MISSING_ARG_AFTER_COMMA',
              `Thiếu tham số sau dấu phẩy "," trong hàm "${tok.fn}" tại ${posLabel(commaIdx)}.`,
            );
          }
          args.push(parseExpression());
        } else {
          break;
        }
      }

      const closing = peek();
      if (!closing || closing.kind !== 'paren' || closing.value !== ')') {
        throw new ParseSyntaxError(
          index,
          'UNCLOSED_CALL',
          `Thiếu dấu ngoặc đóng ")" cho hàm "${tok.fn}(" tại ${posLabel(index)}.`,
        );
      }
      cursor += 1;
      return { type: 'call', fn: tok.fn, args };
    }

    if (tok.kind === 'op') {
      throw new ParseSyntaxError(
        index,
        'UNEXPECTED_OPERATOR',
        `Toán tử "${OP_DISPLAY[tok.op]}" không thể đứng ở đây (${posLabel(index)}). Thiếu toán hạng đứng trước.`,
      );
    }

    if (tok.kind === 'paren' && tok.value === ')') {
      throw new ParseSyntaxError(
        index,
        'EXTRA_CLOSING_PAREN',
        `Thừa dấu ngoặc đóng ")" tại ${posLabel(index)}.`,
      );
    }

    if (tok.kind === 'comma') {
      throw new ParseSyntaxError(
        index,
        'UNEXPECTED_COMMA',
        `Dấu phẩy "," chỉ dùng để phân tách tham số bên trong hàm (${posLabel(index)}).`,
      );
    }

    throw new ParseSyntaxError(
      index,
      'UNEXPECTED_TOKEN',
      `Thành phần không hợp lệ tại ${posLabel(index)}.`,
    );
  };

  try {
    const ast = parseExpression();

    if (cursor < tokens.length) {
      const leftover = tokens[cursor];
      if (leftover.kind === 'paren' && leftover.value === ')') {
        throw new ParseSyntaxError(
          cursor,
          'EXTRA_CLOSING_PAREN',
          `Thừa dấu ngoặc đóng ")" tại ${posLabel(cursor)}.`,
        );
      }
      if (leftover.kind === 'comma') {
        throw new ParseSyntaxError(
          cursor,
          'UNEXPECTED_COMMA',
          `Dấu phẩy "," chỉ dùng bên trong hàm min, max hoặc round (${posLabel(cursor)}).`,
        );
      }
      throw new ParseSyntaxError(
        cursor,
        'MISSING_OPERATOR',
        `Thiếu toán tử (+, -, ×, ÷) trước "${describeToken(leftover)}" tại ${posLabel(cursor)}.`,
      );
    }

    // Semantic validation matching backend cost-formula.validator.ts
    const errors: TokenParseError[] = [];
    const warnings: string[] = [];
    const referencedVars = new Set<string>();
    let nodeCount = 0;
    let maxDepth = 0;

    const inspectAst = (node: CostFormulaAstNode, depth: number): void => {
      nodeCount += 1;
      if (depth > maxDepth) maxDepth = depth;

      if (nodeCount > maxNodesLimit && nodeCount === maxNodesLimit + 1) {
        errors.push({
          tokenIndex: 0,
          code: 'MAX_NODES_EXCEEDED',
          message: `Số lượng thành phần vượt quá giới hạn tối đa (${maxNodesLimit}).`,
        });
      }
      if (depth > maxDepthLimit) {
        errors.push({
          tokenIndex: 0,
          code: 'MAX_DEPTH_EXCEEDED',
          message: `Độ sâu lồng nhau của công thức vượt quá giới hạn tối đa (${maxDepthLimit}).`,
        });
        return;
      }

      if (node.type === 'var') {
        if (options?.allowedVariables && !options.allowedVariables.has(node.code)) {
          const label = varLabels?.[node.code] || node.code;
          errors.push({
            tokenIndex: 0,
            code: 'VARIABLE_NOT_ALLOWED_IN_CONTEXT',
            message: `Biến "${label}" (${node.code}) không khả dụng cho ngữ cảnh đang chọn.`,
          });
        }
        referencedVars.add(node.code);
        return;
      }
      if (node.type === 'literal') {
        return;
      }
      if (node.type === 'unary') {
        inspectAst(node.arg, depth + 1);
        return;
      }
      if (node.type === 'binary') {
        inspectAst(node.left, depth + 1);
        inspectAst(node.right, depth + 1);
        return;
      }
      if (node.type === 'call') {
        if ((node.fn === 'min' || node.fn === 'max') && node.args.length < 2) {
          errors.push({
            tokenIndex: 0,
            code: 'INVALID_ARITY',
            message: `Hàm "${node.fn}" cần ít nhất 2 tham số (dùng dấu "," để ngăn cách).`,
          });
        } else if (node.fn === 'abs' && node.args.length !== 1) {
          errors.push({
            tokenIndex: 0,
            code: 'INVALID_ARITY',
            message: `Hàm "abs" cần đúng 1 tham số.`,
          });
        } else if (node.fn === 'round') {
          if (node.args.length !== 1 && node.args.length !== 2) {
            errors.push({
              tokenIndex: 0,
              code: 'INVALID_ARITY',
              message: `Hàm "round" cần 1 hoặc 2 tham số.`,
            });
          } else if (node.args.length === 2 && node.args[1].type === 'literal') {
            const precision = node.args[1].value;
            if (!Number.isInteger(precision) || precision < 0 || precision > 10) {
              errors.push({
                tokenIndex: 0,
                code: 'INVALID_ROUND_PRECISION',
                message: `Số chữ số thập phân của hàm "round" phải là số nguyên từ 0 đến 10.`,
              });
            }
          }
        }
        node.args.forEach((arg) => inspectAst(arg, depth + 1));
      }
    };

    inspectAst(ast, 1);

    if (maxDepth >= maxDepthLimit - 2 && errors.length === 0) {
      warnings.push(`Độ sâu công thức (${maxDepth}/${maxDepthLimit}) đang gần mức giới hạn.`);
    }

    return {
      valid: errors.length === 0,
      ast: errors.length === 0 ? ast : null,
      errors,
      warnings,
      expressionText: formatAstExpression(ast),
      readableText: formatAstExpression(ast, varLabels),
      nodeCount,
      maxDepth,
      referencedVariables: Array.from(referencedVars),
    };
  } catch (err) {
    if (err instanceof ParseSyntaxError) {
      return {
        valid: false,
        ast: null,
        errors: [
          {
            tokenIndex: err.tokenIndex,
            code: err.code,
            message: err.message,
          },
        ],
        warnings: [],
        expressionText: '',
        readableText,
        nodeCount: 0,
        maxDepth: 0,
        referencedVariables: [],
      };
    }
    throw err;
  }
}
