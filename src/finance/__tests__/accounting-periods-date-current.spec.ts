import { normalizeDateOnly } from '../accounting-periods.service';
import { toBusinessDate, todayVN } from '../../common/business-date';

describe('AccountingPeriods normalizeDateOnly — Current Behavior (TEST-COV13)', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('giữ nguyên chuỗi ngày thuần YYYY-MM-DD hợp lệ', () => {
    expect(normalizeDateOnly('2026-12-01')).toBe('2026-12-01');
    expect(normalizeDateOnly(' 2026-11-30 ')).toBe('2026-11-30');
    expect(toBusinessDate('2026-12-01')).toBe('2026-12-01');
  });

  it.each([
    { label: '00:30 giờ VN', utcIso: '2026-11-30T17:30:00.000Z', expectedVnDate: '2026-12-01' },
    { label: '06:30 giờ VN', utcIso: '2026-11-30T23:30:00.000Z', expectedVnDate: '2026-12-01' },
    { label: '07:00 giờ VN', utcIso: '2026-12-01T00:00:00.000Z', expectedVnDate: '2026-12-01' },
  ])(
    'giá trị thiếu (null/undefined/rỗng) lúc $label trả ngày VN ($expectedVnDate)',
    ({ utcIso, expectedVnDate }) => {
      jest.useFakeTimers().setSystemTime(new Date(utcIso));

      expect(normalizeDateOnly(undefined)).toBe(expectedVnDate);
      expect(normalizeDateOnly(null)).toBe(expectedVnDate);
      expect(normalizeDateOnly('')).toBe(expectedVnDate);
      expect(todayVN()).toBe(expectedVnDate);
    },
  );

  it.each([
    { label: '00:30 giờ VN', utcIso: '2026-11-30T17:30:00.000Z', expectedVnDate: '2026-12-01' },
    { label: '06:30 giờ VN', utcIso: '2026-11-30T23:30:00.000Z', expectedVnDate: '2026-12-01' },
    { label: '07:00 giờ VN', utcIso: '2026-12-01T00:00:00.000Z', expectedVnDate: '2026-12-01' },
  ])(
    'đối tượng Date ở $label trả ngày VN ($expectedVnDate)',
    ({ utcIso, expectedVnDate }) => {
      const dateObj = new Date(utcIso);
      expect(normalizeDateOnly(dateObj)).toBe(expectedVnDate);
      expect(toBusinessDate(dateObj)).toBe(expectedVnDate);
    },
  );

  it.each([
    { label: '00:30+07:00', iso: '2026-12-01T00:30:00+07:00', expectedVnDate: '2026-12-01' },
    { label: '06:59+07:00', iso: '2026-12-01T06:59:00+07:00', expectedVnDate: '2026-12-01' },
    { label: '07:00+07:00', iso: '2026-12-01T07:00:00+07:00', expectedVnDate: '2026-12-01' },
  ])(
    'chuỗi ISO $label trả ngày VN ($expectedVnDate)',
    ({ iso, expectedVnDate }) => {
      expect(normalizeDateOnly(iso)).toBe(expectedVnDate);
      expect(toBusinessDate(iso)).toBe(expectedVnDate);
    },
  );

});
