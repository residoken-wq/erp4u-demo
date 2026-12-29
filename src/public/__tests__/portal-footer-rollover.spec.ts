import { PortalController } from '../portal.controller';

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
});
