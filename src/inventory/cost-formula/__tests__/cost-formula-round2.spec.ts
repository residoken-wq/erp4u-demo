import { evaluateVersionForItem } from '../cost-formula-apply.helper';

describe('ROUND-PAYROLL-COST mục 9: giá vốn 2 số lẻ khi công thức không làm tròn', () => {
  const run = (value: number) =>
    evaluateVersionForItem({
      version: {
        id: 1, ast_json: { type: 'literal', value }, rounding_mode: 'NONE',
        zero_div_policy: 'FALLBACK_CURRENT', formula: { code: 'T', name: 'Demo', target_scope: 'MATERIAL_PURCHASE' },
      } as any,
      scope: 'MATERIAL_PURCHASE',
      itemCode: 'VT-DEMO-01',
      vars: { current_cost: 0 },
      rawStockBefore: 0,
    });

  it('(2×10000 + 10001)/3 → 10000,33 ở cả cost_after và unit_cost', () => {
    const r = run((2 * 10000 + 10001) / 3);
    expect(r.costAfter).toBe(10000.33);
    expect(r.unitCost).toBe(10000.33);
    expect(Math.round(3 * r.unitCost * 100) / 100).toBe(30000.99);
  });

  it('ca lẻ khác: 12345,678 → 12345,68', () => {
    const r = run(12345.678);
    expect(r.costAfter).toBe(12345.68);
    expect(r.unitCost).toBe(12345.68);
  });

  it('số chẵn không đổi', () => {
    const r = run(10000);
    expect(r.costAfter).toBe(10000);
    expect(r.unitCost).toBe(10000);
  });
});
