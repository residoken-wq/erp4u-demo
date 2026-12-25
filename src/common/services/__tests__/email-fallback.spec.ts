import * as nodemailer from 'nodemailer';
import { EmailService } from '../email.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const OWN = {
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_USER: 'u@example.com',
  SMTP_PASS: 'pw-1234',
};

describe('EmailService tenant mail fallback', () => {
  let tenantCfg: { getMany: jest.Mock };
  let fallback: { isConfigured: jest.Mock; send: jest.Mock };
  let sendMail: jest.Mock;
  const demo: any = { isDemoMode: () => false, guard: () => false };

  const make = (withFallback: boolean) =>
    new EmailService({ get: jest.fn() } as any, { query: jest.fn() } as any, demo, tenantCfg as any,
      withFallback ? (fallback as any) : undefined);

  beforeEach(() => {
    tenantCfg = { getMany: jest.fn().mockResolvedValue({}) };
    fallback = { isConfigured: jest.fn().mockResolvedValue(true), send: jest.fn().mockResolvedValue(undefined) };
    sendMail = jest.fn().mockResolvedValue({ accepted: ['x'] });
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
  });

  it('no fallback: unconfigured tenant stays unavailable and sends nothing', async () => {
    const s = make(false);
    expect(await s.isSmtpConfigured()).toBe(false);
    await s.sendConfidentialMail('a@example.com', 'S', 'T');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('null fallback behaves like no fallback', async () => {
    const s = new EmailService({ get: jest.fn() } as any, {} as any, demo, tenantCfg as any, null);
    expect(await s.isSmtpConfigured()).toBe(false);
  });

  it('fallback + tenant without SMTP: availability follows fallback and mail goes through fallback', async () => {
    const s = make(true);
    expect(await s.isSmtpConfigured()).toBe(true);
    fallback.isConfigured.mockResolvedValue(false);
    expect(await s.isSmtpConfigured()).toBe(false);
    fallback.isConfigured.mockResolvedValue(true);
    await s.sendConfidentialMail('a@example.com', 'S', 'T');
    expect(fallback.send).toHaveBeenCalledWith('a@example.com', 'S', 'T');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('fallback not configured: confidential mail is dropped, required mail throws', async () => {
    fallback.isConfigured.mockResolvedValue(false);
    const s = make(true);
    await s.sendConfidentialMail('a@example.com', 'S', 'T');
    expect(fallback.send).not.toHaveBeenCalled();
    await expect(s.sendRequiredHtmlMail('a@example.com', 'S', '<p>x</p>', await s.getResolvedSmtpConfig()))
      .rejects.toThrow();
  });

  it('required html mail uses fallback when tenant has no SMTP', async () => {
    const s = make(true);
    await s.sendRequiredHtmlMail('a@example.com', 'S', '<p>Hi</p>', await s.getResolvedSmtpConfig());
    expect(fallback.send).toHaveBeenCalledWith('a@example.com', 'S', 'Hi', '<p>Hi</p>');
  });

  it('fallback + tenant with own SMTP: always uses tenant SMTP', async () => {
    tenantCfg.getMany.mockResolvedValue(OWN);
    const s = make(true);
    expect(await s.isSmtpConfigured()).toBe(true);
    expect(fallback.isConfigured).not.toHaveBeenCalled();
    await s.sendConfidentialMail('a@example.com', 'S', 'T');
    await s.sendRequiredHtmlMail('a@example.com', 'S', '<p>x</p>', await s.getResolvedSmtpConfig());
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(fallback.send).not.toHaveBeenCalled();
  });

  it('isConfigured rejecting: isSmtpConfigured false, required mail throws, confidential mail stays silent', async () => {
    fallback.isConfigured.mockRejectedValue(new Error('boom'));
    const s = make(true);
    expect(await s.isSmtpConfigured()).toBe(false);
    await expect(s.sendRequiredHtmlMail('a@example.com', 'S', '<p>x</p>', await s.getResolvedSmtpConfig()))
      .rejects.toThrow('Không thể gửi email');
    await expect(s.sendConfidentialMail('a@example.com', 'S', 'T')).resolves.toBeUndefined();
  });

  it('fallback send rejecting: required mail throws normalized error, confidential mail stays silent', async () => {
    fallback.send.mockRejectedValue(new Error('secret-detail'));
    const s = make(true);
    await expect(s.sendRequiredHtmlMail('a@example.com', 'S', '<p>x</p>', await s.getResolvedSmtpConfig()))
      .rejects.toThrow('Không thể gửi email');
    await expect(s.sendConfidentialMail('a@example.com', 'S', 'T')).resolves.toBeUndefined();
  });

  it('tenant config read error: no fallback used, recovers when read works again', async () => {
    tenantCfg.getMany.mockRejectedValue(new Error('db down'));
    const s = make(true);
    expect(await s.isSmtpConfigured()).toBe(false);
    await expect(s.sendConfidentialMail('a@example.com', 'S', 'T')).resolves.toBeUndefined();
    expect(await s.sendMail('a@example.com', 'S', '<p>x</p>')).toBe(false);
    expect((await s.testConnection('a@example.com')).success).toBe(false);
    expect(fallback.isConfigured).not.toHaveBeenCalled();
    expect(fallback.send).not.toHaveBeenCalled();
    expect(tenantCfg.getMany).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ throwOnDbError: true }));
    tenantCfg.getMany.mockResolvedValue(OWN);
    expect(await s.isSmtpConfigured()).toBe(true);
    await s.sendConfidentialMail('a@example.com', 'S', 'T');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
