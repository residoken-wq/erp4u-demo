import { HttpStatus } from '@nestjs/common';
import { PortalController } from '../portal.controller';

import { EncryptionTransformer } from '../../common/encryption/encryption.transformer';
import { findPortalCustomerId } from '../../customers/customer-email-lookup';

jest.mock('../../common/security/secrets', () => ({ getEncryptionKey: () => 'demo' }));

function lookupManager(customers: { id: number; email: string | null; is_active?: boolean }[],
                       contacts: { customer_id: number; email: string }[] = []) {
  return {
    createQueryBuilder: () => {
      let rows: any[];
      return {
        select() { return this; },
        from(table: string) {
          rows = table === 'customers' ? [...customers] : [...contacts];
          return this;
        },
        innerJoin(table: string, alias: string, condition: string) {
          expect([table, alias, condition]).toEqual(['customers', 'c', 'c.id = cc.customer_id AND c.is_active IS NOT FALSE']);
          rows = rows.filter(row => customers.some(c => c.id === row.customer_id && c.is_active !== false));
          return this;
        },
        where() {
          rows = rows.filter(row => row.email !== null);
          return this;
        },
        orderBy(column: string, direction: string) {
          expect(direction).toBe('ASC');
          const field = column.split('.')[1];
          rows.sort((a, b) => a[field] - b[field]);
          return this;
        },
        getRawMany: async () => rows,
      };
    },
  } as any;
}

describe('findPortalCustomerId', () => {
  it('prefers the lowest active primary id over contacts and supports legacy plaintext', async () => {
    const encrypted = new EncryptionTransformer().to('  DEMO@Example.com ');
    expect(encrypted).toMatch(/^[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]+$/);
    const manager = lookupManager([
      { id: 9, email: 'demo@example.com' },
      { id: 5, email: encrypted },
      { id: 2, email: encrypted, is_active: false },
      { id: 1, email: ' Legacy@Example.com ' },
    ], [{ customer_id: 1, email: encrypted }]);
    expect(await findPortalCustomerId(manager, 'demo@example.com')).toBe(5);
    expect(await findPortalCustomerId(manager, 'legacy@example.com')).toBe(1);
  });

  it('matches encrypted contacts even without a primary email and skips inactive owners', async () => {
    const email = new EncryptionTransformer().to(' Contact@Example.com ');
    expect(email).toContain(':');
    const manager = lookupManager([
      { id: 1, email: null, is_active: false }, { id: 3, email: null }, { id: 7, email: null },
    ], [7, 1, 3].map(customer_id => ({ customer_id, email })));
    expect(await findPortalCustomerId(manager, 'contact@example.com')).toBe(3);
    expect(await findPortalCustomerId(manager, 'missing@example.com')).toBeNull();
  });
});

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
      manager: lookupManager([
        { id: 1, email: 'inactive@example.com', is_active: false },
        { id: 2, email: null, is_active: false },
      ], [{ customer_id: 2, email: 'contact.inactive@example.com' }]),
      findOne: jest.fn(),
    };
    const contactRepo = {};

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
    expect(customerRepo.findOne).not.toHaveBeenCalled();
    expect(sendPortalOtp).not.toHaveBeenCalled();
    expect(otpRepo.save).not.toHaveBeenCalled();
  });

  it('dispatches OTP for an encrypted primary email', async () => {
    const email = new EncryptionTransformer().to(' Demo@Example.com ');
    expect(email).toContain(':');
    const customerRepo = {
      manager: lookupManager([{ id: 5, email }]),
      findOne: jest.fn().mockResolvedValue({ id: 5, is_active: true }),
    };
    const sendPortalOtp = jest.fn().mockResolvedValue(true);
    const save = jest.fn();
    const controller = new PortalController(
      customerRepo as any, {} as any, { create: d => d, save } as any, {} as any,
      {} as any, {} as any, { sendPortalOtp } as any, {} as any, makeRateLimit() as any,
    );
    await controller.requestOtp({ email: ' DEMO@example.com ' }, {});
    expect(customerRepo.findOne).toHaveBeenCalledWith({ where: { id: 5 } });
    expect(sendPortalOtp).toHaveBeenCalledWith('demo@example.com', expect.any(String), expect.any(String));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      customer_id: 5, email: 'demo@example.com', otp_code: expect.stringMatching(/^\d{6}$/),
    }));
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
    const contacts = { find: jest.fn().mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ email: 'other@example.com' }])
      .mockResolvedValueOnce([{ email: '  OLD@Example.com ' }]) };
    const customerRepo = { findOne: jest.fn() };
    const manager = { transaction: jest.fn(run => run({
      getRepository: entity => ({ Customer: customerRepo, CustomerContact: contacts, PortalSession: sessionRepo })[entity.name],
    })) };

    const controller = new PortalController(
      { manager } as any,
      {} as any,
      otpRepo as any,
      {} as any,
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
    });
    const ok = await controller.verifyOtp({ email: 'old@example.com', otp_code: '123456' });
    expect(ok.success).toBe(true);
    expect(manager.transaction).toHaveBeenCalledTimes(3);
    expect(customerRepo.findOne).toHaveBeenCalledWith({ where: { id: 5 }, lock: { mode: 'pessimistic_write' } });
    expect(contacts.find).toHaveBeenCalledWith({ select: { email: true }, where: { customer: { id: 5 } } });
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
