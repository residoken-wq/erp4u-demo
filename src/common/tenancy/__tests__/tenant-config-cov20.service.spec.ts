import { TenantConfigService, isEncryptedValue, isSecretConfigKey } from '../tenant-config.service';
import { TenantContext } from '../tenant-context';

describe('TenantConfigService (cov20 rejection & boundary cases)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.COV20_ENV_KEY;
  });

  it('isSecretConfigKey and isEncryptedValue handle edge inputs', () => {
    expect(isSecretConfigKey('')).toBe(false);
    expect(isSecretConfigKey('smtp_pass')).toBe(true);
    expect(isSecretConfigKey('MY_CUSTOM_API_KEY')).toBe(true);
    expect(isSecretConfigKey('APP_NAME')).toBe(false);

    expect(isEncryptedValue(null)).toBe(false);
    expect(isEncryptedValue('plain-text')).toBe(false);
    expect(isEncryptedValue('a:b')).toBe(false);
    expect(isEncryptedValue(`${'a'.repeat(24)}:${'b'.repeat(32)}:deadbeef`)).toBe(true);
  });

  it('getRequired returns value when present and throws without leaking value when missing', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ key: 'COMPANY_NAME', value: 'Cong ty Demo 01' }),
    };
    const dataSource: any = { getRepository: jest.fn(() => repo) };
    const service = new TenantConfigService(dataSource);

    await expect(service.getRequired('COMPANY_NAME')).resolves.toBe('Cong ty Demo 01');

    repo.findOne.mockResolvedValueOnce({ key: 'EMPTY_KEY', value: '' });
    await expect(service.getRequired('EMPTY_KEY', { fallbackToEnv: false })).rejects.toThrow(
      'Missing required tenant configuration "EMPTY_KEY" for tenant "default"',
    );
  });

  it('getMany returns cached values, batch-reads missing keys, and handles env fallback only on default tenant', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ key: 'K1', value: 'v1' }),
      find: jest.fn().mockResolvedValue([{ key: 'K2', value: 'v2' }]),
    };
    const configService: any = {
      get: jest.fn((k: string) => (k === 'K3' ? 42 : undefined)),
    };
    process.env.COV20_ENV_KEY = 'from-proc-env';
    const dataSource: any = { getRepository: jest.fn(() => repo) };
    const service = new TenantConfigService(dataSource, undefined, configService);

    await expect(service.get('K1')).resolves.toBe('v1');
    const res = await service.getMany(['K1', 'K2', 'K3', 'K4'], {
      envKeyMap: { K4: 'COV20_ENV_KEY' },
    });
    expect(res).toEqual({
      K1: 'v1',
      K2: 'v2',
      K3: '42',
      K4: 'from-proc-env',
    });
    expect(repo.find).toHaveBeenCalledTimes(1);

    await TenantContext.run({ tenantId: 'tenant_demo_01', schema: 'tenant_demo_01' }, async () => {
      repo.find.mockResolvedValueOnce([]);
      const nonDefault = await service.getMany(['K3', 'K4'], {
        envKeyMap: { K4: 'COV20_ENV_KEY' },
      });
      expect(nonDefault).toEqual({ K3: undefined, K4: undefined });
    });
  });

  it('readFromDb and readManyFromDb log warnings and fall back cleanly on DB errors', async () => {
    const repo = {
      findOne: jest.fn().mockRejectedValue(new Error('db read failed')),
      find: jest.fn().mockRejectedValue(new Error('db batch failed')),
    };
    const dataSource: any = { getRepository: jest.fn(() => repo) };
    const service = new TenantConfigService(dataSource);

    await expect(service.get('MISSING_DB_KEY', { fallbackToEnv: false })).resolves.toBeUndefined();
    await expect(service.getMany(['A', 'B'], { fallbackToEnv: false })).resolves.toEqual({
      A: undefined,
      B: undefined,
    });
  });

  it('set throws without DataSource and updates description + encrypts secret values', async () => {
    const noDsService = new TenantConfigService();
    await expect(noDsService.set('ANY', 'val')).rejects.toThrow('DataSource is not available');

    const existing = { key: 'SMTP_PASS', value: 'old', description: 'old desc' };
    const repo = {
      findOne: jest.fn().mockResolvedValue(existing),
      create: jest.fn((d) => d),
      save: jest.fn(async (d) => d),
    };
    const encryptionService: any = {
      encrypt: jest.fn((v: string) => `${'0'.repeat(24)}:${'f'.repeat(32)}:${Buffer.from(v).toString('hex')}`),
      decrypt: jest.fn(() => 'decrypted'),
    };
    const dataSource: any = { getRepository: jest.fn(() => repo) };
    const service = new TenantConfigService(dataSource, encryptionService);

    await service.set('SMTP_PASS', 'secret-123', { description: 'updated desc' });
    expect(encryptionService.encrypt).toHaveBeenCalledWith('secret-123');
    expect(existing.description).toBe('updated desc');
    expect(repo.save).toHaveBeenCalledWith(existing);
  });

  it('invalidateCache supports clearing all tenants, a single tenant, and a specific key', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ key: 'ALPHA', value: '1' }),
    };
    const dataSource: any = { getRepository: jest.fn(() => repo) };
    const service = new TenantConfigService(dataSource);

    await service.get('ALPHA');
    await TenantContext.run({ tenantId: 't2', schema: 't2' }, async () => {
      repo.findOne.mockResolvedValueOnce({ key: 'BETA', value: '2' });
      await service.get('BETA');
    });

    service.invalidateCache('t2', 'NON_EXISTENT');
    service.invalidateCache('t2');
    service.invalidateCache('unknown-tenant');
    service.invalidateCache();

    repo.findOne.mockResolvedValueOnce({ key: 'ALPHA', value: 'updated' });
    await expect(service.get('ALPHA')).resolves.toBe('updated');
  });

  it('decryptIfNeeded returns input as-is when empty, missing encryptionService, or plaintext', () => {
    const noEnc = new TenantConfigService();
    expect(noEnc.decryptIfNeeded('')).toBe('');
    expect(noEnc.decryptIfNeeded('plain')).toBe('plain');

    const enc: any = { decrypt: jest.fn(() => 'secret') };
    const withEnc = new TenantConfigService(undefined, enc);
    expect(withEnc.decryptIfNeeded('not-encrypted')).toBe('not-encrypted');
    expect(enc.decrypt).not.toHaveBeenCalled();

    const cipher = `${'a'.repeat(24)}:${'b'.repeat(32)}:abcd`;
    expect(withEnc.decryptIfNeeded(cipher)).toBe('secret');
  });
});
