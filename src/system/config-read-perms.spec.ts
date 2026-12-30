import { getConfigReadPerms } from './system.controller';

const has = (key: string, module: string, action: string) =>
  (getConfigReadPerms(key) || []).some((p) => p.module === module && p.action === action);

describe('getConfigReadPerms - ma tran quyen doc cau hinh', () => {
  it('COST_FORMULA_VAT_MODE doc duoc voi COST_FORMULA view hoac SYSTEM view', () => {
    expect(has('COST_FORMULA_VAT_MODE', 'COST_FORMULA', 'view')).toBe(true);
    expect(has('COST_FORMULA_VAT_MODE', 'SYSTEM', 'view')).toBe(true);
  });
  it('COST_FORMULA_VAT_MODE khong mo cho quyen khac (SALES, HR)', () => {
    expect(has('COST_FORMULA_VAT_MODE', 'SALES', 'view')).toBe(false);
    expect(has('COST_FORMULA_VAT_MODE', 'HR', 'view')).toBe(false);
  });
  it('khoa khac khong nhan them COST_FORMULA view', () => {
    expect(has('SOME_OTHER_KEY', 'COST_FORMULA', 'view')).toBe(false);
    expect(has('SOME_OTHER_KEY', 'SYSTEM', 'view')).toBe(true);
  });
});
