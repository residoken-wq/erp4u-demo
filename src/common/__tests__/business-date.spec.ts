import { dateRangeVN, monthRangeVN, toBusinessDate, todayVN } from '../business-date';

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
