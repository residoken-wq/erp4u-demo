import { In } from 'typeorm';
import { InventoryService } from '../inventory.service';
import { SalesOrder, SalesOrderStatus } from '../../sales/sales-order.entity';
import { SalesOrderItem } from '../../sales/sales-order-item.entity';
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
    const items = { find: jest.fn().mockResolvedValue([
      { sku: 'A', quantity: 1 }, { sku: 'A', quantity: 1 }, { sku: 'B', quantity: 2 },
    ]) };
    const bookingUpdate = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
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

    return { service, records, deliveries, orders, finance, adjustStock, manager, bookingUpdate };
  }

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
    expect(bookingUpdate.where).toHaveBeenCalledWith('id = :id', { id: 11, quantity: 2 });
    expect(finance.createTransaction).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: 20, reference_type: 'GOODS_ISSUE_PRODUCT' }),
      manager,
    );
  });

  it.each([SalesOrderStatus.COMPLETED, SalesOrderStatus.CANCELLED])('preserves SO status %s', async orderStatus => {
    const { service, orders } = setup(orderStatus);
    await service.confirmStockExport(1);
    expect(orders.save).not.toHaveBeenCalled();
  });

  it('blocks export on a cancelled SO when the reversal guard is enabled', async () => {
    const { service, adjustStock } = setup(SalesOrderStatus.CANCELLED, true);
    await expect(service.confirmStockExport(1)).rejects.toThrow('Đơn bán đã hủy');
    expect(adjustStock).not.toHaveBeenCalled();
  });

  it('includes COMPLETED in the warehouse export list', async () => {
    const { service, records, deliveries } = setup();
    records[0].status = 'COMPLETED';

    await expect(service.getCompletedDeliveries()).resolves.toEqual([records[0]]);
    expect(deliveries.find).toHaveBeenCalledWith(expect.objectContaining({ where: { status: In(exportedStatuses) } }));
  });
});
