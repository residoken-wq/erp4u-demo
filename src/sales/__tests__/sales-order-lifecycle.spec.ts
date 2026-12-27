import { TenantContext } from '../../common/tenancy/tenant-context';
import { SalesService } from '../sales.service';
import { SalesReturnService } from '../sales-return.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../sales-order.entity';
import { BookingStatus, SalesOrderItem } from '../sales-order-item.entity';
import { Product } from '../../products/product.entity';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { SalesChecklist } from '../sales-checklist.entity';
import { SalesChecklistItem } from '../sales-checklist-item.entity';

describe('Sales Order Lifecycle & Booking Stock Tests (TASK SALES-R1)', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockProductsService: any;
  let mockInventoryService: any;
  let mockCustomersService: any;
  let mockTransRepo: any;
  let mockSystemService: any;
  let mockDeliveryRepo: any;
  let mockInvoiceService: any;

  it('records one confirmation audit in the order transaction and transitions SO_PENDING to SO_CONFIRMED', async () => {
    const order = { id: 1, order_code: 'SO-DEMO-01', status: SalesOrderStatus.SO_PENDING };
    const manager = { getRepository: () => mockOrderRepo };
    mockOrderRepo.manager.transaction = jest.fn(callback => callback(manager));
    mockOrderRepo.findOne.mockResolvedValue(order);

    const result = await service.confirmOrder(1, { id: 3, username: 'demo' });
    await expect(service.confirmOrder(1, { id: 4, username: 'demo2' })).resolves.toEqual(result);
    expect(result).toEqual({
      status: SalesOrderStatus.SO_CONFIRMED,
      confirmed_at: expect.any(Date),
      confirmed_by_id: 3,
      confirmed_by_name: 'demo',
    });
    expect(mockOrderRepo.findOne).toHaveBeenCalledWith({ where: { id: 1 }, lock: { mode: 'pessimistic_write' } });
    expect(mockOrderRepo.save).toHaveBeenCalledTimes(1);
    expect(order.status).toBe(SalesOrderStatus.SO_CONFIRMED);
    expect(mockSystemService.logAction).toHaveBeenCalledTimes(1);
    expect(mockSystemService.logAction).toHaveBeenCalledWith(
      'SALES_ORDERS', 'CONFIRM_ORDER', expect.any(String), 3, 'demo', String(order.id),
      {
        old: { confirmed_at: null, status: SalesOrderStatus.SO_PENDING },
        new: { confirmed_at: result.confirmed_at, status: SalesOrderStatus.SO_CONFIRMED },
      },
      undefined, 'demo', manager,
    );
  });

  it('does not change status when confirmOrder is called again on an already-confirmed progressed order', async () => {
    const confirmedAt = new Date('2026-12-20T00:00:00Z');
    const order = {
      id: 1,
      order_code: 'SO-DEMO-02',
      status: SalesOrderStatus.DEPOSITED,
      confirmed_at: confirmedAt,
      confirmed_by_id: 3,
      confirmed_by_name: 'demo',
    };
    const manager = { getRepository: () => mockOrderRepo };
    mockOrderRepo.manager.transaction = jest.fn(callback => callback(manager));
    mockOrderRepo.findOne.mockResolvedValue(order);

    const result = await service.confirmOrder(1, { id: 4, username: 'demo2' });
    expect(result).toEqual({
      status: SalesOrderStatus.DEPOSITED,
      confirmed_at: confirmedAt,
      confirmed_by_id: 3,
      confirmed_by_name: 'demo',
    });
    expect(order.status).toBe(SalesOrderStatus.DEPOSITED);
    expect(mockOrderRepo.save).not.toHaveBeenCalled();
    expect(mockSystemService.logAction).not.toHaveBeenCalled();
  });

  it.each([SalesOrderStatus.SO_PENDING, SalesOrderStatus.SO_CONFIRMED])(
    'approveAllSamples transitions %s to SAMPLE_APPROVED',
    async initialStatus => {
      const order = { id: 1, status: initialStatus, items: [{ id: 10, is_sample_approved: false }] };
      mockOrderRepo.findOne.mockResolvedValue(order);
      mockOrderRepo.manager.save = jest.fn(async item => item);
      jest.spyOn(service as any, 'applyChecklistStage').mockResolvedValue(undefined);

      const saved = await service.approveAllSamples(1);
      expect(saved.status).toBe(SalesOrderStatus.SAMPLE_APPROVED);
      expect(order.items[0].is_sample_approved).toBe(true);
    },
  );

  it('keeps confirmed stock and production prices when bookings, BOM and prices change', async () => {
    const order = { id: 1, status: SalesOrderStatus.SO_PENDING };
    const item = { id: 2, product_id: 3, booked_quantity: 2, quantity: 5 };
    const product = { id: 3, cost_price: 12 };
    const bom = { product_id: 3, material_id: 4, quantity: 2, material: { cost_price: 5 } };
    const update = jest.fn();
    const repos = {
      SalesOrder: mockOrderRepo, SalesOrderItem: { find: async () => [item], update },
      Product: { find: async () => [product] }, BOM: { find: async () => [bom] },
      ProductRouting: { find: async () => [{ product_id: 3, id: 5, cost: 2 }] },
      ProductLogistics: { find: async () => [{ product_id: 3, id: 6, cost: 0 }] },
      ProductComponent: { find: async () => [true, false].map(include_in_cost => ({
        parent_product: product, child_product: { id: 7, product_type: 'SEMI_FINISHED', cost_price: 4 },
        quantity: 2, include_in_cost,
      })) },
    };
    mockOrderRepo.manager.transaction = cb => cb({ getRepository: entity => repos[entity.name || entity] });
    mockOrderRepo.findOne.mockResolvedValue(order);
    const actor = { id: 3, username: 'demo' };
    await service.confirmOrder(1, actor);
    const saved = update.mock.calls[0][1].expected_cost_snapshot;
    product.cost_price = 20;
    item.booked_quantity = 5;
    bom.quantity = 1;
    bom.material.cost_price = 9;
    await service.confirmOrder(1, actor);
    expect(update).toHaveBeenCalledTimes(1);
    expect(order).toMatchObject({ confirmed_estimate: { total: 84 } });
    expect(saved).toMatchObject({
      captured_on: 'SO_CONFIRMATION',
      booked_quantity: 2, production_quantity: 3,
      components: [
        { type: 'STOCK', amount: 24 }, { type: 'MATERIAL', amount: 30 },
        { type: 'ROUTING', amount: 6 }, { type: 'LOGISTICS', amount: 0, estimated: false },
        { type: 'COMPONENT', amount: 24 },
      ],
    });
  });

  it.each([SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED, SalesOrderStatus.SO_CONFIRMED, SalesOrderStatus.DEPOSITED])(
    'rejects a first confirmation for %s without saving or auditing',
    async status => {
      mockOrderRepo.manager.transaction = jest.fn(callback => callback({ getRepository: () => mockOrderRepo }));
      mockOrderRepo.findOne.mockResolvedValue({ id: 1, status });
      await expect(service.confirmOrder(1, { id: 3, username: 'demo' })).rejects.toThrow(BadRequestException);
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
      expect(mockSystemService.logAction).not.toHaveBeenCalled();
    },
  );

  beforeEach(() => {
    mockOrderRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      save: jest.fn(async (o) => o),
      update: jest.fn(),
      delete: jest.fn(async () => ({ affected: 1 })),
      create: jest.fn((o) => ({ ...o })),
      manager: {
        create: jest.fn((_, item) => ({ ...item })),
      },
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => (await mockOrderRepo.save.mock.results.at(-1)?.value) ?? null),
      })),
    };
    mockItemRepo = {
      delete: jest.fn(async () => ({ affected: 1 })),
      save: jest.fn(async (i) => i),
    };
    mockProductsService = {
      findOneBySku: jest.fn(),
      update: jest.fn(async (id, data) => data),
      getComboComponents: jest.fn().mockResolvedValue([]),
    };
    mockInventoryService = {
      adjustStock: jest.fn(async () => ({})),
      getAllStocks: jest.fn().mockResolvedValue([]),
    };
    mockCustomersService = {
      convertToCustomer: jest.fn(async (id) => ({ id })),
    };
    mockTransRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((t) => ({ ...t })),
      save: jest.fn(async (t) => ({ id: 1, ...t })),
      find: jest.fn().mockResolvedValue([]),
    };
    mockSystemService = {
      logAction: jest.fn(async () => ({})),
    };
    mockDeliveryRepo = { findOne: jest.fn().mockResolvedValue(null) };
    mockInvoiceService = { removeDraftInvoice: jest.fn() };

    const mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
      create: jest.fn((c) => ({ id: 1, ...c })),
      save: jest.fn(async (c) => ({ id: 1, ...c })),
      delete: jest.fn(),
    };
    const mockChecklistItemRepo = {
      create: jest.fn((i) => ({ id: 1, ...i })),
      save: jest.fn(async (i) => i),
      delete: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };

    service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      mockDeliveryRepo,
      { delete: jest.fn() } as any,
      mockChecklistRepo as any,
      mockChecklistItemRepo as any,
      mockSystemService,
      mockTransRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      {} as any,
      mockProductsService,
      mockInventoryService,
      mockCustomersService,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      mockInvoiceService,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      undefined,
      undefined,
      undefined,
      { getSalesReversalBalance: jest.fn().mockResolvedValue({ can_cancel_after_reversal: true, blocking_reasons: [] }) } as any,
    );
  });

  describe('cancelOrder', () => {
    it('34-03: blocks cancellation while a completed receipt is only partially refunded', async () => {
      const order = { id: 20, order_code: 'SO-DEMO', status: SalesOrderStatus.SO_PENDING, items: [] };
      mockOrderRepo.findOne.mockResolvedValue(order);
      const transactions = [
        { type: 'INCOME', reference_type: 'SALES', amount: 100 },
        { type: 'EXPENSE', reference_type: 'SALES_REFUND', amount: 40 },
      ].map(row => ({ ...row, reference_code: order.order_code, status: 'COMPLETED' }));
      const returns = Object.assign(Object.create(SalesReturnService.prototype), {
        orderRepo: mockOrderRepo,
        deliveryRepo: { find: jest.fn().mockResolvedValue([]) },
        returnRepo: { find: jest.fn().mockResolvedValue([]) },
        sourceService: { getReturnableSummary: jest.fn().mockResolvedValue({
          items: [], total_issued_quantity: 0, total_returned_quantity: 0,
        }) },
        financeService: { getTransactionsByRefCodes: jest.fn().mockResolvedValue(transactions) },
      });
      (service as any).salesReturnService = returns;
      const release = jest.spyOn(service as any, 'releaseOrderBookings');
      await expect(service.cancelOrder(20, 'Demo')).rejects.toMatchObject({
        status: 400, message: expect.stringContaining('Còn 60đ tiền đã thu chưa hoàn tiền hoặc ghi có'),
      });
      expect(order.status).toBe(SalesOrderStatus.SO_PENDING);
      expect(release).not.toHaveBeenCalled();
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
    });

    it('blocks cancelling an order with an exported delivery when SALES_CANCEL_REQUIRE_REVERSAL is off', async () => {
      mockSystemService.getValue = jest.fn().mockResolvedValue('false');
      const invoice = { ikey: 'issued', invoiceStatus: 1 };
      mockOrderRepo.findOne.mockResolvedValue({
        id: 20, status: SalesOrderStatus.PARTIAL_DELIVERY, order_code: 'SO-DEMO',
        vat_invoice_data: [invoice],
      });
      jest.spyOn(service, 'getSalesReversalBalance').mockResolvedValue({
        can_cancel_after_reversal: false,
        blocking_reasons: ['Còn 1 sản phẩm đã xuất chưa nhập trả lại đủ'],
      } as any);

      await expect(service.cancelOrder(20, 'Demo')).rejects.toThrow(
        'Còn 1 sản phẩm đã xuất chưa nhập trả lại đủ',
      );
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
      expect(mockInvoiceService.removeDraftInvoice).not.toHaveBeenCalled();
    });

    it('cancels an order when no delivery has been exported and preserves issued VAT', async () => {
      const invoice = { ikey: 'issued', invoiceStatus: 1 };
      mockOrderRepo.findOne.mockResolvedValue({
        id: 20, status: SalesOrderStatus.SO_PENDING, order_code: 'SO-DEMO',
        vat_invoice_data: [invoice],
      });
      mockDeliveryRepo.findOne.mockResolvedValue(null);
      mockTransRepo.findOne.mockResolvedValue({ id: 1 });

      await expect(service.cancelOrder(20, 'Demo')).resolves.toMatchObject({
        status: SalesOrderStatus.CANCELLED, cancel_reason: 'Demo', vat_invoice_data: [invoice],
      });
      expect(mockInvoiceService.removeDraftInvoice).not.toHaveBeenCalled();
    });

    it('blocks cancellation on unresolved VAT when reversal guard is configured off', async () => {
      mockSystemService.getValue = jest.fn().mockResolvedValue('false');
      mockOrderRepo.findOne.mockResolvedValue({
        id: 20, status: SalesOrderStatus.SO_PENDING, order_code: 'SO-DEMO',
        vat_invoice_data: [{ ikey: 'draft', invoiceStatus: 0, pattern: 'demo', serial: 'demo' }],
        vat_invoice_link: 'demo',
      });

      jest.spyOn(service, 'getSalesReversalBalance').mockResolvedValue({
        can_cancel_after_reversal: false,
        blocking_reasons: ['Còn 1 hóa đơn VAT chưa xử lý'],
      } as any);
      await expect(service.cancelOrder(20, 'Demo')).rejects.toThrow('Còn 1 hóa đơn VAT chưa xử lý');
      expect(mockInvoiceService.removeDraftInvoice).not.toHaveBeenCalled();
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
    });

    it('keeps quotation status during a general update', async () => {
      mockOrderRepo.findOne.mockResolvedValue({ id: 20, status: SalesOrderStatus.QUOTATION, items: [] });
      await expect(service.update(20, { status: SalesOrderStatus.QUOTATION, note: 'Demo' })).resolves.toMatchObject({
        status: SalesOrderStatus.QUOTATION, note: 'Demo',
      });
    });

    it.each([SalesOrderStatus.PARTIAL_DELIVERY, SalesOrderStatus.DELIVERED])(
      'rejects setting %s manually but allows saving an order already at that status',
      async status => {
        mockOrderRepo.findOne.mockResolvedValue({ id: 20, status: SalesOrderStatus.SO_PENDING, items: [] });
        await expect(service.update(20, { status })).rejects.toMatchObject({ status: 400 });
        expect(mockOrderRepo.save).not.toHaveBeenCalled();

        mockOrderRepo.findOne.mockResolvedValue({ id: 20, status, items: [] });
        await expect(service.update(20, { status, note: 'Demo' })).resolves.toMatchObject({ status, note: 'Demo' });
      },
    );

    it('throws BadRequestException if order is COMPLETED or DELIVERED', async () => {
      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 10,
        status: SalesOrderStatus.COMPLETED,
        items: [],
      });

      await expect(service.cancelOrder(10, 'Hủy đơn')).rejects.toThrow(BadRequestException);

      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 11,
        status: SalesOrderStatus.DELIVERED,
        items: [],
      });

      await expect(service.cancelOrder(11, 'Hủy đơn')).rejects.toThrow(BadRequestException);
    });

    it('releases booked stock when cancelling an order with temporary or confirmed bookings', async () => {
      const mockProduct = { id: 101, sku: 'TEST-SKU-01', booking_stock: 5, approved_booking_stock: 5 };
      mockProductsService.findOneBySku.mockResolvedValue(mockProduct);

      const mockOrder = {
        id: 12,
        status: SalesOrderStatus.SO_PENDING,
        items: [
          {
            id: 1,
            sku: 'TEST-SKU-01',
            product: mockProduct,
            booked_quantity: 5,
            booking_status: BookingStatus.CONFIRMED,
          },
        ],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockOrder);

      const res = await service.cancelOrder(12, 'Khách đổi ý');
      expect(res.status).toBe(SalesOrderStatus.CANCELLED);
      expect(mockProductsService.update).toHaveBeenCalledWith(101, {
        booking_stock: 0,
        approved_booking_stock: 0,
      });
      expect(mockOrder.items[0].booking_status).toBe(BookingStatus.NONE);
      expect(mockOrder.items[0].booked_quantity).toBe(0);
    });
  });

  describe('convertQuoteToSo', () => {
    let manager: any;

    beforeEach(() => {
      mockItemRepo.find = jest.fn().mockResolvedValue([]);
      mockOrderRepo.update.mockResolvedValue({ affected: 1 });
      const repos = new Map<Function, any>([
        [SalesOrder, mockOrderRepo], [SalesOrderItem, mockItemRepo],
        [SalesChecklist, (service as any).checklistRepo], [SalesChecklistItem, (service as any).checklistItemRepo],
      ]);
      manager = { getRepository: (entity: any) => repos.get(entity) };
      mockOrderRepo.manager.transaction = jest.fn(callback => callback(manager));
    });

    it.each(['sequential', 'concurrent'])('38-06 accepts only one of two %s conversions', async mode => {
      const quote = { id: 23, status: SalesOrderStatus.QUOTATION, customer_id: 99 };
      // Reads return independent snapshots. The conditional update acts on the shared row.
      mockOrderRepo.findOne.mockImplementation(async () => ({ ...quote }));
      mockOrderRepo.update.mockImplementation(async (where, changes) => {
        if (where.id !== quote.id || where.status !== quote.status) return { affected: 0 };
        Object.assign(quote, changes);
        return { affected: 1 };
      });

      const convert = () => service.convertQuoteToSo(quote.id, true);
      if (mode === 'sequential') {
        await expect(convert()).resolves.toMatchObject({ id: 23, status: SalesOrderStatus.SO_PENDING });
        await expect(convert()).rejects.toThrow(ConflictException);
      } else {
        const results = await Promise.allSettled([convert(), convert()]);
        expect(results).toEqual(expect.arrayContaining([
          { status: 'fulfilled', value: expect.objectContaining({ id: 23, status: SalesOrderStatus.SO_PENDING }) },
          { status: 'rejected', reason: expect.any(ConflictException) },
        ]));
      }
      expect(quote.status).toBe(SalesOrderStatus.SO_PENDING);
      expect(mockOrderRepo.manager.transaction).toHaveBeenCalledTimes(2);
      expect(mockOrderRepo.findOne.mock.calls.map(([options]) => options.lock?.mode))
        .toEqual(['pessimistic_write', 'pessimistic_write']);
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
      expect(mockCustomersService.convertToCustomer).toHaveBeenCalledTimes(1);
      expect((service as any).projectsService.createSOProject).toHaveBeenCalledTimes(1);
    });

    it('only allows converting from QUOTATION status', async () => {
      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 20,
        status: SalesOrderStatus.SO_PENDING,
      });
      mockOrderRepo.update.mockResolvedValueOnce({ affected: 0 });

      await expect(service.convertQuoteToSo(20, true)).rejects.toThrow(ConflictException);
      expect(mockOrderRepo.findOne).toHaveBeenCalledWith({ where: { id: 20 }, lock: { mode: 'pessimistic_write' } });
      expect(mockOrderRepo.update).toHaveBeenCalledWith(
        { id: 20, status: SalesOrderStatus.QUOTATION }, { status: SalesOrderStatus.SO_PENDING, updated_at: expect.any(Date) },
      );
      expect(mockCustomersService.convertToCustomer).not.toHaveBeenCalled();
      expect((service as any).projectsService.createSOProject).not.toHaveBeenCalled();
    });

    it('converts customer from LEAD to CUSTOMER when quote is accepted', async () => {
      const mockQuote = {
        id: 21,
        status: SalesOrderStatus.QUOTATION,
        customer_id: 99,
        items: [],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockQuote);

      const res = await service.convertQuoteToSo(21, true);
      expect(res.status).toBe(SalesOrderStatus.SO_PENDING);
      expect(mockCustomersService.convertToCustomer).toHaveBeenCalledWith(99, manager);
      expect((service as any).projectsService.createSOProject).toHaveBeenCalledWith(21, manager);
    });

    it('propagates a task creation failure so the quote transaction can roll back', async () => {
      const quote = { id: 22, uuid: 'demo-quote', status: SalesOrderStatus.QUOTATION };
      mockOrderRepo.findOne.mockResolvedValueOnce({ ...quote });
      const projects = (service as any).projectsService;
      projects.createSOProject.mockRejectedValueOnce(new Error('Failed to save task'));

      await expect(service.customerAction(quote.uuid, 'ACCEPT', {})).rejects.toThrow('Failed to save task');
      expect(mockOrderRepo.manager.transaction).toHaveBeenCalledTimes(1);
      expect(projects.createSOProject).toHaveBeenCalledWith(quote.id, manager);
      expect(mockSystemService.logAction).not.toHaveBeenCalled();
    });
  });

  describe('deleteQuote', () => {
    it('rejects deleting quote if status is not QUOTATION or CANCELLED', async () => {
      mockOrderRepo.findOne.mockResolvedValueOnce({
        id: 30,
        status: SalesOrderStatus.SO_PENDING,
        items: [],
      });

      await expect(service.deleteQuote(30)).rejects.toThrow(BadRequestException);
    });

    it('releases booked stock before deleting quote', async () => {
      const mockProduct = { id: 103, sku: 'TEST-SKU-03', booking_stock: 2 };
      const mockQuote = {
        id: 31,
        status: SalesOrderStatus.QUOTATION,
        items: [
          {
            id: 3,
            sku: 'TEST-SKU-03',
            product: mockProduct,
            booked_quantity: 2,
            booking_status: BookingStatus.TEMPORARY,
          },
        ],
      };
      mockOrderRepo.findOne.mockResolvedValueOnce(mockQuote);

      await service.deleteQuote(31);
      expect(mockProductsService.update).toHaveBeenCalledWith(103, { booking_stock: 0 });
      expect(mockItemRepo.delete).toHaveBeenCalled();
    });
  });

  describe('createOrder ignores client COMPLETED or POS shortcuts', () => {
    it('always creates pending order (SO_PENDING) with UNPAID status and no direct transactions or deductions', async () => {
      const mockProduct = { id: 201, sku: 'POS-ITEM-01', base_price: 50000 };
      mockProductsService.findOneBySku.mockResolvedValue(mockProduct);

      const res = await service.createOrder({
        order_source: 'POS',
        status: 'COMPLETED',
        customer_name: 'Khách lẻ Test 01',
        items: [{ sku: 'POS-ITEM-01', quantity: 2, unit_price: 50000 }],
        vat_rate: 0,
        shipping_fee: 0,
      });

      expect(res.status).toBe(SalesOrderStatus.SO_PENDING);
      expect(res.payment_status).toBe(PaymentStatus.UNPAID);
      expect(res.paid_amount).toBe(0);
      expect(mockTransRepo.save).not.toHaveBeenCalled();
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });
  });

  describe('Booking lock ordering & atomic updates (N-03)', () => {
    function createTxSalesService() {
      const events: string[] = [];
      const products = new Map<number, any>([
        [20, { id: 20, sku: 'SKU-20', product_type: 'STANDARD', booking_stock: 5, approved_booking_stock: 0 }],
        [10, { id: 10, sku: 'SKU-10', product_type: 'STANDARD', booking_stock: 3, approved_booking_stock: 0 }],
      ]);
      const orderState = {
        id: 77,
        order_code: 'SO-LOCK-77',
        status: SalesOrderStatus.SO_PENDING,
        vat_invoice_data: [],
        items: [
          {
            id: 701, order_id: 77, sku: 'SKU-20', quantity: 5,
            booked_quantity: 5, booking_status: BookingStatus.CONFIRMED,
            booking_expires_at: null, product: products.get(20),
          },
          {
            id: 702, order_id: 77, sku: 'SKU-10', quantity: 3,
            booked_quantity: 3, booking_status: BookingStatus.TEMPORARY,
            booking_expires_at: new Date(Date.now() - 60_000), product: products.get(10),
          },
        ],
      };

      const txOrderRepo = {
        findOne: jest.fn(async ({ lock }: any = {}) => {
          if (lock) events.push('lockOrder:77');
          return orderState;
        }),
        save: jest.fn(async (o: any) => Object.assign(orderState, o)),
        update: jest.fn(async ({ status }, changes) => {
          if (status !== orderState.status) return { affected: 0 };
          Object.assign(orderState, changes);
          return { affected: 1 };
        }),
      };
      const txItemRepo = {
        find: jest.fn(async () => orderState.items.filter(i => i.booking_status === BookingStatus.TEMPORARY)),
        findOne: jest.fn(async ({ where }) => {
          const item = orderState.items.find(i => i.id === where.id && i.booking_status === where.booking_status);
          return item ? { ...item } : null;
        }),
        update: jest.fn(async (where, changes) => {
          const item = orderState.items.find(i => i.id === where.id && i.booking_status === where.booking_status);
          if (!item) return { affected: 0 };
          Object.assign(item, changes);
          return { affected: 1 };
        }),
        save: jest.fn(async (i: any) => i),
      };
      const txProductRepo = {
        findOne: jest.fn(async ({ where: { id }, lock }: any) => {
          if (lock) events.push(`lockProduct:${id}`);
          const prod = products.get(id);
          return prod ? { ...prod } : null;
        }),
      };
      const txRepos = new Map<any, any>([
        [SalesOrder, txOrderRepo],
        [SalesOrderItem, txItemRepo],
        [Product, txProductRepo],
      ]);
      const txManager: any = {
        getRepository: (e: any) => txRepos.get(e),
        createQueryBuilder: jest.fn(() => {
          let setSpec: Record<string, any> = {};
          let params: Record<string, any> = {};
          const qb: any = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn((spec) => { setSpec = spec; return qb; }),
            where: jest.fn((_sql, p) => { params = p; return qb; }),
            execute: jest.fn(async () => {
              const prod = products.get(params.id);
              const isInc = typeof setSpec.booking_stock === 'function' && setSpec.booking_stock().includes('+ :quantity');
              events.push(`${isInc ? 'inc' : 'dec'}:${params.id}:${params.quantity}`);
              if (prod) {
                prod.booking_stock = isInc
                  ? Number(prod.booking_stock || 0) + Number(params.quantity)
                  : Math.max(0, Number(prod.booking_stock || 0) - Number(params.quantity));
                if (typeof setSpec.approved_booking_stock === 'function') {
                  prod.approved_booking_stock = Math.max(0, Number(prod.approved_booking_stock || 0) - Number(params.quantity));
                }
              }
            }),
          };
          return qb;
        }),
      };
      const dataSource: any = {
        transaction: jest.fn(async (cb: any) => cb(txManager)),
      };
      const invSvc: any = {
        getProductStocks: jest.fn().mockResolvedValue([
          { item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 20, quantity: 10 },
          { item_type: 'PRODUCT', warehouse_code: 'KHO_TP', item_id: 10, quantity: 10 },
        ]),
        getAllStocks: jest.fn(),
      };
      const prodSvc: any = {
        findOneBySku: jest.fn(),
        update: jest.fn(),
        getComboComponents: jest.fn().mockResolvedValue([]),
      };
      const svc = new SalesService(
        txOrderRepo as any, txItemRepo as any, {} as any, mockDeliveryRepo,
        { delete: jest.fn() } as any, { findOne: jest.fn(), create: jest.fn(), save: jest.fn() } as any,
        { create: jest.fn(), save: jest.fn(), find: jest.fn().mockResolvedValue([]) } as any,
        mockSystemService, mockTransRepo, {} as any, {} as any, {} as any,
        { delete: jest.fn() } as any, {} as any, {} as any,
        prodSvc, invSvc, mockCustomersService, { create: jest.fn() } as any,
        { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
        {} as any, mockInvoiceService, {} as any,
        undefined, undefined, undefined, { hasAny: jest.fn().mockResolvedValue(true) } as any,
        dataSource,
        undefined,
        undefined,
        { getSalesReversalBalance: jest.fn().mockResolvedValue({ can_cancel_after_reversal: true, blocking_reasons: [] }) } as any,
      );
      return { svc, events, products, orderState, txItemRepo, prodSvc, dataSource };
    }

    it('rejecting a quote locks the order and releases freshly confirmed bookings', async () => {
      const { svc, events, products, orderState, txItemRepo } = createTxSalesService();
      const currentItems = orderState.items;
      orderState.status = SalesOrderStatus.QUOTATION;
      products.get(20).approved_booking_stock = 5;
      txItemRepo.find.mockImplementationOnce(async () => {
        events.push('readItems');
        return currentItems;
      });

      await expect(svc.convertQuoteToSo(77, false)).resolves.toMatchObject({ status: SalesOrderStatus.CANCELLED });

      expect(events).toEqual(['lockOrder:77', 'readItems', 'lockProduct:10', 'lockProduct:20', 'dec:10:3', 'dec:20:5']);
      expect(products.get(20).approved_booking_stock).toBe(0);
    });

    it('cancelOrder locks and decrements products in ascending ID order inside transaction', async () => {
      const { svc, events, products, prodSvc } = createTxSalesService();
      products.get(20).approved_booking_stock = 5;

      await svc.cancelOrder(77, 'Hủy đơn');

      expect(events).toEqual([
        'lockOrder:77',
        'lockProduct:10',
        'lockProduct:20',
        'dec:10:3',
        'dec:20:5',
      ]);
      expect(prodSvc.update).not.toHaveBeenCalled();
      expect(products.get(10).booking_stock).toBe(0);
      expect(products.get(20).booking_stock).toBe(0);
      expect(products.get(20).approved_booking_stock).toBe(0);
    });

    it('bookItems locks SalesOrder then Products ascending and increments booking_stock atomically', async () => {
      const { svc, events, products, orderState, prodSvc } = createTxSalesService();
      orderState.items.forEach(i => {
        i.booked_quantity = 0;
        i.booking_status = BookingStatus.NONE;
      });
      products.get(10).booking_stock = 1; // simulate concurrent booking already present
      products.get(20).booking_stock = 2;

      const res = await svc.bookItems(77, [
        { itemId: 701, quantity: 4 },
        { itemId: 702, quantity: 2 },
      ]);

      expect(res.success).toBe(true);
      expect(events).toEqual([
        'lockOrder:77',
        'lockProduct:10',
        'lockProduct:20',
        'inc:20:4',
        'inc:10:2',
      ]);
      expect(prodSvc.update).not.toHaveBeenCalled();
      expect(products.get(10).booking_stock).toBe(3);
      expect(products.get(20).booking_stock).toBe(6);
    });

    it('expires a combo and releases its components in ascending product order', async () => {
      const { svc, events, products, orderState, prodSvc } = createTxSalesService();
      const item = orderState.items[1];
      item.booked_quantity = 1;
      item.product = {
        product_type: 'COMBO',
        components: [
          { child_product: products.get(20), quantity: 2 },
          { child_product: products.get(10), quantity: 3 },
        ],
      };

      await svc.checkExpiredBookings();

      expect(events).toEqual(['lockOrder:77', 'lockProduct:10', 'lockProduct:20', 'dec:10:3', 'dec:20:2']);
      expect(prodSvc.update).not.toHaveBeenCalled();
      expect(products.get(10).booking_stock).toBe(0);
      expect(products.get(20).booking_stock).toBe(3);
      expect(item).toMatchObject({
        booking_status: BookingStatus.EXPIRED,
        booked_quantity: 0,
        booking_expires_at: null,
      });
    });

    it('releases stock only once when both runs read the same expired item', async () => {
      const { svc, events, products, txItemRepo } = createTxSalesService();
      products.get(10).booking_stock = 9;

      await Promise.all([svc.checkExpiredBookings(), svc.checkExpiredBookings()]);

      expect(txItemRepo.update).toHaveBeenCalledTimes(2);
      expect(txItemRepo.update).toHaveBeenCalledWith(
        { id: 702, booking_status: BookingStatus.TEMPORARY, booking_expires_at: expect.anything() },
        { booking_status: BookingStatus.EXPIRED, booked_quantity: 0, booking_expires_at: null },
      );
      expect(events.filter(event => event === 'dec:10:3')).toHaveLength(1);
      expect(products.get(10).booking_stock).toBe(6);
    });

    it('rolls back the expiry update and stock release when the transaction fails', async () => {
      const { svc, products, orderState, dataSource } = createTxSalesService();
      const item = orderState.items[1];
      const originalItem = { ...item };
      const product = products.get(10);
      const originalProduct = { ...product };
      const transaction = dataSource.transaction.getMockImplementation();
      const rollback = jest.fn(() => {
        Object.assign(item, originalItem);
        Object.assign(product, originalProduct);
      });
      dataSource.transaction.mockImplementationOnce(async callback => {
        try {
          return await transaction(callback);
        } catch (error) {
          rollback();
          throw error;
        }
      });
      const writesBeforeRollback = jest.fn();
      const decrement = (svc as any).decrementBooking.bind(svc);
      jest.spyOn(svc as any, 'decrementBooking').mockImplementationOnce(async (...args) => {
        await decrement(...args);
        writesBeforeRollback(item.booking_status, product.booking_stock);
        throw new Error('Simulated failure after the stock write');
      });
      const errorLog = jest.spyOn((svc as any).logger, 'error').mockImplementation(() => {});

      await svc.checkExpiredBookings();

      expect(writesBeforeRollback).toHaveBeenCalledWith(BookingStatus.EXPIRED, 0);
      expect(rollback).toHaveBeenCalledTimes(1);
      expect(errorLog).toHaveBeenCalledWith('[tenant=default] checkExpiredBookings failed');
      expect(item).toEqual(originalItem);
      expect(product).toEqual(originalProduct);
    });

    it('continues to the next tenant when an entitlement check fails', async () => {
      const { svc, txItemRepo, orderState } = createTxSalesService();
      const tenants = [
        { tenantId: 'demo-a', schema: 'demo_a' },
        { tenantId: 'demo-b', schema: 'demo_b' },
      ];
      (svc as any).tenantRegistry = { list: jest.fn().mockResolvedValue(tenants) };
      const checkedTenants: string[] = [];
      (svc as any).entitlementProvider = {
        isEnabled: jest.fn(async () => {
          const { tenantId } = TenantContext.current();
          checkedTenants.push(tenantId);
          if (tenantId === 'demo-a') throw new Error('Simulated entitlement failure');
          return true;
        }),
      };
      const errorLog = jest.spyOn((svc as any).logger, 'error').mockImplementation(() => {});

      await svc.checkExpiredBookings();

      expect(checkedTenants).toEqual(['demo-a', 'demo-b']);
      expect(errorLog).toHaveBeenCalledWith('[tenant=demo-a] checkExpiredBookings failed');
      expect(txItemRepo.update).toHaveBeenCalledTimes(1);
      expect(orderState.items[1].booking_status).toBe(BookingStatus.EXPIRED);
    });
  });

  describe('update items booking integrity & export guards (FIX-INV3)', () => {
    function createOrderEditHarness(options?: {
      orderStatus?: SalesOrderStatus;
      exportedDeliveryStatus?: string | null;
      items?: any[];
      products?: Array<[number, any]>;
    }) {
      const events: string[] = [];
      const products = new Map<number, any>(
        options?.products ?? [
          [10, { id: 10, sku: 'SKU-10', product_type: 'STANDARD', booking_stock: 5, approved_booking_stock: 3 }],
          [20, { id: 20, sku: 'SKU-20', product_type: 'STANDARD', booking_stock: 4, approved_booking_stock: 4 }],
        ],
      );
      const productsBySku = new Map<string, any>();
      for (const prod of products.values()) {
        productsBySku.set(prod.sku, prod);
      }

      const orderState: any = {
        id: 88,
        order_code: 'SO-EDIT-88',
        status: options?.orderStatus ?? SalesOrderStatus.SO_PENDING,
        vat_rate: 0,
        shipping_fee: 0,
        discount_rate: 0,
        discount_amount: 0,
        vat_invoice_data: [],
        items: options?.items ?? [
          {
            id: 801,
            order_id: 88,
            sku: 'SKU-10',
            quantity: 5,
            unit_price: 10000,
            booked_quantity: 2,
            booking_status: BookingStatus.TEMPORARY,
            booking_expires_at: new Date(Date.now() + 86400_000),
            product: products.get(10),
          },
          {
            id: 802,
            order_id: 88,
            sku: 'SKU-10',
            quantity: 4,
            unit_price: 12000,
            booked_quantity: 3,
            booking_status: BookingStatus.CONFIRMED,
            booking_expires_at: null,
            product: products.get(10),
          },
          {
            id: 803,
            order_id: 88,
            sku: 'SKU-20',
            quantity: 4,
            unit_price: 20000,
            booked_quantity: 4,
            booking_status: BookingStatus.CONFIRMED,
            booking_expires_at: null,
            product: products.get(20),
          },
        ],
      };

      const txOrderRepo = {
        findOne: jest.fn(async ({ lock }: any = {}) => {
          if (lock) events.push(`lockOrder:${orderState.id}`);
          return orderState;
        }),
        save: jest.fn(async (o: any) => Object.assign(orderState, o)),
        update: jest.fn(),
        createQueryBuilder: jest.fn(() => ({
          leftJoinAndSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn(async () => orderState),
        })),
      };
      let nextItemId = 900;
      const txItemRepo = {
        create: jest.fn((payload: any) => ({ ...payload })),
        save: jest.fn(async (arr: any) => {
          const list = Array.isArray(arr) ? arr : [arr];
          for (const item of list) {
            if (!item.id) item.id = ++nextItemId;
          }
          return arr;
        }),
        delete: jest.fn(async () => ({ affected: 1 })),
      };
      const txDeliveryRepo = {
        findOne: jest.fn(async () =>
          options?.exportedDeliveryStatus ? { id: 501, order_id: 88, status: options.exportedDeliveryStatus } : null,
        ),
      };
      const txProductRepo = {
        findOne: jest.fn(async ({ where: { id }, lock }: any) => {
          if (lock) events.push(`lockProduct:${id}`);
          const prod = products.get(id);
          return prod ? { ...prod } : null;
        }),
      };

      const txRepos = new Map<any, any>([
        [SalesOrder, txOrderRepo],
        [SalesOrderItem, txItemRepo],
        [Product, txProductRepo],
      ]);
      const txManager: any = {
        getRepository: (entity: any) => {
          if (entity?.name === 'SalesDelivery') return txDeliveryRepo;
          return txRepos.get(entity);
        },
        createQueryBuilder: jest.fn(() => {
          let setSpec: Record<string, any> = {};
          let params: Record<string, any> = {};
          const qb: any = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn((spec: any) => {
              setSpec = spec;
              return qb;
            }),
            where: jest.fn((_sql: any, p: any) => {
              params = p;
              return qb;
            }),
            execute: jest.fn(async () => {
              const prod = products.get(params.id);
              const isConfirmed = typeof setSpec.approved_booking_stock === 'function';
              events.push(`dec:${params.id}:${params.quantity}:${isConfirmed ? 'CONFIRMED' : 'TEMPORARY'}`);
              if (prod) {
                prod.booking_stock = Math.max(0, Number(prod.booking_stock || 0) - Number(params.quantity));
                if (isConfirmed) {
                  prod.approved_booking_stock = Math.max(
                    0,
                    Number(prod.approved_booking_stock || 0) - Number(params.quantity),
                  );
                }
              }
            }),
          };
          return qb;
        }),
      };
      const dataSource: any = {
        transaction: jest.fn(async (cb: any) => cb(txManager)),
      };
      const prodSvc: any = {
        findOneBySku: jest.fn(async (sku: string) => productsBySku.get(sku) ?? null),
        update: jest.fn(),
        getComboComponents: jest.fn().mockResolvedValue([]),
      };

      const svc = new SalesService(
        txOrderRepo as any,
        txItemRepo as any,
        {} as any,
        txDeliveryRepo as any,
        { delete: jest.fn() } as any,
        { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }), create: jest.fn(), save: jest.fn() } as any,
        { create: jest.fn(), save: jest.fn(), find: jest.fn().mockResolvedValue([]) } as any,
        mockSystemService,
        mockTransRepo,
        {} as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        {} as any,
        {} as any,
        prodSvc,
        mockInventoryService,
        mockCustomersService,
        { create: jest.fn() } as any,
        { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
        {} as any,
        mockInvoiceService,
        {} as any,
        undefined,
        undefined,
        undefined,
        { hasAny: jest.fn().mockResolvedValue(true) } as any,
        dataSource,
      );

      return { svc, events, products, orderState, txItemRepo, txOrderRepo, prodSvc, dataSource };
    }

    it('releases booking stock in transaction with order + product locks when booked line is deleted or reduced below booked_quantity', async () => {
      const { svc, events, products, orderState, txItemRepo, prodSvc, dataSource } = createOrderEditHarness();

      // Delete item 803 (SKU-20, 4 CONFIRMED) and reduce item 802 (SKU-10, 3 CONFIRMED) from qty 4 -> 1 (releases 2 CONFIRMED)
      // Keep item 801 (SKU-10, 2 TEMPORARY) at qty 5 (unchanged)
      await svc.update(88, {
        items: [
          { id: 801, sku: 'SKU-10', quantity: 5, unit_price: 10000 },
          { id: 802, sku: 'SKU-10', quantity: 1, unit_price: 12000 },
        ],
      });

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(events).toEqual([
        'lockOrder:88',
        'lockProduct:10',
        'lockProduct:20',
        'dec:10:2:CONFIRMED',
        'dec:20:4:CONFIRMED',
      ]);
      expect(prodSvc.update).not.toHaveBeenCalled();

      // Invariant: booking_stock = TEMPORARY + CONFIRMED
      // SKU-10: item 801 has 2 TEMPORARY + item 802 has 1 CONFIRMED => booking_stock = 3, approved_booking_stock = 1
      expect(products.get(10).booking_stock).toBe(3);
      expect(products.get(10).approved_booking_stock).toBe(1);
      // SKU-20: item 803 deleted => booking_stock = 0, approved_booking_stock = 0
      expect(products.get(20).booking_stock).toBe(0);
      expect(products.get(20).approved_booking_stock).toBe(0);

      expect(txItemRepo.delete).toHaveBeenCalledTimes(1);
      expect(orderState.items).toHaveLength(2);
      expect(orderState.items[0]).toMatchObject({
        id: 801,
        sku: 'SKU-10',
        booked_quantity: 2,
        booking_status: BookingStatus.TEMPORARY,
      });
      expect(orderState.items[1]).toMatchObject({
        id: 802,
        sku: 'SKU-10',
        booked_quantity: 1,
        booking_status: BookingStatus.CONFIRMED,
      });
    });

    it('maps duplicate-SKU lines by line id so neither line loses its booking when edited', async () => {
      const { svc, products, orderState } = createOrderEditHarness();

      // Reorder/edit two lines with identical SKU 'SKU-10': delete nothing, keep both bookings distinct
      await svc.update(88, {
        items: [
          { id: 802, sku: 'SKU-10', quantity: 6, unit_price: 12000 },
          { id: 801, sku: 'SKU-10', quantity: 5, unit_price: 10000 },
          { id: 803, sku: 'SKU-20', quantity: 4, unit_price: 20000 },
        ],
      });

      expect(products.get(10).booking_stock).toBe(5);
      expect(products.get(10).approved_booking_stock).toBe(3);
      expect(orderState.items.find((i: any) => i.id === 802)).toMatchObject({
        booked_quantity: 3,
        booking_status: BookingStatus.CONFIRMED,
      });
      expect(orderState.items.find((i: any) => i.id === 801)).toMatchObject({
        booked_quantity: 2,
        booking_status: BookingStatus.TEMPORARY,
      });
    });

    it('blocks editing items when the order already has an exported delivery', async () => {
      const { svc, products, txItemRepo, txOrderRepo } = createOrderEditHarness({
        orderStatus: SalesOrderStatus.PARTIAL_DELIVERY,
        exportedDeliveryStatus: 'SHIPPED',
      });

      await expect(
        svc.update(88, {
          items: [{ id: 801, sku: 'SKU-10', quantity: 1, unit_price: 10000 }],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(txItemRepo.delete).not.toHaveBeenCalled();
      expect(txItemRepo.save).not.toHaveBeenCalled();
      expect(txOrderRepo.save).not.toHaveBeenCalled();
      expect(products.get(10).booking_stock).toBe(5);
      expect(products.get(20).booking_stock).toBe(4);
    });
  });
});
