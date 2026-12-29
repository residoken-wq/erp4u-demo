import {
  businessDateStartVN,
  dateBoundsVN,
  dateRangeVN,
  dayBoundsVN,
  monthBoundsVN,
  monthRangeVN,
  timestampVN,
  toBusinessDate,
  todayVN,
  yearBoundsVN,
} from '../business-date';

describe('businessDateStartVN', () => {
  it('uses midnight in Vietnam for a calendar date', () => {
    expect(businessDateStartVN('2027-01-05').toISOString()).toBe('2027-01-04T17:00:00.000Z');
  });

  it('preserves the instant of timestamps and Date objects', () => {
    const instant = new Date('2027-01-05T02:30:00.123Z');
    expect(businessDateStartVN('2027-01-05T09:30:00.123+07:00')).toEqual(instant);
    expect(businessDateStartVN(instant)).toEqual(instant);
  });

  it.each(['', '05/01/2027', '2027-02-30', '2027-13-01', '2027-02-30T12:00:00Z', new Date(NaN)])(
    'rejects %s',
    input => expect(() => businessDateStartVN(input)).toThrow(RangeError),
  );
});

describe('todayVN', () => {
  it.each([
    ['2027-12-31T16:59:59.999Z', '2027-12-31'],
    ['2027-12-31T17:00:00.000Z', '2028-01-01'], // 00:00 VN
    ['2027-12-31T23:59:00.000Z', '2028-01-01'], // 06:59 VN
    ['2028-01-01T00:00:00.000Z', '2028-01-01'], // 07:00 VN
  ])('converts %s to %s', (timestamp, expected) => {
    expect(todayVN(new Date(timestamp))).toBe(expected);
  });
});

describe('toBusinessDate', () => {
  it.each([
    ['2028-02-29', '2028-02-29'],
    ['2028-02-29T17:00:00Z', '2028-03-01'],
    ['2028-03-01T00:00:00+07:00', '2028-03-01'],
    ['2028-03-01T00:30:00+08:00', '2028-02-29'],
    ['2028-02-29T16:00:00-01:00', '2028-03-01'],
    ['2028-02-29T16:59:59.999999Z', '2028-02-29'],
    [new Date('2028-02-29T17:00:00Z'), '2028-03-01'],
  ])('converts %s to %s', (input, expected) => {
    expect(toBusinessDate(input)).toBe(expected);
  });

  it.each([
    '2027-02-29',
    '2027-02-29T00:00:00Z',
    '2028-13-01',
    '2028-02-29T12:00:00',
    '2028-02-29T12:00:00+07:60',
    '2028-2-29',
    new Date(NaN),
  ])('rejects %s', (input) => {
    expect(() => toBusinessDate(input)).toThrow(RangeError);
  });
});

describe('monthRangeVN', () => {
  it('returns the half-open bounds of leap-year February', () => {
    expect(monthRangeVN('2028-02')).toEqual({
      dates: { start: '2028-02-01', nextStart: '2028-03-01' },
      timestamps: {
        start: new Date('2028-01-31T17:00:00Z'),
        nextStart: new Date('2028-02-29T17:00:00Z'),
      },
    });
  });

  it('rolls December over into the next year', () => {
    expect(monthRangeVN('2028-12')).toEqual({
      dates: { start: '2028-12-01', nextStart: '2029-01-01' },
      timestamps: {
        start: new Date('2028-11-30T17:00:00Z'),
        nextStart: new Date('2028-12-31T17:00:00Z'),
      },
    });
  });

  it.each(['2028-00', '2028-13', '2028-2', '2028-02-01'])('rejects %s', (month) => {
    expect(() => monthRangeVN(month)).toThrow(RangeError);
  });
});

