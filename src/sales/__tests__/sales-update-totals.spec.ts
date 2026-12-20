import { SalesService } from '../sales.service';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Customer } from '../../customers/customer.entity';

describe('SalesService.update — giữ VAT/phí ship và tính lại tổng + syncSOPaymentStatus', () => {
  const buildService = (initialOrder: Partial<SalesOrder>) => {
    let orderState: any = {
      id: 1,
      order_code: 'SO-DEMO-UPD-01',
      status: SalesOrderStatus.SO_PENDING,
      customer_name: 'Khách hàng Demo 01',
      vat_rate: 10,
      shipping_fee: 30000,
      discount_rate: 0,
      discount_amount: 0,
      deposit_percent: 20,
      deposit_amount: 200000,
      total_amount: 1130000,
      paid_amount: 1130000,
      payment_status: PaymentStatus.PAID,
      note: 'Ghi chú ban đầu',
      items: [
        { id: 10, sku: 'SP-DEMO-01', quantity: 2, unit_price: 500000, subtotal: 1000000 },
      ],
      ...initialOrder,
    };

    const orderRepo: any = {
      findOne: jest.fn(async () => ({
        ...orderState,
        items: (orderState.items || []).map((it: any) => ({ ...it })),
      })),
      save: jest.fn(async (o: any) => {
        orderState = { ...orderState, ...o };
        return { ...orderState };
      }),
      update: jest.fn(async (_id: number, partial: any) => {
        orderState = { ...orderState, ...partial };
        return { affected: 1 };
      }),
    };

    const itemRepo: any = {
      delete: jest.fn(async () => ({ affected: 1 })),
      create: jest.fn((it: any) => ({ ...it })),
      save: jest.fn(async (its: any[]) => its),
    };

    const customerRepo: any = {
      findOne: jest.fn(async () => null),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === SalesOrder) return orderRepo;
        if (entity === SalesOrderItem) return itemRepo;
        if (entity === Customer) return customerRepo;
        return orderRepo;
      }),
    };

    const dataSource: any = {
      transaction: jest.fn(async (cb: (txManager: any) => Promise<any>) => cb(manager)),
    };

    const financeService: any = {
      syncSOPaymentStatus: jest.fn(async (_code: string, txManager: any) => {
        expect(txManager).toBe(manager);
        const current = await orderRepo.findOne({ where: { order_code: _code } });
        const nextStatus =
          Number(current.paid_amount || 0) >= Number(current.total_amount || 0)
            ? PaymentStatus.PAID
            : PaymentStatus.PARTIAL_PAID;
        if (current.payment_status !== nextStatus) {
          orderState.payment_status = nextStatus;
        }
        return { ...orderState };
      }),
    };

    const service = new SalesService(
      orderRepo,
      itemRepo,
      {} as any,
      { findOne: jest.fn().mockResolvedValue(null) } as any,
      { delete: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }), create: jest.fn(), save: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]), create: jest.fn(), save: jest.fn() } as any,
      { logAction: jest.fn(async () => ({})) } as any,
      {
        findOne: jest.fn().mockResolvedValue(null),
        find: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
        })),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      customerRepo,
      { findOneBySku: jest.fn().mockResolvedValue(null) } as any,
      { adjustStock: jest.fn(), getAllStocks: jest.fn().mockResolvedValue([]) } as any,
      { convertToCustomer: jest.fn() } as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      { removeDraftInvoice: jest.fn() } as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      dataSource,
      financeService,
    );

    jest.spyOn(service, 'findOne').mockImplementation(async () => ({
      ...orderState,
    }));

    return { service, orderRepo, dataSource, manager, financeService, getState: () => orderState };
  };

  it('lưu hợp đồng: ghi contract_html/variables nhưng giữ khoá khuyến mãi do server sở hữu, không đổi tổng tiền', async () => {
    const { service, getState } = buildService({
      contract_variables: { promotion_id: 9, promotion_name: 'KM Test', promotion_discount_amount: 50000, client_request_id: 'REQ-1' },
    });

    await service.update(1, {
      contract_html: '<p>Hợp đồng Khách hàng Test 01</p>',
      contract_template_id: 3,
      contract_status: 'DRAFT',
      contract_variables: { sign_date: '20/12/2026', promotion_id: 999, promotion_usage_released: true, appendixImages: [] },
    });

    const s = getState();
    expect(s.contract_html).toBe('<p>Hợp đồng Khách hàng Test 01</p>');
    expect(s.contract_template_id).toBe(3);
    expect(s.contract_variables.sign_date).toBe('20/12/2026');
    expect(s.contract_variables.promotion_id).toBe(9);
    expect(s.contract_variables.promotion_name).toBe('KM Test');
    expect(s.contract_variables.promotion_usage_released).toBeUndefined();
    expect(s.total_amount).toBe(1130000);
  });

  it('PATCH chỉ đổi note giữ nguyên vat_rate, shipping_fee, discount và total_amount', async () => {
    const { service, financeService, getState } = buildService({});

    const res = await service.update(1, { note: 'Khách hẹn giao buổi chiều' });

    expect(res.note).toBe('Khách hẹn giao buổi chiều');
    expect(res.vat_rate).toBe(10);
    expect(res.shipping_fee).toBe(30000);
    expect(res.deposit_percent).toBe(20);
    expect(res.deposit_amount).toBe(200000);
    expect(res.total_amount).toBe(1130000);
    expect(getState().vat_rate).toBe(10);
    expect(getState().shipping_fee).toBe(30000);
    expect(financeService.syncSOPaymentStatus).not.toHaveBeenCalled();
  });

  it('PATCH chỉ đổi vat_rate tính lại total_amount và gọi syncSOPaymentStatus trong cùng transaction', async () => {
    const { service, orderRepo, dataSource, manager, financeService, getState } = buildService({
      vat_rate: 8,
      shipping_fee: 30000,
      total_amount: 1110000,
      paid_amount: 1110000,
      payment_status: PaymentStatus.PAID,
    });

    const res = await service.update(1, { vat_rate: 10 });

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(orderRepo.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(res.vat_rate).toBe(10);
    expect(res.shipping_fee).toBe(30000);
    expect(res.total_amount).toBe(1130000);
    expect(financeService.syncSOPaymentStatus).toHaveBeenCalledWith('SO-DEMO-UPD-01', manager);
    expect(getState().payment_status).toBe(PaymentStatus.PARTIAL_PAID);
  });

  it('PATCH chỉ đổi shipping_fee hoặc discount_rate tính lại total_amount khi không gửi items', async () => {
    const { service, financeService, manager } = buildService({
      vat_rate: 10,
      shipping_fee: 30000,
      discount_rate: 0,
      discount_amount: 0,
      total_amount: 1130000,
    });

    const afterShip = await service.update(1, { shipping_fee: 50000 });
    expect(afterShip.vat_rate).toBe(10);
    expect(afterShip.shipping_fee).toBe(50000);
    // 1,000,000 + 10% VAT (100,000) + 50,000 ship = 1,150,000
    expect(afterShip.total_amount).toBe(1150000);
    expect(financeService.syncSOPaymentStatus).toHaveBeenCalledWith('SO-DEMO-UPD-01', manager);

    const afterDiscount = await service.update(1, { discount_rate: 10 });
    // 1,000,000 - 10% (100,000) = 900,000; + 10% VAT (90,000) + 50,000 ship = 1,040,000
    expect(afterDiscount.discount_amount).toBe(100000);
    expect(afterDiscount.total_amount).toBe(1040000);
  });
});
