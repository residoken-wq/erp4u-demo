jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { InventoryService } from '../inventory.service';
import { StockHistory } from '../stock-history.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { BookingStatus, SalesOrderItem } from '../../sales/sales-order-item.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('TEST-COV11: Hành vi trừ tồn hiện tại (adjustStock, confirmStockExport, confirmGoodsIssue)', () => {
  function createInventoryHarness(seed?: {
    warehouses?: any[];
    products?: any[];
    materials?: any[];
    stocks?: any[];
    deliveries?: any[];
    orders?: any[];
    orderItems?: any[];
    goodsIssues?: any[];
    goodsIssueItems?: any[];
    pfos?: any[];
    pos?: any[];
    allowNegativeStock?: string | null;
  }) {
    const state = {
      warehouses: seed?.warehouses ?? [
        { id: 1, code: 'KHO_TP', name: 'Kho Thành Phẩm', is_active: true, allowed_types: ['PRODUCT'] },
        { id: 2, code: 'KHO_NPL', name: 'Kho Nguyên Phụ Liệu', is_active: true, allowed_types: ['MATERIAL'] },
        { id: 3, code: 'KHO_MAU', name: 'Kho Hàng Mẫu', is_active: true, allowed_types: ['PRODUCT'] },
      ],
      products: (seed?.products ?? []).map((p) => ({ ...p })),
      materials: (seed?.materials ?? []).map((m) => ({ ...m })),
      stocks: (seed?.stocks ?? []).map((s, idx) => ({ id: s.id ?? idx + 1, ...s })),
      histories: [] as any[],
      deliveries: (seed?.deliveries ?? []).map((d) => ({ ...d })),
      orders: (seed?.orders ?? []).map((o) => ({ ...o })),
      orderItems: (seed?.orderItems ?? []).map((i) => ({ ...i })),
      goodsIssues: (seed?.goodsIssues ?? []).map((g) => ({ ...g })),
      goodsIssueItems: (seed?.goodsIssueItems ?? []).map((i) => ({ ...i })),
      pfos: (seed?.pfos ?? []).map((p) => ({ ...p })),
      pos: (seed?.pos ?? []).map((p) => ({ ...p })),
      nextStockId: 100,
      nextHistoryId: 1000,
    };

    const warehouseRepo = {
      findOne: jest.fn(async ({ where }: any) => state.warehouses.find((w) => w.code === where.code) ?? null),
    };

    const productRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id != null) return state.products.find((p) => Number(p.id) === Number(where.id)) ?? null;
        if (where?.sku != null) return state.products.find((p) => p.sku === where.sku) ?? null;
        return null;
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const prod = state.products.find((p) => Number(p.id) === Number(id));
        if (prod) Object.assign(prod, patch);
        return { affected: prod ? 1 : 0 };
      }),
      createQueryBuilder: jest.fn(() => {
        const params: Record<string, any> = {};
        let targetId: number | null = null;
        const qb: any = {
          update: jest.fn(() => qb),
          set: jest.fn(() => qb),
          where: jest.fn((_cond: string, args: any) => {
            if (args?.id != null) targetId = Number(args.id);
            return qb;
          }),
          setParameter: jest.fn((k: string, v: any) => {
            params[k] = v;
            return qb;
          }),
          execute: jest.fn(async () => {
            const prod = state.products.find((p) => Number(p.id) === Number(targetId));
            if (prod) {
              const releaseTotal = Number(params.bookingRelease ?? params.approvedQuantity ?? 0);
              const releaseApproved = Number(params.approvedQuantity ?? 0);
              if (releaseTotal > 0) {
                prod.booking_stock = Math.max(0, Number(prod.booking_stock || 0) - releaseTotal);
              }
              if (releaseApproved > 0) {
                prod.approved_booking_stock = Math.max(0, Number(prod.approved_booking_stock || 0) - releaseApproved);
              }
            }
            return { affected: prod ? 1 : 0 };
          }),
        };
        return qb;
      }),
    };

    const materialRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id != null) return state.materials.find((m) => Number(m.id) === Number(where.id)) ?? null;
        return null;
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const mat = state.materials.find((m) => Number(m.id) === Number(id));
        if (mat) Object.assign(mat, patch);
        return { affected: mat ? 1 : 0 };
      }),
    };

    const stockRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        return (
          state.stocks.find(
            (s) =>
              s.item_type === where.item_type &&
              Number(s.item_id) === Number(where.item_id) &&
              s.warehouse_code === where.warehouse_code,
          ) ?? null
        );
      }),
      find: jest.fn(async ({ where }: any) => {
        return state.stocks.filter(
          (s) => s.item_type === where.item_type && Number(s.item_id) === Number(where.item_id),
        );
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (record: any) => {
        if (!record.id) {
          const created = { ...record, id: state.nextStockId++ };
          state.stocks.push(created);
          return created;
        }
        const existing = state.stocks.find((s) => Number(s.id) === Number(record.id));
        if (existing) {
          Object.assign(existing, record);
          return existing;
        }
        state.stocks.push(record);
        return record;
      }),
    };

    const historyRepo = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (record: any) => {
        const saved = { ...record, id: state.nextHistoryId++ };
        state.histories.push(saved);
        return saved;
      }),
    };

    const deliveryRepo: any = {
      findOne: jest.fn(async ({ where }: any) => state.deliveries.find((d) => Number(d.id) === Number(where.id)) ?? null),
      findOneOrFail: jest.fn(async ({ where }: any) => {
        const found = state.deliveries.find((d) => Number(d.id) === Number(where.id));
        if (!found) throw new Error('Delivery not found');
        return {
          ...found,
          sales_order: state.orders.find((o) => Number(o.id) === Number(found.order_id)),
        };
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const d = state.deliveries.find((x) => Number(x.id) === Number(id));
        if (d) Object.assign(d, patch);
        return { affected: d ? 1 : 0 };
      }),
      find: jest.fn(async ({ where }: any) => {
        const statusVals = where?.status?.value ?? where?.status?._value ?? null;
        const excludeId = where?.id?.value ?? where?.id?._value ?? null;
        return state.deliveries.filter((d) => {
          if (where?.order_id != null && Number(d.order_id) !== Number(where.order_id)) return false;
          if (excludeId != null && Number(d.id) === Number(excludeId)) return false;
          if (Array.isArray(statusVals) && !statusVals.includes(d.status)) return false;
          return true;
        });
      }),
    };

    const ordersRepo = {
      findOne: jest.fn(async ({ where }: any) => state.orders.find((o) => Number(o.id) === Number(where.id)) ?? null),
      save: jest.fn(async (patch: any) => {
        const ord = state.orders.find((o) => Number(o.id) === Number(patch.id));
        if (ord) Object.assign(ord, patch);
        return ord ?? patch;
      }),
    };

    const orderItemRepo = {
      find: jest.fn(async ({ where }: any) =>
        state.orderItems.filter((i) => Number(i.order_id) === Number(where.order_id)),
      ),
      update: jest.fn(async (criteria: any, patch: any) => {
        if (typeof criteria === 'number') {
          const item = state.orderItems.find((i) => Number(i.id) === Number(criteria));
          if (item) Object.assign(item, patch);
          return { affected: item ? 1 : 0 };
        }
        const matched = state.orderItems.filter(
          (i) =>
            (criteria.order_id == null || Number(i.order_id) === Number(criteria.order_id)) &&
            (criteria.booking_status == null || i.booking_status === criteria.booking_status),
        );
        matched.forEach((m) => Object.assign(m, patch));
        return { affected: matched.length };
      }),
    };

    const giRepo: any = {
      findOne: jest.fn(async ({ where, relations }: any) => {
        const gi = state.goodsIssues.find((g) => Number(g.id) === Number(where.id));
        if (!gi) return null;
        const copy = { ...gi };
        if (relations?.includes('items')) {
          copy.items = state.goodsIssueItems
            .filter((it) => Number(it.issue_id) === Number(gi.id))
            .map((it) => ({
              ...it,
              material: state.materials.find((m) => Number(m.id) === Number(it.material_id)),
            }));
        }
        return copy;
      }),
      save: jest.fn(async (gi: any) => {
        const existing = state.goodsIssues.find((g) => Number(g.id) === Number(gi.id));
        if (existing) {
          Object.assign(existing, gi);
          return { ...existing };
        }
        state.goodsIssues.push(gi);
        return gi;
      }),
    };

    const giItemRepo = {
      find: jest.fn(async ({ where }: any) =>
        state.goodsIssueItems.filter((it) => Number(it.issue_id) === Number(where.issue_id)),
      ),
      save: jest.fn(async (it: any) => it),
    };

    const pfoRepo = {
      findOne: jest.fn(async ({ where }: any) => state.pfos.find((p) => Number(p.id) === Number(where.id)) ?? null),
    };

    const poRepo = {
      findOne: jest.fn(async ({ where }: any) => state.pos.find((p) => Number(p.id) === Number(where.id)) ?? null),
    };

    const repos = new Map<any, any>([
      [Warehouse, warehouseRepo],
      [Product, productRepo],
      [Material, materialRepo],
      [InventoryStock, stockRepo],
      [StockHistory, historyRepo],
      [SalesDelivery, deliveryRepo],
      ['SalesOrder', ordersRepo],
      [SalesOrderItem, orderItemRepo],
      [GoodsIssue, giRepo],
      [GoodsIssueItem, giItemRepo],
      ['ProductionFulfillmentOrder', pfoRepo],
      [PurchaseOrder, poRepo],
    ]);

    const manager: any = {
      getRepository: jest.fn((entity: any) => repos.get(entity) ?? null),
      findOne: jest.fn(async (entity: any, opts: any) => {
        const repo = repos.get(entity);
        return repo ? repo.findOne(opts) : null;
      }),
      update: jest.fn(async (entity: any, criteria: any, patch: any) => {
        if (entity === 'ProductionFulfillmentOrder') {
          const pfo = state.pfos.find((p) => Number(p.id) === Number(criteria));
          if (pfo) Object.assign(pfo, patch);
          return { affected: pfo ? 1 : 0 };
        }
        if (entity === SalesOrderItem) {
          return orderItemRepo.update(criteria, patch);
        }
        return { affected: 0 };
      }),
    };

    const txWrapper = {
      transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(manager)),
    };
    stockRepo['manager'] = txWrapper;
    deliveryRepo['manager'] = txWrapper;
    giRepo['manager'] = txWrapper;

    const financeService = {
      resolveAccountingDate: jest.fn(async (d: string) => ({ date: d })),
      createTransaction: jest.fn(async () => ({ id: 1 })),
    };

    const planningService = {
      findOne: jest.fn(async (pfoId: number) => state.pfos.find((p) => Number(p.id) === Number(pfoId)) ?? null),
    };

    const unused = {} as any;
    const service = new InventoryService(
      historyRepo as any,
      stockRepo as any,
      productRepo as any,
      materialRepo as any,
      unused,
      unused,
      unused,
      unused,
      poRepo as any,
      unused,
      deliveryRepo,
      giRepo,
      giItemRepo as any,
      unused,
      unused,
      unused,
      financeService as any,
      planningService as any,
      undefined,
      undefined,
      { getValue: jest.fn().mockResolvedValue(seed?.allowNegativeStock ?? 'false') } as any,
      undefined,
    );

    return { service, state, manager, financeService };
  }

  describe('adjustStock (nhánh EXPORT)', () => {
    it('cho phép xuất khi tồn đủ, trừ tồn kho và cập nhật tổng tồn master (bỏ qua KHO_MAU)', async () => {
      const { service, state } = createInventoryHarness({
        products: [{ id: 10, sku: 'SP-TEST-01', quantity_in_stock: 15 }],
        stocks: [
          { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 10 },
          { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 5 },
        ],
      });

      const history = await service.adjustStock(
        'EXPORT',
        'PRODUCT',
        10,
        4,
        'DO-TEST-01',
        'Xuất đủ tồn',
        'KHO_TP',
        'tester',
      );

      expect(state.stocks.find((s) => s.warehouse_code === 'KHO_TP')?.quantity).toBe(6);
      expect(state.products[0].quantity_in_stock).toBe(6);
      expect(history).toMatchObject({ type: 'EXPORT', quantity: 4, balance_after: 6, warehouse: 'KHO_TP' });
    });

    it('cho phép xuất khi tồn đúng bằng lượng cần và đưa số dư về 0', async () => {
      const { service, state } = createInventoryHarness({
        products: [{ id: 10, sku: 'SP-TEST-01', quantity_in_stock: 5 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 5 }],
      });

      const history = await service.adjustStock(
        'EXPORT',
        'PRODUCT',
        10,
        5,
        'DO-TEST-02',
        'Xuất vừa đủ',
        'KHO_TP',
        'tester',
      );

      expect(state.stocks[0].quantity).toBe(0);
      expect(state.products[0].quantity_in_stock).toBe(0);
      expect(history.balance_after).toBe(0);
    });

    it('chặn xuất khi tồn thiếu theo mặc định và cho phép khi ALLOW_NEGATIVE_STOCK = true', async () => {
      const blocked = createInventoryHarness({
        products: [{ id: 10, sku: 'SP-TEST-01', quantity_in_stock: 3 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 3 }],
      });

      await expect(
        blocked.service.adjustStock('EXPORT', 'PRODUCT', 10, 5, 'DO-TEST-03', 'Xuất vượt tồn', 'KHO_TP', 'tester'),
      ).rejects.toThrow(/SP-TEST-01.*KHO_TP/);
      expect(blocked.state.stocks[0].quantity).toBe(3);

      const allowed = createInventoryHarness({
        products: [{ id: 10, sku: 'SP-TEST-01', quantity_in_stock: 3 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 3 }],
        allowNegativeStock: 'true',
      });

      const history = await allowed.service.adjustStock(
        'EXPORT',
        'PRODUCT',
        10,
        5,
        'DO-TEST-03',
        'Xuất vượt tồn',
        'KHO_TP',
        'tester',
      );

      expect(allowed.state.stocks[0].quantity).toBe(-2);
      expect(allowed.state.products[0].quantity_in_stock).toBe(-2);
      expect(history.balance_after).toBe(-2);
    });

    it('chặn xuất khi chưa có dòng tồn tại kho theo mặc định và cho phép khi ALLOW_NEGATIVE_STOCK = true', async () => {
      const blocked = createInventoryHarness({
        materials: [{ id: 20, code: 'NPL-TEST-01', quantity_in_stock: 0 }],
        stocks: [],
      });

      await expect(
        blocked.service.adjustStock('EXPORT', 'MATERIAL', 20, 4, 'PXK-TEST-01', 'Xuất khi chưa có dòng tồn', 'KHO_NPL', 'tester'),
      ).rejects.toThrow(/NPL-TEST-01.*KHO_NPL/);

      const allowed = createInventoryHarness({
        materials: [{ id: 20, code: 'NPL-TEST-01', quantity_in_stock: 0 }],
        stocks: [],
        allowNegativeStock: 'true',
      });

      const history = await allowed.service.adjustStock(
        'EXPORT',
        'MATERIAL',
        20,
        4,
        'PXK-TEST-01',
        'Xuất khi chưa có dòng tồn',
        'KHO_NPL',
        'tester',
      );

      expect(allowed.state.stocks).toHaveLength(1);
      expect(allowed.state.stocks[0]).toMatchObject({
        item_type: 'MATERIAL',
        item_id: 20,
        warehouse_code: 'KHO_NPL',
        quantity: -4,
      });
      expect(allowed.state.materials[0].quantity_in_stock).toBe(-4);
      expect(history.balance_after).toBe(-4);
    });
  });

  describe('confirmStockExport (xác nhận phiếu xuất SO)', () => {
    it('chặn phiếu xuất SO thứ 2 khi vượt tồn theo mặc định và cho phép khi ALLOW_NEGATIVE_STOCK = true', async () => {
      const blocked = createInventoryHarness({
        products: [{ id: 11, sku: 'SP-SO-01', cost_price: 10000, quantity_in_stock: 5, booking_stock: 0, approved_booking_stock: 0 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 5 }],
        orders: [
          { id: 1, order_code: 'SO-TEST-01', customer_name: 'Khách hàng Test 01', status: SalesOrderStatus.PLANNED },
          { id: 2, order_code: 'SO-TEST-02', customer_name: 'Khách hàng Test 02', status: SalesOrderStatus.PLANNED },
        ],
        orderItems: [
          { id: 101, order_id: 1, sku: 'SP-SO-01', quantity: 4, booking_status: BookingStatus.NONE, booked_quantity: 0 },
          { id: 102, order_id: 2, sku: 'SP-SO-01', quantity: 4, booking_status: BookingStatus.NONE, booked_quantity: 0 },
        ],
        deliveries: [
          { id: 1, code: 'DO-SO-01', order_id: 1, status: 'PENDING_EXPORT', items: [{ id: 1, sku: 'SP-SO-01', quantity: 4 }] },
          { id: 2, code: 'DO-SO-02', order_id: 2, status: 'PENDING_EXPORT', items: [{ id: 2, sku: 'SP-SO-01', quantity: 4 }] },
        ],
      });

      await blocked.service.confirmStockExport(1, 'KHO_TP', 'tester');
      expect(blocked.state.stocks[0].quantity).toBe(1);
      await expect(blocked.service.confirmStockExport(2, 'KHO_TP', 'tester')).rejects.toThrow(/SP-SO-01.*KHO_TP/);
      expect(blocked.state.deliveries[1].status).toBe('PENDING_EXPORT');

      const allowed = createInventoryHarness({
        products: [{ id: 11, sku: 'SP-SO-01', cost_price: 10000, quantity_in_stock: 5, booking_stock: 0, approved_booking_stock: 0 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 5 }],
        orders: [
          { id: 1, order_code: 'SO-TEST-01', customer_name: 'Khách hàng Test 01', status: SalesOrderStatus.PLANNED },
          { id: 2, order_code: 'SO-TEST-02', customer_name: 'Khách hàng Test 02', status: SalesOrderStatus.PLANNED },
        ],
        orderItems: [
          { id: 101, order_id: 1, sku: 'SP-SO-01', quantity: 4, booking_status: BookingStatus.NONE, booked_quantity: 0 },
          { id: 102, order_id: 2, sku: 'SP-SO-01', quantity: 4, booking_status: BookingStatus.NONE, booked_quantity: 0 },
        ],
        deliveries: [
          { id: 1, code: 'DO-SO-01', order_id: 1, status: 'PENDING_EXPORT', items: [{ id: 1, sku: 'SP-SO-01', quantity: 4 }] },
          { id: 2, code: 'DO-SO-02', order_id: 2, status: 'PENDING_EXPORT', items: [{ id: 2, sku: 'SP-SO-01', quantity: 4 }] },
        ],
        allowNegativeStock: 'true',
      });

      await allowed.service.confirmStockExport(1, 'KHO_TP', 'tester');
      expect(allowed.state.stocks[0].quantity).toBe(1);
      await allowed.service.confirmStockExport(2, 'KHO_TP', 'tester');
      expect(allowed.state.stocks[0].quantity).toBe(-3);
      expect(allowed.state.deliveries[1].status).toBe('SHIPPED');
    });

    it('cho phép xuất SO không có giữ chỗ tiêu luôn phần tồn đang được duyệt giữ chỗ cho SO khác', async () => {
      const { service, state } = createInventoryHarness({
        products: [{ id: 12, sku: 'SP-SO-02', cost_price: 20000, quantity_in_stock: 5, booking_stock: 5, approved_booking_stock: 5 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 12, warehouse_code: 'KHO_TP', quantity: 5 }],
        orders: [
          { id: 10, order_code: 'SO-NO-BOOK', customer_name: 'Khách hàng Test 01', status: SalesOrderStatus.PLANNED },
        ],
        orderItems: [
          { id: 201, order_id: 10, sku: 'SP-SO-02', quantity: 4, booking_status: BookingStatus.NONE, booked_quantity: 0 },
        ],
        deliveries: [
          { id: 10, code: 'DO-NO-BOOK', order_id: 10, status: 'PENDING_EXPORT', items: [{ id: 10, sku: 'SP-SO-02', quantity: 4 }] },
        ],
      });

      await service.confirmStockExport(10, 'KHO_TP', 'tester');

      // Tồn vật lý giảm xuống 1 trong khi approved_booking_stock dành cho SO khác vẫn là 5
      expect(state.stocks[0].quantity).toBe(1);
      expect(state.products[0].approved_booking_stock).toBe(5);
    });

    it.skip('BUG: confirmStockExport phải chặn khi tồn kho xuất không đủ hoặc xâm phạm lượng giữ chỗ đã duyệt của SO khác', async () => {
      const { service } = createInventoryHarness({
        products: [{ id: 11, sku: 'SP-SO-01', cost_price: 10000, quantity_in_stock: 5, booking_stock: 5, approved_booking_stock: 5 }],
        stocks: [{ item_type: 'PRODUCT', item_id: 11, warehouse_code: 'KHO_TP', quantity: 5 }],
        orders: [{ id: 1, order_code: 'SO-TEST-01', customer_name: 'Khách hàng Test 01', status: SalesOrderStatus.PLANNED }],
        orderItems: [{ id: 101, order_id: 1, sku: 'SP-SO-01', quantity: 4, booking_status: BookingStatus.NONE, booked_quantity: 0 }],
        deliveries: [{ id: 1, code: 'DO-SO-01', order_id: 1, status: 'PENDING_EXPORT', items: [{ id: 1, sku: 'SP-SO-01', quantity: 4 }] }],
      });

      await expect(service.confirmStockExport(1, 'KHO_TP', 'tester')).rejects.toThrow();
    });
  });

  describe('confirmGoodsIssue (xác nhận PXK NVL)', () => {
    it('trừ tồn KHO_NPL khi đủ tồn và chuyển PXK sang CONFIRMED', async () => {
      const { service, state } = createInventoryHarness({
        materials: [{ id: 30, code: 'NPL-30', cost_price: 5000, quantity_in_stock: 10, reserved_stock: 0 }],
        stocks: [{ item_type: 'MATERIAL', item_id: 30, warehouse_code: 'KHO_NPL', quantity: 10 }],
        goodsIssues: [{ id: 1, code: 'PXK-01', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION }],
        goodsIssueItems: [{ id: 1, issue_id: 1, material_id: 30, quantity: 6 }],
      });

      const res = await service.confirmGoodsIssue(1, 'tester');

      expect(res.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(state.stocks[0].quantity).toBe(4);
      expect(state.materials[0].quantity_in_stock).toBe(4);
    });

    it('chặn xác nhận PXK NVL vượt tồn KHO_NPL theo mặc định và cho phép khi ALLOW_NEGATIVE_STOCK = true', async () => {
      const blocked = createInventoryHarness({
        materials: [{ id: 31, code: 'NPL-31', cost_price: 5000, quantity_in_stock: 5, reserved_stock: 4 }],
        stocks: [{ item_type: 'MATERIAL', item_id: 31, warehouse_code: 'KHO_NPL', quantity: 5 }],
        goodsIssues: [{ id: 2, code: 'PXK-02', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION }],
        goodsIssueItems: [{ id: 2, issue_id: 2, material_id: 31, quantity: 8 }],
      });

      await expect(blocked.service.confirmGoodsIssue(2, 'tester')).rejects.toThrow(/NPL-31.*KHO_NPL/);
      expect(blocked.state.goodsIssues[0].status).toBe(GoodsIssueStatus.DRAFT);
      expect(blocked.state.stocks[0].quantity).toBe(5);

      const allowed = createInventoryHarness({
        materials: [{ id: 31, code: 'NPL-31', cost_price: 5000, quantity_in_stock: 5, reserved_stock: 4 }],
        stocks: [{ item_type: 'MATERIAL', item_id: 31, warehouse_code: 'KHO_NPL', quantity: 5 }],
        goodsIssues: [{ id: 2, code: 'PXK-02', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION }],
        goodsIssueItems: [{ id: 2, issue_id: 2, material_id: 31, quantity: 8 }],
        allowNegativeStock: 'true',
      });

      const res = await allowed.service.confirmGoodsIssue(2, 'tester');

      expect(res.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(allowed.state.stocks[0].quantity).toBe(-3);
      expect(allowed.state.materials[0].quantity_in_stock).toBe(-3);
    });

    it('tự đổi booking_status của SalesOrderItem từ TEMPORARY sang CONFIRMED khi PXK gắn PFO nhưng không cộng approved_booking_stock', async () => {
      const { service, state } = createInventoryHarness({
        materials: [{ id: 32, code: 'NPL-32', cost_price: 0, quantity_in_stock: 10 }],
        stocks: [{ item_type: 'MATERIAL', item_id: 32, warehouse_code: 'KHO_NPL', quantity: 10 }],
        products: [{ id: 50, sku: 'SP-50', booking_stock: 3, approved_booking_stock: 0 }],
        pfos: [{ id: 7, code: 'PFO-07', status: 'MATERIAL_PREP', sales_order_id: 70 }],
        orders: [{ id: 70, order_code: 'SO-70', status: SalesOrderStatus.PLANNED }],
        orderItems: [
          { id: 701, order_id: 70, sku: 'SP-50', quantity: 3, booked_quantity: 3, booking_status: BookingStatus.TEMPORARY, booking_expires_at: new Date() },
        ],
        goodsIssues: [{ id: 3, code: 'PXK-03', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION, pfo_id: 7 }],
        goodsIssueItems: [{ id: 3, issue_id: 3, material_id: 32, quantity: 2 }],
      });

      await service.confirmGoodsIssue(3, 'tester');

      expect(state.orderItems[0].booking_status).toBe(BookingStatus.CONFIRMED);
      expect(state.orderItems[0].booking_expires_at).toBeNull();
      expect(state.products[0].approved_booking_stock).toBe(0);
    });

    it.skip('BUG: confirmGoodsIssue phải kiểm tra tồn vật lý và reserved_stock tại KHO_NPL trước khi xuất', async () => {
      const { service } = createInventoryHarness({
        materials: [{ id: 31, code: 'NPL-31', cost_price: 5000, quantity_in_stock: 5, reserved_stock: 4 }],
        stocks: [{ item_type: 'MATERIAL', item_id: 31, warehouse_code: 'KHO_NPL', quantity: 5 }],
        goodsIssues: [{ id: 2, code: 'PXK-02', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION }],
        goodsIssueItems: [{ id: 2, issue_id: 2, material_id: 31, quantity: 3 }],
      });

      await expect(service.confirmGoodsIssue(2, 'tester')).rejects.toThrow();
    });

    it.skip('BUG: confirmGoodsIssue khi tự duyệt giữ chỗ TEMPORARY sang CONFIRMED phải đồng thời cộng Product.approved_booking_stock', async () => {
      const { service, state } = createInventoryHarness({
        materials: [{ id: 32, code: 'NPL-32', cost_price: 0, quantity_in_stock: 10 }],
        stocks: [{ item_type: 'MATERIAL', item_id: 32, warehouse_code: 'KHO_NPL', quantity: 10 }],
        products: [{ id: 50, sku: 'SP-50', booking_stock: 3, approved_booking_stock: 0 }],
        pfos: [{ id: 7, code: 'PFO-07', status: 'MATERIAL_PREP', sales_order_id: 70 }],
        orders: [{ id: 70, order_code: 'SO-70', status: SalesOrderStatus.PLANNED }],
        orderItems: [
          { id: 701, order_id: 70, sku: 'SP-50', quantity: 3, booked_quantity: 3, booking_status: BookingStatus.TEMPORARY, booking_expires_at: new Date() },
        ],
        goodsIssues: [{ id: 3, code: 'PXK-03', status: GoodsIssueStatus.DRAFT, type: GoodsIssueType.PRODUCTION, pfo_id: 7 }],
        goodsIssueItems: [{ id: 3, issue_id: 3, material_id: 32, quantity: 2 }],
      });

      await service.confirmGoodsIssue(3, 'tester');
      expect(state.products[0].approved_booking_stock).toBe(3);
    });
  });
});
