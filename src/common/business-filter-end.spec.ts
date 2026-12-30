import { businessDateStartVN, businessFilterEndVN } from './business-date';

describe('VN calendar filters', () => {
  it('includes the last day through the instant before next midnight', () => {
    expect(businessDateStartVN('2026-12-01').toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(businessFilterEndVN('2026-12-31')).toEqual({
      operator: '<', bound: new Date('2026-12-31T17:00:00Z'),
    });
  });

  it('keeps an explicit timestamp inclusive', () => {
    expect(businessFilterEndVN('2026-12-01T01:30:00+07:00')).toEqual({
      operator: '<=', bound: new Date('2026-11-30T18:30:00Z'),
    });
  });
});
