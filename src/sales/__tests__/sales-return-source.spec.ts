jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException, ConflictException } from '@nestjs/common';
import { Not } from 'typeorm';
import { Product } from '../../products/product.entity';
import { ProductComponent } from '../../products/product-component.entity';
import { InventoryService } from '../../inventory/inventory.service';
import { SalesDelivery } from '../sales-delivery.entity';
import { SalesIssueAllocation } from '../sales-issue-allocation.entity';
import { BookingStatus, SalesOrderItem } from '../sales-order-item.entity';
import { PaymentStatus, SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesReturnStockLine } from '../sales-return-stock-line.entity';
import {
  SalesReturnSourceService,
  allocateCostProportionally,
} from '../sales-return-source.service';
import { SalesService } from '../sales.service';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Transaction } from '../../finance/transaction.entity';

function createInMemoryRepos() {
  let nextAllocId = 1;
  let nextLineId = 1;
  const allocations: any[] = [];
  const returnLines: any[] = [];
  const orderItems: any[] = [];
  const orders: any[] = [];
  const deliveries: any[] = [];
  const products: any[] = [];
  const productComponents: any[] = [];

  const matchesWhere = (row: any, where: any): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([key, val]) => {
      if (val && typeof val === 'object' && '_type' in (val as any)) {
        // TypeORM FindOperator (In, etc.)
        const op = val as any;
        if (op._type === 'in' && Array.isArray(op._value)) {
          return op._value.includes(row[key]);
        }
      }
      if (val && typeof val === 'object' && 'id' in (val as any)) {
        return row[key]?.id === (val as any).id || row[`${key}_id`] === (val as any).id;
      }
      return row[key] === val;
    });
  };

  const allocRepo = {
    create: jest.fn((data: any) => (Array.isArray(data) ? data.map((d) => ({ ...d })) : { ...data })),
    save: jest.fn(async (data: any) => {
      const items = Array.isArray(data) ? data : [data];
      const saved = items.map((item) => {
        if (!item.id) {
          item.id = nextAllocId++;
          allocations.push(item);
        }
        return item;
      });
      return Array.isArray(data) ? saved : saved[0];
    }),
    find: jest.fn(async (opts?: any) =>
      allocations.filter((a) => matchesWhere(a, opts?.where)),
    ),
    findOne: jest.fn(async (opts?: any) =>
      allocations.find((a) => matchesWhere(a, opts?.where)) || null,
    ),
  };

  const lineRepo = {
    create: jest.fn((data: any) => (Array.isArray(data) ? data.map((d) => ({ ...d })) : { ...data })),
    save: jest.fn(async (data: any) => {
      const items = Array.isArray(data) ? data : [data];
      const saved = items.map((item) => {
        if (!item.id) {
          item.id = nextLineId++;
          returnLines.push(item);
        }
        return item;
      });
      return Array.isArray(data) ? saved : saved[0];
    }),
    find: jest.fn(async (opts?: any) =>
      returnLines.filter((l) => matchesWhere(l, opts?.where)),
    ),
  };

  const orderRepo = {
    findOne: jest.fn(async (opts?: any) =>
      orders.find((o) => matchesWhere(o, opts?.where)) || null,
    ),
    save: jest.fn(async (o: any) => o),
  };

  const orderItemRepo = {
    find: jest.fn(async (opts?: any) =>
      orderItems.filter((oi) => matchesWhere(oi, opts?.where)),
    ),
  };

  const deliveryRepo = {
    find: jest.fn(async (opts?: any) =>
      deliveries.filter((d) => matchesWhere(d, opts?.where)),
    ),
  };

  const productRepo = {
    find: jest.fn(async (opts?: any) =>
      products.filter((p) => matchesWhere(p, opts?.where)),
    ),
    findOne: jest.fn(async (opts?: any) =>
      products.find((p) => matchesWhere(p, opts?.where)) || null,
    ),
  };

  const componentRepo = {
    find: jest.fn(async (opts?: any) =>
      productComponents.filter((pc) => {
        if (opts?.where?.parent_product?.id !== undefined) {
          return pc.parent_product_id === opts.where.parent_product.id;
        }
        return matchesWhere(pc, opts?.where);
      }),
    ),
  };

  const repoMap = new Map<any, any>([
    [SalesIssueAllocation, allocRepo],
    [SalesReturnStockLine, lineRepo],
    [SalesOrder, orderRepo],
    [SalesOrderItem, orderItemRepo],
    [SalesDelivery, deliveryRepo],
    [Product, productRepo],
    [ProductComponent, componentRepo],
  ]);

  const manager = {
    getRepository: jest.fn((entity: any) => repoMap.get(entity)),
  } as any;

  return {
    allocations,
    returnLines,
    orderItems,
    orders,
    deliveries,
    products,
    productComponents,
    allocRepo,
    lineRepo,
    orderRepo,
    orderItemRepo,
    deliveryRepo,
    productRepo,
    componentRepo,
    manager,
  };
}

