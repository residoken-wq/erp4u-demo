jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('../../customers/promote-lead', () => ({ promoteLeadToCustomer: jest.fn().mockResolvedValue(undefined) }));

import { In } from 'typeorm';
import { promoteLeadToCustomer } from '../../customers/promote-lead';
import { InventoryService } from '../inventory.service';
import { SalesOrder, SalesOrderStatus } from '../../sales/sales-order.entity';
import { BookingStatus, SalesOrderItem } from '../../sales/sales-order-item.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { Product } from '../../products/product.entity';

describe('Warehouse delivery export', () => {
  const exportedStatuses = ['SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED'];

  function setup(initialStatus = SalesOrderStatus.PLANNED, reversalGuard = false) {
    const order = { id: 1, order_code: 'SO-DEMO', status: initialStatus };
    const records = [
      { id: 1, code: 'DO-01', order_id: 1, sales_order: order, status: 'PENDING_EXPORT', items: [{ sku: 'A', quantity: 2 }] },
      { id: 2, code: 'DO-02', order_id: 1, sales_order: order, status: 'PENDING_EXPORT', items: [{ sku: 'B', quantity: 2 }] },
    ];
    const getDelivery = ({ where: { id } }) => records.find(record => record.id === id);
    const deliveries = {
      findOne: jest.fn(getDelivery),
      findOneOrFail: jest.fn(getDelivery),
      update: jest.fn(async (id, changes) => Object.assign(getDelivery({ where: { id } }), changes)),
      find: jest.fn(async () => records.filter(record => exportedStatuses.includes(record.status))),
    };
    const orders = {
      findOne: jest.fn().mockResolvedValue(order),
      save: jest.fn(async changes => Object.assign(order, changes)),
    };
    const items = { update: jest.fn(), find: jest.fn().mockResolvedValue([
      { sku: 'A', quantity: 1 }, { sku: 'A', quantity: 1 }, { sku: 'B', quantity: 2 },
    ]) };
    const bookingUpdate = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      execute: jest.fn(),
    };
    const products = {
      findOne: jest.fn().mockResolvedValue({ id: 11, cost_price: 10 }),
      createQueryBuilder: jest.fn().mockReturnValue(bookingUpdate),
    };
    const repositories = new Map<any, any>([
      [SalesDelivery, deliveries], ['SalesOrder', orders], [SalesOrderItem, items], [Product, products],
    ]);
    const manager = { getRepository: entity => repositories.get(entity) };
    const repo = { ...deliveries, manager: { transaction: async callback => callback(manager) } };
    const finance = { createTransaction: jest.fn() };
    const unused = {} as any;
    const service = new InventoryService(
      unused, unused, unused, unused, unused, unused, unused, unused, unused, unused,
      repo as any, unused, unused, unused, unused, unused, finance as any, unused,
      undefined, undefined, { getValue: jest.fn().mockResolvedValue(reversalGuard ? 'true' : 'false') } as any,
    );
    const adjustStock = jest.spyOn(service, 'adjustStock').mockResolvedValue(null);

    return { service, records, deliveries, orders, finance, adjustStock, manager, bookingUpdate, items, products };
  }

  it('chuyển khách tiềm năng thành khách hàng khi đơn sang PARTIAL_DELIVERY rồi DELIVERED', async () => {
    const promote = promoteLeadToCustomer as jest.Mock;
    promote.mockClear();
    const { service, records, orders, manager } = setup();
    (await orders.findOne() as any).customer_id = 7;

    await service.confirmStockExport(1);
    expect(promote).toHaveBeenCalledTimes(1);
    expect(promote).toHaveBeenLastCalledWith(manager, 7);

    records[0].status = 'COMPLETED';
    await service.confirmStockExport(2);
    expect(promote).toHaveBeenCalledTimes(2);
  });

  it('không chuyển khách khi xuất kho bị từ chối vì đơn đã COMPLETED', async () => {
    const promote = promoteLeadToCustomer as jest.Mock;
    promote.mockClear();
    const { service, orders } = setup(SalesOrderStatus.COMPLETED);
    (await orders.findOne() as any).customer_id = 7;
    await expect(service.confirmStockExport(1)).rejects.toThrow();
    expect(promote).not.toHaveBeenCalled();
  });

  it('sets PARTIAL_DELIVERY, then DELIVERED after the quantities for every SKU have been exported', async () => {
    const { service, records, deliveries, orders, finance, adjustStock, manager, bookingUpdate } = setup();

    await service.confirmStockExport(1);
    expect(orders.save).toHaveBeenLastCalledWith({ id: 1, status: SalesOrderStatus.PARTIAL_DELIVERY });
    expect(deliveries.find).toHaveBeenCalledWith({
      where: { order_id: 1, status: In(exportedStatuses) },
      relations: ['items'],
    });

    records[0].status = 'COMPLETED';
    await service.confirmStockExport(2);

    expect(orders.save).toHaveBeenLastCalledWith({ id: 1, status: SalesOrderStatus.DELIVERED });
    expect(adjustStock).toHaveBeenCalledWith('EXPORT', 'PRODUCT', 11, 2, 'DO-02', expect.any(String), 'KHO_TP', 'System', manager);
    expect(bookingUpdate.execute).not.toHaveBeenCalled();
    expect(finance.createTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: 20, reference_type: 'GOODS_ISSUE_PRODUCT' }),
      manager,
    );
  });

  it('does not release approved stock again after the booking has been reverted', async () => {
    const { service, items, bookingUpdate } = setup();
    items.find.mockResolvedValue([{ sku: 'A', quantity: 2, booking_status: BookingStatus.TEMPORARY }]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.execute).not.toHaveBeenCalled();
  });

  it('blocks export on a cancelled SO when the reversal guard is enabled or unset', async () => {
    const { service, adjustStock } = setup(SalesOrderStatus.CANCELLED, true);
    await expect(service.confirmStockExport(1)).rejects.toThrow('Đơn bán đã hủy');
    expect(adjustStock).not.toHaveBeenCalled();

    const unset = setup(SalesOrderStatus.CANCELLED, false);
    (unset.service as any).systemService = { getValue: jest.fn().mockResolvedValue(null) };
    await expect(unset.service.confirmStockExport(1)).rejects.toThrow('Đơn bán đã hủy');
    expect(unset.adjustStock).not.toHaveBeenCalled();
  });

  it('releases temporary booking_stock immediately when exporting all units of a TEMPORARY line (N-01)', async () => {
    const { service, records, items, bookingUpdate } = setup();
    records[0].items = [{ sku: 'A', quantity: 4 }];
    items.find.mockResolvedValue([
      { id: 1, sku: 'A', quantity: 4, booking_status: BookingStatus.TEMPORARY, booked_quantity: 4 },
    ]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('bookingRelease', 4);
    expect(bookingUpdate.setParameter).not.toHaveBeenCalledWith('approvedQuantity', expect.anything());
    expect(bookingUpdate.set.mock.calls[0][0].booking_stock()).toContain('- :bookingRelease');
    expect(bookingUpdate.set.mock.calls[0][0].approved_booking_stock).toBeUndefined();
    expect(items.update).toHaveBeenCalledWith(1, {
      booked_quantity: 0,
      booking_status: BookingStatus.NONE,
      booking_expires_at: null,
    });
  });

  it('releases excess temporary booking_stock when exporting beyond the unreserved portion (N-01)', async () => {
    const { service, records, items, bookingUpdate } = setup();
    records[0].items = [{ sku: 'A', quantity: 6 }];
    items.find.mockResolvedValue([
      { id: 1, sku: 'A', quantity: 8, booking_status: BookingStatus.TEMPORARY, booked_quantity: 4 },
    ]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('bookingRelease', 2);
    expect(bookingUpdate.set.mock.calls[0][0].approved_booking_stock).toBeUndefined();
    expect(items.update).toHaveBeenCalledWith(1, { booked_quantity: 2 });
  });

  it('releases both confirmed and excess temporary bookings in one export without over-releasing approved_booking_stock (N-01)', async () => {
    const { service, records, items, bookingUpdate } = setup();
    records[0].items = [{ sku: 'A', quantity: 6 }];
    items.find.mockResolvedValue([
      { id: 1, sku: 'A', quantity: 2, booking_status: BookingStatus.CONFIRMED, booked_quantity: 2 },
      { id: 2, sku: 'A', quantity: 4, booking_status: BookingStatus.TEMPORARY, booked_quantity: 4 },
    ]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('bookingRelease', 6);
    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('approvedQuantity', 2);
    expect(items.update).toHaveBeenCalledWith(1, { booked_quantity: 0 });
    expect(items.update).toHaveBeenCalledWith(2, {
      booked_quantity: 0,
      booking_status: BookingStatus.NONE,
      booking_expires_at: null,
    });
  });

  it('caps the approved release when a SKU has both confirmed and reverted lines', async () => {
    const { service, items, bookingUpdate } = setup();
    items.find.mockResolvedValue([
      { sku: 'A', quantity: 1, booking_status: BookingStatus.TEMPORARY },
      { sku: 'A', quantity: 1, booking_status: BookingStatus.CONFIRMED, booked_quantity: 1 },
    ]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('approvedQuantity', 1);
  });

  it('releases only the order’s four reserved units from both counters when exporting nine', async () => {
    const { service, records, items, bookingUpdate } = setup();
    records[0].items = [{ sku: 'A', quantity: 9 }];
    items.find.mockResolvedValue([
      { id: 1, sku: 'A', quantity: 9, booking_status: BookingStatus.CONFIRMED, booked_quantity: 4 },
    ]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('approvedQuantity', 4);
    expect(bookingUpdate.set.mock.calls[0][0].booking_stock()).toContain('- :approvedQuantity');
    expect(items.update).toHaveBeenCalledWith(1, { booked_quantity: 0 });
  });

  it('does not release approved_booking_stock when exporting a BookingStatus.NONE line', async () => {
    const { service, items, bookingUpdate } = setup();
    items.find.mockResolvedValue([
      { sku: 'A', quantity: 2, booking_status: BookingStatus.NONE, booked_quantity: 0 },
    ]);

    await service.confirmStockExport(1);

    expect(bookingUpdate.execute).not.toHaveBeenCalled();
  });

  it('releases a later approval despite an export made before that approval', async () => {
    const { service, records, items, bookingUpdate } = setup();
    const line = { id: 1, sku: 'A', quantity: 8, booking_status: BookingStatus.TEMPORARY, booked_quantity: 4 };
    items.find.mockResolvedValue([line]);
    records[0].items = records[1].items = [{ sku: 'A', quantity: 4 }];
    await service.confirmStockExport(1);
    expect(bookingUpdate.execute).not.toHaveBeenCalled();
    line.booking_status = BookingStatus.CONFIRMED;
    await service.confirmStockExport(2);
    expect(bookingUpdate.setParameter).toHaveBeenCalledWith('approvedQuantity', 4);
    expect(items.update).toHaveBeenCalledWith(1, { booked_quantity: 0 });
  });

  it('locks all product and combo component IDs in ascending order before adjusting stock', async () => {
    const { service, records, products, adjustStock } = setup();
    records[0].items = [{ sku: 'A', quantity: 2 }, { sku: 'B', quantity: 2 }];
    products.findOne
      .mockResolvedValueOnce({ id: 20 })
      .mockResolvedValueOnce({ id: 30, components: [{ child_product: { id: 10 }, quantity: 1 }] });
    await service.confirmStockExport(1);
    const lock = { mode: 'pessimistic_write' };
    expect(products.findOne.mock.calls.slice(2)).toEqual([
      [{ where: { id: 10 }, lock }],
      [{ where: { id: 20 }, lock }],
    ]);
    expect(products.findOne.mock.invocationCallOrder[3]).toBeLessThan(adjustStock.mock.invocationCallOrder[0]);
  });

  it.each([SalesOrderStatus.COMPLETED, SalesOrderStatus.CANCELLED])(
    'blocks confirmStockExport when SO is %s before mutating stock, delivery, or finance',
    async orderStatus => {
      const { service, deliveries, orders, finance, adjustStock, bookingUpdate } = setup(orderStatus);
      await expect(service.confirmStockExport(1)).rejects.toThrow('Không thể xác nhận xuất kho');
      expect(adjustStock).not.toHaveBeenCalled();
      expect(bookingUpdate.execute).not.toHaveBeenCalled();
      expect(deliveries.update).not.toHaveBeenCalled();
      expect(orders.save).not.toHaveBeenCalled();
      expect(finance.createTransaction).not.toHaveBeenCalled();
    },
  );
  it('includes COMPLETED in the warehouse export list', async () => {
    const { service, records, deliveries } = setup();
    records[0].status = 'COMPLETED';

    await expect(service.getCompletedDeliveries()).resolves.toEqual([records[0]]);
    expect(deliveries.find).toHaveBeenCalledWith(expect.objectContaining({ where: { status: In(exportedStatuses) } }));
  });
});
