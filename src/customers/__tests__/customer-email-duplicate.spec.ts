import { randomBytes } from 'crypto';
import { EncryptionTransformer } from '../../common/encryption/encryption.transformer';
import { findCustomerIdsByEmail } from '../customer-email-lookup';
import { CustomersService } from '../customers.service';
import { emailQuery } from './email-query.stub';

describe('Kiểm tra email chính', () => {
  const transformer = new EncryptionTransformer();
  const email = 'demo@example.com';
  const other = { id: 8, assigned_to_id: 2, code: 'DEMO08', is_active: false };
  beforeEach(() => {
    jest.spyOn(EncryptionTransformer.prototype as any, 'getKey').mockReturnValue(randomBytes(32));
  });
  afterEach(() => { jest.restoreAllMocks(); });

  function setup(policy: string) {
    const query = emailQuery([{ ...other, email: transformer.to(' Demo@Example.com ')! }]);
    const repo = {
      manager: { createQueryBuilder: () => query },
      findOne: jest.fn(async ({ where }) => where.id === other.id ? other : null),
      create: jest.fn(data => data),
      save: jest.fn(async data => data),
    };
    const scope = {
      predicate: async () => ({ parameters: { salesOwnerScopeActorId: 1 } }),
      initialOwner: async () => 1,
    };
    const service = new CustomersService(repo as any, null, null, null, null, null,
      { getValue: async () => policy } as any, scope as any);
    return { service, repo, query };
  }

  it('trả đủ các ID dù IV khác nhau, kể cả email cũ chưa mã hoá', async () => {
    const a = transformer.to(email)!;
    const b = transformer.to(email)!;
    expect(a).not.toEqual(b);
    const query = emailQuery([{ id: 1, email: a }, { id: 2, email: b }, { id: 3, email }, { id: 4, email: 'x@example.com' }]);
    await expect(findCustomerIdsByEmail({ createQueryBuilder: () => query } as any, email)).resolves.toEqual([1, 2, 3]);
  });

  it('cảnh báo nhưng ẩn mã và ID ngoài phạm vi phụ trách', async () => {
    const { service } = setup('warn');
    await expect(service.checkDuplicate({ email }, {} as any)).resolves.toEqual({ hasDuplicate: true, duplicateType: 'email' });
    await expect(service.create({ code: 'DEMO01', email }, {} as any)).resolves.toMatchObject({
      warning: 'Email đã tồn tại ở khách hàng', duplicate_codes: [],
    });
  });

  it('chặn khi tạo và chỉ hiện mã trong phạm vi được xem', async () => {
    const { service, repo } = setup('block');
    await expect(service.create({ code: 'DEMO01', email })).rejects.toThrow('Email đã tồn tại ở khách hàng khác: DEMO08');
    await expect(service.create({ code: 'DEMO01', email }, {} as any)).rejects.toMatchObject({
      message: 'Email đã tồn tại ở khách hàng khác',
    });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('chỉ kiểm email thay đổi, dùng manager của giao dịch', async () => {
    const { service, repo, query } = setup('block');
    const customers = {
      findOne: jest.fn(async ({ where }) => where.id === 8 ? other : { id: 1, email: 'old@example.com' }),
      save: jest.fn(async data => data),
    };
    Object.assign(repo.manager, {
      createQueryBuilder: jest.fn(() => { throw new Error('Ngoài giao dịch'); }),
      transaction: async work => work({ createQueryBuilder: () => query, getRepository: () => customers }),
    });
    await expect(service.update(1, { name: 'Demo', email: ' OLD@example.com ' })).resolves.toMatchObject({ name: 'Demo' });
    expect(query.getRawMany).not.toHaveBeenCalled();
    await expect(service.update(1, { email })).rejects.toThrow('Email đã tồn tại ở khách hàng khác: DEMO08');
    expect(query.andWhere).toHaveBeenCalledWith('c.id != :id', { id: 1 });
    expect(customers.save).toHaveBeenCalledTimes(1);
  });
});
