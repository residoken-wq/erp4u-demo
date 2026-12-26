import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { SalesOrderVersion } from '../sales-order-version.entity';
import { SalesChecklist } from '../sales-checklist.entity';
import { SalesChecklistItem } from '../sales-checklist-item.entity';
import { Customer } from '../../customers/customer.entity';

describe('SalesOrder internal_note separation (P16-NOTE)', () => {
  function createHarness() {
    const orderState: any = {
      id: 10,
      uuid: 'portal-uuid-01',
      order_code: 'BG-DEMO-01',
      version: 1,
      status: SalesOrderStatus.QUOTATION,
      customer_id: 1,
      note: 'Ghi chú gửi khách',
      internal_note: 'Giá vốn nội bộ 120k',
      total_amount: 500000,
      paid_amount: 0,
      discount_rate: 0,
      discount_amount: 0,
      vat_rate: 0,
      shipping_fee: 0,
      items: [
        {
          id: 1,
          sku: 'SKU-DEMO-01',
          quantity: 2,
          unit_price: 250000,
          subtotal: 500000,
          customer_note: 'In logo mặt trước',
          internal_note: 'Xưởng may A làm',
          product: { id: 5, sku: 'SKU-DEMO-01', name: 'Sản phẩm Demo 01', unit: 'Cái' },
        },
      ],
      comments: [],
      deliveries: [],
    };

    const orderRepo: any = {
      findOne: jest.fn(async () => ({ ...orderState, items: orderState.items.map((i: any) => ({ ...i })) })),
      create: jest.fn((o: any) => ({ ...o })),
      save: jest.fn(async (o: any) => {
        Object.assign(orderState, o);
        return { ...orderState };
      }),
      update: jest.fn(async (_where: any, changes: any) => {
        Object.assign(orderState, changes);
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => ({ ...orderState })),
      })),
      manager: {
        create: jest.fn((_e: any, item: any) => ({ ...item })),
        transaction: jest.fn((cb: any) => cb(manager)),
      },
    };

    const itemRepo: any = {
      find: jest.fn(async () => orderState.items),
      create: jest.fn((i: any) => ({ ...i })),
      save: jest.fn(async (i: any) => i),
      delete: jest.fn(async () => ({ affected: 1 })),
    };

    const versionRepo: any = {
      create: jest.fn((v: any) => ({ ...v })),
      save: jest.fn(async (v: any) => ({ id: 99, ...v })),
      find: jest.fn(async () => []),
    };

    const checklistRepo: any = {
      findOne: jest.fn(async () => ({ id: 1, items: [] })),
      create: jest.fn((c: any) => ({ id: 1, ...c })),
      save: jest.fn(async (c: any) => ({ id: 1, ...c })),
    };

    const checklistItemRepo: any = {
      create: jest.fn((i: any) => ({ id: 1, ...i })),
      save: jest.fn(async (i: any) => i),
      find: jest.fn(async () => []),
    };

    const customerRepo: any = {
      findOne: jest.fn(async () => ({ id: 1, name: 'Khách hàng Demo 01', is_active: true })),
    };

    const repos = new Map<any, any>([
      [SalesOrder, orderRepo],
      [SalesOrderItem, itemRepo],
      [SalesOrderVersion, versionRepo],
      [SalesChecklist, checklistRepo],
      [SalesChecklistItem, checklistItemRepo],
      [Customer, customerRepo],
    ]);

    const manager: any = {
      getRepository: (entity: any) => repos.get(entity),
      create: jest.fn((_e: any, item: any) => ({ ...item })),
    };

    const service = new SalesService(
      orderRepo,
      itemRepo,
      {} as any, // sampleRepo
      { findOne: jest.fn().mockResolvedValue(null) } as any, // deliveryRepo
      {} as any, // commentRepo
      checklistRepo,
      checklistItemRepo,
      { logAction: jest.fn().mockResolvedValue(undefined) } as any, // systemService
      { find: jest.fn().mockResolvedValue([]) } as any, // transRepo
      {} as any, // priceListRepo
      {} as any, // priceListRuleRepo
      {} as any, // userRepo
      versionRepo,
      {} as any, // targetRepo
      customerRepo,
      {
        findOneBySku: jest.fn(async () => ({ id: 5, sku: 'SKU-DEMO-01', name: 'Sản phẩm Demo 01', base_price: 250000, is_active: true })),
        populateComboDescriptions: jest.fn(),
      } as any,
      {} as any,
      { convertToCustomer: jest.fn(async (id: number) => ({ id })) } as any,
      { create: jest.fn().mockResolvedValue(undefined) } as any,
      { createSOProject: jest.fn().mockResolvedValue(undefined), cancelSOProject: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    (service as any).dataSource = { transaction: jest.fn((cb: any) => cb(manager)) };
    (service as any).generateOrderCode = jest.fn(async () => 'BG-DEMO-02');
    jest.spyOn(service as any, 'runPostCreateOrderEffects').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'syncStatusChecklist').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'calculatePaymentInfo').mockResolvedValue({
      paid_amount: 0,
      returned_amount: 0,
      deposit_date: null,
    });

    return { service, orderRepo, versionRepo, orderState };
  }

  it('strips internal_note from order and items in getQuoteByUuid while keeping customer note', async () => {
    const { service } = createHarness();
    const quote: any = await service.getQuoteByUuid('portal-uuid-01');

    expect(quote.note).toBe('Ghi chú gửi khách');
    expect(quote).not.toHaveProperty('internal_note');
    expect(quote.items[0].customer_note).toBe('In logo mặt trước');
    expect(quote.items[0]).not.toHaveProperty('internal_note');
  });

  it('persists internal_note on createOrder and update', async () => {
    const { service, orderRepo, orderState } = createHarness();

    await service.createOrder({
      customer_id: 1,
      order_date: '2026-12-26',
      is_quotation: true,
      note: 'Ghi chú cho khách',
      internal_note: 'Ghi chú nội bộ tạo mới',
      items: [{ sku: 'SKU-DEMO-01', quantity: 1, unit_price: 250000 }],
    });
    expect(orderRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 'Ghi chú cho khách',
        internal_note: 'Ghi chú nội bộ tạo mới',
      }),
    );

    await service.update(10, {
      note: 'Ghi chú khách cập nhật',
      internal_note: 'Ghi chú nội bộ cập nhật',
    });
    expect(orderState.note).toBe('Ghi chú khách cập nhật');
    expect(orderState.internal_note).toBe('Ghi chú nội bộ cập nhật');
  });

  it('preserves internal_note in createRevision snapshot and convertQuoteToSo', async () => {
    const { service, versionRepo, orderState } = createHarness();

    await service.createRevision(10, 1, 'nv.demo');
    expect(versionRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        version_number: 1,
        data_snapshot: expect.objectContaining({
          note: 'Ghi chú gửi khách',
          internal_note: 'Giá vốn nội bộ 120k',
        }),
      }),
    );

    const converted: any = await service.convertQuoteToSo(10, true);
    expect(converted.status).toBe(SalesOrderStatus.SO_PENDING);
    expect(converted.internal_note).toBe('Giá vốn nội bộ 120k');
    expect(orderState.internal_note).toBe('Giá vốn nội bộ 120k');
  });
});
