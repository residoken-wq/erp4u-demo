import { BadRequestException } from '@nestjs/common';
import { normalizeMinStock, withNormalizedMinStock } from './min-stock.util';

describe('normalizeMinStock', () => {
  it('giữ undefined, chuỗi rỗng và null', () => {
    expect(normalizeMinStock(undefined)).toBeUndefined();
    expect(normalizeMinStock(null)).toBeNull();
    expect(normalizeMinStock('')).toBeNull();
    expect(normalizeMinStock('   ')).toBeNull();
  });

  it('nhận số không âm tối đa 2 số lẻ, kể cả 0', () => {
    expect(normalizeMinStock(0)).toBe(0);
    expect(normalizeMinStock('0')).toBe(0);
    expect(normalizeMinStock('12.5')).toBe(12.5);
    expect(normalizeMinStock(3.25)).toBe(3.25);
    expect(normalizeMinStock(' 7 ')).toBe(7);
  });

  it.each([-1, '-1', 'abc', '1,5', '1.234', 1.234, NaN, Infinity, true, {}, [], 1e20])(
    'từ chối %p bằng BadRequestException',
    (bad) => {
      expect(() => normalizeMinStock(bad)).toThrow(BadRequestException);
    },
  );

  it('withNormalizedMinStock không sửa object gốc và bỏ trường khi undefined', () => {
    const src = { name: 'A', min_stock: '' };
    expect(withNormalizedMinStock(src)).toEqual({ name: 'A', min_stock: null });
    expect(src.min_stock).toBe('');
    expect(withNormalizedMinStock({ name: 'A', min_stock: undefined })).toEqual({ name: 'A' });
    expect(withNormalizedMinStock({ name: 'A' })).toEqual({ name: 'A' });
  });
});
