import { parsePositiveReceiptUnits } from '../inventory.service';

describe('parsePositiveReceiptUnits', () => {
  it.each([[2, 200], [0.01, 1], [1.15, 115], [2.5, 250]])(
    'converts %p to hundredths',
    (quantity, units) => {
      expect(parsePositiveReceiptUnits(quantity)).toBe(units);
    },
  );

  it.each(['2', '2.00', '', 'abc', null, undefined, true, 0, -1, 1.234, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    'rejects %p',
    (quantity) => {
      expect(() => parsePositiveReceiptUnits(quantity)).toThrow(
        'Số lượng nhập phải dương và có tối đa hai chữ số thập phân',
      );
    },
  );
});
