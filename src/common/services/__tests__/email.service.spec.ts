import * as nodemailer from 'nodemailer';
import { Logger } from '@nestjs/common';
import { EmailService } from '../email.service';
import { TenantContext } from '../../tenancy/tenant-context';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('EmailService (TEST-COV16)', () => {
  let configService: any;
  let dataSource: any;
  let demoModeService: any;
  let tenantConfigService: any;
  let originalNodeEnv: string | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    originalNodeEnv = process.env.NODE_ENV;
    configService = {
      get: jest.fn(),
    };
    dataSource = {
      query: jest.fn().mockResolvedValue([]),
    };
    demoModeService = {
      isDemoMode: jest.fn().mockReturnValue(false),
      guard: jest.fn().mockReturnValue(false),
    };
    tenantConfigService = {
      getMany: jest.fn().mockResolvedValue({}),
    };
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  describe('getResolvedSmtpConfig', () => {
    it('resolves config via TenantConfigService with port=465 default secure=true and overrides', async () => {
      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '465',
        SMTP_USER: 'mailer@example.com',
        SMTP_PASS: 'test-pass',
        SMTP_FROM_NAME: 'ERP4U Test',
        SMTP_FROM_EMAIL: 'noreply@example.com',
      });
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      const cfg = await service.getResolvedSmtpConfig();

      expect(cfg).toEqual({
        host: 'smtp.example.com',
        port: 465,
        user: 'mailer@example.com',
        pass: 'test-pass',
        fromName: 'ERP4U Test',
        fromEmail: 'noreply@example.com',
        secure: true,
      });

      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '465',
        SMTP_SECURE: 'false',
      });
      const overrideFalse = await service.getResolvedSmtpConfig();
      expect(overrideFalse.secure).toBe(false);

      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_PORT: 'invalid',
        SMTP_SECURE: 'true',
      });
      const invalidPort = await service.getResolvedSmtpConfig();
      expect(invalidPort.port).toBeUndefined();
      expect(invalidPort.secure).toBe(true);
      expect(invalidPort.fromName).toBe('ERP4U');
      expect(invalidPort.fromEmail).toBe('noreply@example.com');
    });

    it('falls back to legacy DB and env for default tenant, and blocks env fallback for non-default tenant', async () => {
      dataSource.query.mockResolvedValue([
        { key: 'SMTP_FROM_NAME', value: 'Tenant Mailer' },
      ]);
      configService.get.mockImplementation((key: string) => {
        const map: Record<string, any> = {
          SMTP_HOST: 'env-smtp.example.com',
          SMTP_PORT: 587,
          SMTP_USER: 'env-user@example.com',
          SMTP_PASS: 'env-pass',
          SMTP_FROM: 'env-from@example.com',
        };
        return map[key];
      });
      const service = new EmailService(configService, dataSource, demoModeService);

      const defaultCfg = await service.getResolvedSmtpConfig();
      expect(defaultCfg).toMatchObject({
        host: 'env-smtp.example.com',
        port: 587,
        user: 'env-user@example.com',
        pass: 'env-pass',
        fromName: 'Tenant Mailer',
        fromEmail: 'env-from@example.com',
        secure: false,
      });

      const nonDefaultCfg = await TenantContext.run(
        { tenantId: 'tenant-02', schema: 'tenant_02' },
        () => service.getResolvedSmtpConfig(),
      );
      expect(nonDefaultCfg.host).toBeUndefined();
      expect(nonDefaultCfg.port).toBeUndefined();
      expect(nonDefaultCfg.user).toBeUndefined();
    });

    it('returns empty DB config when legacy query fails', async () => {
      dataSource.query.mockRejectedValueOnce(new Error('DB down'));
      const service = new EmailService(configService, dataSource, demoModeService);

      const cfg = await service.getResolvedSmtpConfig();
      expect(cfg.host).toBeUndefined();
      expect(cfg.fromName).toBe('ERP4U');
    });

    it('falls back fromName from SMTP_FROM_NAME to COMPANY_NAME and then ERP4U, stripping newlines', async () => {
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_FROM_NAME: '',
        COMPANY_NAME: 'Công ty\r\nDemo 01',
      });
      expect((await service.getResolvedSmtpConfig()).fromName).toBe('Công ty Demo 01');

      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_FROM_NAME: '   ',
        COMPANY_NAME: '   ',
      });
      expect((await service.getResolvedSmtpConfig()).fromName).toBe('ERP4U');

      const legacyService = new EmailService(configService, dataSource, demoModeService);
      dataSource.query.mockResolvedValueOnce([{ key: 'COMPANY_NAME', value: 'Công ty Legacy' }]);
      expect((await legacyService.getResolvedSmtpConfig()).fromName).toBe('Công ty Legacy');
    });
  });

  describe('isSmtpConfigured', () => {
    it('returns false in demo mode or when config incomplete, true when complete', async () => {
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      demoModeService.isDemoMode.mockReturnValueOnce(true);
      await expect(service.isSmtpConfigured()).resolves.toBe(false);

      tenantConfigService.getMany.mockResolvedValueOnce({ SMTP_HOST: 'smtp.example.com' });
      await expect(service.isSmtpConfigured()).resolves.toBe(false);

      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'u@example.com',
        SMTP_PASS: 'p',
      });
      await expect(service.isSmtpConfigured()).resolves.toBe(true);
    });
  });

  describe('sendConfidentialMail', () => {
    it('skips when demo mode is active or transporter is unavailable', async () => {
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      demoModeService.isDemoMode.mockReturnValueOnce(true);
      await service.sendConfidentialMail('user@example.com', 'OTP', '123456');
      expect(nodemailer.createTransport).not.toHaveBeenCalled();

      tenantConfigService.getMany.mockResolvedValueOnce({});
      await service.sendConfidentialMail('user@example.com', 'OTP', '123456');
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
    });

    it('sends confidential mail with file/url access disabled and swallows transport errors', async () => {
      const sendMail = jest.fn().mockResolvedValueOnce({ messageId: 'm1' });
      (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
      tenantConfigService.getMany.mockResolvedValue({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'u@example.com',
        SMTP_PASS: 'p',
      });
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      await service.sendConfidentialMail('user@example.com', 'Reset', 'Token');
      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: 'Reset',
          text: 'Token',
          disableFileAccess: true,
          disableUrlAccess: true,
        }),
      );

      sendMail.mockRejectedValueOnce(new Error('timeout'));
      await expect(
        service.sendConfidentialMail('user@example.com', 'Reset', 'Token'),
      ).resolves.toBeUndefined();
    });
  });

  describe('testConnection', () => {
    it('returns demo response when DemoModeService guards EMAIL', async () => {
      demoModeService.guard.mockReturnValueOnce(true);
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      const res = await service.testConnection('user@example.com');
      expect(res.success).toBe(true);
      expect(res.message).toContain('[DEMO_MODE]');
    });

    it('returns failure when SMTP config is incomplete or verify/send fails', async () => {
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      const missing = await service.testConnection('user@example.com');
      expect(missing.success).toBe(false);

      const transporter = {
        verify: jest.fn().mockRejectedValueOnce(new Error('Auth failed')),
        sendMail: jest.fn(),
      };
      (nodemailer.createTransport as jest.Mock).mockReturnValueOnce(transporter);
      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'u@example.com',
        SMTP_PASS: 'bad',
      });

      const failed = await service.testConnection('user@example.com');
      expect(failed).toEqual({ success: false, message: 'Auth failed' });
      expect(transporter.sendMail).not.toHaveBeenCalled();
    });

    it('verifies and sends test email on valid SMTP config', async () => {
      const transporter = {
        verify: jest.fn().mockResolvedValueOnce(true),
        sendMail: jest.fn().mockResolvedValueOnce({ messageId: 'ok' }),
      };
      (nodemailer.createTransport as jest.Mock).mockReturnValueOnce(transporter);
      tenantConfigService.getMany.mockResolvedValueOnce({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'u@example.com',
        SMTP_PASS: 'good',
        SMTP_FROM_NAME: 'ERP4U',
        SMTP_FROM_EMAIL: 'noreply@example.com',
      });
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      const res = await service.testConnection('user@example.com');
      expect(res).toEqual({ success: true, message: 'Gửi email test thành công!' });
      expect(transporter.verify).toHaveBeenCalled();
      expect(transporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'user@example.com' }),
      );
    });
  });

  describe('sendMail', () => {
    it('simulates portal OTP delivery only when demo mode intercepts it', async () => {
      process.env.NODE_ENV = 'test';
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);
      await expect(service.sendPortalOtp('client@example.com', 'OTP', '<p>Demo</p>')).resolves.toBe(false);

      demoModeService.guard.mockReturnValueOnce(true);
      await expect(service.sendPortalOtp('client@example.com', 'OTP', '<p>Demo</p>')).resolves.toBe(true);
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
    });

    it('requires a recipient accepted by SMTP for portal OTP delivery', async () => {
      tenantConfigService.getMany.mockResolvedValue({
        SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_USER: 'mailer@example.com', SMTP_PASS: 'test-pass',
      });
      const sendMail = jest.fn().mockResolvedValueOnce({ accepted: [] })
        .mockResolvedValueOnce({ accepted: ['client@example.com'] });
      (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      await expect(service.sendPortalOtp('client@example.com', 'OTP', '<p>Demo</p>')).resolves.toBe(false);
      await expect(service.sendPortalOtp('client@example.com', 'OTP', '<p>Demo</p>')).resolves.toBe(true);
    });

    it('returns true immediately when guarded by demo mode', async () => {
      demoModeService.guard.mockReturnValueOnce(true);
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);
      await expect(service.sendMail('a@example.com', 'Hi', '<p>Hi</p>')).resolves.toBe(true);
    });

    it('logs only a redacted recipient and subject for a production demo email', async () => {
      process.env.NODE_ENV = 'production';
      demoModeService.guard.mockReturnValueOnce(true);
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
      const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
      try {
        const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);
        await expect(service.sendMail('a@example.com', 'Demo subject', '<p>Demo body</p>')).resolves.toBe(true);
        expect(log.mock.calls).toEqual([['[MOCK EMAIL to [REDACTED]] Subject: Demo subject']]);
        expect(debug).not.toHaveBeenCalled();
        expect(nodemailer.createTransport).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
        debug.mockRestore();
      }
    });

    it('returns false in production and true in non-production when SMTP is not configured', async () => {
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      process.env.NODE_ENV = 'production';
      await expect(service.sendMail('a@example.com', 'Hi', '<p>Hi</p>')).resolves.toBe(false);

      process.env.NODE_ENV = 'test';
      await expect(service.sendMail('a@example.com', 'Hi', '<p>Hi</p>')).resolves.toBe(true);
    });

    it('does not report delivery when SMTP accepts only the copy or no recipient', async () => {
      tenantConfigService.getMany.mockResolvedValue({
        SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_USER: 'mailer@example.com', SMTP_PASS: 'test',
      });
      const sendMail = jest.fn()
        .mockResolvedValueOnce({ accepted: ['cc@example.com'], rejected: ['client@example.com'] })
        .mockResolvedValueOnce({ accepted: [] })
        .mockResolvedValueOnce({ accepted: ['client@example.com'], rejected: ['cc@example.com'] });
      (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);
      const send = () => service.sendMail('client@example.com', 'Demo', 'Demo', [], 'cc@example.com');
      await expect(send()).resolves.toBe(false);
      await expect(send()).resolves.toBe(false);
      await expect(send()).resolves.toBe(true);
    });

    it('sends mail with cc and fromOverride, and returns false when transport throws', async () => {
      const sendMail = jest.fn().mockResolvedValueOnce({ messageId: 'id-1', accepted: ['to@example.com', 'cc@example.com'] });
      (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
      tenantConfigService.getMany.mockResolvedValue({
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_USER: 'u@example.com',
        SMTP_PASS: 'good',
        SMTP_FROM_NAME: 'ERP4U',
        SMTP_FROM_EMAIL: 'default@example.com',
      });
      const service = new EmailService(configService, dataSource, demoModeService, tenantConfigService);

      const ok = await service.sendMail(
        'to@example.com',
        'Subject',
        '<p>Body</p>',
        [{ filename: 'a.txt', content: 'x' }],
        'cc@example.com',
        'custom@example.com',
      );
      expect(ok).toBe(true);
      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          from: { name: 'ERP4U', address: 'custom@example.com' },
          to: 'to@example.com',
          cc: 'cc@example.com',
          attachments: [{ filename: 'a.txt', content: 'x' }],
        }),
      );

      sendMail.mockRejectedValueOnce(new Error('SMTP error'));
      await expect(
        service.sendMail('to@example.com', 'Subject', '<p>Body</p>'),
      ).resolves.toBe(false);
    });
  });
});
