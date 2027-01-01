import {
  INTERNAL_PRODUCTION_CUSTOMER_NAME,
  INTERNAL_PRODUCTION_CUSTOMER_PARAM,
  excludeInternalProductionSql,
} from '../../sales/internal-production-order';
import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { In, IsNull } from 'typeorm';
import { POStatus } from '../../purchasing/entities/purchase-order.entity';
import { DashboardController } from '../dashboard.controller';

describe('DashboardController — VN Date Boundaries (FIX-RPT1)', () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    jest.useRealTimers();
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });

  function createOrderQb(onCount?: (state: { wheres: Array<{ clause: string; params: any }> }) => number) {
    const state = { wheres: [] as Array<{ clause: string; params: any }> };
    const qb: any = {
      where: jest.fn((clause: string, params?: any) => {
        state.wheres.push({ clause, params });
        return qb;
      }),
      andWhere: jest.fn((clause: string, params?: any) => {
        state.wheres.push({ clause, params });
        return qb;
      }),
      getCount: jest.fn(async () => (onCount ? onCount(state) : 3)),
    };
    return { qb, state };
  }

  function createStockRepo(row?: { count: string }) {
    const query = jest.fn().mockResolvedValue([{ total: row ? Number(row.count) : 0 }]);
    return { manager: { query }, query };
  }

  function createHarness() {
    const getNetSalesRevenue = jest.fn().mockResolvedValue(100000);
    const { qb, state } = createOrderQb();
    const orderRepo = {
      createQueryBuilder: jest.fn(() => qb),
      count: jest.fn().mockResolvedValue(1),
    };
    const stockRepo: any = createStockRepo();
    const receiptRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const poRepo: any = { count: jest.fn().mockResolvedValue(0) };

    const controller = new DashboardController(orderRepo as any, stockRepo, receiptRepo, poRepo, { getNetSalesRevenue } as any);
    return { controller, orderRepo, qbState: state, getNetSalesRevenue };
  }

  it.each(['UTC', 'Asia/Ho_Chi_Minh'])(
    'uses VN day and month boundaries at 00:30 VN and 23:30 VN when TZ=%s',
    async (tz) => {
      process.env.TZ = tz;

      // 00:30 VN on 2026-12-01 (17:30 UTC on 2026-11-30)
      jest.useFakeTimers().setSystemTime(new Date('2026-11-30T17:30:00.000Z'));
      const morning = createHarness();
      await morning.controller.getStats();

      const morningDateWhere = morning.qbState.wheres.find((w) => w.clause.includes('BETWEEN'));
      expect([morningDateWhere?.params.todayStart, morningDateWhere?.params.todayEnd]).toEqual([
        new Date('2026-11-30T17:00:00.000Z'),
        new Date('2026-12-01T16:59:59.999Z'),
      ]);
      expect(morning.getNetSalesRevenue).toHaveBeenCalledWith(
        new Date('2026-11-30T17:00:00.000Z'), new Date('2026-12-01T16:59:59.999Z'), undefined,
      );

      // 23:30 VN on 2026-12-31 (16:30 UTC on 2026-12-31)
      jest.useFakeTimers().setSystemTime(new Date('2026-12-31T16:30:00.000Z'));
      const lateNight = createHarness();
      await lateNight.controller.getStats();

      const lateDateWhere = lateNight.qbState.wheres.find((w) => w.clause.includes('BETWEEN'));
      expect([lateDateWhere?.params.todayStart, lateDateWhere?.params.todayEnd]).toEqual([
        new Date('2026-12-30T17:00:00.000Z'),
        new Date('2026-12-31T16:59:59.999Z'),
      ]);
      expect(lateNight.getNetSalesRevenue).toHaveBeenCalledWith(
        new Date('2026-11-30T17:00:00.000Z'), new Date('2026-12-31T16:59:59.999Z'), undefined,
      );
    },
  );

  it('excludes quotations, cancelled, and internal production orders from ordersToday while keeping packingOrders', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-10T05:00:00.000Z'));

    const sampleOrders = [
      { id: 1, status: SalesOrderStatus.QUOTATION, customer_id: 10, customer_name: 'Khách hàng Demo 01', total_amount: 500000, assigned_to_id: 7 },
      { id: 2, status: SalesOrderStatus.CANCELLED, customer_id: 10, customer_name: 'Khách hàng Demo 01', total_amount: 300000, assigned_to_id: 7 },
      { id: 3, status: SalesOrderStatus.SO_PENDING, customer_id: 10, customer_name: 'Khách hàng Demo 01', total_amount: 200000, assigned_to_id: 7 },
      { id: 4, status: SalesOrderStatus.COMPLETED, customer_id: 11, customer_name: 'Khách hàng Demo 02', total_amount: 450000, assigned_to_id: 7 },
      { id: 5, status: SalesOrderStatus.IN_PRODUCTION, customer_id: null, customer_name: INTERNAL_PRODUCTION_CUSTOMER_NAME, total_amount: 0, assigned_to_id: 7 },
      { id: 6, status: SalesOrderStatus.SO_CONFIRMED, customer_id: null, customer_name: ` ${INTERNAL_PRODUCTION_CUSTOMER_NAME} `, total_amount: 0, assigned_to_id: 7 },
    ];

    const { qb, state } = createOrderQb((qbState) => {
      const statusWhere = qbState.wheres.find((w) => w.clause.includes('excludedStatuses'));
      const excluded = new Set<SalesOrderStatus>(statusWhere?.params?.excludedStatuses ?? []);
      const internalWhere = qbState.wheres.find((w) => w.clause === excludeInternalProductionSql('order'));
      const internalName = internalWhere?.params?.[INTERNAL_PRODUCTION_CUSTOMER_PARAM];
      const ownerWhere = qbState.wheres.find((w) => w.clause.includes('ownerId'));
      const ownerId = ownerWhere?.params?.ownerId;
      return sampleOrders.filter((o) => {
        if (excluded.has(o.status)) return false;
        if (internalName && o.customer_id == null && String(o.customer_name ?? '').trim() === internalName) return false;
        if (ownerId !== undefined && o.assigned_to_id !== ownerId) return false;
        return true;
      }).length;
    });

    const orderRepo: any = {
      createQueryBuilder: jest.fn(() => qb),
      count: jest.fn(async (opts?: any) => sampleOrders.filter((o) => o.status === opts?.where?.status).length),
    };
    const stockRepo: any = createStockRepo();
    const receiptRepo: any = { count: jest.fn().mockResolvedValue(0) };
    const poRepo: any = { count: jest.fn().mockResolvedValue(0) };

    const getNetSalesRevenue = jest.fn().mockResolvedValue(550000);
    const ownerScope = { predicate: jest.fn().mockResolvedValue({ parameters: { salesOwnerScopeActorId: 7 } }) };
    const controller = new DashboardController(
      orderRepo, stockRepo, receiptRepo, poRepo, { getNetSalesRevenue } as any, ownerScope as any,
    );
    const result = await controller.getStats({ user: { id: 7 } });

    expect(state.wheres.some((w) => w.clause === excludeInternalProductionSql('order'))).toBe(true);
    expect(result.sales.ordersToday).toBe(2);
    expect(result.sales.packingOrders).toBe(1);
    expect(result.sales.revenueMonth).toBe(550000);
    expect(getNetSalesRevenue).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), 7);
  });

  it('đếm mặt hàng hết tồn theo tổng mọi kho và đơn mua chờ nhận theo đơn gốc', async () => {
    const { qb } = createOrderQb();
    const stockRepo: any = createStockRepo({ count: '4' });
    const poRepo: any = { count: jest.fn().mockResolvedValue(6) };
    const controller = new DashboardController(
      { createQueryBuilder: jest.fn(() => qb), count: jest.fn().mockResolvedValue(0) } as any,
      stockRepo, { count: jest.fn().mockResolvedValue(0) } as any, poRepo,
      { getNetSalesRevenue: jest.fn().mockResolvedValue(0) } as any,
    );

    const result = await controller.getStats();

    expect(result.inventory.lowStockItems).toBe(4);
    expect(stockRepo.query).toHaveBeenCalledTimes(1);
    expect(stockRepo.query.mock.calls[0][0]).toContain('min_stock');
    expect(stockRepo.query.mock.calls[0][1][0]).toEqual(['KHO_LOI', 'KHO_THANH_LY', 'KHO_MAU']);
    expect(result.purchasing.pendingPO).toBe(6);
    expect(poRepo.count).toHaveBeenCalledWith({
      where: {
        status: In([POStatus.SENT, POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED]),
        parent_po_id: IsNull(),
      },
    });
  });
});
