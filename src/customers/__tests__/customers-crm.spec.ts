import { CustomersService } from '../customers.service';
import { CustomerType } from '../customer.entity';
import { BadRequestException } from '@nestjs/common';

describe('Customers CRM & Duplicate Checks (TASK SALES-R1)', () => {
  let service: CustomersService;
  let mockCustomerRepo: any;
  let mockContactRepo: any;
  let mockCommentRepo: any;
  let mockTransRepo: any;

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
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };

    service = new CustomersService(
      mockCustomerRepo,
      mockContactRepo,
      mockCommentRepo,
      {} as any,
      mockTransRepo,
      {} as any,
    );
  });

  describe('create duplicate validation', () => {
    it('rejects creating customer if phone already exists', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // code check
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 5, name: 'Khách hàng Cũ 01', code: 'KH-001' }); // phone check

      await expect(
        service.create({
          code: 'KH-NEW',
          name: 'Khách hàng Mới',
          phone: '0900000001',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects creating customer if email already exists', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // code check
      mockCustomerRepo.findOne.mockResolvedValueOnce(null); // phone check
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 6, name: 'Khách hàng Cũ 02', code: 'KH-002' }); // email check

      await expect(
        service.create({
          code: 'KH-NEW2',
          name: 'Khách hàng Mới 2',
          phone: '0900000002',
          email: 'test@example.com',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('checkDuplicate', () => {
    it('returns hasDuplicate=true when phone matches an existing customer', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValueOnce({ id: 7, code: 'KH-007', name: 'Khách Đã Có' }),
      };
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.checkDuplicate({ phone: '0900000007' });
      expect(res.hasDuplicate).toBe(true);
      expect(res.duplicateType).toBe('phone');
      expect(res.customer?.code).toBe('KH-007');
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

      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValueOnce([
          { type: 'INCOME', reference_code: 'SO-001', amount: 400000 },
          { type: 'EXPENSE', reference_type: 'SALES', reference_code: 'SO-001', amount: 100000 }, // Refund or sales fee, must NOT count as customer payment
        ]),
      };
      mockTransRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.getPortrait360Data(50);
      expect(res.summary.total_revenue).toBe(1000000);
      expect(res.summary.total_paid).toBe(400000);
      expect(res.summary.total_debt).toBe(600000);
    });
  });
});
