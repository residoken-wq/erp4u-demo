import { customerPhoneHash } from '../customer-phone-hash';

describe('customerPhoneHash', () => {
  it('returns the same SHA-256 hex digest for equivalent phone numbers', () => {
    const hash = customerPhoneHash('0901 234 567');

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(customerPhoneHash('+84901234567')).toBe(hash);
    expect(customerPhoneHash('84901234567')).toBe(hash);
    expect(customerPhoneHash('0900000001')).not.toBe(hash);
  });

  it.each([null, undefined, '', '  ', '()-'])('returns null for %p', (phone) => {
    expect(customerPhoneHash(phone)).toBeNull();
  });
});
