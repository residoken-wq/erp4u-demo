import {
  COST_FORMULA_MAX_DEPTH,
  COST_FORMULA_MAX_NODES,
  COST_FORMULA_TEMPLATES,
  COST_FORMULA_VARIABLES,
  CostFormulaAstNode,
  CostFormulaEvaluationError,
  evaluateFormula,
  evaluateFormulaDetailed,
  formatFormula,
  getTemplateByCode,
  getVariablesForScope,
  validateFormula,
} from '../index';

import { LEGACY_WAC_TEMPLATES } from '../cost-formula.catalog';

describe('CostFormula Engine (AST JSON)', () => {
  const basePurchaseVars = {
    unit_price: 50000,
    receipt_qty: 100,
    stock_before: 50,
    current_cost: 45000,
    shipping_fee_total: 200000,
    shipping_fee_allocated: 200000,
    vat_rate: 10,
    conversion_factor: 1,
    preferred_supplier_price: 48000,
  };

  it('keeps the original WAC AST semantics for historical versions', () => {
    const { oldAst, ast } = LEGACY_WAC_TEMPLATES[0];
    const vars = { ...basePurchaseVars, stock_before: -10, receipt_qty: 11, current_cost: 100, shipping_fee_allocated: 0 };
    expect(evaluateFormula(oldAst, { ...vars, unit_price: 80 })).toBe(80);
    expect(evaluateFormula(oldAst, { ...vars, unit_price: 120 })).toBe(120);
    expect(evaluateFormula(ast, { ...vars, unit_price: 120 })).toBe(320);
    expect(() => evaluateFormula(ast, { ...vars, unit_price: 80 })).toThrow(
      expect.objectContaining({ code: 'NEGATIVE_RESULT' }),
    );
  });

  describe('Catalog & Built-in Templates', () => {
    it('exposes all expected variables from Mục 1A and allocated shipping', () => {
      const codes = COST_FORMULA_VARIABLES.map((v) => v.code);
      expect(codes).toEqual(
        expect.arrayContaining([
          'unit_price',
          'receipt_qty',
          'stock_before',
          'current_cost',
          'shipping_fee_total',
          'shipping_fee_allocated',
          'vat_rate',
          'conversion_factor',
          'preferred_supplier_price',
          'bom_cost',
          'routing_cost',
          'logistics_cost',
          'btp_cost',
        ]),
      );
      expect(getVariablesForScope('PRODUCT_PRODUCTION').map((v) => v.code)).not.toContain(
        'unit_price',
      );
      expect(getVariablesForScope('MATERIAL_PURCHASE').map((v) => v.code)).not.toContain(
        'bom_cost',
      );
    });

    it('validates all 4 built-in templates with zero errors and zero dry-run warnings', () => {
      expect(COST_FORMULA_TEMPLATES).toHaveLength(4);
      for (const tpl of COST_FORMULA_TEMPLATES) {
        const res = validateFormula(tpl.ast, tpl.scope);
        expect(res.valid).toBe(true);
        expect(res.errors).toEqual([]);
        expect(res.warnings).toEqual([]);
        expect(res.maxDepth).toBeLessThanOrEqual(COST_FORMULA_MAX_DEPTH);
        expect(res.nodeCount).toBeLessThanOrEqual(COST_FORMULA_MAX_NODES);
        expect(res.dryRunResults.every((d) => d.ok)).toBe(true);
      }
    });

    it('evaluates WAC_EXCL_VAT accurately (tồn 50 x 45.000, nhập 100 x 50.000, ship 200.000 -> 49.667)', () => {
      const tpl = getTemplateByCode('WAC_EXCL_VAT')!;
      const cost = evaluateFormula(tpl.ast, basePurchaseVars);
      expect(cost).toBe(49667);

      const unroundedAst: CostFormulaAstNode = {
        type: 'binary',
        op: '/',
        left: {
          type: 'binary',
          op: '+',
          left: {
            type: 'binary',
            op: '*',
            left: { type: 'var', code: 'stock_before' },
            right: { type: 'var', code: 'current_cost' },
          },
          right: {
            type: 'binary',
            op: '+',
            left: {
              type: 'binary',
              op: '*',
              left: { type: 'var', code: 'receipt_qty' },
              right: { type: 'var', code: 'unit_price' },
            },
            right: { type: 'var', code: 'shipping_fee_allocated' },
          },
        },
        right: {
          type: 'binary',
          op: '+',
          left: { type: 'var', code: 'stock_before' },
          right: { type: 'var', code: 'receipt_qty' },
        },
      };
      expect(evaluateFormula(unroundedAst, basePurchaseVars)).toBe(49667);
      const exact = evaluateFormula(unroundedAst, basePurchaseVars, {
        rounding_mode: 'NONE',
      });
      expect(exact).toBeCloseTo(7450000 / 150, 6);
    });

    it('evaluates WAC_EXCL_VAT with conversion_factor != 1', () => {
      const tpl = getTemplateByCode('WAC_EXCL_VAT')!;
      const cost = evaluateFormula(tpl.ast, {
        ...basePurchaseVars,
        unit_price: 500000,
        conversion_factor: 10,
      });
      expect(cost).toBe(49667);
    });

    it('evaluates WAC_INCL_VAT accurately (VAT 10% -> 53.000)', () => {
      const tpl = getTemplateByCode('WAC_INCL_VAT')!;
      const cost = evaluateFormula(tpl.ast, basePurchaseVars);
      expect(cost).toBe(53000);
    });

    it('evaluates LAST_PURCHASE_PRICE accurately (50.000 + 200.000/100 = 52.000)', () => {
      const tpl = getTemplateByCode('LAST_PURCHASE_PRICE')!;
      const cost = evaluateFormula(tpl.ast, basePurchaseVars);
      expect(cost).toBe(52000);

      // Safe when receipt_qty = 0
      const zeroQtyCost = evaluateFormula(tpl.ast, {
        ...basePurchaseVars,
        receipt_qty: 0,
        shipping_fee_allocated: 0,
      });
      expect(zeroQtyCost).toBe(50000);
    });

    it('evaluates STANDARD_BOM_COST accurately', () => {
      const tpl = getTemplateByCode('STANDARD_BOM_COST')!;
      const cost = evaluateFormula(tpl.ast, {
        bom_cost: 30000,
        routing_cost: 10000,
        logistics_cost: 5000,
        btp_cost: 15000,
      });
      expect(cost).toBe(60000);
    });
  });

  describe('Negative stock handling & edge arithmetic', () => {
    it('keeps negative stock_before and falls back when total stock is non-positive', () => {
      const tpl = getTemplateByCode('WAC_EXCL_VAT')!;
      const cost = evaluateFormula(tpl.ast, {
        ...basePurchaseVars,
        stock_before: -20,
      });
      // (-20 * 45000 + 100 * 50000 + 200000) / 80 = 53750
      expect(cost).toBe(53750);

      const deepNegCost = evaluateFormula(tpl.ast, {
        ...basePurchaseVars,
        stock_before: -200,
        receipt_qty: 50,
        current_cost: 45000.25,
      });
      expect(deepNegCost).toBe(45000.25);
    });

    it('supports unary minus, abs, min, max, and 2-arg round', () => {
      const ast: CostFormulaAstNode = {
        type: 'call',
        fn: 'round',
        args: [
          {
            type: 'binary',
            op: '+',
            left: {
              type: 'call',
              fn: 'abs',
              args: [
                {
                  type: 'unary',
                  op: '-',
                  arg: { type: 'var', code: 'unit_price' },
                },
              ],
            },
            right: {
              type: 'call',
              fn: 'min',
              args: [
                { type: 'literal', value: 12.345 },
                { type: 'literal', value: 99 },
              ],
            },
          },
          { type: 'literal', value: 2 },
        ],
      };

      const res = evaluateFormula(
        ast,
        { unit_price: 1000 },
        { rounding_mode: 'NONE' },
      );
      expect(res).toBe(1012.35);
    });

    it('normalizes -0 to +0', () => {
      const ast: CostFormulaAstNode = {
        type: 'unary',
        op: '-',
        arg: { type: 'literal', value: 0 },
      };
      const res = evaluateFormula(ast, {});
      expect(Object.is(res, 0)).toBe(true);
    });
  });

  describe('Division by zero policies', () => {
    const divAst: CostFormulaAstNode = {
      type: 'binary',
      op: '/',
      left: { type: 'var', code: 'unit_price' },
      right: { type: 'var', code: 'receipt_qty' },
    };

    it('FALLBACK_CURRENT returns current_cost and emits warning on zero or near-zero denominator', () => {
      const onWarning = jest.fn();
      const detailed = evaluateFormulaDetailed(
        divAst,
        { unit_price: 50000, receipt_qty: 0, current_cost: 45123.6 },
        { zero_div_policy: 'FALLBACK_CURRENT', onWarning },
      );
      expect(detailed.value).toBe(45124);
      expect(detailed.fallbackUsed).toBe(true);
      expect(detailed.warnings).toHaveLength(1);
      expect(onWarning).toHaveBeenCalledTimes(1);

      const nearZero = evaluateFormula(
        divAst,
        { unit_price: 50000, receipt_qty: 1e-12, current_cost: 45000 },
        { zero_div_policy: 'FALLBACK_CURRENT' },
      );
      expect(nearZero).toBe(45000);
    });

    it('ERROR policy throws CostFormulaEvaluationError on zero denominator', () => {
      expect(() =>
        evaluateFormula(
          divAst,
          { unit_price: 50000, receipt_qty: 0, current_cost: 45000 },
          { zero_div_policy: 'ERROR' },
        ),
      ).toThrow(CostFormulaEvaluationError);

      try {
        evaluateFormula(
          divAst,
          { unit_price: 50000, receipt_qty: 0, current_cost: 45000 },
          { zero_div_policy: 'ERROR' },
        );
      } catch (err) {
        expect((err as CostFormulaEvaluationError).code).toBe('ZERO_DIVISION');
      }
    });

    it('FALLBACK_CURRENT throws if current_cost is missing or negative', () => {
      expect(() =>
        evaluateFormula(
          divAst,
          { unit_price: 50000, receipt_qty: 0 },
          { zero_div_policy: 'FALLBACK_CURRENT' },
        ),
      ).toThrow(CostFormulaEvaluationError);

      expect(() =>
        evaluateFormula(
          divAst,
          { unit_price: 50000, receipt_qty: 0, current_cost: -100 },
          { zero_div_policy: 'FALLBACK_CURRENT' },
        ),
      ).toThrow(CostFormulaEvaluationError);
    });
  });

  describe('Negative, NaN, Infinity & very large numbers', () => {
    it('rejects negative final result', () => {
      const ast: CostFormulaAstNode = {
        type: 'binary',
        op: '-',
        left: { type: 'var', code: 'current_cost' },
        right: { type: 'literal', value: 100000 },
      };
      expect(() => evaluateFormula(ast, { current_cost: 45000 })).toThrow(
        CostFormulaEvaluationError,
      );
    });

    it('handles large valid monetary amounts accurately and rejects overflow to Infinity', () => {
      const addAst: CostFormulaAstNode = {
        type: 'binary',
        op: '+',
        left: { type: 'var', code: 'unit_price' },
        right: { type: 'literal', value: 1 },
      };
      expect(evaluateFormula(addAst, { unit_price: 999_999_999_999 })).toBe(
        1_000_000_000_000,
      );

      const mulAst: CostFormulaAstNode = {
        type: 'binary',
        op: '*',
        left: { type: 'literal', value: 1e308 },
        right: { type: 'literal', value: 10 },
      };
      expect(() => evaluateFormula(mulAst, {})).toThrow(CostFormulaEvaluationError);
    });

    it('rejects non-finite variable values', () => {
      const ast: CostFormulaAstNode = { type: 'var', code: 'current_cost' };
      expect(() => evaluateFormula(ast, { current_cost: Number.NaN })).toThrow(
        CostFormulaEvaluationError,
      );
      expect(() =>
        evaluateFormula(ast, { current_cost: Number.POSITIVE_INFINITY }),
      ).toThrow(CostFormulaEvaluationError);
    });
  });

  describe('Static validation, context checks, depth/node limits & prototype security', () => {
    it('rejects unknown node types, operators, and functions with node paths', () => {
      const badNode = { type: 'eval', code: '1+1' };
      const res1 = validateFormula(badNode, 'MATERIAL_PURCHASE');
      expect(res1.valid).toBe(false);
      expect(res1.errors[0].path).toBe('root.type');

      const badOp = {
        type: 'binary',
        op: '^',
        left: { type: 'literal', value: 2 },
        right: { type: 'literal', value: 3 },
      };
      const res2 = validateFormula(badOp, 'MATERIAL_PURCHASE');
      expect(res2.valid).toBe(false);
      expect(res2.errors[0].path).toBe('root.op');

      const badFn = {
        type: 'call',
        fn: 'constructor',
        args: [{ type: 'literal', value: 1 }],
      };
      const res3 = validateFormula(badFn, 'MATERIAL_PURCHASE');
      expect(res3.valid).toBe(false);
      expect(res3.errors[0].path).toBe('root.fn');
    });

    it('rejects unknown variables and variables invalid for context', () => {
      const unknownVar: CostFormulaAstNode = { type: 'var', code: 'unknown_x' };
      const res1 = validateFormula(unknownVar, 'MATERIAL_PURCHASE');
      expect(res1.valid).toBe(false);
      expect(res1.errors[0].code).toBe('UNKNOWN_VARIABLE');
      expect(res1.errors[0].path).toBe('root.code');

      const wrongContext: CostFormulaAstNode = { type: 'var', code: 'unit_price' };
      const res2 = validateFormula(wrongContext, 'PRODUCT_PRODUCTION');
      expect(res2.valid).toBe(false);
      expect(res2.errors[0].code).toBe('VARIABLE_NOT_ALLOWED_IN_CONTEXT');
      expect(res2.errors[0].path).toBe('root.code');
    });

    it('rejects wrong function arity and non-finite literals', () => {
      const badMin: CostFormulaAstNode = {
        type: 'call',
        fn: 'min',
        args: [{ type: 'literal', value: 1 }],
      };
      expect(validateFormula(badMin, 'MATERIAL_PURCHASE').valid).toBe(false);

      const badAbs: CostFormulaAstNode = {
        type: 'call',
        fn: 'abs',
        args: [
          { type: 'literal', value: 1 },
          { type: 'literal', value: 2 },
        ],
      };
      expect(validateFormula(badAbs, 'MATERIAL_PURCHASE').valid).toBe(false);

      const badRound: CostFormulaAstNode = {
        type: 'call',
        fn: 'round',
        args: [
          { type: 'literal', value: 1.5 },
          { type: 'literal', value: -1 },
        ],
      };
      expect(validateFormula(badRound, 'MATERIAL_PURCHASE').valid).toBe(false);

      const nanLit: CostFormulaAstNode = { type: 'literal', value: Number.NaN };
      expect(validateFormula(nanLit, 'MATERIAL_PURCHASE').valid).toBe(false);
    });

    it('rejects AST exceeding MAX_DEPTH or MAX_NODES', () => {
      let deepAst: CostFormulaAstNode = { type: 'literal', value: 1 };
      for (let i = 0; i < COST_FORMULA_MAX_DEPTH + 2; i += 1) {
        deepAst = { type: 'unary', op: '-', arg: deepAst };
      }
      const deepRes = validateFormula(deepAst, 'MATERIAL_PURCHASE');
      expect(deepRes.valid).toBe(false);
      expect(deepRes.errors.some((e) => e.code === 'MAX_DEPTH_EXCEEDED')).toBe(true);
      expect(() => evaluateFormula(deepAst, {})).toThrow(CostFormulaEvaluationError);

      // Wide tree exceeding MAX_NODES (within depth limit)
      const wideAst: CostFormulaAstNode = {
        type: 'call',
        fn: 'max',
        args: Array.from({ length: COST_FORMULA_MAX_NODES + 5 }, (_, i) => ({
          type: 'literal' as const,
          value: i,
        })),
      };
      const wideRes = validateFormula(wideAst, 'MATERIAL_PURCHASE');
      expect(wideRes.valid).toBe(false);
      expect(wideRes.errors.some((e) => e.code === 'MAX_NODES_EXCEEDED')).toBe(true);
      expect(() => evaluateFormula(wideAst, {})).toThrow(CostFormulaEvaluationError);
    });

    it('rejects cyclic AST safely', () => {
      const cyclic: Record<string, unknown> = { type: 'unary', op: '-' };
      cyclic.arg = cyclic;
      const res = validateFormula(cyclic, 'MATERIAL_PURCHASE');
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.code === 'CYCLIC_AST')).toBe(true);
      expect(() => evaluateFormula(cyclic as unknown as CostFormulaAstNode, {})).toThrow(
        CostFormulaEvaluationError,
      );
    });

    it('rejects AST or vars containing __proto__, constructor, or prototype', () => {
      const jsonProto = JSON.parse(
        '{"type":"literal","value":1,"__proto__":{"polluted":true}}',
      );
      const res1 = validateFormula(jsonProto, 'MATERIAL_PURCHASE');
      expect(res1.valid).toBe(false);
      expect(res1.errors[0].code).toBe('FORBIDDEN_KEY');
      expect(() => evaluateFormula(jsonProto, {})).toThrow(CostFormulaEvaluationError);
      expect(() => formatFormula(jsonProto)).toThrow(CostFormulaEvaluationError);

      const customProto = {
        __proto__: { polluted: true },
        type: 'literal',
        value: 1,
      };
      expect(validateFormula(customProto, 'MATERIAL_PURCHASE').valid).toBe(false);
      expect(() =>
        evaluateFormula(customProto as unknown as CostFormulaAstNode, {}),
      ).toThrow(CostFormulaEvaluationError);

      const withConstructor = {
        type: 'literal',
        value: 1,
        constructor: { hack: true },
      };
      expect(validateFormula(withConstructor, 'MATERIAL_PURCHASE').valid).toBe(false);
      expect(() =>
        evaluateFormula(withConstructor as unknown as CostFormulaAstNode, {}),
      ).toThrow(CostFormulaEvaluationError);

      const protoVar: CostFormulaAstNode = { type: 'var', code: 'constructor' };
      expect(validateFormula(protoVar, 'MATERIAL_PURCHASE').valid).toBe(false);
      expect(() => evaluateFormula(protoVar, {})).toThrow(CostFormulaEvaluationError);

      const pollutedVars = JSON.parse('{"current_cost":100,"__proto__":{"x":1}}');
      expect(() =>
        evaluateFormula({ type: 'var', code: 'current_cost' }, pollutedVars),
      ).toThrow(CostFormulaEvaluationError);
    });

    it('emits dry-run warnings for unguarded division in custom AST', () => {
      const customAst: CostFormulaAstNode = {
        type: 'binary',
        op: '/',
        left: {
          type: 'binary',
          op: '+',
          left: {
            type: 'binary',
            op: '*',
            left: { type: 'var', code: 'stock_before' },
            right: { type: 'var', code: 'current_cost' },
          },
          right: {
            type: 'binary',
            op: '*',
            left: { type: 'var', code: 'receipt_qty' },
            right: { type: 'var', code: 'unit_price' },
          },
        },
        right: { type: 'var', code: 'receipt_qty' },
      };

      const res = validateFormula(customAst, 'MATERIAL_PURCHASE');
      expect(res.valid).toBe(true);
      expect(res.warnings.length).toBeGreaterThanOrEqual(1);
      expect(res.dryRunResults.some((d) => !d.ok)).toBe(true);
    });
  });

  describe('formatFormula', () => {
    it('formats templates and preserves precedence with minimal parentheses', () => {
      const wac = getTemplateByCode('WAC_EXCL_VAT')!;
      const formattedWac = formatFormula(wac.ast);
      expect(formattedWac).toContain('round(');
      expect(formattedWac).toContain('stock_before * current_cost');
      expect(formattedWac).toContain('shipping_fee_allocated');

      const precedenceAst: CostFormulaAstNode = {
        type: 'binary',
        op: '/',
        left: {
          type: 'binary',
          op: '-',
          left: { type: 'var', code: 'unit_price' },
          right: {
            type: 'binary',
            op: '+',
            left: { type: 'literal', value: 10 },
            right: { type: 'literal', value: 20 },
          },
        },
        right: {
          type: 'binary',
          op: '*',
          left: { type: 'var', code: 'conversion_factor' },
          right: { type: 'literal', value: 2 },
        },
      };
      expect(formatFormula(precedenceAst)).toBe(
        '(unit_price - (10 + 20)) / (conversion_factor * 2)',
      );
    });
  });
});