describe('SalesReturnSourceService & Issue Snapshots (RETURN-IMPL-S1)', () => {
  describe('allocateCostProportionally', () => {
    it('preserves exact sum across components by absorbing rounding diff on last item', () => {
      const shares = allocateCostProportionally(100, [1, 1, 1]);
      expect(shares).toEqual([33.33, 33.33, 33.34]);
      expect(shares.reduce((s, x) => s + x, 0)).toBeCloseTo(100, 2);
    });

    it('falls back to equal weights when all weights are zero', () => {
      const shares = allocateCostProportionally(50, [0, 0]);
      expect(shares).toEqual([25, 25]);
    });
  });

  describe('confirmStockExport snapshot integration', () => {
    it('records combo component snapshots and splits across duplicate SKU order items inside the same transaction', async () => {
      const repos = createInMemoryRepos();
      const order = { id: 10, order_code: 'SO-010', status: SalesOrderStatus.PLANNED, customer_name: 'Khách Demo 01' };
      repos.orders.push(order);
      repos.orderItems.push(
        { id: 101, order_id: 10, sku: 'COMBO-SET', quantity: 2, position: 1 },
        { id: 102, order_id: 10, sku: 'COMBO-SET', quantity: 1, position: 2 },
      );

      const comboProduct = {
        id: 500,
        sku: 'COMBO-SET',
        cost_price: 100,
        components: [
          { quantity: 1, child_product: { id: 501, sku: 'AO-01', cost_price: 40 } },
          { quantity: 2, child_product: { id: 502, sku: 'QUAN-01', cost_price: 30 } },
        ],
      };

      const deliveryRecord = {
        id: 20,
        code: 'DO-020',
        order_id: 10,
        sales_order: order,
        status: 'PENDING_EXPORT',
        items: [{ id: 201, sku: 'COMBO-SET', quantity: 3 }],
      };

      const deliveriesMock = {
        findOne: jest.fn(async () => deliveryRecord),
        findOneOrFail: jest.fn(async () => deliveryRecord),
        update: jest.fn(async (_id, changes) => Object.assign(deliveryRecord, changes)),
        find: jest.fn(async () => deliveryRecord.status === 'SHIPPED' ? [deliveryRecord] : []),
      };
      const ordersMock = {
        findOne: jest.fn(async () => order),
        save: jest.fn(async (c) => Object.assign(order, c)),
      };
      const itemsMock = {
        find: jest.fn(async () => repos.orderItems),
        update: jest.fn(async (id, changes) => {
          const target = repos.orderItems.find((oi) => oi.id === id);
          if (target) Object.assign(target, changes);
        }),
      };
      const bookingUpdate = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        execute: jest.fn(),
      };
      const productsMock = {
        findOne: jest.fn(async () => comboProduct),
        createQueryBuilder: jest.fn().mockReturnValue(bookingUpdate),
      };

      const txRepos = new Map<any, any>([
        [SalesDelivery, deliveriesMock],
        ['SalesOrder', ordersMock],
        [SalesOrderItem, itemsMock],
        [Product, productsMock],
        [SalesIssueAllocation, repos.allocRepo],
        [SalesReturnStockLine, repos.lineRepo],
      ]);
      const txManager = { getRepository: (e: any) => txRepos.get(e) } as any;
      const deliveryRepoWrapper = {
        ...deliveriesMock,
        manager: { transaction: async (cb: any) => cb(txManager) },
      };

      const sourceService = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
      );

      const financeMock = { createTransaction: jest.fn() };
      const unused = {} as any;
      const invService = new InventoryService(
        unused, unused, unused, unused, unused, unused, unused, unused, unused, unused,
        deliveryRepoWrapper as any, unused, unused, unused, unused, unused, financeMock as any, unused,
        sourceService,
      );

      let histId = 900;
      jest.spyOn(invService, 'adjustStock').mockImplementation(async (_t, _it, itemId, qty) => ({
        id: histId++,
        item_id: itemId,
        quantity: qty,
      }) as any);

      await invService.confirmStockExport(20, ' KHO_TP ', 'kho_user');

      // 2 SO items x 2 combo components = 4 allocation rows
      expect(repos.allocations).toHaveLength(4);
      const soi101 = repos.allocations.filter((a) => a.sales_order_item_id === 101);
      const soi102 = repos.allocations.filter((a) => a.sales_order_item_id === 102);
      expect(soi101).toHaveLength(2);
      expect(soi102).toHaveLength(2);
      expect(soi101[0]).toMatchObject({
        source_type: 'DELIVERY',
        sold_sku: 'COMBO-SET',
        sold_quantity: 2,
        component_sku: 'AO-01',
        combo_ratio: 1,
        component_quantity: 2,
        warehouse_code: 'KHO_TP',
        stock_history_id: 900,
      });
      expect(soi101[1]).toMatchObject({
        component_sku: 'QUAN-01',
        combo_ratio: 2,
        component_quantity: 4,
        stock_history_id: 901,
      });
      // Total allocated cost across all 4 rows = 3 * 100 = 300
      const totalAllocatedCost = repos.allocations.reduce(
        (sum, a) => sum + Number(a.allocated_cost_total),
        0,
      );
      expect(totalAllocatedCost).toBeCloseTo(300, 2);
    });

    it('aligns booking release and S1 snapshot allocation on the second SO line when a legacy SHIPPED delivery has no prior allocations (N-02)', async () => {
      const repos = createInMemoryRepos();
      const order = { id: 15, order_code: 'SO-015', status: SalesOrderStatus.PARTIAL_DELIVERY, customer_name: 'Khách Demo 01' };
      repos.orders.push(order);
      repos.orderItems.push(
        { id: 151, order_id: 15, sku: 'SKU-DUP', quantity: 2, position: 1, booking_status: BookingStatus.NONE, booked_quantity: 0 },
        { id: 152, order_id: 15, sku: 'SKU-DUP', quantity: 2, position: 2, booking_status: BookingStatus.CONFIRMED, booked_quantity: 2 },
      );

      const priorLegacyDelivery = {
        id: 21,
        code: 'DO-021',
        order_id: 15,
        status: 'SHIPPED',
        items: [{ id: 211, sku: 'SKU-DUP', quantity: 2 }],
      };
      const currentDelivery = {
        id: 22,
        code: 'DO-022',
        order_id: 15,
        sales_order: order,
        status: 'PENDING_EXPORT',
        items: [{ id: 221, sku: 'SKU-DUP', quantity: 2 }],
      };
      const allDeliveries = [priorLegacyDelivery, currentDelivery];

      const stdProduct = { id: 510, sku: 'SKU-DUP', cost_price: 50, components: [] };
      const deliveriesMock = {
        findOne: jest.fn(async ({ where: { id } }) => allDeliveries.find((d) => d.id === id) || null),
        findOneOrFail: jest.fn(async ({ where: { id } }) => allDeliveries.find((d) => d.id === id)),
        update: jest.fn(async (id, changes) => Object.assign(allDeliveries.find((d) => d.id === id)!, changes)),
        find: jest.fn(async ({ where }) => {
          const excludedId = where?.id?._type === 'not' ? where.id._value : undefined;
          return allDeliveries.filter(
            (d) =>
              d.id !== excludedId &&
              ['SHIPPED', 'DELIVERING', 'DELIVERED', 'COMPLETED'].includes(d.status),
          );
        }),
      };
      const ordersMock = {
        findOne: jest.fn(async () => order),
        save: jest.fn(async (c) => Object.assign(order, c)),
      };
      const itemsMock = {
        find: jest.fn(async () => repos.orderItems),
        update: jest.fn(async (id, changes) => {
          const target = repos.orderItems.find((oi) => oi.id === id);
          if (target) Object.assign(target, changes);
        }),
      };
      const bookingUpdate = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        execute: jest.fn(),
      };
      const productsMock = {
        findOne: jest.fn(async () => stdProduct),
        createQueryBuilder: jest.fn().mockReturnValue(bookingUpdate),
      };

      const txRepos = new Map<any, any>([
        [SalesDelivery, deliveriesMock],
        ['SalesOrder', ordersMock],
        [SalesOrderItem, itemsMock],
        [Product, productsMock],
        [SalesIssueAllocation, repos.allocRepo],
        [SalesReturnStockLine, repos.lineRepo],
      ]);
      const txManager = { getRepository: (e: any) => txRepos.get(e) } as any;
      const deliveryRepoWrapper = {
        ...deliveriesMock,
        manager: { transaction: async (cb: any) => cb(txManager) },
      };

      const sourceService = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
      );

      const financeMock = { createTransaction: jest.fn() };
      const unused = {} as any;
      const invService = new InventoryService(
        unused, unused, unused, unused, unused, unused, unused, unused, unused, unused,
        deliveryRepoWrapper as any, unused, unused, unused, unused, unused, financeMock as any, unused,
        sourceService,
      );
      jest.spyOn(invService, 'adjustStock').mockResolvedValue({ id: 950 } as any);

      await invService.confirmStockExport(22, 'KHO_TP', 'kho_user');

      expect(deliveriesMock.find).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({ id: Not(22) }),
        }),
      );
      // Booking release targeted line 152 (the second line), not 151
      expect(itemsMock.update).toHaveBeenCalledWith(152, { booked_quantity: 0 });
      expect(bookingUpdate.setParameter).toHaveBeenCalledWith('approvedQuantity', 2);
      // S1 allocation snapshot also targets line 152 (matching booking release)
      expect(repos.allocations).toHaveLength(1);
      expect(repos.allocations[0]).toMatchObject({
        sales_order_item_id: 152,
        sales_delivery_id: 22,
        sold_quantity: 2,
      });
    });
  });

  describe('posCheckout snapshot integration', () => {
    it('records POS issue allocations with stock_history_id and cost snapshot inside POS transaction', async () => {
      const repos = createInMemoryRepos();
      const sourceService = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
      );

      let nextOrderItemId = 50;
      const mockOrderRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((o) => ({ id: 88, ...o })),
        save: jest.fn(async (o) => ({ id: 88, ...o })),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        })),
      };
      const mockItemRepo = {
        create: jest.fn((i) => ({ id: nextOrderItemId++, ...i })),
        save: jest.fn(async (items) => items),
      };
      const mockTransRepo = {
        create: jest.fn((t) => ({ id: 1, ...t })),
        save: jest.fn(async (t) => t),
      };
      const mockProductsService = {
        findOne: jest.fn(async () => ({
          id: 301,
          sku: 'POS-COMBO',
          name: 'Combo POS',
          base_price: 200000,
          cost_price: 120000,
          product_type: 'COMBO',
        })),
        getComboComponents: jest.fn(async () => [
          { quantity: 1, child_product: { id: 302, sku: 'POS-A', cost_price: 40000 } },
          { quantity: 2, child_product: { id: 303, sku: 'POS-B', cost_price: 40000 } },
        ]),
      };
      let posHistId = 700;
      const mockInventoryService = {
        getStockQuantity: jest.fn().mockResolvedValue(50),
        adjustStock: jest.fn(async () => ({ id: posHistId++ })),
      };
      const mockSystemService = {
        getValue: jest.fn(async (k: string) => {
          if (k === 'POS_SHIFT_REQUIRED') return 'false';
          return k === 'ALLOW_NEGATIVE_STOCK_POS' ? 'false' : '10';
        }),
        logAction: jest.fn(),
      };
      const mockManager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === Customer) return { findOne: jest.fn().mockResolvedValue(null) };
          if (entity === InventoryStock) return { findOne: jest.fn() };
          if (entity === SalesOrder) return mockOrderRepo;
          if (entity === SalesOrderItem) return mockItemRepo;
          if (entity === Transaction) return mockTransRepo;
          if (entity === SalesIssueAllocation) return repos.allocRepo;
          if (entity === SalesReturnStockLine) return repos.lineRepo;
          return { findOne: jest.fn(), save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
        }),
        query: jest.fn(),
      };
      const mockDataSource: any = {
        options: { type: 'better-sqlite3' },
        transaction: jest.fn(async (cb: any) => cb(mockManager)),
      };

      const salesService = new SalesService(
        mockOrderRepo as any,
        mockItemRepo as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        { findOne: jest.fn(), create: jest.fn((c) => c), save: jest.fn(async (c) => c) } as any,
        { create: jest.fn(), save: jest.fn() } as any,
        mockSystemService as any,
        mockTransRepo as any,
        {} as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        {} as any,
        {} as any,
        mockProductsService as any,
        mockInventoryService as any,
        {} as any,
        { create: jest.fn() } as any,
        { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        { hasAny: jest.fn().mockResolvedValue(true) } as any,
        mockDataSource,
        undefined,
        sourceService,
      );

      const order = await salesService.posCheckout(
        {
          client_request_id: 'REQ-RETURN-SOURCE',
          customer_name: 'Khách hàng Demo 01',
          items: [{ product_id: 301, sku: 'POS-COMBO', quantity: 2 }],
          payments: [{ method: 'CASH', amount: 400000 }],
        },
        { username: 'cashier_demo' },
      );

      expect(order.status).toBe(SalesOrderStatus.COMPLETED);
      expect(order.payment_status).toBe(PaymentStatus.PAID);
      expect(repos.allocations).toHaveLength(2);
      expect(repos.allocations[0]).toMatchObject({
        sales_order_id: 88,
        sales_order_item_id: 50,
        source_type: 'POS',
        sold_sku: 'POS-COMBO',
        component_sku: 'POS-A',
        combo_ratio: 1,
        sold_quantity: 2,
        component_quantity: 2,
        warehouse_code: 'KHO_TP',
        stock_history_id: 700,
        sold_unit_cost: 120000,
        reconciliation_status: 'MATCHED',
      });
      expect(repos.allocations[1]).toMatchObject({
        component_sku: 'POS-B',
        combo_ratio: 2,
        component_quantity: 4,
        stock_history_id: 701,
      });
      const sumCost = repos.allocations.reduce((s, a) => s + Number(a.allocated_cost_total), 0);
      expect(sumCost).toBeCloseTo(240000, 2);
    });
  });

  describe('Returnable calculation, combo sets & COGS reversal from snapshot', () => {
    it('tracks partial returns, reserved holds, full combo sets, and absorbs rounding diff on final return', async () => {
      const repos = createInMemoryRepos();
      repos.orders.push({ id: 1, order_code: 'SO-001' });
      repos.orderItems.push({ id: 11, order_id: 1, sku: 'COMBO-3', quantity: 3, position: 1 });

      const service = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
      );

      // Export 3 combos at unit cost 100 => total cost 300.
      // Component A (ratio 1, cost hint 10) vs Component B (ratio 2, cost hint 10) => weights 10 vs 20 => 100 and 200.
      // Let's use weights that don't divide evenly by 3: unit cost 100 -> 3 combos -> total 300,
      // actually cost 100 total for 3 combos (e.g. unit cost 33.33 -> let's test unit cost 100, single item qty 3 -> 300? Better: unit cost 10 -> 3 items = 30? Wait: 100 / 3 = 33.33!).
      // Test standard SKU with qty 3, total cost 100 (e.g. soldUnitCost 33.333 -> round2(3 * 33.33) = 99.99, OR 100 total via 1 combo with 2 components weights [1,2] -> 33.33 and 66.67).
      await service.recordDeliveryExport(repos.manager, {
        orderId: 1,
        deliveryId: 5,
        deliveryCode: 'DO-005',
        warehouseCode: 'KHO_TP',
        lines: [
          {
            deliveryItemId: 51,
            sku: 'COMBO-3',
            soldQuantity: 3,
            productId: 90,
            soldUnitCost: 33.33, // 3 * 33.33 = 99.99; let's verify exact sum!
            components: [
              {
                componentProductId: 91,
                componentSku: 'COMP-A',
                isComboComponent: true,
                comboRatio: 1,
                componentQuantity: 3,
                componentUnitCostHint: 10,
                stockHistoryId: 1001,
              },
              {
                componentProductId: 92,
                componentSku: 'COMP-B',
                isComboComponent: true,
                comboRatio: 2,
                componentQuantity: 6,
                componentUnitCostHint: 10,
                stockHistoryId: 1002,
              },
            ],
          },
        ],
      });

      const initialSummary = await service.getReturnableSummary(1, repos.manager);
      expect(initialSummary.total_issued_quantity).toBe(3);
      expect(initialSummary.total_returnable_quantity).toBe(3);
      expect(initialSummary.total_allocated_cost).toBeCloseTo(99.99, 2);

      const groupKey = initialSummary.issue_groups[0].issue_group_key;

      // Reject non-integer combo return
      await expect(
        service.calculateReturnCostReversal(
          { salesOrderId: 1, issueGroupKey: groupKey, returnSoldQuantity: 1.5 },
          repos.manager,
        ),
      ).rejects.toThrow(BadRequestException);

      // Return 1 combo (RECEIVED)
      const lines1 = await service.recordReturnStockLines(repos.manager, {
        salesOrderId: 1,
        issueGroupKey: groupKey,
        returnSoldQuantity: 1,
        ledgerStatus: 'RECEIVED',
        targetWarehouseCode: 'KHO_TP',
      });
      expect(lines1).toHaveLength(2);
      const rev1 = lines1.reduce((s, l) => s + Number(l.reversed_cost_amount), 0);
      expect(rev1).toBeCloseTo(33.33, 2);

      // Hold 1 combo as RESERVED (e.g. approved return waiting for warehouse receipt)
      await service.recordReturnStockLines(repos.manager, {
        salesOrderId: 1,
        issueGroupKey: groupKey,
        returnSoldQuantity: 1,
        ledgerStatus: 'RESERVED',
      });

      const midSummary = await service.getReturnableSummary(1, repos.manager);
      expect(midSummary.total_returned_quantity).toBe(1);
      expect(midSummary.total_reserved_quantity).toBe(1);
      expect(midSummary.total_returnable_quantity).toBe(1);

      // Attempt to return 2 combos when only 1 remains => ConflictException
      await expect(
        service.recordReturnStockLines(repos.manager, {
          salesOrderId: 1,
          issueGroupKey: groupKey,
          returnSoldQuantity: 2,
          ledgerStatus: 'RECEIVED',
        }),
      ).rejects.toThrow(ConflictException);

      // Clear the RESERVED row to simulate cancellation, then return remaining 2 combos
      repos.returnLines
        .filter((l) => l.ledger_status === 'RESERVED')
        .forEach((l) => (l.ledger_status = 'CANCELLED'));

      const linesFinal = await service.recordReturnStockLines(repos.manager, {
        salesOrderId: 1,
        issueGroupKey: groupKey,
        returnSoldQuantity: 2,
        ledgerStatus: 'RECEIVED',
      });
      const revFinal = linesFinal.reduce((s, l) => s + Number(l.reversed_cost_amount), 0);
      expect(rev1 + revFinal).toBeCloseTo(99.99, 2);

      const endSummary = await service.getReturnableSummary(1, repos.manager);
      expect(endSummary.total_returnable_quantity).toBe(0);
      expect(endSummary.total_reversed_cost).toBeCloseTo(99.99, 2);
    });
  });

  describe('Legacy reconstruction (reconstructLegacyIssuesForOrder)', () => {
    it('reconstructs unambiguous legacy delivery using historical GOODS_ISSUE_PRODUCT transaction (not current cost_price)', async () => {
      const repos = createInMemoryRepos();
      repos.orders.push({ id: 70, order_code: 'SO-OLD-1', status: SalesOrderStatus.DELIVERED, order_source: 'ERP' });
      repos.orderItems.push({ id: 701, order_id: 70, sku: 'SKU-OLD', quantity: 5, position: 1 });
      repos.deliveries.push({
        id: 71,
        code: 'DO-OLD-1',
        order_id: 70,
        status: 'DELIVERED',
        items: [{ id: 711, sku: 'SKU-OLD', quantity: 5 }],
      });
      // Current product.cost_price changed to 9999 — must NOT be used!
      repos.products.push({ id: 801, sku: 'SKU-OLD', product_type: 'STANDARD', cost_price: 9999 });

      const mockInventoryService: any = {
        getExportStockHistoryByReferenceCodes: jest.fn(async () => [
          { id: 555, reference_code: 'DO-OLD-1', item_id: 801, item_code: 'SKU-OLD', quantity: 5, warehouse: 'KHO_TP' },
        ]),
      };
      const mockFinanceService: any = {
        getTransactionsByRefCodes: jest.fn(async () => [
          { id: 888, reference_code: 'DO-OLD-1', reference_type: 'GOODS_ISSUE_PRODUCT', type: 'EXPENSE', status: 'COMPLETED', amount: 250 },
        ]),
      };

      const service = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
        mockInventoryService,
        mockFinanceService,
      );

      const res = await service.reconstructLegacyIssuesForOrder(70, repos.manager);
      expect(res.created_count).toBe(1);
      expect(res.needs_reconciliation_count).toBe(0);
      expect(res.allocations[0]).toMatchObject({
        source_type: 'LEGACY_BACKFILL',
        reconciliation_status: 'MATCHED',
        allocated_cost_total: 250, // from GOODS_ISSUE_PRODUCT, NOT 5 * 9999
        sold_unit_cost: 50,
        stock_history_id: 555,
        warehouse_code: 'KHO_TP',
      });

      // Idempotent on re-run
      const res2 = await service.reconstructLegacyIssuesForOrder(70, repos.manager);
      expect(res2.created_count).toBe(0);
      expect(res2.skipped_existing_count).toBe(1);
    });

    it('flags ambiguous multi-item legacy delivery and missing StockHistory as NEEDS_RECONCILIATION without guessing cost', async () => {
      const repos = createInMemoryRepos();
      repos.orders.push({ id: 80, order_code: 'SO-OLD-2', status: SalesOrderStatus.DELIVERED, order_source: 'ERP' });
      repos.orderItems.push(
        { id: 801, order_id: 80, sku: 'SKU-X', quantity: 2, position: 1 },
        { id: 802, order_id: 80, sku: 'SKU-Y', quantity: 3, position: 2 },
      );
      repos.deliveries.push({
        id: 81,
        code: 'DO-OLD-2',
        order_id: 80,
        status: 'SHIPPED',
        items: [
          { id: 811, sku: 'SKU-X', quantity: 2 },
          { id: 812, sku: 'SKU-Y', quantity: 3 },
        ],
      });
      repos.products.push(
        { id: 901, sku: 'SKU-X', product_type: 'STANDARD', cost_price: 500 },
        { id: 902, sku: 'SKU-Y', product_type: 'STANDARD', cost_price: 700 },
      );

      const mockInventoryService: any = {
        getExportStockHistoryByReferenceCodes: jest.fn(async () => []), // missing StockHistory
      };
      const mockFinanceService: any = {
        getTransactionsByRefCodes: jest.fn(async () => [
          { id: 999, reference_code: 'DO-OLD-2', reference_type: 'GOODS_ISSUE_PRODUCT', type: 'EXPENSE', status: 'COMPLETED', amount: 3100 },
        ]),
      };

      const service = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
        mockInventoryService,
        mockFinanceService,
      );

      const res = await service.reconstructLegacyIssuesForOrder(80, repos.manager);
      expect(res.created_count).toBe(2);
      expect(res.needs_reconciliation_count).toBe(2);
      for (const alloc of res.allocations) {
        expect(alloc.reconciliation_status).toBe('NEEDS_RECONCILIATION');
        expect(alloc.allocated_cost_total).toBe(0);
        expect(alloc.warehouse_code).toBe('UNKNOWN');
      }
    });

    it('flags legacy POS order as NEEDS_RECONCILIATION and never guesses cost from current product.cost_price', async () => {
      const repos = createInMemoryRepos();
      const orderDate = new Date('2026-10-01T10:00:00Z');
      repos.orders.push({
        id: 90,
        order_code: 'SO-POS-OLD',
        status: SalesOrderStatus.COMPLETED,
        order_source: 'POS',
        order_date: orderDate,
      });
      repos.orderItems.push({ id: 901, order_id: 90, sku: 'POS-SKU', product_id: 401, quantity: 2, position: 1 });
      repos.products.push({ id: 401, sku: 'POS-SKU', product_type: 'STANDARD', cost_price: 50000 });

      const mockInventoryService: any = {
        getPosCheckoutStockHistories: jest.fn(async () => [
          { id: 601, item_id: 401, quantity: 2, reference_code: 'POS-CHECKOUT', warehouse: 'KHO_TP' },
          { id: 602, item_id: 401, quantity: 2, reference_code: 'POS-CHECKOUT', warehouse: 'KHO_TP' }, // ambiguous 2 matches
        ]),
      };

      const service = new SalesReturnSourceService(
        repos.allocRepo as any,
        repos.lineRepo as any,
        repos.orderRepo as any,
        repos.orderItemRepo as any,
        repos.deliveryRepo as any,
        repos.productRepo as any,
        repos.componentRepo as any,
        mockInventoryService,
        undefined,
      );

      const res = await service.reconstructLegacyIssuesForOrder(90, repos.manager);
      expect(res.created_count).toBe(1);
      expect(res.needs_reconciliation_count).toBe(1);
      expect(res.allocations[0]).toMatchObject({
        source_type: 'LEGACY_BACKFILL',
        reconciliation_status: 'NEEDS_RECONCILIATION',
        allocated_cost_total: 0,
        stock_history_id: null,
      });
    });
  });
});
