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
    { label: '00:30 giờ VN', utcIso: '2026-11-30T17:30:00.000Z', expectedUtcDate: '2026-11-30', expectedVnDate: '2026-12-01' },
    { label: '06:59 giờ VN', utcIso: '2026-11-30T23:59:00.000Z', expectedUtcDate: '2026-11-30', expectedVnDate: '2026-12-01' },
    { label: '07:00 giờ VN', utcIso: '2026-12-01T00:00:00.000Z', expectedUtcDate: '2026-12-01', expectedVnDate: '2026-12-01' },
  ])(
    'giá trị thiếu (null/undefined/rỗng) lúc $label trả ngày UTC ($expectedUtcDate) thay vì ngày VN ($expectedVnDate)',
    ({ utcIso, expectedUtcDate, expectedVnDate }) => {
      jest.useFakeTimers().setSystemTime(new Date(utcIso));

      expect(normalizeDateOnly(undefined)).toBe(expectedUtcDate);
      expect(normalizeDateOnly(null)).toBe(expectedUtcDate);
      expect(normalizeDateOnly('')).toBe(expectedUtcDate);
      expect(todayVN()).toBe(expectedVnDate);
    },
  );

  it.each([
    { label: '00:30 giờ VN', utcIso: '2026-11-30T17:30:00.000Z', expectedUtcDate: '2026-11-30', expectedVnDate: '2026-12-01' },
    { label: '06:59 giờ VN', utcIso: '2026-11-30T23:59:00.000Z', expectedUtcDate: '2026-11-30', expectedVnDate: '2026-12-01' },
    { label: '07:00 giờ VN', utcIso: '2026-12-01T00:00:00.000Z', expectedUtcDate: '2026-12-01', expectedVnDate: '2026-12-01' },
  ])(
    'đối tượng Date ở $label bị lấy ngày UTC ($expectedUtcDate) thay vì ngày VN ($expectedVnDate)',
    ({ utcIso, expectedUtcDate, expectedVnDate }) => {
      const dateObj = new Date(utcIso);
      expect(normalizeDateOnly(dateObj)).toBe(expectedUtcDate);
      expect(toBusinessDate(dateObj)).toBe(expectedVnDate);
    },
  );

  it.each([
    { label: '00:30+07:00', iso: '2026-12-01T00:30:00+07:00', expectedUtcDate: '2026-11-30', expectedVnDate: '2026-12-01' },
    { label: '06:59+07:00', iso: '2026-12-01T06:59:00+07:00', expectedUtcDate: '2026-11-30', expectedVnDate: '2026-12-01' },
    { label: '07:00+07:00', iso: '2026-12-01T07:00:00+07:00', expectedUtcDate: '2026-12-01', expectedVnDate: '2026-12-01' },
  ])(
    'chuỗi ISO $label bị đổi sang ngày UTC ($expectedUtcDate) thay vì giữ ngày VN ($expectedVnDate)',
    ({ iso, expectedUtcDate, expectedVnDate }) => {
      expect(normalizeDateOnly(iso)).toBe(expectedUtcDate);
      expect(toBusinessDate(iso)).toBe(expectedVnDate);
    },
  );

  it.skip('BUG: normalizeDateOnly với giá trị thiếu, Date hoặc ISO timestamp phải trả ngày lịch VN (todayVN / toBusinessDate)', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-30T17:30:00.000Z')); // 00:30 giờ VN ngày 2026-12-01
    expect(normalizeDateOnly(undefined)).toBe(todayVN());
    expect(normalizeDateOnly(new Date('2026-11-30T23:59:00.000Z'))).toBe(toBusinessDate(new Date('2026-11-30T23:59:00.000Z')));
    expect(normalizeDateOnly('2026-12-01T06:59:00+07:00')).toBe(toBusinessDate('2026-12-01T06:59:00+07:00'));
  });
});
