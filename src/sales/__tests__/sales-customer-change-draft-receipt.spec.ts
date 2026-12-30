import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { Customer } from '../../customers/customer.entity';
import { Transaction } from '../../finance/transaction.entity';
import { INTERNAL_PRODUCTION_CUSTOMER_NAME } from '../internal-production-order';

describe('SalesService customer_id change guard on DRAFT receipts (RCP-RULES #3)', () => {
  function createHarness(opts?: {
    orderCustomerId?: number | null;
    orderCustomerName?: string;
    drafts?: any[];
  }) {
    const order: any = {
      id: 42,
      order_code: 'SO-DEMO-42',
      customer_id: opts?.orderCustomerId === undefined ? 10 : opts.orderCustomerId,
      customer_name: opts?.orderCustomerName ?? 'Khách hàng Demo 01',
      status: SalesOrderStatus.SO_CONFIRMED,
      items: [],
      vat_rate: 0,
      shipping_fee: 0,
      discount_rate: 0,
      discount_amount: 0,
      total_amount: 500000,
    };

    const ordersRepo: any = {
      findOne: jest.fn(async () => order),
      save: jest.fn(async (o) => o),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    const customersRepo: any = {
      findOne: jest.fn(async ({ where }: any) => ({
        id: where?.id,
        code: `KH-${where?.id}`,
        name: `Khách hàng Demo ${where?.id}`,
        is_active: true,
        status: 'ACTIVE',
      })),
    };
    const transRepo: any = {
      find: jest.fn(async () => opts?.drafts ?? []),
    };
    const itemsRepo: any = { find: jest.fn(async () => []) };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === SalesOrder) return ordersRepo;
        if (entity === Customer) return customersRepo;
        if (entity === 'Transaction' || entity === Transaction) return transRepo;
        return itemsRepo;
      }),
    };

    const service: any = Object.create(SalesService.prototype);
    service.orderRepo = ordersRepo;
    service.customerRepo = customersRepo;
    service.transRepo = transRepo;
    service.itemRepo = itemsRepo;
    service.dataSource = { transaction: jest.fn(async (cb: any) => cb(manager)) };
    service.assertCustomerScope = jest.fn(async () => undefined);
    service.findOne = jest.fn(async () => order);
    service.systemService = { logAction: jest.fn(async () => undefined) };

    return { service, order, ordersRepo, transRepo };
  }

  it('blocks changing customer_id via update or updateQuote when order has pending DRAFT receipt', async () => {
    const { service, ordersRepo } = createHarness({
      drafts: [
        {
          id: 1,
          type: 'INCOME',
          status: 'DRAFT',
          reference_type: 'SALES',
          reference_code: 'SO-DEMO-42',
          is_external_order: false,
          payment_return_reason: null,
        },
      ],
    });

    await expect(service.update(42, { customer_id: 20 })).rejects.toThrow(BadRequestException);
    await expect(service.updateQuote(42, { customer_id: 20 })).rejects.toThrow(
      /khoản thu chờ kế toán xác nhận.*đổi khách hàng/i,
    );
    expect(ordersRepo.save).not.toHaveBeenCalled();
  });

  it('blocks changing customer_id when order has returned DRAFT receipt (allocations match)', async () => {
    const { service, ordersRepo } = createHarness({
      drafts: [
        {
          id: 2,
          type: 'INCOME',
          status: 'DRAFT',
          reference_type: 'SALES',
          allocations: [{ refCode: 'SO-DEMO-42', amount: 100000 }],
          is_external_order: false,
          payment_return_reason: 'Chưa nhận được tiền',
        },
      ],
    });

    await expect(service.update(42, { customer_id: 20 })).rejects.toThrow(
      /khoản thu bị kế toán trả lại.*đổi khách hàng/i,
    );
    await expect(service.update(42, { customer_id: -1 })).rejects.toThrow(BadRequestException);
    expect(ordersRepo.save).not.toHaveBeenCalled();
  });

  it('blocks assigning a customer to a walk-in order that has a DRAFT receipt', async () => {
    const { service } = createHarness({
      orderCustomerId: null,
      orderCustomerName: 'Khách lẻ',
      drafts: [
        {
          id: 3,
          type: 'INCOME',
          status: 'DRAFT',
          reference_type: 'SALES',
          reference_code: 'SO-DEMO-42',
          is_external_order: false,
        },
      ],
    });

    await expect(service.update(42, { customer_id: 20 })).rejects.toThrow(BadRequestException);
  });

  it('allows saving order without changing customer_id even when DRAFT receipts exist', async () => {
    const { service, ordersRepo, transRepo } = createHarness({
      orderCustomerId: 10,
      drafts: [
        {
          id: 4,
          type: 'INCOME',
          status: 'DRAFT',
          reference_type: 'SALES',
          reference_code: 'SO-DEMO-42',
          is_external_order: false,
          payment_return_reason: 'Sai nội dung',
        },
      ],
    });

    await expect(service.update(42, { customer_id: 10, note: 'Cập nhật ghi chú' })).resolves.toBeDefined();
    await expect(service.updateQuote(42, { note: 'Lưu báo giá giữ nguyên khách' })).resolves.toBeDefined();
    expect(transRepo.find).not.toHaveBeenCalled();
    expect(ordersRepo.save).toHaveBeenCalledTimes(2);
  });

  it('allows saving internal production order with customer_id: -1 unchanged', async () => {
    const { service, ordersRepo, transRepo } = createHarness({
      orderCustomerId: null,
      orderCustomerName: INTERNAL_PRODUCTION_CUSTOMER_NAME,
      drafts: [
        {
          id: 5,
          type: 'INCOME',
          status: 'DRAFT',
          reference_type: 'SALES',
          reference_code: 'SO-DEMO-42',
          is_external_order: false,
        },
      ],
    });

    await expect(service.update(42, { customer_id: -1, note: 'Giữ nội bộ' })).resolves.toBeDefined();
    expect(transRepo.find).not.toHaveBeenCalled();
    expect(ordersRepo.save).toHaveBeenCalledTimes(1);
  });

  it('allows changing customer_id when only non-order or non-DRAFT rows exist', async () => {
    const { service, ordersRepo } = createHarness({
      drafts: [
        { id: 6, type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-DEMO-42', is_external_order: true },
        { id: 7, type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-DEMO-42', cod_tracking_code: 'COD-9' },
      ],
    });

    await expect(service.update(42, { customer_id: 20 })).resolves.toBeDefined();
    expect(ordersRepo.save).toHaveBeenCalledTimes(1);
  });
});
