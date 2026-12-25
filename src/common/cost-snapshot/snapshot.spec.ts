import { costPart, readCostSnapshot, snapshot } from './snapshot';

describe('cost snapshots', () => {
  it('reads null, the legacy v2 material standard and v3 without changing their meaning', () => {
    expect(readCostSnapshot(null)).toBeNull();
    const old = { version: 2, captured_at: new Date().toISOString(), standard_unit_cost: 8,
      standard_material_unit_cost: null };
    expect(readCostSnapshot(old)).toEqual(old);
    const current = snapshot('POS', new Date(), 1, 3, 3, 0, []);
    expect(readCostSnapshot(JSON.parse(JSON.stringify(current)))).toEqual(current);
    expect(readCostSnapshot({ version: 4 })).toBeNull();
  });

  it('distinguishes unavailable prices from explicit numeric and decimal zero', () => {
    for (const missing of [null, undefined, '', ' ', NaN]) {
      expect(costPart('MATERIAL', 1, 2, missing)).toMatchObject({ unit_price: null, amount: null, estimated: true });
    }
    for (const zero of [0, '0.00']) {
      expect(costPart('MATERIAL', 1, 2, zero)).toMatchObject({ unit_price: 0, amount: 0, estimated: false });
    }
  });

  it('marks a missing production breakdown instead of reporting free production', () => {
    expect(snapshot('SO_CONFIRMATION', new Date(), null, 4, 1, null, []).components).toMatchObject([
      { type: 'STOCK', quantity: 1, amount: null, estimated: true },
      { type: 'PRODUCTION', quantity: 3, amount: null, estimated: true },
    ]);
  });
});
