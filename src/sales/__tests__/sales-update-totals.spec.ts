import { snapshot } from '../../common/cost-snapshot/snapshot';
import { confirmedEstimate } from '../../common/cost-snapshot/settlement';
import { SalesService } from '../sales.service';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Customer } from '../../customers/customer.entity';
import { SalesOrderVersion } from '../sales-order-version.entity';
import { computeContractOrderHash, isContractStale } from '../contract.helper';

describe('SalesService.update — giữ VAT/phí ship và tính lại tổng + syncSOPaymentStatus', () => {
  const buildService = (initialOrder: Partial<SalesOrder>) => {
    let orderState: any = {
      id: 1,
      version: 1,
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

    const versionRepo: any = {
      create: jest.fn((v: any) => ({ ...v })),
      save: jest.fn(async (v: any) => v),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === 'BOM') return { find: async () => [
          { product_id: 3, material_id: 4, quantity: 1, material: { cost_price: 200 } },
        ] };
        if (entity.name === 'Product' || typeof entity === 'string') return { find: async () => [] };
        if (entity === SalesOrderVersion) return versionRepo;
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

    return { service, orderRepo, dataSource, manager, financeService, versionRepo, getState: () => orderState };
  };

  it('lưu ngày đơn đã đổi vào 00:00 giờ Việt Nam', async () => {
    const { service, getState } = buildService({});
    await service.update(1, { order_date: '2027-01-05' });
    expect(getState().order_date).toEqual(new Date('2027-01-04T17:00:00.000Z'));
  });

  it('giữ nguyên thời điểm khi không gửi order_date', async () => {
    const original = new Date('2027-01-05T08:15:30.000Z');
    const { service, getState } = buildService({ order_date: original });
    await service.update(1, { note: 'Demo' });
    expect(getState().order_date).toEqual(original);
  });

  it.each([null, ''])('giữ nguyên thời điểm khi order_date rỗng (%p)', async order_date => {
    const original = new Date('2027-01-05T08:15:30.000Z');
    const { service, getState } = buildService({ order_date: original });
    await service.update(1, { order_date });
    expect(getState().order_date).toEqual(original);
  });

  it.each(['2027-02-30', '05/01/2027'])('trả 400 khi ngày đơn không hợp lệ (%s)', async order_date => {
    const { service } = buildService({});
    await expect(service.update(1, { order_date })).rejects.toMatchObject({ status: 400 });
  });

  it('PUT đơn giao một phần cho phép đổi địa chỉ khi không gửi items', async () => {
    const { service, getState } = buildService({ status: SalesOrderStatus.PARTIAL_DELIVERY });
    const originalItems = getState().items;
    await service.update(1, { shipping_address: 'Địa chỉ Demo 02' });
    expect(getState().shipping_address).toBe('Địa chỉ Demo 02');
    expect(getState().items).toEqual(originalItems);
  });

  it('PUT đơn giao một phần vẫn chặn thay đổi dòng hàng', async () => {
    const { service, orderRepo } = buildService({ status: SalesOrderStatus.PARTIAL_DELIVERY });
    await expect(service.update(1, {
      items: [{ sku: 'SP-DEMO-01', quantity: 3, unit_price: 500000 }],
    })).rejects.toThrow('Không thể sửa danh sách sản phẩm');
    expect(orderRepo.save).not.toHaveBeenCalled();
  });

  it('SO đã xác nhận bỏ dòng 200 và thêm dòng mới theo BOM tại thời điểm sửa', async () => {
    const old = [100, 200].map((amount, i) => ({ id: 10 + i, sku: 'Demo-' + i, quantity: 1, unit_price: 500,
      expected_cost_snapshot: snapshot('SO_CONFIRMATION', new Date(0), i + 1, 1, 1, amount, []) }));
    const { service, manager, getState } = buildService({
      confirmed_at: new Date(0), confirmed_estimate: confirmedEstimate(old), items: old as any,
    });
    (service as any).productsService.findOneBySku.mockImplementation(async sku => ({ id: sku === 'Demo-2' ? 3 : 1, sku }));
    await service.update(1, { items: [old[0], { sku: 'Demo-2', quantity: 2, unit_price: 500 }] });
    const repo = manager.getRepository(SalesOrderItem);
    expect(repo.delete).toHaveBeenCalled();
    const [kept, added] = repo.save.mock.calls[0][0];
    expect(kept.expected_cost_snapshot).toBeUndefined();
    expect(added.expected_cost_snapshot.captured_on).toBe('SO_UPDATE');
    expect(confirmedEstimate([added]).total).toBe(400);
    expect(getState().confirmed_estimate.total).toBe(300);
  });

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

  it('lưu hợp đồng lần đầu cố định số hợp đồng, lần sau mở lại/lưu lại không đổi số', async () => {
    const { service, getState } = buildService({});
    await service.update(1, { contract_html: '<p>HD</p>', contract_variables: { contract_code: 'TLG/2099-777' } });
    expect(getState().contract_variables.contract_code).toMatch(/^TLG\/\d{4}-1$/);
    const fixed = getState().contract_variables.contract_code;
    await service.update(1, { contract_html: '<p>HD v2</p>', contract_variables: { contract_code: 'TLG/2001-1', sign_date: '01/01/2027' } });
    expect(getState().contract_variables.contract_code).toBe(fixed);
    expect(getState().contract_variables.sign_date).toBe('01/01/2027');
  });

  it('client không tự đặt được dấu băm đơn; lưu hợp đồng ghi dấu băm hiện tại và phát hiện đơn bị sửa sau đó', async () => {
    const { service, getState } = buildService({});
    await service.update(1, { contract_html: '<p>HD</p>', contract_variables: { contract_order_hash: 'gia-mao' } });
    const vars = getState().contract_variables;
    expect(vars.contract_order_hash).toBe(computeContractOrderHash(getState()));
    expect(isContractStale(getState())).toBe(false);

    await service.update(1, { vat_rate: 8 });
    expect(isContractStale(getState())).toBe(true);
    expect(getState().contract_variables.contract_order_hash).toBe(vars.contract_order_hash);

    await service.update(1, { contract_html: '<p>HD tạo lại</p>', contract_variables: {} });
    expect(isContractStale(getState())).toBe(false);
  });

  it('saveContract: lưu hợp đồng OFFICIAL và tạo version trong cùng một giao dịch', async () => {
    const { service, dataSource, versionRepo, getState } = buildService({});
    const res: any = await service.saveContract(1, {
      contract_template_id: 3, contract_html: '<p>HD</p>', contract_variables: { sign_date: '20/12/2026' }, create_version: true,
    }, { id: 5, username: 'nv.test01' } as any);
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(getState().contract_status).toBe('OFFICIAL');
    expect(getState().contract_html).toBe('<p>HD</p>');
    expect(versionRepo.save).toHaveBeenCalledTimes(1);
    expect(versionRepo.create).toHaveBeenCalledWith(expect.objectContaining({ version_number: 1, created_by: 'nv.test01' }));
    expect(getState().version).toBe(2);
    expect(res.contract_status).toBe('OFFICIAL');
  });

  it('saveContract: lỗi khi tạo version làm cả giao dịch lỗi (không có bước PUT độc lập commit trước)', async () => {
    const { service, dataSource, versionRepo } = buildService({});
    versionRepo.save.mockRejectedValueOnce(new Error('db down'));
    await expect(service.saveContract(1, { contract_html: '<p>HD</p>', create_version: true }, { id: 5 } as any)).rejects.toThrow('db down');
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('saveContract bản nháp không tạo version và từ chối nội dung rỗng', async () => {
    const { service, versionRepo, getState } = buildService({});
    await service.saveContract(1, { contract_html: '<p>HD</p>' }, { id: 5 } as any);
    expect(getState().contract_status).toBe('DRAFT');
    expect(versionRepo.save).not.toHaveBeenCalled();
    await expect(service.saveContract(1, { contract_html: '  ' }, { id: 5 } as any)).rejects.toThrow();
  });
});
