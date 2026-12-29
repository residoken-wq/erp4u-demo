import { resolveContractCode } from '../contract.helper';

describe('resolveContractCode', () => {
  it('uses Vietnam year at 2026-12-31T18:00:00Z (01:00 VN 2027-01-01)', () => {
    const rolloverInstant = new Date('2026-12-31T18:00:00Z');
    expect(resolveContractCode(42, null, null, rolloverInstant)).toBe('TLG/2027-42');
  });

  it('keeps saved contract code or valid proposed code', () => {
    const rolloverInstant = new Date('2026-12-31T18:00:00Z');
    expect(resolveContractCode(42, 'TLG/2026-42', null, rolloverInstant)).toBe('TLG/2026-42');
    expect(resolveContractCode(42, null, 'TLG/2027-42', rolloverInstant)).toBe('TLG/2027-42');
  });
});
