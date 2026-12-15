import { randomCodeSuffix } from '../document-code.util';

describe('randomCodeSuffix', () => {
  it('returns 6 unambiguous upper-case characters by default', () => {
    const code = randomCodeSuffix();
    expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  });

  it('varies between calls and honours custom length', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) seen.add(randomCodeSuffix());
    expect(seen.size).toBe(200);
    expect(randomCodeSuffix(8)).toHaveLength(8);
  });
});
