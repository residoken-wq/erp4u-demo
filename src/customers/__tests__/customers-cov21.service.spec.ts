import { emailQuery } from './email-query.stub';
jest.mock('sanitize-html', () =>
  jest.fn((html: string) =>
    typeof html === 'string' ? html.replace(/<[^>]+>/g, '').trim() : '',
  ),
);

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CustomersService } from '../customers.service';
import { CustomerType } from '../customer.entity';
import { CreditTransactionType } from '../customer-credit.entity';
import * as orderPaymentUtil from '../../finance/order-payment';

describe('CustomersService (COV21 extra coverage)', () => {
  const createDeps = () => {
    const qb = {
      ...emailQuery(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const customerRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
      remove: jest.fn(async (d) => d),
      createQueryBuilder: jest.fn(() => qb),
      manager: {
        createQueryBuilder: () => qb,
        transaction: jest.fn(async (cb: any) => cb({
          createQueryBuilder: () => qb,
          getRepository: (entity: any) => entity?.name === 'Customer' ? customerRepo
            : entity?.name === 'CustomerContact' ? contactRepo
            : entity?.name === 'PortalSession' ? sessionRepo : { delete: jest.fn() },
        })),
        getRepository: jest.fn(() => ({
          createQueryBuilder: jest.fn(() => qb),
        })),
      },
    };
    const contactRepo: any = {
      create: jest.fn((c) => ({ ...c })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const commentRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((c) => ({ ...c })),
      save: jest.fn(async (c) => ({ id: 10, ...c })),
      manager: {
        getRepository: jest.fn(() => ({
          createQueryBuilder: jest.fn(() => qb),
        })),
      },
    };
    const creditRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((c) => ({ ...c })),
      save: jest.fn(async (c) => ({ id: 20, ...c })),
    };
    const transRepo: any = {
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      })),
    };
    const sessionRepo: any = {
      create: jest.fn((s) => ({ ...s })),
      save: jest.fn(async (s) => ({ id: 30, ...s })),
    };
    const systemService: any = {
      getValue: jest.fn().mockResolvedValue('warn'),
    };

    const service = new CustomersService(
      customerRepo,
      contactRepo,
      commentRepo,
      creditRepo,
      transRepo,
      sessionRepo,
      systemService,
    );

    return {
      service,
      customerRepo,
      contactRepo,
      commentRepo,
      creditRepo,
      transRepo,
      sessionRepo,
      systemService,
      qb,
    };
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('create', () => {
    it('attaches parent, maps contacts, and warns on duplicate email when policy fails to load', async () => {
      const { service, customerRepo, contactRepo, systemService } = createDeps();
      systemService.getValue.mockRejectedValue(new Error('Config unavailable'));

      const parentEntity = { id: 5, code: 'KH-2612-0001', name: 'Khách hàng Cha Test' };
      const dupEmailCustomer = { id: 9, code: 'KH-2612-0002', email: 'test01@example.com' };

      customerRepo.manager.createQueryBuilder().getRawMany.mockResolvedValueOnce([dupEmailCustomer]);
      customerRepo.findOne
        .mockResolvedValueOnce(null) // code uniqueness
        .mockResolvedValueOnce(dupEmailCustomer) // email duplicate
        .mockResolvedValueOnce(parentEntity); // parent_id

      const saved = await service.create({
        code: 'KH-2612-0099',
        name: 'Khách hàng Test 01',
        email: '  TEST01@example.com ',
        parent_id: 5,
        contacts: [{ full_name: 'Liên hệ Test 01', phone: '0900000001', email: 'lh01@example.com' }],
      });

      expect(contactRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ full_name: 'Liên hệ Test 01' }),
      );
      expect(saved.parent).toEqual(parentEntity);
      expect((saved as any).warning).toContain('KH-2612-0002');
      expect((saved as any).duplicate_codes).toEqual(['KH-2612-0002']);
    });

    it('rejects duplicate email when duplicate policy is block', async () => {
      const { service, customerRepo, systemService } = createDeps();
      systemService.getValue.mockResolvedValue('block');
      customerRepo.manager.createQueryBuilder().getRawMany.mockResolvedValueOnce([{ id: 9, email: 'dup@example.com' }]);
      customerRepo.findOne
        .mockResolvedValueOnce(null) // code
        .mockResolvedValueOnce({ id: 9, code: 'KH-DUP-01' }); // email

      await expect(
        service.create({
          code: 'KH-NEW-01',
          name: 'Khách hàng Test 02',
          email: 'dup@example.com',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('update', () => {
    it('throws NotFoundException when customer does not exist', async () => {
      const { service, customerRepo } = createDeps();
      customerRepo.findOne.mockResolvedValue(null);

      await expect(service.update(999, { name: 'Khách hàng Test 01' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rejects self-parenting and updates parent, contacts, and normalized email', async () => {
      const { service, customerRepo, contactRepo, qb } = createDeps();
      const existing = { id: 10, code: 'KH-10', name: 'Khách hàng Test 01', contacts: [] };
      const parent = { id: 2, code: 'KH-02', name: 'Khách hàng Cha Test' };

      customerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce(existing);
      await expect(service.update(10, { parent_id: 10 })).rejects.toThrow(BadRequestException);

      customerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce({ ...existing }).mockResolvedValueOnce(parent);
      qb.getOne.mockResolvedValue(null);

      const updated = await service.update(10, {
        parent_id: 2,
        email: ' TestUpdated@EXAMPLE.com ',
        contacts: [{ full_name: 'Người liên hệ Test', phone: '0900000001' }],
      });

      expect(contactRepo.delete).toHaveBeenCalledWith({ customer: { id: 10 } });
      expect(contactRepo.create).toHaveBeenCalledTimes(1);
      expect(customerRepo.findOne).toHaveBeenNthCalledWith(1, {
        select: { id: true }, where: { id: 10 }, lock: { mode: 'pessimistic_write' },
      });
      expect(updated.parent).toEqual(parent);
      expect(updated.email).toBe('testupdated@example.com');
    });

    it('throws BadRequestException on duplicate email during update when policy is block', async () => {
      const { service, customerRepo, systemService, qb } = createDeps();
      systemService.getValue.mockResolvedValue('block');
      customerRepo.findOne.mockResolvedValue({ id: 10, code: 'KH-10', name: 'Khách hàng Test 01' });
      qb.getRawMany.mockResolvedValueOnce([{ id: 11, email: 'taken@example.com' }]);
      customerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce({ id: 10, code: 'KH-10' })
        .mockResolvedValueOnce({ id: 11, code: 'KH-11' });

      await expect(
        service.update(10, { email: 'taken@example.com' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('checkDuplicate', () => {
    it('returns duplicate email info and excludes current id when specified', async () => {
      const { service, qb, customerRepo } = createDeps();
      qb.getRawMany.mockResolvedValueOnce([{ id: 77, email: 'test01@example.com' }]);
      customerRepo.findOne.mockResolvedValueOnce({ id: 77, code: 'KH-077' });

      const hit = await service.checkDuplicate({
        email: '  TEST01@EXAMPLE.COM ',
        excludeId: 12,
      });

      expect(qb.andWhere).toHaveBeenCalledWith('c.id != :id', { id: 12 });
      expect(hit).toEqual({
        hasDuplicate: true,
        duplicateType: 'email',
        customer: { id: 77, code: 'KH-077' },
      });

      qb.getRawMany.mockResolvedValueOnce([{ id: 77, email: 'test01@example.com' }]);
      const miss = await service.checkDuplicate({ email: 'unique@example.com' });
      expect(miss).toEqual({ hasDuplicate: false });
    });
  });

  describe('addComment', () => {
    it('throws NotFoundException when customer missing and BadRequestException on empty sanitized content', async () => {
      const { service, customerRepo } = createDeps();
      customerRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.addComment(99, 'Nội dung test', 'STAFF', 'Admin Test'),
      ).rejects.toThrow(NotFoundException);

      customerRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'Khách hàng Test 01' });
      await expect(
        service.addComment(1, '<script></script>   ', 'STAFF', 'Admin Test'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('impersonate', () => {
    it('throws NotFoundException when customer does not exist', async () => {
      const { service, customerRepo } = createDeps();
      customerRepo.findOne.mockResolvedValue(null);

      await expect(service.impersonate(404)).rejects.toThrow(NotFoundException);
    });

    it('locks the customer and refuses impersonation when inactive', async () => {
      const { service, customerRepo, sessionRepo } = createDeps();
      customerRepo.findOne.mockResolvedValue({ id: 42, is_active: false });
      const result = service.impersonate(42);
      await expect(result).rejects.toBeInstanceOf(BadRequestException);
      await expect(result).rejects.toThrow('Khách hàng đã ngừng dùng, không mở được cổng khách');
      expect(customerRepo.findOne).toHaveBeenCalledWith({ where: { id: 42 }, lock: { mode: 'pessimistic_write' } });
      expect(sessionRepo.save).not.toHaveBeenCalled();
    });

    it('creates a 1-hour portal session with normalized Vietnamese slug', async () => {
      const { service, customerRepo, sessionRepo } = createDeps();
      customerRepo.findOne.mockResolvedValue({
        id: 42,
        name: 'Công ty Đồ Gỗ Đặc Biệt Test 01!',
      });

      const result = await service.impersonate(42);

      expect(result.slug).toBe('cong-ty-do-go-dac-biet-test-01-42');
      expect(result.token).toMatch(/^[0-9a-f-]+-[0-9a-f]{32}$/);
      expect(sessionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          customer_id: 42,
          token: result.token,
          slug: result.slug,
          expires_at: expect.any(Date),
        }),
      );
      expect(sessionRepo.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('addCredit edge & fallback paths', () => {
    it('rejects zero/negative/non-finite amount and missing customer', async () => {
      const { service, customerRepo } = createDeps();

      await expect(
        service.addCredit(1, 0, CreditTransactionType.ADD),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.addCredit(1, -50, CreditTransactionType.ADD),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.addCredit(1, Number.NaN, CreditTransactionType.ADD),
      ).rejects.toThrow(BadRequestException);

      customerRepo.findOne.mockResolvedValue(null);
      await expect(
        service.addCredit(999, 100, CreditTransactionType.ADD),
      ).rejects.toThrow(NotFoundException);
    });

    it('falls back to non-transactional execution when manager.transaction is absent', async () => {
      const { service, customerRepo, creditRepo } = createDeps();
      // Ensure manager.transaction is undefined to hit fallback path
      delete customerRepo.manager.transaction;
      customerRepo.findOne.mockResolvedValue({ id: 5, credit_balance: 200 });

      const saved = await service.addCredit(5, 50, CreditTransactionType.REFUND, 'Hoàn credit test');

      expect(saved.amount).toBe(50);
      expect(customerRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 5, credit_balance: 150 }),
      );
      expect(creditRepo.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('getPortrait360Data resilience fallbacks', () => {
    it('returns empty payments, pfos, and comments when sub-queries throw', async () => {
      const { service, customerRepo, commentRepo } = createDeps();
      customerRepo.findOne.mockResolvedValue({
        id: 8,
        code: 'KH-008',
        name: 'Khách hàng Test 08',
        type: CustomerType.CUSTOMER,
        orders: [
          {
            id: 101,
            order_code: 'SO-2612-001',
            status: 'CONFIRMED',
            total_amount: 500000,
            items: [{ id: 1, product_id: 3, quantity: 2, unit_price: 250000, subtotal: 500000 }],
          },
        ],
        contacts: [],
      });
      jest
        .spyOn(orderPaymentUtil, 'loadOrderPaymentSummaryMap')
        .mockRejectedValue(new Error('payment query error'));
      customerRepo.manager.getRepository.mockImplementation(() => {
        throw new Error('PFO repo error');
      });
      commentRepo.find.mockRejectedValue(new Error('comment query error'));

      const portrait = await service.getPortrait360Data(8);

      expect(portrait.summary.total_paid).toBe(0);
      expect(portrait.summary.total_debt).toBe(500000);
      expect(portrait.pfos).toEqual([]);
      expect(portrait.comments).toEqual([]);
    });
  });
});
