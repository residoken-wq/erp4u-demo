jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import { ConflictException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { BookingStatus, SalesOrderItem } from '../sales-order-item.entity';
import { Product } from '../../products/product.entity';
import { Promotion, DiscountType } from '../promotion.entity';
import { Customer } from '../../customers/customer.entity';

describe('PROMO-RELEASE1: release promotion used_count on sales order cancel', () => {
  let service: SalesService;
  let orderStore: Map<number, any>;
  let promoStore: Map<number, Promotion>;
  let promoUpdateCalls: Array<{ setArg: any; whereArg: any; params: any }>;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockPromoRepo: any;
  let mockDataSource: any;
  let findProduct: jest.Mock;

  beforeEach(() => {
    orderStore = new Map<number, any>();
    promoStore = new Map<number, Promotion>();
    promoUpdateCalls = [];

    mockOrderRepo = {
      findOne: jest.fn(async (opts: any) => {
        const where = opts?.where || {};
        for (const row of orderStore.values()) {
          if (where.id !== undefined && Number(row.id) !== Number(where.id)) continue;
          if (where.uuid !== undefined && row.uuid !== where.uuid) continue;
          return { ...row, items: row.items ? [...row.items] : [] };
        }
        return null;
      }),
      create: jest.fn((o: any) => ({ id: orderStore.size + 1, ...o })),
      save: jest.fn(async (o: any) => {
        const id = o.id || orderStore.size + 1;
        const saved = { ...o, id };
        orderStore.set(id, saved);
        return { ...saved };
      }),
      update: jest.fn(async (criteria: any, partial: any) => {
        let affected = 0;
        for (const [id, row] of orderStore.entries()) {
          if (criteria.id !== undefined && Number(row.id) !== Number(criteria.id)) continue;
          if (criteria.status !== undefined && row.status !== criteria.status) continue;
          orderStore.set(id, { ...row, ...partial });
          affected += 1;
        }
        return { affected };
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };

    mockItemRepo = {
      create: jest.fn((i: any) => ({ id: Math.floor(Math.random() * 1000), ...i })),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (i: any) => i),
    };

    mockPromoRepo = {
      findOne: jest.fn(async (opts: any) => {
        const row = promoStore.get(Number(opts?.where?.id));
        return row ? { ...row } : null;
      }),
      createQueryBuilder: jest.fn(() => {
        const state: { setArg?: any; whereArg?: any; params?: any; extraWhere?: string } = {};
        const qb: any = {
          update: jest.fn().mockReturnThis(),
          set: jest.fn((setArg: any) => {
            state.setArg = setArg;
            return qb;
          }),
          where: jest.fn((whereArg: any, params: any) => {
            state.whereArg = whereArg;
            state.params = params;
            return qb;
          }),
          andWhere: jest.fn((extraWhere: string) => {
            state.extraWhere = extraWhere;
            return qb;
          }),
          execute: jest.fn(async () => {
            promoUpdateCalls.push({
              setArg: state.setArg,
              whereArg: state.whereArg,
              params: state.params,
            });
            const promoId = Number(state.params?.id);
            const promo = promoStore.get(promoId);
            if (!promo) return { affected: 0 };

            const rawExpr = typeof state.setArg?.used_count === 'function' ? state.setArg.used_count() : '';
            if (String(rawExpr).includes('GREATEST(used_count - 1, 0)')) {
              promo.used_count = Math.max(Number(promo.used_count || 0) - 1, 0);
              promoStore.set(promoId, { ...promo });
              return { affected: 1 };
            }
            if (String(rawExpr).includes('used_count + 1')) {
              if (promo.max_uses !== null && promo.max_uses !== undefined && Number(promo.used_count || 0) >= Number(promo.max_uses)) {
                return { affected: 0 };
              }
              promo.used_count = Number(promo.used_count || 0) + 1;
              promoStore.set(promoId, { ...promo });
              return { affected: 1 };
            }
            return { affected: 0 };
          }),
        };
        return qb;
      }),
    };

    findProduct = jest.fn();
    const manager = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Product) return { findOne: findProduct };
        if (entity === SalesOrder) return mockOrderRepo;
        if (entity === SalesOrderItem) return mockItemRepo;
        if (entity === Promotion) return mockPromoRepo;
        if (entity === Customer) {
          return { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', is_active: true }) };
        }
        return { findOne: jest.fn(), save: jest.fn(async (x: any) => x), create: jest.fn((x: any) => x) };
      }),
      create: jest.fn((_e: any, data: any) => data),
      createQueryBuilder: jest.fn(() => ({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      })),
      query: jest.fn(),
    };

    mockDataSource = {
      options: { type: 'better-sqlite3' },
      transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(manager)),
    };

    service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      { findOne: jest.fn().mockResolvedValue(null) } as any,
      { delete: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }), create: jest.fn(), save: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]), create: jest.fn(), save: jest.fn() } as any,
      { getValue: jest.fn().mockResolvedValue(null), logAction: jest.fn().mockResolvedValue({}) } as any,
      { findOne: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', is_active: true }) } as any,
      {
        findOneBySku: jest.fn().mockResolvedValue({ id: 101, sku: 'SKU-DEMO-01', name: 'Sản phẩm Demo 01', base_price: 100000, is_active: true }),
        getComboComponents: jest.fn().mockResolvedValue([]),
      } as any,
      {
        getProductStocks: jest.fn(async (ids: number[]) =>
          ids.map((id) => ({ item_type: 'PRODUCT', item_id: id, warehouse_code: 'KHO_TP', quantity: 100 })),
        ),
      } as any,
      { convertToCustomer: jest.fn() } as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      mockPromoRepo,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      mockDataSource,
      undefined,
      undefined,
      { getSalesReversalBalance: jest.fn().mockResolvedValue({ can_cancel_after_reversal: true, blocking_reasons: [] }) } as any,
    );
  });

  function seedPromo(id: number, usedCount: number, maxUses: number | null = 10): Promotion {
    const promo = {
      id,
      name: `KM Demo ${id}`,
      discount_type: DiscountType.PERCENTAGE,
      discount_value: 10,
      start_date: new Date('2026-01-01'),
      end_date: new Date('2026-12-31'),
      is_active: true,
      applicable_customer_ids: [],
      applicable_product_ids: [],
      max_uses: maxUses as any,
      used_count: usedCount,
    } as Promotion;
    promoStore.set(id, promo);
    return promo;
  }

  it('records promotion_id in contract_variables when creating order via createOrderFromPromotion', async () => {
    seedPromo(7, 2, 10);

    const saved = await service.createOrderFromPromotion(7, {
      customer_id: 1,
      customer_name: 'Khách hàng Demo 01',
      items: [{ sku: 'SKU-DEMO-01', quantity: 2, unit_price: 100000 }],
      is_quotation: true,
      order_source: 'B2B_PORTAL_PROMO',
    });

    expect(promoStore.get(7)?.used_count).toBe(3);
    expect(saved.contract_variables).toMatchObject({ promotion_id: 7 });
  });

  it('releases promotion usage before locking the booked product on cancellation', async () => {
    seedPromo(11, 3);
    orderStore.set(100, {
      id: 100,
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: { promotion_id: 11 },
      items: [{ product: { id: 101 }, booked_quantity: 1, booking_status: BookingStatus.CONFIRMED }],
    });
    findProduct.mockImplementation(async () => {
      expect(promoStore.get(11)?.used_count).toBe(2);
      return { id: 101 };
    });

    await service.cancelOrder(100, 'Khách hủy đơn');

    expect(findProduct).toHaveBeenCalledWith({ where: { id: 101 }, lock: { mode: 'pessimistic_write' } });
  });

  it('decrements used_count by 1 when cancelling an order with promotion_id', async () => {
    seedPromo(11, 3, 10);
    orderStore.set(100, {
      id: 100,
      order_code: 'SO-2612-0001',
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: { promotion_id: 11, promotion_name: 'KM Demo 11' },
      items: [],
    });

    const cancelled = await service.cancelOrder(100, 'Khách hủy đơn');

    expect(cancelled.status).toBe(SalesOrderStatus.CANCELLED);
    expect(promoStore.get(11)?.used_count).toBe(2);
    expect(cancelled.contract_variables).toMatchObject({
      promotion_id: 11,
      promotion_name: 'KM Demo 11',
      promotion_usage_released: true,
    });
    expect(typeof cancelled.contract_variables.promotion_usage_released_at).toBe('string');
  });

  it('is idempotent when cancelOrder is called a second time on an already cancelled order', async () => {
    seedPromo(12, 5, 10);
    orderStore.set(101, {
      id: 101,
      order_code: 'SO-2612-0002',
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: { promotion_id: 12 },
      items: [],
    });

    await service.cancelOrder(101, 'Hủy lần 1');
    expect(promoStore.get(12)?.used_count).toBe(4);
    expect(promoUpdateCalls).toHaveLength(1);

    const secondResult = await service.cancelOrder(101, 'Hủy lần 2');
    expect(secondResult.status).toBe(SalesOrderStatus.CANCELLED);
    expect(promoStore.get(12)?.used_count).toBe(4);
    expect(promoUpdateCalls).toHaveLength(1);
  });

  it('does not decrement again if promotion_usage_released flag is already true', async () => {
    seedPromo(13, 2, 10);
    orderStore.set(102, {
      id: 102,
      order_code: 'SO-2612-0003',
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: { promotion_id: 13, promotion_usage_released: true },
      items: [],
    });

    const cancelled = await service.cancelOrder(102, 'Hủy đơn đã hoàn lượt');
    expect(cancelled.status).toBe(SalesOrderStatus.CANCELLED);
    expect(promoStore.get(13)?.used_count).toBe(2);
    expect(promoUpdateCalls).toHaveLength(0);
  });

  it('never drops used_count below 0 when used_count is already 0', async () => {
    seedPromo(14, 0, 10);
    orderStore.set(103, {
      id: 103,
      order_code: 'SO-2612-0004',
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: { promotion_id: 14 },
      items: [],
    });

    const cancelled = await service.cancelOrder(103, 'Hủy đơn');
    expect(cancelled.status).toBe(SalesOrderStatus.CANCELLED);
    expect(promoStore.get(14)?.used_count).toBe(0);
    expect(cancelled.contract_variables.promotion_usage_released).toBe(true);
  });

  it('does not call promotion update when cancelling an order without promotion_id', async () => {
    orderStore.set(104, {
      id: 104,
      order_code: 'SO-2612-0005',
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: null,
      items: [],
    });

    const cancelled = await service.cancelOrder(104, 'Đơn thường không KM');
    expect(cancelled.status).toBe(SalesOrderStatus.CANCELLED);
    expect(mockPromoRepo.createQueryBuilder).not.toHaveBeenCalled();
    expect(promoUpdateCalls).toHaveLength(0);
  });

  it('ignores missing/deleted promotion without throwing on cancelOrder', async () => {
    orderStore.set(105, {
      id: 105,
      order_code: 'SO-2612-0006',
      status: SalesOrderStatus.SO_PENDING,
      contract_variables: { promotion_id: 9999 },
      items: [],
    });

    const cancelled = await service.cancelOrder(105, 'KM đã bị xóa');
    expect(cancelled.status).toBe(SalesOrderStatus.CANCELLED);
    expect(promoUpdateCalls).toHaveLength(1);
    expect(cancelled.contract_variables.promotion_usage_released).toBe(true);
  });

  it('releases used_count once when rejecting a promotion quotation via convertQuoteToSo(id, false) or portal REJECT', async () => {
    seedPromo(15, 4, 10);
    const created = await service.createOrderFromPromotion(15, {
      customer_id: 1,
      customer_name: 'Khách hàng Demo 01',
      items: [{ sku: 'SKU-DEMO-01', quantity: 1, unit_price: 100000 }],
      is_quotation: true,
      order_source: 'B2B_PORTAL_PROMO',
    });
    expect(promoStore.get(15)?.used_count).toBe(5);

    const rejected = await service.convertQuoteToSo(created.id, false);
    expect(rejected.status).toBe(SalesOrderStatus.CANCELLED);
    expect(promoStore.get(15)?.used_count).toBe(4);
    expect(orderStore.get(created.id)?.contract_variables?.promotion_usage_released).toBe(true);

    // Repeating reject (via portal REJECT) throws ConflictException and does not decrement again
    await expect(service.customerAction(created.uuid, 'REJECT', {})).rejects.toThrow(ConflictException);
    expect(promoStore.get(15)?.used_count).toBe(4);
  });
});
