import { smartParseVietnameseAddress } from '../ghtk.service';

describe('smartParseVietnameseAddress (heuristic fallback)', () => {
  it('extracts ward/district/province from comma-less addresses', () => {
    const parsed: any = smartParseVietnameseAddress('10 Lê Lợi Phường Bến Nghé Quận 1 Hồ Chí Minh');
    expect(parsed.ward).toBe('Phường Bến Nghé');
    expect(parsed.district).toBe('Quận 1');
    expect(parsed.province).toBe('Hồ Chí Minh');
  });

  it('keeps comma-separated parsing unchanged', () => {
    const parsed: any = smartParseVietnameseAddress('10 Đường Test, Phường 1, Quận 1, Hồ Chí Minh');
    expect(parsed.province).toBe('Hồ Chí Minh');
    expect(parsed.district).toBe('Quận 1');
    expect(parsed.ward).toBe('Phường 1');
  });

  it('does not treat a literal backslash as whitespace', () => {
    const parsed: any = smartParseVietnameseAddress('10 Đường Test, Xã Test An, Huyện Test Bình, Long An');
    expect(parsed.province).toBe('Long An');
    expect(String(parsed.street || '')).not.toContain(String.fromCharCode(92));
  });
});
