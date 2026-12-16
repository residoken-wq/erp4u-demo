import { resolveTrustProxy } from '../configure-app';

describe('resolveTrustProxy (TRUST_PROXY)', () => {
  it('mặc định 1 hop khi không đặt', () => {
    expect(resolveTrustProxy(undefined)).toBe(1);
    expect(resolveTrustProxy('  ')).toBe(1);
  });
  it('nhận số hop', () => {
    expect(resolveTrustProxy('2')).toBe(2);
    expect(resolveTrustProxy('0')).toBe(0);
  });
  it('nhận true/false', () => {
    expect(resolveTrustProxy('TRUE')).toBe(true);
    expect(resolveTrustProxy('false')).toBe(false);
  });
  it('giữ danh sách subnet tin cậy', () => {
    expect(resolveTrustProxy(' loopback, 10.0.0.0/8 ')).toBe('loopback, 10.0.0.0/8');
  });
});
