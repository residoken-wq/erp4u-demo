import { emailQuery } from './email-query.stub';
jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CustomersService, normalizeCustomerEmail, normalizeCustomerPhone } from '../customers.service';
import { customerPhoneHash } from '../customer-phone-hash';
import { CustomerType } from '../customer.entity';
import { loadOrderPaymentSummaryMap } from '../../finance/order-payment';

jest.mock('../../finance/order-payment', () => ({
  ...jest.requireActual('../../finance/order-payment'),
  loadOrderPaymentSummaryMap: jest.fn(),
}));

describe('CustomersService (TEST-COV10)', () => {
  let service: CustomersService;
  let mockCustomerRepo: any;
  let mockContactRepo: any;
  let mockCommentRepo: any;
  let mockCreditRepo: any;
  let mockTransRepo: any;
  let mockSessionRepo: any;
  let mockSystemService: any;

  const makeQueryBuilder = (overrides: Record<string, any> = {}) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(null),
    getMany: jest.fn().mockResolvedValue([]),
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();

    mockCustomerRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 100, ...d })),
      remove: jest.fn(async (d) => d),
      createQueryBuilder: jest.fn(() => makeQueryBuilder()),
      manager: {
        createQueryBuilder: jest.fn(() => emailQuery([{ id: 6, email: 'test01@example.com' }])),
        transaction: jest.fn(async (cb: any) => cb({
          getRepository: (entity: any) => entity?.name === 'Customer' ? mockCustomerRepo
            : entity?.name === 'CustomerContact' ? mockContactRepo : { delete: jest.fn() },
        })),
        getRepository: jest.fn(() => ({
          createQueryBuilder: jest.fn(() => makeQueryBuilder()),
        })),
      },
    };
    mockContactRepo = {
      create: jest.fn((c) => ({ ...c })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockCommentRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockCreditRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockTransRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockSessionRepo = {
      create: jest.fn((s) => ({ ...s })),
      save: jest.fn(async (s) => s),
    };
    mockSystemService = {
      getValue: jest.fn().mockResolvedValue('warn'),
    };
    (loadOrderPaymentSummaryMap as jest.Mock).mockResolvedValue(new Map());

    service = new CustomersService(
      mockCustomerRepo,
      mockContactRepo,
      mockCommentRepo,
      mockCreditRepo,
      mockTransRepo,
      mockSessionRepo,
      mockSystemService,
    );
  });

  describe('normalizeCustomerPhone & normalizeCustomerEmail', () => {
    it.each([
      [null, null],
      [undefined, null],
      ['', null],
      ['   ', null],
      ['--- () .', null],
      ['+84 90 000 0000', '0900000000'],
      ['84900000000', '0900000000'],
      ['8412345678', '8412345678'],
      ['090-000-0001', '0900000001'],
    ])('normalizeCustomerPhone(%p) -> %p', (input, expected) => {
      expect(normalizeCustomerPhone(input as any)).toBe(expected);
    });

    it.each([
      [null, null],
      [undefined, null],
      ['', null],
      ['   ', null],
      ['  Test01@Example.COM  ', 'test01@example.com'],
    ])('normalizeCustomerEmail(%p) -> %p', (input, expected) => {
      expect(normalizeCustomerEmail(input as any)).toBe(expected);
    });
  });

  describe('findAll filtering & current_debt calculation', () => {
    it('passes type and default/explicit limit in compact mode', async () => {
      mockCustomerRepo.find.mockResolvedValueOnce([{ id: 1, name: 'Khách hàng Test 01' }]);

      const compactDefault = await service.findAll({ compact: true, type: CustomerType.LEAD });
      expect(compactDefault).toHaveLength(1);
      expect(mockCustomerRepo.find).toHaveBeenCalledWith({
        where: { type: CustomerType.LEAD, is_active: true },
        order: { id: 'DESC' },
        take: 10,
        relations: ['contacts'],
      });

      await service.findAll({ compact: true, limit: 25 });
      expect(mockCustomerRepo.find).toHaveBeenLastCalledWith({
        where: { is_active: true },
        order: { id: 'DESC' },
        take: 25,
        relations: ['contacts'],
      });
    });

    it('applies type and limit in full mode and excludes CANCELLED & QUOTATION from current_debt', async () => {
      mockCustomerRepo.find.mockResolvedValueOnce([
        {
          id: 1,
          name: 'Khách hàng Test 01',
          orders: [
            { order_code: 'SO-01', status: 'CONFIRMED', total_amount: '1500000' },
            { order_code: 'SO-02', status: 'DELIVERED', total_amount: null },
            { order_code: '', status: 'CONFIRMED', total_amount: '200000' },
            { order_code: 'SO-CANCEL', status: 'CANCELLED', total_amount: '900000' },
            { order_code: 'BG-01', status: 'QUOTATION', total_amount: '400000' },
          ],
        },
        {
          id: 2,
          name: 'Khách hàng Test 02',
          orders: [{ order_code: 'SO-03', status: 'COMPLETED', total_amount: '500000' }],
        },
      ]);
      mockTransRepo.find.mockResolvedValueOnce([
        { type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-01', amount: 600000 },
        { type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-03', amount: 700000 },
      ]);

      const res: any[] = await service.findAll({ type: CustomerType.CUSTOMER, limit: 5 });

      expect(mockCustomerRepo.find).toHaveBeenCalledWith({
        order: { id: 'DESC' },
        relations: ['parent', 'contacts', 'assigned_to', 'orders'],
        where: { type: CustomerType.CUSTOMER, is_active: true },
        take: 5,
      });
      expect(mockTransRepo.find.mock.calls[0][0].where[0].reference_code.value).toEqual(['SO-01', 'SO-02', 'SO-03']);
      expect(res[0].total_revenue).toBe(1700000);
      expect(res[0].current_debt).toBe(1100000);
      expect(res[1].total_revenue).toBe(500000);
      expect(res[1].current_debt).toBe(0);
    });
  });

  describe('searchCustomersAdvanced', () => {
    it('strips AI command phrases and stop words, scores candidates, and caps at 10', async () => {
      const qb = makeQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          { id: 1, name: null, code: null },
          { id: 2, name: 'Khách hàng Test 01', code: 'KH-01' },
          { id: 3, name: 'Trường Mầm Non Test Alpha', code: 'KH-02' },
          { id: 4, name: 'Test Alpha', code: 'KH-03' },
          { id: 5, name: 'Alpha Test', code: 'KH-04' },
          { id: 6, name: 'Alpha Beta', code: 'KH-05' },
          { id: 7, name: 'Khách khác 01', code: 'KH-06' },
          { id: 8, name: 'Khách khác 02', code: 'KH-07' },
          { id: 9, name: 'Khách khác 03', code: 'KH-08' },
          { id: 10, name: 'Khách khác 04', code: 'KH-09' },
          { id: 11, name: 'Khách khác 05', code: 'KH-10' },
          { id: 12, name: 'Khách khác 06', code: 'KH-11' },
        ]),
      });
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.searchCustomersAdvanced('tổng hợp thông tin trường mầm non Test Alpha');

      expect(qb.where).toHaveBeenCalledWith(
        expect.stringContaining('LOWER(customer.name) LIKE LOWER(:q)'),
        { q: '%trường mầm non Test Alpha%' },
      );
      expect(qb.orWhere).toHaveBeenCalledWith('LOWER(customer.name) LIKE LOWER(:t_0)', { t_0: '%test%' });
      expect(qb.orWhere).toHaveBeenCalledWith('LOWER(customer.name) LIKE LOWER(:t_1)', { t_1: '%alpha%' });
      expect(qb.take).toHaveBeenCalledWith(30);
      expect(res).toHaveLength(10);
      // Exact match 'Trường Mầm Non Test Alpha' (id 3) ranks #1, then all-token ties broken by id DESC (5, 4)
      expect(res.slice(0, 3).map((c) => c.id)).toEqual([3, 5, 4]);
    });

    it('looks up formatted phone numbers by exact hash', async () => {
      const qb = makeQueryBuilder();
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.searchCustomersAdvanced('tra cứu +84 900 000 001');

      expect(qb.orWhere).toHaveBeenCalledWith('customer.phone_hash = :ph', {
        ph: customerPhoneHash('0900000001'),
      });
    });

    it('breaks score ties by descending id', async () => {
      const qb = makeQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          { id: 10, name: 'Khách Test', code: 'KH-10' },
          { id: 20, name: 'Khách Test', code: 'KH-20' },
        ]),
      });
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const res = await service.searchCustomersAdvanced('Khách Test');
      expect(res.map((c) => c.id)).toEqual([20, 10]);
    });
  });

  describe('create & update validation', () => {
    it('falls back to 0001 when latest auto-code suffix is non-numeric and combines phone+email warnings', async () => {
      mockCustomerRepo.find.mockResolvedValueOnce([{ code: 'KH-2612-ABCD' }]);
      mockCustomerRepo.findOne
        .mockResolvedValueOnce(null) // generated code check
        .mockResolvedValueOnce({ id: 5, code: 'KH-DUP-P' }) // phone check
        .mockResolvedValueOnce({ id: 6, code: 'KH-DUP-E' }); // email check

      const saved: any = await service.create({
        name: 'Khách hàng Test 01',
        phone: '+84 900 000 000',
        email: 'Test01@Example.com',
      });

      expect(saved.code).toMatch(/^KH-\d{4}-0001$/);
      expect(saved.type).toBe(CustomerType.LEAD);
      expect(saved.credit_limit).toBe(0);
      expect(saved.warning).toContain('KH-DUP-P');
      expect(saved.warning).toContain('KH-DUP-E');
      expect(saved.duplicate_codes).toEqual(['KH-DUP-P', 'KH-DUP-E']);
    });

    it('update validates QUALIFIED against existing customer.potential_value and clears parent when parent_id omitted', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce({
        id: 10,
        name: 'Khách hàng Test 01',
        parent: { id: 99 },
        potential_value: 0,
      });

      await expect(service.update(10, { lead_status: 'QUALIFIED' })).rejects.toThrow(BadRequestException);

      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce({
        id: 10,
        name: 'Khách hàng Test 01',
        parent: { id: 99 },
        potential_value: 5000000,
      });

      // Capture the saved phone fields before the response omits the internal hash.
      const persisted = jest.fn();
      mockCustomerRepo.save.mockImplementationOnce(async (customer) => {
        persisted(customer.phone, customer.phone_hash);
        return customer;
      });
      const updated = await service.update(10, {
        lead_status: 'QUALIFIED',
        phone: '   ',
        email: null,
      });

      expect(updated.parent).toBeNull();
      expect(updated.phone).toBeNull();
      expect(persisted).toHaveBeenCalledWith(null, null);
      expect(updated.email).toBeNull();
      expect(mockCustomerRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('update blocks duplicate phone under block policy and allows under warn policy', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce({ id: 10, name: 'Khách hàng Test 01' });
      const qbDup = makeQueryBuilder({
        getOne: jest.fn().mockResolvedValueOnce({ id: 11, code: 'KH-OTHER' }),
      });
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(qbDup);
      mockSystemService.getValue.mockResolvedValueOnce('block');

      await expect(service.update(10, { phone: '0900000000' })).rejects.toThrow(BadRequestException);
      const phoneHash = customerPhoneHash('0900000000');
      expect(qbDup.where).toHaveBeenCalledWith('c.phone_hash = :phoneHash AND c.id != :id', { phoneHash, id: 10 });

      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 10 }).mockResolvedValueOnce({ id: 10, name: 'Khách hàng Test 01' });
      mockCustomerRepo.createQueryBuilder.mockReturnValueOnce(
        makeQueryBuilder({ getOne: jest.fn().mockResolvedValueOnce({ id: 11, code: 'KH-OTHER' }) }),
      );
      mockSystemService.getValue.mockResolvedValueOnce('warn');

      const res = await service.update(10, { phone: '0900000000' });
      expect(res.phone).toBe('0900000000');
      expect(mockCustomerRepo.save).toHaveBeenCalledWith(expect.objectContaining({ phone_hash: phoneHash }));
    });
  });

  describe('checkDuplicate, convertToCustomer, updateBodFollowUp, updatePortraitNotes', () => {
    it('checkDuplicate handles empty params and excludes excludeId on email lookup', async () => {
      expect(await service.checkDuplicate({ phone: '   ', email: '' })).toEqual({ hasDuplicate: false });

      const qb = emailQuery([{ id: 8, email: 'test01@example.com' }]);
      mockCustomerRepo.manager.createQueryBuilder.mockReturnValueOnce(qb);
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 8, code: 'KH-008' });

      const res = await service.checkDuplicate({ email: ' Test01@Example.com ', excludeId: 5 });
      expect(qb.andWhere).toHaveBeenCalledWith('c.id != :id', { id: 5 });
      expect(res).toEqual({
        hasDuplicate: true,
        duplicateType: 'email',
        customer: { id: 8, code: 'KH-008' },
      });
    });

    it('throws NotFoundException when target customer does not exist in CRM helpers', async () => {
      mockCustomerRepo.findOne.mockResolvedValue(null);

      await expect(service.convertToCustomer(999)).rejects.toThrow(NotFoundException);
      await expect(service.updateBodFollowUp(999, { note: 'Test' })).rejects.toThrow(NotFoundException);
      await expect(service.updatePortraitNotes(999, 'Ghi chú test')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getOrders & getPortrait360Data', () => {
    it('getOrders sorts by created_at with order_date fallback and handles missing total_amount', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce({
        id: 1,
        orders: [
          { id: 1, order_code: 'SO-OLD', order_date: '2026-01-01', total_amount: null },
          { id: 2, order_code: 'SO-NEW', created_at: '2026-02-01', total_amount: '300000' },
        ],
      });
      mockTransRepo.find.mockResolvedValueOnce([
        { type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-NEW', amount: 100000 },
      ]);

      const orders = await service.getOrders(1);
      expect(orders.map((o: any) => o.order_code)).toEqual(['SO-NEW', 'SO-OLD']);
      expect(orders[0]).toMatchObject({ total_amount: 300000, paid_amount: 100000 });
      expect(orders[1]).toMatchObject({ total_amount: 0, paid_amount: 0 });
    });

    it('getPortrait360Data handles 0 orders, cancelled BG vs SO, and username fallback', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce({
        id: 20,
        code: 'KH-020',
        name: 'Khách hàng Test 20',
        assigned_to: { id: 3, username: 'sales_demo' },
        contacts: [],
        orders: [],
      });

      const emptyRes = await service.getPortrait360Data(20);
      expect(emptyRes.customer.assigned_to).toEqual({ id: 3, name: 'sales_demo' });
      expect(emptyRes.summary.win_rate).toBe(0);
      expect(emptyRes.summary.avg_order_value).toBe(0);

      mockCustomerRepo.findOne.mockResolvedValueOnce({
        id: 21,
        code: 'KH-021',
        name: 'Khách hàng Test 21',
        orders: [
          {
            id: 1,
            order_code: 'BG-001',
            status: 'CANCELLED',
            total_amount: 200000,
            items: [{ id: 11, product_id: 5, quantity: 2, unit_price: 100000 }],
          },
          {
            id: 2,
            order_code: 'SO-CANCEL',
            status: 'CANCELLED',
            total_amount: 500000,
            items: [],
          },
          {
            id: 3,
            order_code: 'SO-003',
            status: 'CONFIRMED',
            total_amount: 1000000,
            items: [{ id: 12, product_id: 6, quantity: 2, unit_price: 500000 }],
          },
        ],
      });
      mockTransRepo.find.mockResolvedValueOnce([
        { type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-003', amount: 400000 },
      ]);

      const res = await service.getPortrait360Data(21);
      expect(res.quotations).toHaveLength(1);
      expect(res.sales_orders).toHaveLength(2);
      expect(res.summary.total_orders).toBe(1);
      expect(res.summary.total_revenue).toBe(1000000);
      expect(res.summary.total_paid).toBe(400000);
      expect(res.summary.total_debt).toBe(600000);
      expect(res.summary.win_rate).toBe(50);
      expect(res.summary.avg_order_value).toBe(1000000);
      expect(res.summary.top_products[0]).toMatchObject({
        name: 'Sản phẩm',
        quantity: 2,
        subtotal: 1000000,
      });
    });
  });
});
