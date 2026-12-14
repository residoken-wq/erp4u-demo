import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Customer } from '../../customers/customer.entity';

describe('SalesService.update — DEL-SOFT sản phẩm ngừng sử dụng', () => {
  const buildService = (initialOrder: Partial<SalesOrder>, productsBySku: Record<string, any>) => {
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
      { findOneBySku: jest.fn(async (sku: string) => productsBySku[sku] ?? null) } as any,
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

    jest.spyOn(service as any, 'findExportedDeliveryForOrder').mockResolvedValue(null);

    return { service, itemRepo, orderRepo, dataSource, manager, financeService, getState: () => orderState };
  };

  const products = {
    'SP-DEMO-01': { id: 101, sku: 'SP-DEMO-01', is_active: false, image_url: null },
    'SP-DEMO-02': { id: 102, sku: 'SP-DEMO-02', is_active: false, image_url: null },
    'SP-DEMO-03': { id: 103, sku: 'SP-DEMO-03', is_active: true, image_url: null },
  };

  it('chặn thêm dòng mới với sản phẩm đã ngừng sử dụng', async () => {
    const { service, itemRepo } = buildService({}, products);

    const err: any = await service
      .update(1, {
        items: [
          { id: 10, sku: 'SP-DEMO-01', quantity: 2, unit_price: 500000 },
          { sku: 'SP-DEMO-02', quantity: 1, unit_price: 100000 },
        ],
      })
      .catch((e) => e);

    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toContain('SP-DEMO-02');
    expect(err.message).toContain('ngừng sử dụng');
    expect(itemRepo.save).not.toHaveBeenCalled();
  });

  it('chặn đổi dòng cũ sang sản phẩm khác đã ngừng sử dụng', async () => {
    const { service } = buildService({}, products);

    await expect(
      service.update(1, { items: [{ id: 10, sku: 'SP-DEMO-02', quantity: 2, unit_price: 500000 }] }),
    ).rejects.toThrow(BadRequestException);
  });

  it('vẫn cho sửa dòng cũ có sản phẩm đã ngừng sử dụng và thêm dòng sản phẩm còn hoạt động', async () => {
    const { service, itemRepo } = buildService({}, products);

    await service.update(1, {
      items: [
        { id: 10, sku: 'SP-DEMO-01', quantity: 3, unit_price: 500000 },
        { sku: 'SP-DEMO-03', quantity: 1, unit_price: 200000 },
      ],
    });

    expect(itemRepo.create).toHaveBeenCalledWith(expect.objectContaining({ id: 10, sku: 'SP-DEMO-01', quantity: 3 }));
    expect(itemRepo.create).toHaveBeenCalledWith(expect.objectContaining({ sku: 'SP-DEMO-03', quantity: 1 }));
  });
});
