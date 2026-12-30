import { emailQuery } from './email-query.stub';
import { CustomersService, normalizeCustomerPhone, normalizeCustomerEmail } from '../customers.service';
import { customerPhoneHash } from '../customer-phone-hash';
import { CustomerType } from '../customer.entity';
import { BadRequestException } from '@nestjs/common';

describe('Customers CRM & Duplicate Checks (TASK SALES-R1)', () => {
  let service: CustomersService;
  let mockCustomerRepo: any;
  let mockContactRepo: any;
  let mockCommentRepo: any;
  let mockTransRepo: any;
  let mockSystemService: any;

  beforeEach(() => {
    mockCustomerRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((c) => ({ ...c })),
      save: jest.fn(async (c) => ({ id: 1, ...c })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
      manager: {
        createQueryBuilder: () => emailQuery([{ id: 6, email: 'test@example.com' }]),
        getRepository: jest.fn(() => ({
          createQueryBuilder: jest.fn(() => ({
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
          })),
        })),
      },
    };
    mockContactRepo = {
      create: jest.fn((c) => ({ ...c })),
    };
    mockCommentRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockTransRepo = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };
    mockSystemService = {
      getValue: jest.fn().mockResolvedValue('warn'),
    };

    service = new CustomersService(
      mockCustomerRepo,
      mockContactRepo,
      mockCommentRepo,
      {} as any,
      mockTransRepo,
      {} as any,
      mockSystemService,
    );
  });

  describe('phone & email normalization', () => {
    it('normalizes VN phone numbers (+84, dots, dashes, spaces)', () => {
      expect(normalizeCustomerPhone('+84 90 123 4567')).toBe('0901234567');
      expect(normalizeCustomerPhone('090.123.4567')).toBe('0901234567');
      expect(normalizeCustomerPhone('090-123-4567')).toBe('0901234567');
      expect(normalizeCustomerPhone('+84901234567')).toBe('0901234567');
      expect(normalizeCustomerPhone('84901234567')).toBe('0901234567');
      expect(normalizeCustomerPhone(undefined)).toBeNull();
    });

    it('normalizes email (trim and lowercase)', () => {
      expect(normalizeCustomerEmail('  User@Example.COM  ')).toBe('user@example.com');
      expect(normalizeCustomerEmail(undefined)).toBeNull();
    });
  });

  describe('create duplicate validation (CUSTOMER_DUPLICATE_POLICY)', () => {
    it('under warn mode (default), saves customer with warning if phone duplicate exists', async () => {
      mockSystemService.getValue.mockResolvedValueOnce('warn');
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // code check
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 5, code: 'KH-001' }); // phone check

      const res = await service.create({
        code: 'KH-NEW',
        name: 'Khách hàng Mới',
        phone: '+84 90 123 4567',
      });

      expect(res).toBeDefined();
      expect((res as any).warning).toContain('KH-001');
      const phoneHash = customerPhoneHash('0901234567');
      expect(mockCustomerRepo.findOne).toHaveBeenCalledWith({ where: { phone_hash: phoneHash } });
      expect(mockCustomerRepo.save).toHaveBeenCalledWith(expect.objectContaining({
        phone: '0901234567',
        phone_hash: phoneHash,
      }));
      expect(res).not.toHaveProperty('phone_hash');
    });

    it('under block mode, throws BadRequestException if phone already exists', async () => {
      mockSystemService.getValue.mockResolvedValueOnce('block');
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // code check
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 5, code: 'KH-001' }); // phone check

      await expect(
        service.create({
          code: 'KH-NEW',
          name: 'Khách hàng Mới',
          phone: '0901234567',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('under block mode, throws BadRequestException if email already exists', async () => {
      mockSystemService.getValue.mockResolvedValueOnce('block');
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // code check
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // phone check
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 6, code: 'KH-002' }); // email check

      await expect(
        service.create({
          code: 'KH-NEW2',
          name: 'Khách hàng Mới 2',
          phone: '0900000002',
          email: 'Test@Example.COM',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('checkDuplicate', () => {
    it('returns hasDuplicate=true with minimal info (id, code only) when phone matches', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValueOnce({ id: 7, code: 'KH-007', name: 'Khách Đã Có', phone: '0900000007' }),
      };
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.checkDuplicate({ phone: '+84 900 000 007' });
      expect(qb.where).toHaveBeenCalledWith('c.phone_hash = :phoneHash', {
        phoneHash: customerPhoneHash('0900000007'),
      });
      expect(res.hasDuplicate).toBe(true);
      expect(res.duplicateType).toBe('phone');
      expect(res.customer).toEqual({ id: 7, code: 'KH-007' });
      expect((res.customer as any).phone).toBeUndefined();
    });

    it('returns hasDuplicate=false when no match found', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValueOnce(null),
      };
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.checkDuplicate({ phone: '0988888888' });
      expect(res.hasDuplicate).toBe(false);
    });
  });

  describe('convertToCustomer', () => {
    it('converts lead type to CUSTOMER', async () => {
      const mockLead = { id: 10, name: 'Lead 01', type: CustomerType.LEAD };
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockLead);

      const res = await service.convertToCustomer(10);
      expect(res.type).toBe(CustomerType.CUSTOMER);
      expect(mockCustomerRepo.save).toHaveBeenCalledWith(expect.objectContaining({ type: CustomerType.CUSTOMER }));
    });
  });

  describe('getPortrait360Data debt calculation', () => {
    it('only counts INCOME transactions for payment, ignores EXPENSE with reference_type SALES', async () => {
      const mockCustomer = {
        id: 50,
        code: 'KH-050',
        name: 'Khách Test 360',
        orders: [
          {
            id: 1,
            order_code: 'SO-001',
            status: 'COMPLETED',
            total_amount: 1000000,
            items: [],
          },
        ],
      };
      mockCustomerRepo.findOne.mockResolvedValueOnce(mockCustomer);

      const txRows = [
        { type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-001', amount: 400000 },
        { type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-001', amount: 100000 }, // Refund or sales fee, must NOT count as customer payment
      ];
      mockTransRepo.find.mockImplementationOnce(async ({ where }: any) => {
        const clauses = Array.isArray(where) ? where : [where];
        return txRows.filter((tx) =>
          clauses.some((clause) => (!clause?.type || clause.type === tx.type) && (!clause?.status || clause.status === tx.status)),
        );
      });

      const res = await service.getPortrait360Data(50);
      expect(res.summary.total_revenue).toBe(1000000);
      expect(res.summary.total_paid).toBe(400000);
      expect(res.summary.total_debt).toBe(600000);
    });
  });
});
