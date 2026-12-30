import { emailQuery } from './email-query.stub';
import { CustomersService } from '../customers.service';
import { Customer } from '../customer.entity';
import { CustomerContact } from '../customer-contact.entity';

describe('CustomersService transactional portal session/OTP cleanup', () => {
  function setup(initialCustomer: any) {
    let customerState = {
      ...initialCustomer,
      contacts: (initialCustomer.contacts || []).map((c: any) => ({ ...c })),
    };
    const opLog: string[] = [];

    const txCustomerRepo: any = {
      target: Customer,
      findOne: jest.fn(async () => ({
        ...customerState,
        contacts: customerState.contacts.map((c: any) => ({ ...c })),
      })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
      save: jest.fn(async (entity: any) => {
        opLog.push('customer.save');
        customerState = { ...entity };
        return entity;
      }),
      update: jest.fn(async (_id: number, patch: any) => {
        opLog.push('customer.update');
        Object.assign(customerState, patch);
        return { affected: 1 };
      }),
    };
    const txContactRepo: any = {
      create: jest.fn((c: any) => ({ ...c })),
      delete: jest.fn(async () => {
        opLog.push('contact.delete');
        return { affected: 1 };
      }),
    };
    const txSessionRepo: any = {
      delete: jest.fn(async () => {
        opLog.push('session.delete');
        return { affected: 1 };
      }),
    };
    const txOtpRepo: any = {
      delete: jest.fn(async () => {
        opLog.push('otp.delete');
        return { affected: 1 };
      }),
    };
    const txLogRepo: any = {
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => {
        opLog.push('log.save');
        return x;
      }),
    };

    const manager: any = {
      createQueryBuilder: () => emailQuery(),
      getRepository: jest.fn((entity: any) => {
        if (entity === Customer) return txCustomerRepo;
        if (entity === CustomerContact) return txContactRepo;
        if (entity === 'PortalSession') return txSessionRepo;
        if (entity === 'PortalOtp') return txOtpRepo;
        if (entity === 'ActivityLog') return txLogRepo;
        return {};
      }),
    };

    txCustomerRepo.manager = {
      transaction: jest.fn(async (cb: any) => {
        opLog.push('tx.start');
        const res = await cb(manager);
        opLog.push('tx.end');
        return res;
      }),
    };

    const service = new CustomersService(
      txCustomerRepo,
      txContactRepo,
      {} as any,
      {} as any,
      {} as any,
      txSessionRepo,
      { getValue: jest.fn().mockResolvedValue('warn') } as any,
    );

    return {
      service,
      opLog,
      txCustomerRepo,
      txSessionRepo,
      txOtpRepo,
    };
  }

  it('deletes PortalSession and PortalOtp in the same transaction on setActive(false)', async () => {
    const { service, opLog, txSessionRepo, txOtpRepo } = setup({
      id: 10,
      code: 'KH-10',
      name: 'Khách hàng Demo 10',
      email: 'demo10@example.com',
      is_active: true,
      contacts: [],
    });

    await service.setActive(10, false, { id: 1, username: 'admin' }, 'Ngừng hợp tác');

    expect(txSessionRepo.delete).toHaveBeenCalledWith({ customer_id: 10 });
    expect(txOtpRepo.delete).toHaveBeenCalledWith({ customer_id: 10 });
    expect(opLog).toEqual(['tx.start', 'customer.update', 'log.save', 'session.delete', 'otp.delete', 'tx.end']);
  });

  it('does not delete PortalSession or PortalOtp on setActive(true)', async () => {
    const { service, txSessionRepo, txOtpRepo } = setup({
      id: 10,
      code: 'KH-10',
      name: 'Khách hàng Demo 10',
      email: 'demo10@example.com',
      is_active: false,
      contacts: [],
    });

    await service.setActive(10, true, { id: 1, username: 'admin' }, 'Kích hoạt lại');

    expect(txSessionRepo.delete).not.toHaveBeenCalled();
    expect(txOtpRepo.delete).not.toHaveBeenCalled();
  });

  it('deletes PortalSession and PortalOtp inside the update transaction when primary or contact email is lost', async () => {
    const s1 = setup({
      id: 20,
      name: 'Khách hàng Demo 20',
      email: 'main@example.com',
      contacts: [{ id: 1, full_name: 'Liên hệ A', email: 'contact-a@example.com' }],
    });
    await s1.service.update(20, { email: 'main2@example.com' });
    expect(s1.txSessionRepo.delete).toHaveBeenCalledWith({ customer_id: 20 });
    expect(s1.txOtpRepo.delete).toHaveBeenCalledWith({ customer_id: 20 });
    expect(s1.opLog).toEqual(['tx.start', 'customer.save', 'session.delete', 'otp.delete', 'tx.end']);

    const s2 = setup({
      id: 21,
      name: 'Khách hàng Demo 21',
      email: 'main@example.com',
      contacts: [{ id: 2, full_name: 'Liên hệ B', email: 'contact-b@example.com' }],
    });
    await s2.service.update(21, { contacts: [] });
    expect(s2.txSessionRepo.delete).toHaveBeenCalledWith({ customer_id: 21 });
    expect(s2.txOtpRepo.delete).toHaveBeenCalledWith({ customer_id: 21 });
  });

  it('keeps PortalSession and PortalOtp when profile edits do not remove any existing email', async () => {
    const { service, txSessionRepo, txOtpRepo } = setup({
      id: 30,
      name: 'Khách hàng Demo 30',
      email: 'main@example.com',
      contacts: [{ id: 3, full_name: 'Liên hệ C', email: 'contact-c@example.com' }],
    });

    await service.update(30, { name: 'Khách hàng Demo 30 Mới' });
    await service.update(30, {
      email: ' MAIN@Example.com ',
      contacts: [
        { full_name: 'Liên hệ C', email: 'Contact-C@example.com' },
        { full_name: 'Liên hệ D', email: 'contact-d@example.com' },
      ],
    });
    await service.update(30, {
      email: 'contact-c@example.com',
      contacts: [
        { full_name: 'Liên hệ C', email: 'main@example.com' },
        { full_name: 'Liên hệ D', email: 'contact-d@example.com' },
      ],
    });

    expect(txSessionRepo.delete).not.toHaveBeenCalled();
    expect(txOtpRepo.delete).not.toHaveBeenCalled();
  });
});
