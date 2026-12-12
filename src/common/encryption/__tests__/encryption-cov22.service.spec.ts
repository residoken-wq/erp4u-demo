import * as crypto from 'crypto';
import { EncryptionService } from '../encryption.service';

describe('EncryptionService (COV22)', () => {
  const prevKey = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  });

  afterAll(() => {
    if (prevKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = prevKey;
    }
  });

  it('returns empty/falsy plaintext unchanged without encrypting', () => {
    const service = new EncryptionService();
    expect(service.encrypt('')).toBe('');
    expect(service.encrypt(null as any)).toBeNull();
    expect(service.encrypt(undefined as any)).toBeUndefined();
  });

  it('encrypts with random IV and decrypts roundtrip including unicode text', () => {
    const service = new EncryptionService();
    const plaintext = 'Khách hàng Test 01 - test01@example.com - 0900000001';

    const enc1 = service.encrypt(plaintext);
    const enc2 = service.encrypt(plaintext);

    expect(enc1).not.toBe(plaintext);
    expect(enc1).not.toBe(enc2);
    expect(enc1.split(':')).toHaveLength(3);
    expect(service.decrypt(enc1)).toBe(plaintext);
    expect(service.decrypt(enc2)).toBe(plaintext);
  });

  it('returns non-string, empty, or non-3-part ciphertexts unchanged', () => {
    const service = new EncryptionService();

    expect(service.decrypt('')).toBe('');
    expect(service.decrypt(null as any)).toBeNull();
    expect(service.decrypt(undefined as any)).toBeUndefined();
    expect(service.decrypt(12345 as any)).toBe(12345);
    expect(service.decrypt('plaintext-without-colons')).toBe('plaintext-without-colons');
    expect(service.decrypt('part1:part2')).toBe('part1:part2');
    expect(service.decrypt('a:b:c:d')).toBe('a:b:c:d');
  });

  it('returns tampered or wrong-key ciphertext unchanged when authentication fails', () => {
    const service1 = new EncryptionService();
    const cipher = service1.encrypt('Sensitive Demo Payload');
    const [iv, authTag, encrypted] = cipher.split(':');

    // Tampered auth tag
    const badTag = (authTag[0] === 'a' ? 'b' : 'a') + authTag.slice(1);
    const tamperedTagCipher = `${iv}:${badTag}:${encrypted}`;
    expect(service1.decrypt(tamperedTagCipher)).toBe(tamperedTagCipher);

    // Malformed hex / invalid IV length throws inside try/catch and returns input
    expect(service1.decrypt('zzzz:yyyy:xxxx')).toBe('zzzz:yyyy:xxxx');

    // Wrong key cannot decrypt
    const currentKey = process.env.ENCRYPTION_KEY;
    let wrongKey = crypto.randomBytes(32).toString('hex');
    while (wrongKey === currentKey) {
      wrongKey = crypto.randomBytes(32).toString('hex');
    }
    process.env.ENCRYPTION_KEY = wrongKey;
    const service2 = new EncryptionService();
    expect(service2.decrypt(cipher)).toBe(cipher);
  });

  it('generateKey produces 64-char hex random keys', () => {
    const k1 = EncryptionService.generateKey();
    const k2 = EncryptionService.generateKey();

    expect(k1).toMatch(/^[0-9a-f]{64}$/);
    expect(k2).toMatch(/^[0-9a-f]{64}$/);
    expect(k1).not.toBe(k2);
  });
});
