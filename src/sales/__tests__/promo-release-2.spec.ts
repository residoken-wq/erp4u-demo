import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Promotion } from '../promotion.entity';
import { SalesReturn } from '../sales-return.entity';
import { SalesReturnItem } from '../sales-return-item.entity';
import { releasePromotionUsage, releasePromotionUsageIfFullyReturned } from '../promotion-usage.helper';

describe('PROMO-RELEASE2: hoàn lượt khuyến mãi', () => {
  let orders: Map<number, any>;
  let promo: { used_count: number };
  let returns: any[];
  let returnItems: any[];
  let orderItems: any[];
  let manager: any;

  const promoRepo = () => ({
    createQueryBuilder: () => {
      const qb: any = {
        update: () => qb,
        set: (s: any) => { qb.s = s; return qb; },
        where: () => qb,
        execute: async () => {
          if (String(qb.s.used_count()).includes('GREATEST')) promo.used_count = Math.max(promo.used_count - 1, 0);
          return { affected: 1 };
        },
      };
      return qb;
    },
  });
  const orderRepo = () => ({
    findOne: jest.fn(async (o: any) => { const r = orders.get(o.where.id); return r ? { ...r } : null; }),
    update: jest.fn(async (c: any, p: any) => { orders.set(c.id, { ...orders.get(c.id), ...p }); }),
    delete: jest.fn(async (id: number) => { orders.delete(id); return { affected: 1 }; }),
  });

  beforeEach(() => {
    promo = { used_count: 5 };
    orders = new Map([[1, { id: 1, order_code: 'SO-DEMO-1', status: SalesOrderStatus.SO_PENDING, contract_variables: { promotion_id: 9 } }]]);
    orderItems = [{ order_id: 1, quantity: 2 }, { order_id: 1, quantity: 1 }];
    returns = [];
    returnItems = [];
    manager = {
      getRepository: jest.fn((e: any) => {
        if (e === Promotion) return promoRepo();
        if (e === SalesOrder) return orderRepo();
        if (e === SalesOrderItem) return { find: async () => orderItems, delete: async () => ({}) };
        if (e === SalesReturn) return { find: async () => returns };
        if (e === SalesReturnItem) return { find: async (o: any) => returnItems.filter((i) => i.sales_return_id === o.where.sales_return_id) };
        return { find: async () => [], findOne: async () => null, delete: async () => ({}) };
      }),
      transaction: async (cb: any) => cb(manager),
    };
  });

  const makeService = () => {
    const svc: any = Object.create(SalesService.prototype);
    const repo = orderRepo();
    svc.orderRepo = { ...repo, manager };
    svc.promotionRepo = promoRepo();
    svc.dataSource = { transaction: async (cb: any) => cb(manager) };
    svc.systemService = { logAction: jest.fn() };
    svc.releaseOrderBookings = jest.fn();
    svc.itemRepo = { delete: jest.fn() };
    svc.checklistRepo = { findOne: jest.fn().mockResolvedValue(null) };
    svc.commentRepo = { delete: jest.fn() };
    svc.versionRepo = { delete: jest.fn() };
    return svc;
  };

  it('xoá báo giá có KM hoàn đúng 1 lần (gọi lại không trừ lần 2)', async () => {
    orders.set(1, { ...orders.get(1), status: SalesOrderStatus.QUOTATION });
    const svc = makeService();
    svc.orderRepo.findOne = jest.fn(async () => ({ ...orders.get(1), items: [] }));
    await svc.deleteQuote(1);
    expect(promo.used_count).toBe(4);
    orders.set(1, { id: 1, order_code: 'SO-DEMO-1', status: SalesOrderStatus.QUOTATION, contract_variables: { promotion_id: 9, promotion_usage_released: true } });
    await svc.deleteQuote(1);
    expect(promo.used_count).toBe(4);
  });

  it('xoá đơn chờ (cascade) hoàn lượt', async () => {
    const svc = makeService();
    await svc.deleteOrder(1, true);
    expect(promo.used_count).toBe(4);
    expect(orders.has(1)).toBe(false);
  });

  it('báo giá → đơn (không huỷ/xoá) không hoàn lượt', () => {
    expect(promo.used_count).toBe(5);
    expect(orders.get(1).contract_variables.promotion_usage_released).toBeUndefined();
  });

  it('trả 1 phần không hoàn', async () => {
    returns = [{ id: 10, sales_order_id: 1, status: 'RECEIVED' }];
    returnItems = [{ sales_return_id: 10, received_quantity: 2 }];
    const order = { ...orders.get(1) };
    expect(await releasePromotionUsageIfFullyReturned(order, manager)).toBe(false);
    expect(promo.used_count).toBe(5);
  });

  it('trả đủ qua 2 phiếu hoàn đúng 1 lần', async () => {
    returns = [{ id: 10, sales_order_id: 1, status: 'COMPLETED' }, { id: 11, sales_order_id: 1, status: 'RECEIVED' }];
    returnItems = [{ sales_return_id: 10, received_quantity: 2 }, { sales_return_id: 11, received_quantity: 1 }];
    const order = { ...orders.get(1) };
    expect(await releasePromotionUsageIfFullyReturned(order, manager)).toBe(true);
    expect(await releasePromotionUsageIfFullyReturned(order, manager)).toBe(false);
    expect(promo.used_count).toBe(4);
    expect(orders.get(1).contract_variables.promotion_usage_released).toBe(true);
  });

  it('releasePromotionUsage bỏ qua đơn không có KM', async () => {
    expect(await releasePromotionUsage({ contract_variables: {} } as any, manager)).toBe(false);
  });
});
