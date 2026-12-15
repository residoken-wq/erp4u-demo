jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of, lastValueFrom } from 'rxjs';
import { CostVisibilityInterceptor } from '../../auth/cost-visibility';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { RbacGuard } from '../../auth/rbac.guard';
import { InventoryController } from '../../inventory/inventory.controller';
import { ProductComponent } from '../../products/product-component.entity';
import { Product } from '../../products/product.entity';
import { SalesDelivery } from '../sales-delivery.entity';
import { SalesIssueAllocation } from '../sales-issue-allocation.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesReturnItem } from '../sales-return-item.entity';
import { SalesReturnSourceService } from '../sales-return-source.service';
import { SalesReturnStockLine } from '../sales-return-stock-line.entity';
import { SalesReturnController } from '../sales-return.controller';
import { SalesReturn } from '../sales-return.entity';
import { SalesReturnService } from '../sales-return.service';

function matchesWhere(row: any, where: any): boolean {
  if (!where) return true;
  if (Array.isArray(where)) {
    return where.some((w) => matchesWhere(row, w));
  }
  return Object.entries(where).every(([key, val]) => {
    if (val && typeof val === 'object' && '_type' in (val as any)) {
      const op = val as any;
      if (op._type === 'in' && Array.isArray(op._value)) {
        return op._value.includes(row[key]);
      }
      if (op._type === 'like' && typeof op._value === 'string') {
        const prefix = op._value.replace(/%$/g, '');
        return String(row[key] || '').startsWith(prefix);
      }
    }
    if (val && typeof val === 'object' && 'id' in (val as any)) {
      return (
        row[key]?.id === (val as any).id ||
        row[`${key}_id`] === (val as any).id
      );
    }
    return row[key] === val;
  });
}