describe('dateRangeVN', () => {
  it('converts both dates to midnight in Vietnam', () => {
    expect(dateRangeVN('2028-02-29', '2028-03-01')).toEqual({
      dates: { start: '2028-02-29', nextStart: '2028-03-01' },
      timestamps: {
        start: new Date('2028-02-28T17:00:00Z'),
        nextStart: new Date('2028-02-29T17:00:00Z'),
      },
    });
  });

  it.each(['2028-02-29', '2028-02-28', '2028-02-30'])('rejects end bound %s', (nextStart) => {
    expect(() => dateRangeVN('2028-02-29', nextStart)).toThrow(RangeError);
  });
});

describe('dayBoundsVN, monthBoundsVN & yearBoundsVN (TZ-independent)', () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });

  describe.each(['UTC', 'Asia/Ho_Chi_Minh'])('when process.env.TZ = %s', (tz) => {
    beforeEach(() => {
      process.env.TZ = tz;
    });

    it('computes month bounds for January, leap-year February, non-leap February, and December', () => {
      expect(monthBoundsVN(2026, 1)).toEqual({
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        start: new Date('2025-12-31T17:00:00.000Z'),
        end: new Date('2026-01-31T16:59:59.999Z'),
      });
      expect(monthBoundsVN(2028, 2)).toEqual({
        startDate: '2028-02-01',
        endDate: '2028-02-29',
        start: new Date('2028-01-31T17:00:00.000Z'),
        end: new Date('2028-02-29T16:59:59.999Z'),
      });
      expect(monthBoundsVN(2026, 2)).toEqual({
        startDate: '2026-02-01',
        endDate: '2026-02-28',
        start: new Date('2026-01-31T17:00:00.000Z'),
        end: new Date('2026-02-28T16:59:59.999Z'),
      });
      expect(monthBoundsVN('2026-12')).toEqual({
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        start: new Date('2026-11-30T17:00:00.000Z'),
        end: new Date('2026-12-31T16:59:59.999Z'),
      });
      expect(yearBoundsVN(2026)).toEqual({
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        start: new Date('2025-12-31T17:00:00.000Z'),
        end: new Date('2026-12-31T16:59:59.999Z'),
      });
    });

    it('keeps 23:30 VN on the same day and prevents 00:30 VN from falling into the previous day', () => {
      const dec31Bounds = dayBoundsVN('2026-12-31');
      const dec01Bounds = dayBoundsVN('2026-12-01');
      const nov30Bounds = dayBoundsVN('2026-11-30');

      const at2330Vn = new Date('2026-12-31T23:30:00.000+07:00');
      expect(at2330Vn.getTime()).toBeGreaterThanOrEqual(dec31Bounds.start.getTime());
      expect(at2330Vn.getTime()).toBeLessThanOrEqual(dec31Bounds.end.getTime());

      const at0030Vn = new Date('2026-12-01T00:30:00.000+07:00');
      expect(at0030Vn.getTime()).toBeGreaterThanOrEqual(dec01Bounds.start.getTime());
      expect(at0030Vn.getTime()).toBeLessThanOrEqual(dec01Bounds.end.getTime());
      expect(at0030Vn.getTime()).toBeGreaterThan(nov30Bounds.end.getTime());
    });

    it('formats timestampVN in Vietnam UTC+7 across year rollover boundary', () => {
      expect(timestampVN(new Date('2026-12-31T16:59:59.000Z'))).toBe('20261231235959');
      expect(timestampVN(new Date('2026-12-31T18:00:00.000Z'))).toBe('20270101010000');
    });

    it('supports dateBoundsVN and rejects invalid inputs', () => {
      expect(dateBoundsVN('2028-02-28', '2028-02-29')).toEqual({
        startDate: '2028-02-28',
        endDate: '2028-02-29',
        start: new Date('2028-02-27T17:00:00.000Z'),
        end: new Date('2028-02-29T16:59:59.999Z'),
      });
      expect(() => dateBoundsVN('2028-03-01', '2028-02-29')).toThrow(RangeError);
      expect(() => monthBoundsVN(2026, 13)).toThrow(RangeError);
      expect(() => yearBoundsVN('202a')).toThrow(RangeError);
    });
  });
});
