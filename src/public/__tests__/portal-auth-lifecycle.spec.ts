import { HttpStatus } from '@nestjs/common';
import { PortalController } from '../portal.controller';

describe('PortalController active status and email ownership checks', () => {
  const makeRateLimit = () => ({
    normalizeIdentifier: (v: string) => (typeof v === 'string' ? v.trim().toLowerCase() : ''),
    getClientIp: () => '127.0.0.1',
    buildKey: (...parts: string[]) => parts.join(':'),
    consume: jest.fn().mockResolvedValue(undefined),
    getPortalOtpIpWindowMs: () => 60000,
    getPortalOtpIpMax: () => 20,
    getPortalOtpIdentifierWindowMs: () => 60000,
    getPortalOtpIdentifierMax: () => 5,
    getPortalOtpVerifyMax: () => 5,
    recordFailure: jest.fn().mockResolvedValue({ count: 1 }),
  });

  it('skips OTP dispatch for inactive customers while returning the generic response', async () => {
    const sendPortalOtp = jest.fn().mockResolvedValue(true);
    const otpRepo = { create: jest.fn((d) => d), save: jest.fn() };
    const customerRepo = {
      findOne: jest.fn(async ({ where }) =>
        where.email === 'inactive@example.com'
          ? { id: 1, name: 'Khách hàng Demo 01', email: 'inactive@example.com', is_active: false }
          : null,
      ),
    };
    const contactRepo = {
      findOne: jest.fn(async ({ where }) =>
        where.email === 'contact.inactive@example.com'
          ? {
              email: 'contact.inactive@example.com',
              customer: { id: 2, name: 'Khách hàng Demo 02', is_active: false },
            }
          : null,
      ),
    };

    const controller = new PortalController(
      customerRepo as any,
      contactRepo as any,
      otpRepo as any,
      {} as any,
      {} as any,
      {} as any,
      { sendPortalOtp } as any,
      {} as any,
      makeRateLimit() as any,
    );

    const resPrimary = await controller.requestOtp({ email: 'inactive@example.com' }, {});
    const resContact = await controller.requestOtp({ email: 'contact.inactive@example.com' }, {});

    expect(resPrimary).toEqual({ success: true, message: 'Mã OTP đã được gửi đến email của bạn' });
    expect(resContact).toEqual(resPrimary);
    expect(sendPortalOtp).not.toHaveBeenCalled();
    expect(otpRepo.save).not.toHaveBeenCalled();
  });

  it('rejects verifyOtp when customer is inactive or email no longer belongs to customer', async () => {
    const otpRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 11,
        email: 'old@example.com',
        otp_code: '123456',
        customer_id: 5,
        is_used: false,
      }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const sessionRepo = { create: jest.fn((d) => d), save: jest.fn() };
    const customerRepo = { findOne: jest.fn() };

    const controller = new PortalController(
      customerRepo as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      otpRepo as any,
      sessionRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      makeRateLimit() as any,
    );

    customerRepo.findOne.mockResolvedValueOnce({
      id: 5,
      name: 'Khách hàng Demo 05',
      email: 'old@example.com',
      is_active: false,
      contacts: [],
    });
    await expect(
      controller.verifyOtp({ email: 'old@example.com', otp_code: '123456' }),
    ).rejects.toMatchObject({
      status: HttpStatus.UNAUTHORIZED,
      message: 'Mã OTP không hợp lệ hoặc đã hết hạn',
    });

    customerRepo.findOne.mockResolvedValueOnce({
      id: 5,
      name: 'Khách hàng Demo 05',
      email: 'new@example.com',
      is_active: true,
      contacts: [{ email: 'other@example.com' }],
    });
    await expect(
      controller.verifyOtp({ email: 'old@example.com', otp_code: '123456' }),
    ).rejects.toMatchObject({
      status: HttpStatus.UNAUTHORIZED,
      message: 'Mã OTP không hợp lệ hoặc đã hết hạn',
    });
    expect(sessionRepo.save).not.toHaveBeenCalled();

    customerRepo.findOne.mockResolvedValueOnce({
      id: 5,
      name: 'Khách hàng Demo 05',
      email: 'new@example.com',
      is_active: true,
      contacts: [{ email: '  OLD@Example.com ' }],
    });
    const ok = await controller.verifyOtp({ email: 'old@example.com', otp_code: '123456' });
    expect(ok.success).toBe(true);
    expect(sessionRepo.save).toHaveBeenCalledTimes(1);
  });

  it('rejects validateToken with 401 when customer is inactive', async () => {
    const sessionRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 1,
        customer_id: 9,
        token: 'sess-1',
        slug: 'khach-hang-demo-9',
        expires_at: new Date(Date.now() + 60000),
      }),
    };
    const customerRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 9, name: 'Khách hàng Demo 09', is_active: false }),
    };

    const controller = new PortalController(
      customerRepo as any,
      {} as any,
      {} as any,
      sessionRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      makeRateLimit() as any,
    );

    await expect(controller.validateToken('Bearer sess-1')).rejects.toMatchObject({
      status: HttpStatus.UNAUTHORIZED,
      message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
    });
  });
});