function createTransactionalHarness() {
  let state = {
    nextReturnId: 1,
    nextReturnItemId: 1,
    nextAllocId: 1,
    nextLineId: 1,
    nextHistoryId: 1000,
    returns: [] as any[],
    returnItems: [] as any[],
    orders: [] as any[],
    orderItems: [] as any[],
    deliveries: [] as any[],
    allocations: [] as any[],
    stockLines: [] as any[],
    products: [] as any[],
    components: [] as any[],
    stocks: new Map<string, number>(),
    histories: [] as any[],
    systemConfigs: new Map<string, string>(),
    notifications: [] as any[],
    logs: [] as any[],
  };

  let lockChain = Promise.resolve();
  const acquireOrderLock = async () => {
    let release!: () => void;
    const prev = lockChain;
    lockChain = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    return release;
  };

  const buildReposForState = (
    s: typeof state,
    lockQueue: Array<() => void>,
    hasOrderLock: { held: boolean },
  ) => {
    const returnRepo = {
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => {
        const items = Array.isArray(d) ? d : [d];
        const saved = items.map((item) => {
          if (!item.id) {
            item.id = s.nextReturnId++;
            item.created_at = item.created_at || new Date();
            s.returns.push({ ...item, items: undefined });
          } else {
            const idx = s.returns.findIndex((r) => r.id === item.id);
            if (idx >= 0) {
              s.returns[idx] = { ...s.returns[idx], ...item, items: undefined };
            }
          }
          return item;
        });
        return Array.isArray(d) ? saved : saved[0];
      }),
      find: jest.fn(async (opts?: any) =>
        s.returns
          .filter((r) => matchesWhere(r, opts?.where))
          .map((r) => ({
            ...r,
            items: opts?.relations?.includes('items')
              ? s.returnItems.filter((i) => i.sales_return_id === r.id)
              : undefined,
          })),
      ),
      findOne: jest.fn(async (opts?: any) => {
        if (opts?.lock?.mode === 'pessimistic_write') {
          // Simulated lock already serialized on SalesOrder or return row
          await Promise.resolve();
        }
        const found = s.returns.find((r) => matchesWhere(r, opts?.where));
        if (!found) return null;
        const copy = { ...found };
        if (opts?.relations?.includes('items')) {
          copy.items = s.returnItems
            .filter((i) => i.sales_return_id === found.id)
            .map((i) => ({ ...i }));
        }
        if (opts?.relations?.includes('sales_order')) {
          copy.sales_order =
            s.orders.find((o) => o.id === found.sales_order_id) || null;
        }
        return copy;
      }),
      delete: jest.fn(async (where: any) => {
        s.returns = s.returns.filter((r) => !matchesWhere(r, where));
      }),
    };

    const returnItemRepo = {
      create: jest.fn((d: any) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
      save: jest.fn(async (d: any) => {
        const items = Array.isArray(d) ? d : [d];
        const saved = items.map((item) => {
          if (!item.id) {
            item.id = s.nextReturnItemId++;
            s.returnItems.push({ ...item });
          } else {
            const idx = s.returnItems.findIndex((x) => x.id === item.id);
            if (idx >= 0) s.returnItems[idx] = { ...s.returnItems[idx], ...item };
          }
          return item;
        });
        return Array.isArray(d) ? saved : saved[0];
      }),
      find: jest.fn(async (opts?: any) =>
        s.returnItems
          .filter((i) => matchesWhere(i, opts?.where))
          .map((i) => ({ ...i })),
      ),
      delete: jest.fn(async (where: any) => {
        s.returnItems = s.returnItems.filter((i) => !matchesWhere(i, where));
      }),
    };

    const orderRepo = {
      findOne: jest.fn(async (opts?: any) => {
        if (opts?.lock?.mode === 'pessimistic_write' && !hasOrderLock.held) {
          const release = await acquireOrderLock();
          hasOrderLock.held = true;
          lockQueue.push(() => {
            hasOrderLock.held = false;
            release();
          });
        }
        const found = s.orders.find((o) => matchesWhere(o, opts?.where));
        return found ? { ...found } : null;
      }),
      save: jest.fn(async (o: any) => o),
    };

    const orderItemRepo = {
      find: jest.fn(async (opts?: any) =>
        s.orderItems
          .filter((oi) => matchesWhere(oi, opts?.where))
          .map((oi) => ({ ...oi })),
      ),
    };

    const deliveryRepo = {
      find: jest.fn(async (opts?: any) =>
        s.deliveries
          .filter((d) => matchesWhere(d, opts?.where))
          .map((d) => ({ ...d })),
      ),
    };

    const allocRepo = {
      create: jest.fn((d: any) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
      save: jest.fn(async (d: any) => {
        const items = Array.isArray(d) ? d : [d];
        const saved = items.map((item) => {
          if (!item.id) {
            item.id = s.nextAllocId++;
            s.allocations.push({ ...item });
          }
          return item;
        });
        return Array.isArray(d) ? saved : saved[0];
      }),
      find: jest.fn(async (opts?: any) =>
        s.allocations
          .filter((a) => matchesWhere(a, opts?.where))
          .map((a) => ({ ...a })),
      ),
      findOne: jest.fn(async (opts?: any) => {
        const found = s.allocations.find((a) => matchesWhere(a, opts?.where));
        return found ? { ...found } : null;
      }),
    };

    const lineRepo = {
      create: jest.fn((d: any) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
      save: jest.fn(async (d: any) => {
        const items = Array.isArray(d) ? d : [d];
        const saved = items.map((item) => {
          if (!item.id) {
            item.id = s.nextLineId++;
            s.stockLines.push({ ...item });
          } else {
            const idx = s.stockLines.findIndex((x) => x.id === item.id);
            if (idx >= 0) s.stockLines[idx] = { ...s.stockLines[idx], ...item };
          }
          return item;
        });
        return Array.isArray(d) ? saved : saved[0];
      }),
      find: jest.fn(async (opts?: any) =>
        s.stockLines
          .filter((l) => matchesWhere(l, opts?.where))
          .map((l) => ({ ...l })),
      ),
    };

    const productRepo = {
      find: jest.fn(async (opts?: any) =>
        s.products.filter((p) => matchesWhere(p, opts?.where)),
      ),
      findOne: jest.fn(async (opts?: any) =>
        s.products.find((p) => matchesWhere(p, opts?.where)) || null,
      ),
    };

    const componentRepo = {
      find: jest.fn(async (opts?: any) =>
        s.components.filter((c) => matchesWhere(c, opts?.where)),
      ),
    };

    const map = new Map<any, any>([
      [SalesReturn, returnRepo],
      [SalesReturnItem, returnItemRepo],
      [SalesOrder, orderRepo],
      [SalesOrderItem, orderItemRepo],
      [SalesDelivery, deliveryRepo],
      [SalesIssueAllocation, allocRepo],
      [SalesReturnStockLine, lineRepo],
      [Product, productRepo],
      [ProductComponent, componentRepo],
    ]);

    return { map, returnRepo, returnItemRepo, orderRepo, orderItemRepo, deliveryRepo, allocRepo, lineRepo, productRepo, componentRepo };
  };

  const rootLockQueue: Array<() => void> = [];
  const rootRepos = buildReposForState(state, rootLockQueue, { held: false });

  const dataSource = {
    transaction: jest.fn(async (work: (mgr: any) => Promise<any>) => {
      // Deep snapshot for rollback simulation
      const snapshot = {
        ...state,
        returns: state.returns.map((r) => ({ ...r })),
        returnItems: state.returnItems.map((i) => ({ ...i })),
        orders: state.orders.map((o) => ({ ...o })),
        orderItems: state.orderItems.map((i) => ({ ...i })),
        deliveries: state.deliveries.map((d) => ({ ...d })),
        allocations: state.allocations.map((a) => ({ ...a })),
        stockLines: state.stockLines.map((l) => ({ ...l })),
        products: state.products.map((p) => ({ ...p })),
        components: state.components.map((c) => ({ ...c })),
        stocks: new Map(state.stocks),
        histories: state.histories.map((h) => ({ ...h })),
        systemConfigs: new Map(state.systemConfigs),
        notifications: [...state.notifications],
        logs: [...state.logs],
      };

      const txLocks: Array<() => void> = [];
      const txRepos = buildReposForState(state, txLocks, { held: false });
      const txManager = {
        getRepository: jest.fn((entity: any) => txRepos.map.get(entity)),
        __state: state,
      };
      try {
        const res = await work(txManager);
        return res;
      } catch (err) {
        // Rollback in-memory state on error
        state.nextReturnId = snapshot.nextReturnId;
        state.nextReturnItemId = snapshot.nextReturnItemId;
        state.nextAllocId = snapshot.nextAllocId;
        state.nextLineId = snapshot.nextLineId;
        state.nextHistoryId = snapshot.nextHistoryId;
        state.returns = snapshot.returns;
        state.returnItems = snapshot.returnItems;
        state.allocations = snapshot.allocations;
        state.stockLines = snapshot.stockLines;
        state.stocks = snapshot.stocks;
        state.histories = snapshot.histories;
        throw err;
      } finally {
        while (txLocks.length > 0) {
          const rel = txLocks.pop();
          rel?.();
        }
      }
    }),
  };

  let failOnProductId: number | null = null;
  const inventoryService = {
    setFailOnProductId(id: number | null) {
      failOnProductId = id;
    },
    adjustStock: jest.fn(
      async (
        type: 'IMPORT' | 'EXPORT',
        _itemType: string,
        itemId: number,
        quantity: number,
        refCode: string,
        note: string,
        warehouse: string,
        updatedBy: string,
      ) => {
        if (failOnProductId === itemId) {
          throw new BadRequestException('Simulated DB/Inventory failure');
        }
        const key = `${warehouse}:${itemId}`;
        const cur = state.stocks.get(key) || 0;
        const next = type === 'IMPORT' ? cur + Number(quantity) : cur - Number(quantity);
        state.stocks.set(key, next);
        const hist = {
          id: state.nextHistoryId++,
          type,
          item_id: itemId,
          quantity,
          warehouse,
          reference_code: refCode,
          note,
          updated_by: updatedBy,
        };
        state.histories.push(hist);
        return hist;
      },
    ),
  };

  const systemService = {
    getValue: jest.fn(async (key: string) => state.systemConfigs.get(key) ?? null),
    logAction: jest.fn(async (...args: any[]) => {
      state.logs.push(args);
    }),
  };

  const notificationsService = {
    create: jest.fn(async (n: any) => {
      state.notifications.push(n);
      return n;
    }),
  };

  const sourceService = new SalesReturnSourceService(
    rootRepos.allocRepo as any,
    rootRepos.lineRepo as any,
    rootRepos.orderRepo as any,
    rootRepos.orderItemRepo as any,
    rootRepos.deliveryRepo as any,
    rootRepos.productRepo as any,
    rootRepos.componentRepo as any,
  );

  return {
    state,
    dataSource,
    inventoryService,
    systemService,
    notificationsService,
    sourceService,
    rootRepos,
  };
}

function buildPermMocks(groupPerms: Array<{ module_code: string; can_view?: boolean; can_create?: boolean; can_update?: boolean; can_delete?: boolean; view_cost_price?: boolean }>) {
  const permRepo = {
    find: jest.fn(async () => groupPerms.map((p) => ({ group_id: 2, ...p }))),
    findOne: jest.fn(async ({ where }: any) => {
      const found = groupPerms.find((p) => p.module_code === where.module_code);
      return found ? { group_id: 2, ...found } : null;
    }),
  } as any;
  const permCache = new PermissionCacheService(permRepo);
  return { permRepo, permCache };
}

describe('SalesReturnService & RBAC (RETURN-IMPL-S2)', () => {
  it('supports full lifecycle for standard SO: DRAFT -> update -> PENDING_APPROVAL -> APPROVED -> RECEIVED, updating stock & ledger', async () => {
    const h = createTransactionalHarness();
    h.state.products.push({ id: 101, sku: 'SKU-A', name: 'Áo Thun A', unit: 'Cái', cost_price: 50000 });
    h.state.orders.push({
      id: 1,
      order_code: 'SO-2612-001',
      status: SalesOrderStatus.DELIVERED,
      order_source: 'ERP',
      order_date: new Date(),
      customer_id: 10,
      customer_name: 'Khách hàng Demo 01',
      vat_rate: 10,
      discount_rate: 0,
      discount_amount: 0,
    });
    h.state.orderItems.push({
      id: 11,
      order_id: 1,
      sku: 'SKU-A',
      product_id: 101,
      quantity: 5,
      unit_price: 100000,
    });
    h.state.deliveries.push({
      id: 21,
      order_id: 1,
      code: 'DO-2612-001',
      status: 'SHIPPED',
      delivery_date: new Date(),
    });
    h.state.allocations.push({
      id: 1,
      allocation_key: 'DELIVERY:21:ITEM:31:SOI:11:COMP:101',
      issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11',
      sales_order_id: 1,
      sales_order_item_id: 11,
      sales_delivery_id: 21,
      sales_delivery_item_id: 31,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-A',
      sold_product_id: 101,
      component_product_id: 101,
      component_sku: 'SKU-A',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 5,
      component_quantity: 5,
      warehouse_code: 'KHO_TP',
      lot_code: null,
      stock_history_id: 99,
      sold_unit_cost: 50000,
      component_unit_cost: 50000,
      allocated_cost_total: 250000,
      reconciliation_status: 'MATCHED',
    });

    const userRepo = { find: jest.fn(async () => [{ id: 88 }]) } as any;
    const groupPermRepo = { find: jest.fn(async () => [{ group_id: 9 }]) } as any;

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      userRepo,
      groupPermRepo,
      h.dataSource as any,
    );

    // Reject missing or blank request_key
    await expect(
      service.createDraft(
        1,
        {
          reason: 'Khách đổi ý',
          items: [{ issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11', requested_quantity: 2 }],
        },
        { id: 5, username: 'sales_user' },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createDraft(
        1,
        {
          reason: 'Khách đổi ý',
          request_key: '   ',
          items: [{ issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11', requested_quantity: 2 }],
        },
        { id: 5, username: 'sales_user' },
      ),
    ).rejects.toThrow(BadRequestException);

    const draft = await service.createDraft(
      1,
      {
        reason: 'Khách đổi ý',
        request_key: 'req-1',
        items: [{ issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11', requested_quantity: 2 }],
      },
      { id: 5, username: 'sales_user' },
    );
    expect(draft.status).toBe('DRAFT');
    expect(draft.return_code).toMatch(/^RT-/);
    expect(draft.total_requested_amount).toBe(220000); // 2 * 100k + 10% VAT

    // Idempotent replay with same request_key & payload returns existing draft
    const replay = await service.createDraft(
      1,
      {
        reason: 'Khách đổi ý',
        request_key: 'req-1',
        items: [{ issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11', requested_quantity: 2 }],
      },
      { id: 5, username: 'sales_user' },
    );
    expect(replay.id).toBe(draft.id);

    // Different payload with same request_key throws 409
    await expect(
      service.createDraft(
        1,
        {
          reason: 'Khách đổi ý',
          request_key: 'req-1',
          items: [{ issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11', requested_quantity: 3 }],
        },
        { id: 5, username: 'sales_user' },
      ),
    ).rejects.toThrow(ConflictException);

    // Update draft qty from 2 -> 3
    const updated = await service.updateDraft(
      1,
      draft.id,
      {
        items: [{ issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11', requested_quantity: 3 }],
      },
      { id: 5, username: 'sales_user' },
    );
    expect(updated.items[0].requested_quantity).toBe(3);

    // Submit -> PENDING_APPROVAL
    const submitted = await service.submitReturn(1, draft.id, { id: 5, username: 'sales_user' });
    expect(submitted.status).toBe('PENDING_APPROVAL');

    // Non-draft cannot be edited
    await expect(
      service.updateDraft(1, draft.id, { reason: 'Sửa lại' }, { id: 5 }),
    ).rejects.toThrow(ConflictException);

    // Approve -> APPROVED (creates RESERVED stock line)
    const approved = await service.approveReturn(
      1,
      draft.id,
      {},
      { id: 9, username: 'sales_manager' },
    );
    expect(approved.status).toBe('APPROVED');
    expect(approved.items[0].approved_quantity).toBe(3);
    expect(h.state.stockLines).toHaveLength(1);
    expect(h.state.stockLines[0].ledger_status).toBe('RESERVED');
    expect(h.state.stockLines[0].component_quantity).toBe(3);

    // Partial warehouse receive: approved 3, actually received 2 -> releases remaining 1!
    const received = await service.receiveReturn(
      draft.id,
      {
        receive_request_key: 'recv-1',
        note: 'Khách trả trước 2 cái',
        items: [
          {
            issue_group_key: 'DELIVERY:21:ITEM:31:SOI:11',
            received_quantity: 2,
            quality_status: 'GOOD',
            target_warehouse_code: 'KHO_TP',
          },
        ],
      },
      { id: 12, username: 'kho_user' },
    );
    expect(received.status).toBe('RECEIVED');
    expect(received.items[0].received_quantity).toBe(2);
    expect(received.items[0].reversed_cost_amount).toBe(100000); // 2/5 * 250k
    expect(h.state.stocks.get('KHO_TP:101')).toBe(2);
    expect(h.inventoryService.adjustStock).toHaveBeenCalledWith(
      'IMPORT',
      'PRODUCT',
      101,
      2,
      draft.return_code,
      expect.stringContaining('Nhập lại hàng khách trả'),
      'KHO_TP',
      'kho_user',
      expect.anything(),
    );

    // Old RESERVED line became RELEASED; new RECEIVED line recorded for 2
    expect(h.state.stockLines.filter((l) => l.ledger_status === 'RELEASED')).toHaveLength(1);
    const receivedLines = h.state.stockLines.filter((l) => l.ledger_status === 'RECEIVED');
    expect(receivedLines).toHaveLength(1);
    expect(receivedLines[0].component_quantity).toBe(2);
    expect(receivedLines[0].stock_history_id).toBe(1000);

    // Retry receive with same receive_request_key returns existing without double-importing
    const retryRecv = await service.receiveReturn(
      draft.id,
      { receive_request_key: 'recv-1' },
      { id: 12, username: 'kho_user' },
    );
    expect(retryRecv.status).toBe('RECEIVED');
    expect(h.state.stocks.get('KHO_TP:101')).toBe(2);

    // Remaining returnable is 5 - 2 = 3 (the 1 unreceived was released!)
    const summaryAfter = await h.sourceService.getReturnableSummary(1);
    expect(summaryAfter.total_returned_quantity).toBe(2);
    expect(summaryAfter.total_reserved_quantity).toBe(0);
    expect(summaryAfter.total_returnable_quantity).toBe(3);

    // SO keeps original status DELIVERED and shows PARTIAL_RETURNED
    const progressMap = await h.sourceService.getOrderReturnProgressMap([1]);
    expect(progressMap.get(1)?.return_progress_status).toBe('PARTIAL_RETURNED');
    expect(h.state.orders[0].status).toBe(SalesOrderStatus.DELIVERED);
  });

  it('rejects QUOTATION, CANCELLED, and unexported SOs', async () => {
    const h = createTransactionalHarness();
    h.state.orders.push(
      { id: 10, order_code: 'BG-1', status: SalesOrderStatus.QUOTATION, order_date: new Date() },
      { id: 11, order_code: 'SO-CXL', status: SalesOrderStatus.CANCELLED, order_date: new Date() },
      { id: 12, order_code: 'SO-UNEXP', status: SalesOrderStatus.SO_PENDING, order_date: new Date() },
    );

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );

    await expect(
      service.createDraft(10, { request_key: 'rk-ord-10', reason: 'Test', items: [{ issue_group_key: 'X', requested_quantity: 1 }] }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createDraft(11, { request_key: 'rk-ord-11', reason: 'Test', items: [{ issue_group_key: 'X', requested_quantity: 1 }] }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createDraft(12, { request_key: 'rk-ord-12', reason: 'Test', items: [{ issue_group_key: 'X', requested_quantity: 1 }] }),
    ).rejects.toThrow(BadRequestException);

    const info = await service.getReturnableForOrder(12);
    expect(info.eligible).toBe(false);
  });

  it('enforces whole-set combo returns, defective warehouse KHO_LOI, and POS order returns', async () => {
    const h = createTransactionalHarness();
    h.state.products.push(
      { id: 200, sku: 'COMBO-1', name: 'Bộ Quà Tặng', product_type: 'COMBO', cost_price: 150000 },
      { id: 201, sku: 'COMP-A', name: 'Bình Nước', cost_price: 100000 },
      { id: 202, sku: 'COMP-B', name: 'Túi Vải', cost_price: 25000 },
    );
    h.state.orders.push({
      id: 2,
      order_code: 'SO-POS-01',
      status: SalesOrderStatus.COMPLETED,
      order_source: 'POS',
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 21,
      order_id: 2,
      sku: 'COMBO-1',
      product_id: 200,
      quantity: 2,
      unit_price: 300000,
    });
    h.state.allocations.push(
      {
        id: 10,
        allocation_key: 'POS:2:SOI:21:COMP:201',
        issue_group_key: 'POS:2:SOI:21',
        sales_order_id: 2,
        sales_order_item_id: 21,
        source_type: 'POS',
        sold_sku: 'COMBO-1',
        sold_product_id: 200,
        component_product_id: 201,
        component_sku: 'COMP-A',
        is_combo_component: true,
        combo_ratio: 1,
        sold_quantity: 2,
        component_quantity: 2,
        warehouse_code: 'KHO_TP',
        lot_code: 'LOT-01',
        allocated_cost_total: 200000,
        reconciliation_status: 'MATCHED',
      },
      {
        id: 11,
        allocation_key: 'POS:2:SOI:21:COMP:202',
        issue_group_key: 'POS:2:SOI:21',
        sales_order_id: 2,
        sales_order_item_id: 21,
        source_type: 'POS',
        sold_sku: 'COMBO-1',
        sold_product_id: 200,
        component_product_id: 202,
        component_sku: 'COMP-B',
        is_combo_component: true,
        combo_ratio: 2,
        sold_quantity: 2,
        component_quantity: 4,
        warehouse_code: 'KHO_TP',
        lot_code: 'LOT-01',
        allocated_cost_total: 100000,
        reconciliation_status: 'MATCHED',
      },
    );

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );

    // Reject fractional combo qty
    await expect(
      service.createDraft(2, {
        request_key: 'rk-combo-frac',
        reason: 'Trả lẻ bộ',
        items: [{ issue_group_key: 'POS:2:SOI:21', requested_quantity: 1.5 }],
      }),
    ).rejects.toThrow(BadRequestException);

    // Reject mismatched lot code
    await expect(
      service.createDraft(2, {
        request_key: 'rk-combo-lot',
        reason: 'Sai lô',
        items: [{ issue_group_key: 'POS:2:SOI:21', requested_quantity: 1, lot_code: 'LOT-WRONG' }],
      }),
    ).rejects.toThrow(BadRequestException);

    // Full return of 2 combo sets into DEFECTIVE -> defaults to KHO_LOI
    const ret = await service.createDraft(2, {
      request_key: 'rk-combo-full',
      reason: 'Hàng lỗi từ quầy POS',
      submit: true,
      items: [{ issue_group_key: 'POS:2:SOI:21', requested_quantity: 2 }],
    });
    expect(ret.status).toBe('PENDING_APPROVAL');
    expect(ret.items[0].lot_code).toBe('LOT-01');

    await service.approveReturn(2, ret.id, {}, { id: 1, username: 'mgr' });
    await expect(
      service.receiveReturn(ret.id, {
        items: [{
          issue_group_key: 'POS:2:SOI:21',
          received_quantity: 2,
          quality_status: 'DEFECTIVE',
          target_warehouse_code: 'KHO_TP',
        }],
      }, { id: 2, username: 'kho' }),
    ).rejects.toThrow(BadRequestException);

    const rec = await service.receiveReturn(
      ret.id,
      {
        items: [
          {
            issue_group_key: 'POS:2:SOI:21',
            received_quantity: 2,
            quality_status: 'DEFECTIVE',
          },
        ],
      },
      { id: 2, username: 'kho' },
    );

    expect(rec.status).toBe('RECEIVED');
    expect(rec.items[0].target_warehouse_code).toBe('KHO_LOI');
    expect(h.state.stocks.get('KHO_LOI:201')).toBe(2);
    expect(h.state.stocks.get('KHO_LOI:202')).toBe(4);
    expect(rec.total_reversed_cost).toBe(300000);

    // Progress is FULLY_RETURNED while POS SO remains COMPLETED
    const progMap = await h.sourceService.getOrderReturnProgressMap([2]);
    expect(progMap.get(2)?.return_progress_status).toBe('FULLY_RETURNED');
    expect(h.state.orders[0].status).toBe(SalesOrderStatus.COMPLETED);
  });

  it('enforces configurable return window and requires overdue_exception_reason when overdue', async () => {
    const h = createTransactionalHarness();
    h.state.systemConfigs.set('SALES_RETURN_WINDOW_DAYS', '7');
    h.state.products.push({ id: 301, sku: 'SKU-OLD', name: 'SP Cũ', cost_price: 10000 });

    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    h.state.orders.push({
      id: 3,
      order_code: 'SO-OLD',
      status: SalesOrderStatus.DELIVERED,
      order_source: 'ERP',
      order_date: tenDaysAgo,
    });
    h.state.orderItems.push({
      id: 31,
      order_id: 3,
      sku: 'SKU-OLD',
      product_id: 301,
      quantity: 2,
      unit_price: 50000,
    });
    h.state.deliveries.push({
      id: 32,
      order_id: 3,
      code: 'DO-OLD',
      status: 'SHIPPED',
      delivery_date: tenDaysAgo,
    });
    h.state.allocations.push({
      id: 33,
      allocation_key: 'DELIVERY:32:ITEM:1:SOI:31:COMP:301',
      issue_group_key: 'DELIVERY:32:ITEM:1:SOI:31',
      sales_order_id: 3,
      sales_order_item_id: 31,
      sales_delivery_id: 32,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-OLD',
      sold_product_id: 301,
      component_product_id: 301,
      component_sku: 'SKU-OLD',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 2,
      component_quantity: 2,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 20000,
      reconciliation_status: 'MATCHED',
    });

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );

    const ret = await service.createDraft(3, {
      request_key: 'rk-overdue-3',
      reason: 'Khách báo lỗi trễ',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:32:ITEM:1:SOI:31', requested_quantity: 1 }],
    });
    expect(ret.is_overdue).toBe(true);
    expect(ret.return_window_days).toBe(7);

    // Approving overdue without exception reason fails
    await expect(
      service.approveReturn(3, ret.id, {}, { id: 1, username: 'mgr' }),
    ).rejects.toThrow(BadRequestException);

    // Approving overdue with reason succeeds
    const approved = await service.approveReturn(
      3,
      ret.id,
      { overdue_exception_reason: 'Khách VIP bảo hành đặc biệt' },
      { id: 1, username: 'mgr' },
    );
    expect(approved.status).toBe('APPROVED');
    expect(approved.overdue_exception_reason).toBe('Khách VIP bảo hành đặc biệt');
  });

  it('prevents quota over-allocation when two returns compete concurrently (pessimistic_write lock)', async () => {
    const h = createTransactionalHarness();
    h.state.products.push({ id: 401, sku: 'SKU-RACE', name: 'SP Race', cost_price: 20000 });
    h.state.orders.push({
      id: 4,
      order_code: 'SO-RACE',
      status: SalesOrderStatus.DELIVERED,
      order_source: 'ERP',
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 41,
      order_id: 4,
      sku: 'SKU-RACE',
      product_id: 401,
      quantity: 4,
      unit_price: 80000,
    });
    h.state.allocations.push({
      id: 42,
      allocation_key: 'DELIVERY:40:ITEM:1:SOI:41:COMP:401',
      issue_group_key: 'DELIVERY:40:ITEM:1:SOI:41',
      sales_order_id: 4,
      sales_order_item_id: 41,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-RACE',
      sold_product_id: 401,
      component_product_id: 401,
      component_sku: 'SKU-RACE',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 4,
      component_quantity: 4,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 80000,
      reconciliation_status: 'MATCHED',
    });

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );

    const r1 = await service.createDraft(4, {
      request_key: 'rk-conc-1',
      reason: 'Phiếu 1',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:40:ITEM:1:SOI:41', requested_quantity: 3 }],
    });
    const r2 = await service.createDraft(4, {
      request_key: 'rk-conc-2',
      reason: 'Phiếu 2',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:40:ITEM:1:SOI:41', requested_quantity: 3 }],
    });

    // Both try to approve 3 units when total issued is 4 -> serialized lock allows only 1!
    const results = await Promise.allSettled([
      service.approveReturn(4, r1.id, {}, { id: 1, username: 'mgr' }),
      service.approveReturn(4, r2.id, {}, { id: 1, username: 'mgr' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
  });

  it('rolls back inventory & status cleanly if adjustStock fails during receive, and supports reject/cancel/deleteDraft', async () => {
    const h = createTransactionalHarness();
    h.state.products.push({ id: 501, sku: 'SKU-RB', name: 'SP Rollback', cost_price: 30000 });
    h.state.orders.push({
      id: 5,
      order_code: 'SO-RB',
      status: SalesOrderStatus.DELIVERED,
      order_source: 'ERP',
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 51,
      order_id: 5,
      sku: 'SKU-RB',
      product_id: 501,
      quantity: 3,
      unit_price: 90000,
    });
    h.state.allocations.push({
      id: 52,
      allocation_key: 'DELIVERY:50:ITEM:1:SOI:51:COMP:501',
      issue_group_key: 'DELIVERY:50:ITEM:1:SOI:51',
      sales_order_id: 5,
      sales_order_item_id: 51,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-RB',
      sold_product_id: 501,
      component_product_id: 501,
      component_sku: 'SKU-RB',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 3,
      component_quantity: 3,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 90000,
      reconciliation_status: 'MATCHED',
    });

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );

    // 1. Delete draft works, non-draft fails
    const d1 = await service.createDraft(5, {
      request_key: 'rk-del-1',
      reason: 'Nháp xóa',
      items: [{ issue_group_key: 'DELIVERY:50:ITEM:1:SOI:51', requested_quantity: 1 }],
    });
    await expect(service.deleteDraft(5, d1.id)).resolves.toEqual({ success: true, id: d1.id });
    expect(h.state.returns).toHaveLength(0);

    // 2. Reject returns to DRAFT; re-submit -> approve -> simulate adjustStock failure -> rollback
    const d2 = await service.createDraft(5, {
      request_key: 'rk-rej-2',
      reason: 'Trả lỗi',
      submit: true,
      items: [{ issue_group_key: 'DELIVERY:50:ITEM:1:SOI:51', requested_quantity: 2 }],
    });
    const rej = await service.rejectReturn(5, d2.id, { reject_reason: 'Thiếu ảnh chứng minh' }, { id: 1 });
    expect(rej.status).toBe('DRAFT');
    expect(rej.reject_reason).toBe('Thiếu ảnh chứng minh');

    await service.submitReturn(5, d2.id, { id: 2 });
    await service.approveReturn(5, d2.id, {}, { id: 1 });

    h.inventoryService.setFailOnProductId(501);
    await expect(
      service.receiveReturn(d2.id, { items: [{ issue_group_key: 'DELIVERY:50:ITEM:1:SOI:51', received_quantity: 2 }] }, { id: 3 }),
    ).rejects.toThrow(BadRequestException);

    // Rolled back: return still APPROVED, RESERVED line still RESERVED, stock untouched
    const reloaded = await service.getDetail(d2.id);
    expect(reloaded.status).toBe('APPROVED');
    expect(h.state.stockLines.filter((l) => l.ledger_status === 'RESERVED')).toHaveLength(1);
    expect(h.state.stocks.size).toBe(0);

    // 3. Cancel APPROVED releases RESERVED quota
    const cancelled = await service.cancelReturn(5, d2.id, { cancel_reason: 'Khách giữ lại hàng' }, { id: 1 });
    expect(cancelled.status).toBe('CANCELLED');
    expect(h.state.stockLines.every((l) => l.ledger_status === 'CANCELLED')).toBe(true);
    const sum = await h.sourceService.getReturnableSummary(5);
    expect(sum.total_returnable_quantity).toBe(3);
  });

  it('enforces RBAC route permissions, SALES_RETURN_APPROVE separation, and cost visibility filtering', async () => {
    const reflector = new Reflector();

    const makeGuards = (perms: any[]) => {
      const { permRepo, permCache } = buildPermMocks(perms);
      const user = { id: 2, username: 'actor', groupId: 2 };
      const rbac = new RbacGuard(
        reflector,
        { verify: () => ({ sub: 2 }) } as any,
        { get: async () => 'ENFORCE' } as any,
        { record: async () => undefined } as any,
        permCache,
        { validate: async () => user } as any,
      );
      const legacy = new PermissionsGuard(reflector, permRepo, {} as any);
      return { rbac, legacy, permCache, user };
    };

    const makeCtx = (ctrl: any, handler: Function, user: any): ExecutionContext => {
      const req = {
        user,
        headers: { authorization: 'Bearer tok' },
        method: 'POST',
        originalUrl: '/api/test',
        route: { path: '/test' },
      };
      return {
        getClass: () => ctrl,
        getHandler: () => handler,
        switchToHttp: () => ({ getRequest: () => req, getResponse: jest.fn(), getNext: jest.fn() }),
      } as any;
    };

    // 1. Sales staff (SALES CRUD, no SALES_RETURN_APPROVE): can create/submit, CANNOT approve/reject/cancel-approved
    const salesUser = makeGuards([
      { module_code: 'SALES', can_view: true, can_create: true, can_update: true, can_delete: true, view_cost_price: false },
    ]);
    await expect(salesUser.rbac.canActivate(makeCtx(SalesReturnController, SalesReturnController.prototype.createDraft, salesUser.user))).resolves.toBe(true);
    await expect(salesUser.rbac.canActivate(makeCtx(InventoryController, InventoryController.prototype.receiveSalesReturn, salesUser.user))).rejects.toThrow(ForbiddenException);

    // Service-level SALES_RETURN_APPROVE enforcement
    const h = createTransactionalHarness();
    h.state.orders.push({ id: 9, order_code: 'SO-9', status: SalesOrderStatus.DELIVERED, order_date: new Date() });
    h.state.returns.push({ id: 90, return_code: 'RT-90', sales_order_id: 9, order_code: 'SO-9', status: 'PENDING_APPROVAL', reason: 'Lý do' });
    h.state.returns.push({ id: 91, return_code: 'RT-91', sales_order_id: 9, order_code: 'SO-9', status: 'APPROVED', reason: 'Lý do' });
    const svcWithAuth = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      salesUser.permCache,
      undefined,
      undefined,
      h.dataSource as any,
    );

    await expect(svcWithAuth.approveReturn(9, 90, {}, salesUser.user)).rejects.toThrow(ForbiddenException);
    await expect(svcWithAuth.rejectReturn(9, 90, { reject_reason: 'No' }, salesUser.user)).rejects.toThrow(ForbiddenException);
    await expect(svcWithAuth.cancelReturn(9, 91, { cancel_reason: 'No' }, salesUser.user)).rejects.toThrow(ForbiddenException);
    await expect(svcWithAuth.receiveReturn(91, {}, salesUser.user)).rejects.toThrow(ForbiddenException);

    // 2. Warehouse (INVENTORY CRUD only): can view/receive, CANNOT createDraft
    const khoUser = makeGuards([
      { module_code: 'INVENTORY', can_view: true, can_create: true, can_update: true, can_delete: true, view_cost_price: false },
    ]);
    await expect(khoUser.rbac.canActivate(makeCtx(InventoryController, InventoryController.prototype.receiveSalesReturn, khoUser.user))).resolves.toBe(true);
    await expect(khoUser.rbac.canActivate(makeCtx(SalesReturnController, SalesReturnController.prototype.listAllReturns, khoUser.user))).resolves.toBe(true);
    await expect(khoUser.rbac.canActivate(makeCtx(SalesReturnController, SalesReturnController.prototype.createDraft, khoUser.user))).rejects.toThrow(ForbiddenException);

    // 3. Cost visibility strips total_reversed_cost & reversed_cost_amount when user lacks view_cost_price
    const interceptor = new CostVisibilityInterceptor(reflector, salesUser.permCache);
    const obs = await interceptor.intercept(
      makeCtx(SalesReturnController, SalesReturnController.prototype.getReturnById, salesUser.user),
      {
        handle: () =>
          of({
            id: 1,
            return_code: 'RT-1',
            total_received_amount: 220000,
            total_reversed_cost: 100000,
            items: [{ id: 2, line_total: 220000, reversed_cost_amount: 100000 }],
          }),
      },
    );
    const filtered = await lastValueFrom(obs);
    expect(filtered.total_received_amount).toBe(220000);
    expect(filtered.total_reversed_cost).toBeUndefined();
    expect(filtered.items[0].reversed_cost_amount).toBeUndefined();
  });

  it('pre-locks Warehouse -> Product [10, 20] -> InventoryStock ascending before adjustStock in receiveReturn', async () => {
    const h = createTransactionalHarness();
    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );
    h.state.products.push(
      { id: 20, sku: 'SKU-20', name: 'SP 20', product_type: 'SINGLE' },
      { id: 10, sku: 'SKU-10', name: 'SP 10', product_type: 'SINGLE' },
    );
    h.state.orders.push({
      id: 99,
      order_code: 'SO-LOCK-RET',
      status: SalesOrderStatus.DELIVERED,
      order_source: 'ERP',
      order_date: new Date(),
      discount_rate: 0,
      discount_amount: 0,
      vat_rate: 0,
    });
    h.state.orderItems.push(
      { id: 991, order_id: 99, sku: 'SKU-20', product_id: 20, quantity: 5, unit_price: 100000 },
      { id: 992, order_id: 99, sku: 'SKU-10', product_id: 10, quantity: 5, unit_price: 100000 },
    );
    h.state.deliveries.push({ id: 990, code: 'PX-LOCK', order_id: 99, status: 'DELIVERED', delivery_date: new Date() });
    h.state.allocations.push(
      {
        id: 9901,
        allocation_key: 'DEL:990:SOI:991:C:20',
        issue_group_key: 'DELIVERY:990:SOI:991',
        sales_order_id: 99,
        sales_order_item_id: 991,
        sales_delivery_id: 990,
        source_type: 'DELIVERY',
        sold_sku: 'SKU-20',
        sold_product_id: 20,
        component_product_id: 20,
        component_sku: 'SKU-20',
        is_combo_component: false,
        combo_ratio: 1,
        sold_quantity: 5,
        component_quantity: 5,
        sold_unit_cost: 50000,
        component_unit_cost: 50000,
        allocated_cost_total: 250000,
        warehouse_code: 'KHO_TP',
        reconciliation_status: 'MATCHED',
      },
      {
        id: 9902,
        allocation_key: 'DEL:990:SOI:992:C:10',
        issue_group_key: 'DELIVERY:990:SOI:992',
        sales_order_id: 99,
        sales_order_item_id: 992,
        sales_delivery_id: 990,
        source_type: 'DELIVERY',
        sold_sku: 'SKU-10',
        sold_product_id: 10,
        component_product_id: 10,
        component_sku: 'SKU-10',
        is_combo_component: false,
        combo_ratio: 1,
        sold_quantity: 5,
        component_quantity: 5,
        sold_unit_cost: 50000,
        component_unit_cost: 50000,
        allocated_cost_total: 250000,
        warehouse_code: 'KHO_TP',
        reconciliation_status: 'MATCHED',
      },
    );

    const draft = await service.createDraft(99, {
      request_key: 'rk-lock-order-99',
      reason: 'Kiểm tra thứ tự khoá',
      items: [
        { issue_group_key: 'DELIVERY:990:SOI:991', requested_quantity: 2, quality_status: 'GOOD' },
        { issue_group_key: 'DELIVERY:990:SOI:992', requested_quantity: 1, quality_status: 'DEFECTIVE', target_warehouse_code: 'KHO_LOI' },
      ],
      submit: true,
    });
    await service.approveReturn(99, draft.id, {});

    const events: string[] = [];
    (h.inventoryService as any).assertWarehouseInTx = jest.fn(async (wh: string, itemType: string) => {
      events.push(`lockWarehouse:${wh}:${itemType}`);
      return null;
    });
    (h.inventoryService as any).lockMastersInOrder = jest.fn(async (targets: Array<{ itemType: string; itemId: number }>) => {
      const sorted = Array.from(new Set(targets.map((t) => `${t.itemType}:${t.itemId}`))).sort();
      for (const s of sorted) events.push(`lockMaster:${s}`);
      return { products: new Map(), materials: new Map() };
    });
    (h.inventoryService as any).lockStocksInOrder = jest.fn(async (targets: Array<{ warehouseCode: string; itemType: string; itemId: number }>) => {
      const sorted = [...targets].sort(
        (a, b) =>
          (a.warehouseCode < b.warehouseCode ? -1 : a.warehouseCode > b.warehouseCode ? 1 : 0) ||
          a.itemId - b.itemId,
      );
      for (const t of sorted) events.push(`lockStock:${t.warehouseCode}:${t.itemType}:${t.itemId}`);
      return new Map();
    });
    const origAdjust = h.inventoryService.adjustStock.getMockImplementation()!;
    jest.spyOn(h.inventoryService, 'adjustStock').mockImplementation(
      async (type, itemType, itemId, quantity, refCode, note, warehouse, updatedBy) => {
        events.push(`adjustStock:${warehouse}:${itemId}`);
        return origAdjust(type, itemType, itemId, quantity, refCode, note, warehouse, updatedBy);
      },
    );

    const received = await service.receiveReturn(draft.id, {}, { id: 1, username: 'kho01' });
    expect(received.status).toBe('RECEIVED');
    expect(events).toEqual([
      'lockWarehouse:KHO_LOI:PRODUCT',
      'lockWarehouse:KHO_TP:PRODUCT',
      'lockMaster:PRODUCT:10',
      'lockMaster:PRODUCT:20',
      'lockStock:KHO_LOI:PRODUCT:10',
      'lockStock:KHO_TP:PRODUCT:20',
      'adjustStock:KHO_TP:20',
      'adjustStock:KHO_LOI:10',
    ]);
  });

  it('locks SalesOrder on createDraft and deduplicates concurrent double-click with same request_key (34-09)', async () => {
    const h = createTransactionalHarness();
    h.state.products.push({ id: 801, sku: 'SKU-DBL', name: 'SP Double', cost_price: 50000 });
    h.state.orders.push({
      id: 80,
      order_code: 'SO-DBL-80',
      status: SalesOrderStatus.DELIVERED,
      order_source: 'ERP',
      order_date: new Date(),
    });
    h.state.orderItems.push({
      id: 801,
      order_id: 80,
      sku: 'SKU-DBL',
      product_id: 801,
      quantity: 3,
      unit_price: 100000,
    });
    h.state.deliveries.push({
      id: 800,
      order_id: 80,
      code: 'DO-800',
      status: 'SHIPPED',
      delivery_date: new Date(),
    });
    h.state.allocations.push({
      id: 801,
      allocation_key: 'DELIVERY:800:ITEM:1:SOI:801:COMP:801',
      issue_group_key: 'DELIVERY:800:ITEM:1:SOI:801',
      sales_order_id: 80,
      sales_order_item_id: 801,
      sales_delivery_id: 800,
      source_type: 'DELIVERY',
      sold_sku: 'SKU-DBL',
      sold_product_id: 801,
      component_product_id: 801,
      component_sku: 'SKU-DBL',
      is_combo_component: false,
      combo_ratio: 1,
      sold_quantity: 3,
      component_quantity: 3,
      warehouse_code: 'KHO_TP',
      allocated_cost_total: 150000,
      reconciliation_status: 'MATCHED',
    });

    const lockSpy = jest.fn();
    const origTx = h.dataSource.transaction.bind(h.dataSource);
    h.dataSource.transaction = jest.fn(async (work: any) =>
      origTx(async (txManager: any) => {
        const origGetRepo = txManager.getRepository.bind(txManager);
        txManager.getRepository = (entity: any) => {
          const repo = origGetRepo(entity);
          if (repo === h.rootRepos.orderRepo || entity?.name === 'SalesOrder') {
            const origFindOne = repo.findOne;
            return {
              ...repo,
              findOne: async (opts: any) => {
                if (opts?.lock) lockSpy(opts.lock);
                return origFindOne(opts);
              },
            };
          }
          return repo;
        };
        return work(txManager);
      }),
    );

    const service = new SalesReturnService(
      h.rootRepos.returnRepo as any,
      h.rootRepos.returnItemRepo as any,
      h.rootRepos.orderRepo as any,
      h.rootRepos.orderItemRepo as any,
      h.rootRepos.deliveryRepo as any,
      h.rootRepos.allocRepo as any,
      h.rootRepos.lineRepo as any,
      h.rootRepos.productRepo as any,
      h.sourceService,
      h.inventoryService as any,
      h.systemService as any,
      h.notificationsService as any,
      undefined,
      undefined,
      undefined,
      h.dataSource as any,
    );

    const deliveryGroup = ['DELIVERY', 800, 'ITEM', 1, 'SOI', 801].join(':');
    const [first, second] = await Promise.all([
      service.createDraft(80, {
        request_key: 'rk-dc-80',
        reason: 'Bấm đúp trả hàng',
        items: [{ issue_group_key: deliveryGroup, requested_quantity: 2 }],
      }),
      service.createDraft(80, {
        request_key: 'rk-dc-80',
        reason: 'Bấm đúp trả hàng',
        items: [{ issue_group_key: deliveryGroup, requested_quantity: 2 }],
      }),
    ]);

    expect(h.state.returns).toHaveLength(1);
    expect(first.id).toBe(second.id);
    expect(lockSpy.mock.calls.flat()).toContainEqual({ mode: 'pessimistic_write' });
  });
});
