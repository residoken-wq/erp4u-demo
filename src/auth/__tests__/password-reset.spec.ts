import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import { MemoryRateLimitStore } from '../../common/security/rate-limit/memory-rate-limit.store';
import { RateLimitService } from '../../common/security/rate-limit';
import { DemoModeService } from '../../common/services/demo-mode.service';
import { EmailService } from '../../common/services/email.service';
import { TenantConfigService } from '../../common/tenancy/tenant-config.service';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { ActivityLog } from '../../system/entities/activity-log.entity';
import { UsersService } from '../../users/users.service';
import { PasswordResetService } from '../password-reset.service';

describe('Password reset', () => {
  const accountEmail = 'demo01@example.com';
  const newPassword = 'Demo Reset Password 01';
  const request = { ip: '192.0.2.1' };
  let store: MemoryRateLimitStore;
  let service: PasswordResetService;
  let row: {
    id: number; email: string; is_active: boolean; password?: string;
    password_reset_hash: string | null; password_reset_expires_at: Date | null; session_version: number;
  };
  let mail: { isSmtpConfigured: jest.Mock; sendConfidentialMail: jest.Mock };
  let repo: { find: jest.Mock; findOne: jest.Mock; update: jest.Mock; createQueryBuilder: jest.Mock };
  let audit: jest.Mock;
  let select: { where: jest.Mock; setLock: jest.Mock };

  beforeEach(() => {
    row = {
      id: 1, email: accountEmail, is_active: true,
      password_reset_hash: null, password_reset_expires_at: null, session_version: 0,
    };
    mail = { isSmtpConfigured: jest.fn().mockResolvedValue(true), sendConfidentialMail: jest.fn() };
    let lookupHash: string;
    let changes: Record<string, unknown>;
    select = {
      where: jest.fn(({ password_reset_hash }) => { lookupHash = password_reset_hash; return select; }),
      setLock: jest.fn().mockReturnThis(),
    };
    Object.assign(select, {
      addSelect: jest.fn().mockReturnThis(),
      getOne: jest.fn(async () => row.is_active && row.password_reset_hash === lookupHash ? row : null),
    });
    const update = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn(fields => { changes = fields; return update; }),
      where: jest.fn().mockReturnThis(),
      callListeners: jest.fn().mockReturnThis(),
      execute: jest.fn(async () => Object.assign(row, changes, { session_version: row.session_version + 1 })),
    };
    repo = {
      find: jest.fn(async () => row.is_active ? [row] : []),
      findOne: jest.fn(async () => row),
      update: jest.fn(async (_, fields) => Object.assign(row, fields)),
      createQueryBuilder: jest.fn(alias => alias ? select : update),
    };
    audit = jest.fn();
    const manager = { getRepository: () => repo, insert: audit };
    const dataSource = { ...manager, transaction: async work => work(manager) };
    store = new MemoryRateLimitStore();
    service = new PasswordResetService(
      dataSource as unknown as DataSource,
      mail as unknown as EmailService,
      { isDemoMode: () => false } as DemoModeService,
      { get: async () => 'https://erp.example.com' } as unknown as TenantConfigService,
      new RateLimitService(store),
    );
  });

  afterEach(() => store.onModuleDestroy());

  const waitForBackground = () => new Promise<void>(resolve => setImmediate(resolve));

  async function issue(): Promise<string> {
    await service.requestReset(accountEmail, request);
    await waitForBackground();
    const text = mail.sendConfidentialMail.mock.lastCall?.[2] as string;
    const url = new URL(text.split('\n')[1]);
    expect(url.pathname).toBe('/reset-password');
    expect(url.search).toBe('');
    return new URLSearchParams(url.hash.slice(1)).get('token')!;
  }

  it('returns identical responses for existing, unknown and inactive accounts', async () => {
    const known = await service.requestReset(' DEMO01@EXAMPLE.COM ', request);
    const unknown = await service.requestReset('unknown@example.com', request);
    await waitForBackground();
    row.is_active = false;
    const inactive = await service.requestReset(accountEmail, request);
    await waitForBackground();
    expect(unknown).toEqual(known);
    expect(inactive).toEqual(known);
    expect(mail.sendConfidentialMail).toHaveBeenCalledTimes(1);
    expect(mail.sendConfidentialMail.mock.calls[0][0]).toBe(accountEmail);
  });

  it('stores a tenant-bound SHA-256 hash of a 256-bit token and replaces older tokens', async () => {
    const started = Date.now();
    const oldToken = await issue();
    expect(oldToken).toMatch(/^[0-9a-f]{64}$/);
    expect(row.password_reset_hash).toBe(createHash('sha256')
      .update(JSON.stringify([TenantContext.current().tenantId, oldToken])).digest('hex'));
    expect(row.password_reset_expires_at!.getTime()).toBeGreaterThan(started);
    expect(row.password_reset_expires_at!.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    const newToken = await issue();
    expect(newToken).not.toBe(oldToken);
    await expect(service.reset(oldToken, newPassword, request)).rejects.toMatchObject({ status: 400 });
    await TenantContext.run({ tenantId: 'other', schema: 'tenant_other' }, async () => {
      await expect(service.reset(newToken, newPassword, request)).rejects.toMatchObject({ status: 400 });
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it('rejects an expired token and retains the current password and session version', async () => {
    const token = await issue();
    row.password_reset_expires_at = new Date(Date.now() - 1);
    await expect(service.reset(token, newPassword, request)).rejects.toMatchObject({ status: 400 });
    expect(row.password).toBeUndefined();
    expect(row.session_version).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it('enforces password policy, consumes the token once, audits and revokes old sessions', async () => {
    const users = new UsersService(repo as any, {} as any, {} as any, {} as any, {} as any);
    const token = await issue();
    await expect(users.resolveSessionUser(row.id, 0)).resolves.toMatchObject({ id: row.id });
    await expect(service.reset(token, 'short', request)).rejects.toMatchObject({ status: 400 });
    await expect(service.reset(token, newPassword, request)).resolves.toHaveProperty('message');
    expect(await bcrypt.compare(newPassword, row.password!)).toBe(true);
    expect(row.password_reset_hash).toBeNull();
    expect(row.password_reset_expires_at).toBeNull();
    expect(select.setLock).toHaveBeenCalledWith('pessimistic_write');
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(ActivityLog, expect.objectContaining({
      action: 'PASSWORD_RESET', user_id: row.id,
    }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain(token);
    expect(JSON.stringify(audit.mock.calls)).not.toContain(row.password);
    await expect(users.resolveSessionUser(row.id)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(users.resolveSessionUser(row.id, 1)).resolves.toMatchObject({ id: row.id });
    await expect(service.reset(token, newPassword, request)).rejects.toMatchObject({ status: 400 });
  });

  it('limits normalized email across IPs and limits IP across email addresses', async () => {
    for (let i = 1; i <= 5; i++) {
      await service.requestReset(' DEMO01@EXAMPLE.COM ', { ip: `192.0.2.${i}` });
    }
    await expect(service.requestReset(accountEmail, { ip: '192.0.2.6' })).rejects.toMatchObject({ status: 429 });
    for (let i = 1; i <= 20; i++) {
      await service.requestReset(`unknown${i}@example.com`, { ip: '192.0.2.50' });
    }
    await expect(service.requestReset('unknown21@example.com', { ip: '192.0.2.50' }))
      .rejects.toMatchObject({ status: 429 });
    await waitForBackground();
  });

  it('reports unavailable and gives the generic response without issuing when SMTP is missing', async () => {
    mail.isSmtpConfigured.mockResolvedValue(false);
    await expect(service.availability()).resolves.toEqual({ available: false });
    const known = await service.requestReset(accountEmail, request);
    expect(known).toEqual(await service.requestReset('unknown@example.com', request));
    await waitForBackground();
    expect(repo.find).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
    expect(mail.sendConfidentialMail).not.toHaveBeenCalled();
  });

  it('performs dummy bcrypt work on invalid or expired tokens to equalize timing (F-05)', async () => {
    const hashSpy = jest.spyOn(bcrypt, 'hash');
    const unknownToken = 'a'.repeat(64);
    await expect(service.reset(unknownToken, newPassword, request)).rejects.toMatchObject({ status: 400 });
    expect(hashSpy).toHaveBeenCalledWith(newPassword, 10);

    hashSpy.mockClear();
    const validToken = await issue();
    row.password_reset_expires_at = new Date(Date.now() - 1000);
    await expect(service.reset(validToken, newPassword, request)).rejects.toMatchObject({ status: 400 });
    expect(hashSpy).toHaveBeenCalledWith(newPassword, 10);
    hashSpy.mockRestore();
  });
});
