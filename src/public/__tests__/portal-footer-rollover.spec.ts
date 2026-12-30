import { PortalController } from '../portal.controller';

jest.mock('../../customers/customer-email-lookup', () => ({
  findPortalCustomerId: jest.fn(async () => 1),
}));

describe('PortalController OTP email footer', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T18:00:00Z')); // 2027-01-01 01:00 VN
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders current Vietnam year without hardcoded sample company name', async () => {
    const sendPortalOtp = jest.fn().mockResolvedValue(true);
    const controller = Object.assign(Object.create(PortalController.prototype), {
      rateLimitService: {
        normalizeIdentifier: (v: string) => v,
        getClientIp: () => '127.0.0.1',
        buildKey: (p: string, id: string) => `${p}:${id}`,
        consume: jest.fn().mockResolvedValue(undefined),
        getPortalOtpIpWindowMs: () => 60000,
        getPortalOtpIpMax: () => 20,
        getPortalOtpIdentifierWindowMs: () => 60000,
        getPortalOtpIdentifierMax: () => 5,
      },
      customerRepo: {
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', email: 'demo01@example.com' }),
      },
      contactRepo: { findOne: jest.fn().mockResolvedValue(null) },
      emailService: { sendPortalOtp },
      otpRepo: { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) },
    });

    await controller.requestOtp({ email: 'demo01@example.com' }, {});
    expect(sendPortalOtp).toHaveBeenCalledTimes(1);
    const html = sendPortalOtp.mock.calls[0][2] as string;
    expect(html).toContain('© 2027 ERP4U');
    expect(html).not.toContain('Sản xuất Mẫu');
  });

  function makeController(companyName: string | null) {
    const sendPortalOtp = jest.fn().mockResolvedValue(true);
    const controller = Object.assign(Object.create(PortalController.prototype), {
      rateLimitService: {
        normalizeIdentifier: (v: string) => v,
        getClientIp: () => '127.0.0.1',
        buildKey: (p: string, id: string) => `${p}:${id}`,
        consume: jest.fn().mockResolvedValue(undefined),
        getPortalOtpIpWindowMs: () => 60000,
        getPortalOtpIpMax: () => 20,
        getPortalOtpIdentifierWindowMs: () => 60000,
        getPortalOtpIdentifierMax: () => 5,
      },
      customerRepo: {
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', email: 'demo01@example.com' }),
      },
      contactRepo: { findOne: jest.fn().mockResolvedValue(null) },
      configRepo: {
        findOne: jest.fn().mockResolvedValue(companyName === null ? null : { key: 'COMPANY_NAME', value: companyName }),
      },
      emailService: { sendPortalOtp },
      otpRepo: { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) },
    });
    return { controller, sendPortalOtp };
  }

  it('uses tenant COMPANY_NAME in OTP subject, h1, and footer, and falls back to ERP4U when blank', async () => {
    const withName = makeController('Công ty Demo 01');
    await withName.controller.requestOtp({ email: 'demo01@example.com' }, {});
    expect(withName.sendPortalOtp.mock.calls[0][1]).toBe('[Công ty Demo 01] Mã xác thực đăng nhập Cổng Đối Tác');
    const brandedHtml = withName.sendPortalOtp.mock.calls[0][2] as string;
    expect(brandedHtml).toContain('>Công ty Demo 01</h1>');
    expect(brandedHtml).toContain('© 2027 Công ty Demo 01');

    const withBlank = makeController('   ');
    await withBlank.controller.requestOtp({ email: 'demo01@example.com' }, {});
    expect(withBlank.sendPortalOtp.mock.calls[0][1]).toBe('[ERP4U] Mã xác thực đăng nhập Cổng Đối Tác');
    const fallbackHtml = withBlank.sendPortalOtp.mock.calls[0][2] as string;
    expect(fallbackHtml).toContain('>ERP4U</h1>');
    expect(fallbackHtml).toContain('© 2027 ERP4U');
  });

  it('escapes HTML tags and strips newlines from COMPANY_NAME in OTP email', async () => {
    const { controller, sendPortalOtp } = makeController('Công ty <b>Demo</b>\r\n01');
    await controller.requestOtp({ email: 'demo01@example.com' }, {});

    const subject = sendPortalOtp.mock.calls[0][1] as string;
    const html = sendPortalOtp.mock.calls[0][2] as string;
    expect(subject).toBe('[Công ty <b>Demo</b> 01] Mã xác thực đăng nhập Cổng Đối Tác');
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).toContain('>Công ty &lt;b&gt;Demo&lt;/b&gt; 01</h1>');
    expect(html).toContain('© 2027 Công ty &lt;b&gt;Demo&lt;/b&gt; 01');
    expect(html).not.toContain('<b>Demo</b>');
  });
});
