import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CustomersService } from '../customers.service';
import { CustomerType } from '../customer.entity';
import { CreditTransactionType } from '../customer-credit.entity';
import { loadOrderPaymentSummaryMap } from '../../finance/order-payment';

jest.mock('../../finance/order-payment', () => ({
    loadOrderPaymentSummaryMap: jest.fn(),
}));

describe('CustomersService (Credit, Debt, CRUD, Search, 360)', () => {
    let service: CustomersService;
    let mockCustomerRepo: any;
    let mockContactRepo: any;
    let mockCommentRepo: any;
    let mockCreditRepo: any;
    let mockTransRepo: any;
    let mockSessionRepo: any;
    let mockSystemService: any;
    let mockPfoRepo: any;
    let mockQb: any;
    let mockTxCustomerRepo: any;
    let mockTxCreditRepo: any;

    beforeEach(() => {
        jest.clearAllMocks();

        mockQb = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null),
            getMany: jest.fn().mockResolvedValue([]),
        };

        mockPfoRepo = {
            createQueryBuilder: jest.fn(() => ({
                where: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                getMany: jest.fn().mockResolvedValue([]),
            })),
        };

        mockTxCustomerRepo = {
            findOne: jest.fn(),
            save: jest.fn(async (c) => c),
        };

        mockTxCreditRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((d) => ({ ...d })),
            save: jest.fn(async (d) => ({ id: 500, ...d })),
        };

        mockCustomerRepo = {
            findOne: jest.fn(),
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((d) => ({ ...d })),
            save: jest.fn(async (d) => ({ id: 1, ...d })),
            remove: jest.fn(async (d) => d),
            createQueryBuilder: jest.fn(() => mockQb),
            manager: {
                transaction: jest.fn(async (cb) =>
                    cb({
                        getRepository: (entity: any) => {
                            if (entity?.name === 'CustomerCredit') return mockTxCreditRepo;
                            return mockTxCustomerRepo;
                        },
                    }),
                ),
                getRepository: jest.fn((entity: any) =>
                    entity === 'CustomerOpeningBalance'
                        ? { findOne: jest.fn().mockResolvedValue(null) }
                        : mockPfoRepo,
                ),
            },
        };

        mockContactRepo = {
            create: jest.fn((d) => ({ ...d })),
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        mockCommentRepo = {
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((d) => ({ ...d })),
            save: jest.fn(async (d) => ({ id: 20, ...d })),
        };

        mockCreditRepo = {
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((d) => ({ ...d })),
            save: jest.fn(async (d) => ({ id: 501, ...d })),
        };

        mockTransRepo = {};
        mockSessionRepo = {
            create: jest.fn((d) => ({ ...d })),
            save: jest.fn(async (d) => ({ id: 30, ...d })),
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

    describe('addCredit & getCreditHistory', () => {
        it('rejects zero, negative, or non-finite credit amounts', async () => {
            await expect(service.addCredit(1, 0, CreditTransactionType.ADD)).rejects.toThrow(BadRequestException);
            await expect(service.addCredit(1, -50, CreditTransactionType.ADD)).rejects.toThrow(BadRequestException);
            await expect(service.addCredit(1, Number.NaN, CreditTransactionType.ADD)).rejects.toThrow(BadRequestException);
        });

        it('throws NotFoundException when customer does not exist', async () => {
            mockTxCustomerRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.addCredit(999, 100000, CreditTransactionType.ADD)).rejects.toThrow(NotFoundException);
        });

        it('adds credit inside transaction and rounds currency to 2 decimals', async () => {
            const customer = { id: 10, credit_balance: 50000.12 };
            mockTxCustomerRepo.findOne.mockResolvedValueOnce(customer);

            const saved = await service.addCredit(10, 25000.345, CreditTransactionType.ADD, 'Trả dư', 'SO-01');

            expect(saved.amount).toBe(25000.35);
            expect(customer.credit_balance).toBe(75000.47);
            expect(mockTxCustomerRepo.save).toHaveBeenCalledWith(customer);
        });

        it('deducts credit on USE and REFUND, and rejects insufficient balance', async () => {
            const customer = { id: 10, credit_balance: 100000 };
            mockTxCustomerRepo.findOne.mockResolvedValue(customer);

            await expect(service.addCredit(10, 120000, CreditTransactionType.USE)).rejects.toThrow(BadRequestException);

            await service.addCredit(10, 40000, CreditTransactionType.USE, 'Cấn trừ', 'SO-02');
            expect(customer.credit_balance).toBe(60000);

            await service.addCredit(10, 60000, CreditTransactionType.REFUND, 'Hoàn tiền', 'PC-01');
            expect(customer.credit_balance).toBe(0);
        });

        it('returns existing credit record when idempotencyKey matches (and supports external EntityManager)', async () => {
            const existing = { id: 77, customer_id: 10, idempotency_key: 'IDEM-CR-1', amount: 50000 };
            const extCustomerRepo = {
                findOne: jest.fn().mockResolvedValue({ id: 10, credit_balance: 50000 }),
                save: jest.fn(),
            };
            const extCreditRepo = {
                findOne: jest.fn().mockResolvedValue(existing),
                create: jest.fn(),
                save: jest.fn(),
            };
            const externalManager = {
                getRepository: jest.fn((entity: any) =>
                    entity?.name === 'CustomerCredit' ? extCreditRepo : extCustomerRepo,
                ),
            } as any;

            const result = await service.addCredit(10, 50000, CreditTransactionType.ADD, 'Dup', 'SO-03', {
                manager: externalManager,
                idempotencyKey: ' IDEM-CR-1 ',
            });

            expect(result).toBe(existing);
            expect(extCreditRepo.save).not.toHaveBeenCalled();
            expect(extCustomerRepo.save).not.toHaveBeenCalled();
        });

        it('fetches credit history ordered by created_at DESC, id DESC', async () => {
            mockCreditRepo.find.mockResolvedValueOnce([{ id: 2 }, { id: 1 }]);
            const res = await service.getCreditHistory(10);
            expect(res).toHaveLength(2);
            expect(mockCreditRepo.find).toHaveBeenCalledWith({
                where: { customer_id: 10 },
                order: { created_at: 'DESC', id: 'DESC' },
            });
        });
    });

    describe('findAll, getOrders & getPortrait360Data (debt calculations)', () => {
        it('supports compact fast path in findAll', async () => {
            mockCustomerRepo.find.mockResolvedValueOnce([{ id: 1, name: 'Khách hàng Test 01' }]);
            const res = await service.findAll({ type: CustomerType.CUSTOMER, limit: 5, compact: true });
            expect(res).toHaveLength(1);
            expect(mockCustomerRepo.find).toHaveBeenCalledWith({
                where: { type: CustomerType.CUSTOMER },
                order: { id: 'DESC' },
                take: 5,
                relations: ['contacts'],
            });
        });

        it('computes total_revenue and current_debt ignoring CANCELLED and QUOTATION orders', async () => {
            mockCustomerRepo.find.mockResolvedValueOnce([
                {
                    id: 1,
                    name: 'Khách hàng Test 01',
                    orders: [
                        { order_code: 'SO-01', status: 'CONFIRMED', total_amount: 1000000 },
                        { order_code: 'BG-01', status: 'QUOTATION', total_amount: 5000000 },
                        { order_code: 'SO-02', status: 'CANCELLED', total_amount: 2000000 },
                    ],
                },
            ]);
            (loadOrderPaymentSummaryMap as jest.Mock).mockResolvedValueOnce(
                new Map([['SO-01', { paid_amount: 350000, deposit_date: null }]]),
            );

            const res: any[] = await service.findAll({ type: CustomerType.CUSTOMER, limit: 10 });
            expect(res[0].total_revenue).toBe(1000000);
            expect(res[0].current_debt).toBe(650000);
        });

        it('getOrders throws NotFoundException for missing customer and falls back when payment summary fails', async () => {
            mockCustomerRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.getOrders(1)).rejects.toThrow(NotFoundException);

            mockCustomerRepo.findOne.mockResolvedValueOnce({
                id: 1,
                orders: [
                    { order_code: 'SO-OLD', total_amount: 100000, created_at: '2026-01-01T00:00:00Z' },
                    { order_code: 'SO-NEW', total_amount: 200000, created_at: '2026-02-01T00:00:00Z' },
                ],
            });
            (loadOrderPaymentSummaryMap as jest.Mock).mockRejectedValueOnce(new Error('db timeout'));

            const orders = await service.getOrders(1);
            expect(orders[0].order_code).toBe('SO-NEW');
            expect(orders[0].paid_amount).toBe(0);
        });

        it('getPortrait360Data computes summary metrics, PFO counts, and top products', async () => {
            mockCustomerRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.getPortrait360Data(404)).rejects.toThrow(NotFoundException);

            mockCustomerRepo.findOne.mockResolvedValueOnce({
                id: 5,
                code: 'KH-2601-0001',
                name: 'Khách hàng Test 01',
                type: CustomerType.CUSTOMER,
                credit_limit: 5000000,
                credit_balance: 100000,
                assigned_to: { id: 1, full_name: 'Nhân viên Test' },
                contacts: [{ id: 1, full_name: 'Liên hệ Test', job_title: 'Mua hàng', phone: '0900000001' }],
                orders: [
                    {
                        id: 10,
                        order_code: 'BG-001',
                        status: 'QUOTATION',
                        total_amount: 300000,
                        items: [{ id: 1, product_id: 11, sku: 'SKU-1', quantity: 2, unit_price: 150000 }],
                    },
                    {
                        id: 11,
                        order_code: 'SO-001',
                        status: 'CONFIRMED',
                        total_amount: 1000000,
                        items: [{ id: 2, product_id: 12, sku: 'SKU-2', quantity: 5, unit_price: 200000, subtotal: 1000000 }],
                    },
                    {
                        id: 12,
                        order_code: 'SO-002',
                        status: 'CANCELLED',
                        total_amount: 400000,
                        items: [],
                    },
                ],
            });
            (loadOrderPaymentSummaryMap as jest.Mock).mockResolvedValueOnce(
                new Map([['SO-001', { paid_amount: 600000, deposit_date: null }]]),
            );
            mockPfoRepo.createQueryBuilder.mockReturnValueOnce({
                where: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                getMany: jest.fn().mockResolvedValue([
                    { id: 1, status: 'IN_PRODUCTION', risk_status: 'AMBER' },
                    { id: 2, status: 'CLOSED', risk_status: 'GREEN' },
                ]),
            });

            const res = await service.getPortrait360Data(5);
            expect(res.summary.total_quotations).toBe(1);
            expect(res.summary.total_orders).toBe(1);
            expect(res.summary.total_revenue).toBe(1000000);
            expect(res.summary.total_paid).toBe(600000);
            expect(res.summary.total_debt).toBe(400000);
            expect(res.summary.win_rate).toBe(50);
            expect(res.summary.pfo_summary).toEqual({
                total: 2,
                in_production: 1,
                completed: 1,
                risk_count: 1,
            });
            expect(res.summary.top_products[0].sku).toBe('SKU-2');
        });
    });

    describe('CRUD, search, comments & impersonation', () => {
        it('create auto-generates next code and rejects duplicate customer code', async () => {
            mockQb.getOne.mockResolvedValueOnce({ code: 'KH-2612-0009' });
            mockCustomerRepo.findOne.mockResolvedValue(null);

            const created = await service.create({ name: 'Khách hàng Test 01' });
            expect(created.code.endsWith('-0010')).toBe(true);

            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 2, code: 'KH-DUP' });
            await expect(service.create({ code: 'KH-DUP', name: 'Dup' })).rejects.toThrow(BadRequestException);
        });

        it('update validates self-parent, QUALIFIED potential_value > 0, and block duplicate phone', async () => {
            mockCustomerRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.update(1, {})).rejects.toThrow(NotFoundException);

            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, potential_value: 0, contacts: [] });
            await expect(service.update(1, { parent_id: 1 })).rejects.toThrow(BadRequestException);

            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, potential_value: 0, contacts: [] });
            await expect(service.update(1, { lead_status: 'QUALIFIED', potential_value: 0 })).rejects.toThrow(
                BadRequestException,
            );

            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, potential_value: 1000, contacts: [] });
            mockQb.getOne.mockResolvedValueOnce({ id: 2, code: 'KH-02' });
            mockSystemService.getValue.mockResolvedValueOnce('block');
            await expect(service.update(1, { phone: '0900000001' })).rejects.toThrow(BadRequestException);
        });

        it('remove, addHistory, updateBodFollowUp, updatePortraitNotes handle NotFound and update state', async () => {
            mockCustomerRepo.findOne.mockResolvedValueOnce(null);
            await expect(service.remove(1)).rejects.toThrow(NotFoundException);

            const customer = { id: 1, name: 'Khách hàng Test 01', history: [] as any[] };
            mockCustomerRepo.findOne.mockResolvedValue(customer);

            await service.addHistory(1, 'Đã gọi xác nhận');
            expect(customer.history).toHaveLength(1);

            await service.updateBodFollowUp(1, { priority: 'HIGH' });
            expect((customer as any).bod_follow_up).toEqual({ priority: 'HIGH' });

            const notesRes = await service.updatePortraitNotes(1, 'Ghi chú test');
            expect(notesRes.success).toBe(true);
            expect(notesRes.portrait_notes).toBe('Ghi chú test');

            await service.remove(1);
            expect(mockCustomerRepo.remove).toHaveBeenCalledWith(customer);
        });

        it('searchCustomersAdvanced handles empty query and ranks exact matches highest', async () => {
            mockCustomerRepo.find.mockResolvedValueOnce([{ id: 1 }]);
            const emptyRes = await service.searchCustomersAdvanced('   ');
            expect(emptyRes).toEqual([{ id: 1 }]);

            mockQb.getMany.mockResolvedValueOnce([
                { id: 1, name: 'Công ty ABC Miền Bắc', code: 'KH-01' },
                { id: 2, name: 'Test Alpha', code: 'KH-02' },
            ]);
            const ranked = await service.searchCustomersAdvanced('tìm kiếm Test Alpha');
            expect(ranked[0].id).toBe(2);
        });

        it('addComment rejects empty sanitized content and impersonate creates portal session', async () => {
            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'Đoàn Test 01' });
            await expect(service.addComment(1, '<script>alert(1)</script>   ', 'STAFF', 'Tester')).rejects.toThrow(
                BadRequestException,
            );

            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'Đoàn Test 01' });
            const comment = await service.addComment(1, '<p>Xin chào</p>', 'STAFF', 'Tester');
            expect(comment.content).toContain('Xin chào');

            mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'Đoàn Test 01' });
            const session = await service.impersonate(1);
            expect(session.slug).toBe('doan-test-01-1');
            expect(session.token).toBeTruthy();
            expect(mockSessionRepo.save).toHaveBeenCalledTimes(1);
        });
    });
});
