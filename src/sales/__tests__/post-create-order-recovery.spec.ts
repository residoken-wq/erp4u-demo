jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { Logger } from '@nestjs/common';
import { SalesOrder } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { SalesChecklist } from '../sales-checklist.entity';
import { SalesChecklistItem } from '../sales-checklist-item.entity';
import { Customer } from '../../customers/customer.entity';
import { SalesService } from '../sales.service';

// Đánh giá điều kiện where kiểu TypeORM (giá trị thường, In, LessThan, MoreThanOrEqual, IsNull, Or) trên dữ liệu giả
function matchValue(actual: any, cond: any): boolean {
  if (cond && typeof cond === 'object' && '_type' in cond) {
    const v = cond._value;
    switch (cond._type) {
      case 'in': return v.includes(actual);
      case 'isNull': return actual === null || actual === undefined;
      case 'lessThan': return actual != null && (actual instanceof Date ? actual.getTime() < v.getTime() : actual < v);
      case 'moreThanOrEqual': return actual != null && actual >= v;
      case 'or': return v.some((c: any) => matchValue(actual, c));
      default: throw new Error(`Unsupported operator ${cond._type}`);
    }
  }
  return (actual ?? null) === (cond ?? null) || Number(actual) === Number(cond) && cond !== null;
}
function matchWhere(row: any, where: any): boolean {
  return Object.keys(where || {}).every((k) => matchValue(row[k], where[k]));
}
const PAST = () => new Date(Date.now() - SalesService.POST_CREATE_RETRY_WINDOW_MS - 1000);

describe('SalesService post-create order effects recovery (38-05A)', () => {
  function createHarness(opts?: {
    logActionImpl?: jest.Mock;
    notifyImpl?: jest.Mock;
    checklistImpl?: jest.Mock;
  }) {
    const orders: any[] = [];
    const checklists: any[] = [];
    const checklistItems: any[] = [];
    let nextOrderId = 1;
    let nextChecklistId = 1;
    let nextChecklistItemId = 1;
    const events: string[] = [];

    const orderRepo: any = {
      create: jest.fn((o: any) => ({ ...o })),
      save: jest.fn(async (o: any) => {
        const saved = { id: nextOrderId++, ...o };
        orders.push(saved);
        events.push(`commit:order:${saved.id}`);
        return saved;
      }),
      update: jest.fn(async (criteria: any, patch: any) => {
        const targets = orders.filter((o) => matchWhere(o, criteria));
        for (const target of targets) Object.assign(target, patch);
        return { affected: targets.length };
      }),
      find: jest.fn(async (options?: any) => {
        const rows = orders.filter((o) => matchWhere(o, options?.where));
        return rows.map((o) => ({ ...o }));
      }),
      findOne: jest.fn(async ({ where }: any) => orders.find((o) => Number(o.id) === Number(where?.id)) || null),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
      manager: {
        create: jest.fn((_e: any, item: any) => ({ ...item })),
      },
    };

    const itemRepo: any = {
      create: jest.fn((i: any) => ({ ...i })),
      save: jest.fn(async (i: any) => i),
    };

    const checklistRepo: any = {
      findOne: jest.fn(async ({ where }: any) =>
        checklists.find((c) => Number(c.order_id) === Number(where?.order_id)) || null,
      ),
      create: jest.fn((c: any) => ({ ...c })),
      save: jest.fn(async (c: any) => {
        if (opts?.checklistImpl) {
          await opts.checklistImpl();
        }
        const saved = { id: nextChecklistId++, ...c };
        checklists.push(saved);
        events.push(`checklist:${saved.order_id}`);
        return saved;
      }),
    };

    const checklistItemRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        checklistItems.filter((it) => Number(it.checklist_id) === Number(where?.checklist_id)),
      ),
      create: jest.fn((it: any) => ({ ...it })),
      save: jest.fn(async (items: any[]) => {
        for (const it of items) {
          checklistItems.push({ id: nextChecklistItemId++, ...it });
        }
        return items;
      }),
    };

    const customerRepo: any = {
      findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Demo 01', is_active: true }),
    };

    const systemService: any = {
      logAction:
        opts?.logActionImpl ||
        jest.fn(async () => {
          events.push('logAction');
          return {};
        }),
    };

    const notificationsService: any = {
      create:
        opts?.notifyImpl ||
        jest.fn(async () => {
          events.push('notify');
          return {};
        }),
    };

    const mockManager: any = {
      query: jest.fn().mockResolvedValue([]),
      create: jest.fn((_e: any, item: any) => ({ ...item })),
      getRepository: jest.fn((entity: any) => {
        if (entity === SalesOrder) return orderRepo;
        if (entity === SalesOrderItem) return itemRepo;
        if (entity === SalesChecklist) return checklistRepo;
        if (entity === SalesChecklistItem) return checklistItemRepo;
        if (entity === Customer) return customerRepo;
        return {
          findOne: jest.fn().mockResolvedValue(null),
          create: jest.fn((x: any) => x),
          save: jest.fn(async (x: any) => x),
        };
      }),
    };

    const dataSource: any = {
      options: { type: 'postgres' },
      transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => {
        const res = await cb(mockManager);
        events.push('tx:committed');
        return res;
      }),
    };

    const service = new SalesService(
      orderRepo,
      itemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      checklistRepo,
      checklistItemRepo,
      systemService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      customerRepo,
      {
        findOneBySku: jest.fn().mockResolvedValue({
          id: 10,
          sku: 'SKU-01',
          name: 'Sản phẩm Demo 01',
          base_price: 100000,
          is_active: true,
        }),
        getComboComponents: jest.fn().mockResolvedValue([]),
      } as any,
      {} as any,
      {} as any,
      notificationsService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      dataSource,
    );

    return {
      service,
      orders,
      checklists,
      checklistItems,
      events,
      systemService,
      notificationsService,
      checklistRepo,
      mockManager,
      orderRepo,
    };
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('commits order first, records FAILED state and logs error when post-create effect fails mid-way, then retries idempotently without duplicates', async () => {
    const loggerErrorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    let logCalls = 0;
    const logActionMock = jest.fn(async () => {
      logCalls += 1;
      if (logCalls === 1) {
        throw new Error('Audit log DB timeout');
      }
      return {};
    });
    const notifyMock = jest.fn(async () => ({}));

    const h = createHarness({
      logActionImpl: logActionMock,
      notifyImpl: notifyMock,
    });

    const saved = await h.service.createOrder({
      customer_id: 1,
      assigned_to_id: 99,
      user_id: 1,
      username: 'sales01',
      items: [{ sku: 'SKU-01', quantity: 2, unit_price: 100000 }],
    });

    // Main commit happened BEFORE post-create effects
    const commitIdx = h.events.indexOf('tx:committed');
    expect(commitIdx).toBeGreaterThan(-1);
    expect(h.events.indexOf('checklist:1')).toBeGreaterThan(commitIdx);

    // Mid-way failure recorded cleanly on the order
    expect(saved.post_create_status).toBe('FAILED');
    expect(saved.post_create_error).toContain('Audit log DB timeout');
    expect(saved.post_create_state?.checklist_done).toBe(true);
    expect(saved.post_create_state?.log_done).toBe(false);
    expect(saved.post_create_state?.notification_done).toBe(false);
    expect(loggerErrorSpy).toHaveBeenCalled();
    expect(h.checklists).toHaveLength(1);
    expect(notifyMock).not.toHaveBeenCalled();

    // Lần thử lại ngay trong cửa sổ chống chạy trùng bị bỏ qua
    expect(await h.service.retryPendingPostCreateOrderEffects()).toEqual({ processed: 0, succeeded: 0, failed: 0 });
    h.orders[0].post_create_last_attempt_at = PAST();

    // Retry recovers remaining steps without re-creating checklist
    const firstRetry = await h.service.retryPendingPostCreateOrderEffects();
    expect(firstRetry).toEqual({ processed: 1, succeeded: 1, failed: 0 });
    expect(h.orders[0].post_create_status).toBe('COMPLETED');
    expect(h.orders[0].post_create_error).toBeNull();
    expect(h.orders[0].post_create_state?.checklist_done).toBe(true);
    expect(h.orders[0].post_create_state?.log_done).toBe(true);
    expect(h.orders[0].post_create_state?.notification_done).toBe(true);
    expect(h.checklists).toHaveLength(1);
    expect(logActionMock).toHaveBeenCalledTimes(2);
    expect(notifyMock).toHaveBeenCalledTimes(1);

    // Running retry again is a no-op (no duplicate logs or notifications)
    const secondRetry = await h.service.retryPendingPostCreateOrderEffects();
    expect(secondRetry).toEqual({ processed: 0, succeeded: 0, failed: 0 });
    expect(logActionMock).toHaveBeenCalledTimes(2);
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });

  it('skips already-succeeded logAction when only notification failed, avoiding duplicate activity logs', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const logActionMock = jest.fn(async () => ({}));
    let notifyCalls = 0;
    const notifyMock = jest.fn(async () => {
      notifyCalls += 1;
      if (notifyCalls === 1) {
        throw new Error('SSE stream unreachable');
      }
      return {};
    });

    const h = createHarness({
      logActionImpl: logActionMock,
      notifyImpl: notifyMock,
    });

    const saved = await h.service.createOrder({
      customer_id: 1,
      assigned_to_id: 55,
      user_id: 1,
      username: 'sales01',
      items: [{ sku: 'SKU-01', quantity: 1, unit_price: 50000 }],
    });

    expect(saved.post_create_status).toBe('FAILED');
    expect(saved.post_create_state?.checklist_done).toBe(true);
    expect(saved.post_create_state?.log_done).toBe(true);
    expect(saved.post_create_state?.notification_done).toBe(false);
    expect(logActionMock).toHaveBeenCalledTimes(1);

    h.orders[0].post_create_last_attempt_at = PAST();
    const retry = await h.service.retryPendingPostCreateOrderEffects();
    expect(retry).toEqual({ processed: 1, succeeded: 1, failed: 0 });
    // logAction must NOT be called a second time
    expect(logActionMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledTimes(2);
    expect(h.orders[0].post_create_status).toBe('COMPLETED');
  });

  describe('GOLIVE-PROD-REVIEW-FIX #4-#6: claim, attempt cap, savepoint', () => {
    const orderData = {
      customer_id: 1,
      assigned_to_id: 99,
      user_id: 1,
      username: 'sales01',
      items: [{ sku: 'SKU-01', quantity: 1, unit_price: 50000 }],
    };

    it('does not let the cron pick a freshly created PENDING order or one RUNNING within the window; reclaims stale RUNNING', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const h = createHarness();
      await h.service.createOrder(orderData);
      expect(h.orders[0].post_create_status).toBe('COMPLETED');
      expect(h.orders[0].post_create_attempts).toBe(1);

      // Đơn PENDING vừa tạo (request chưa kịp nhận việc): cron bỏ qua
      h.orders.push({ ...h.orders[0], id: 2, post_create_status: 'PENDING', post_create_attempts: 0,
        post_create_last_attempt_at: new Date(), post_create_state: { checklist_done: false, log_done: false, notification_done: false } });
      // Đơn đang RUNNING trong cửa sổ: cron bỏ qua
      h.orders.push({ ...h.orders[1], id: 3, post_create_status: 'RUNNING', post_create_attempts: 1 });
      expect(await h.service.retryPendingPostCreateOrderEffects()).toEqual({ processed: 0, succeeded: 0, failed: 0 });

      // RUNNING treo quá cửa sổ (tiến trình chết giữa chừng): cron nhận lại và hoàn tất
      h.orders[2].post_create_last_attempt_at = PAST();
      expect(await h.service.retryPendingPostCreateOrderEffects()).toEqual({ processed: 1, succeeded: 1, failed: 0 });
      expect(h.orders[2].post_create_status).toBe('COMPLETED');
      expect(h.orders[2].post_create_attempts).toBe(2);
      expect(h.orders[1].post_create_status).toBe('PENDING');
    });

    it('lets only one of two concurrent runs claim the same order', async () => {
      const h = createHarness();
      await h.service.createOrder(orderData);
      h.orders[0].post_create_status = 'FAILED';
      h.orders[0].post_create_last_attempt_at = PAST();
      h.orders[0].post_create_state = { checklist_done: true, log_done: true, notification_done: false };

      const [a, b] = await Promise.all([
        h.service.retryPendingPostCreateOrderEffects(),
        h.service.retryPendingPostCreateOrderEffects(),
      ]);
      expect(a.processed + b.processed).toBe(1);
      expect(h.notificationsService.create).toHaveBeenCalledTimes(2); // 1 lần khi tạo đơn + 1 lần thử lại
      expect(h.orders[0].post_create_attempts).toBe(2);

      // Request chạy lại cho đơn không còn PENDING lần đầu: không nhận việc
      await h.service.runPostCreateOrderEffects(h.orders[0] as any, {});
      expect(h.notificationsService.create).toHaveBeenCalledTimes(2);
    });

    it('stops retrying after the max attempts by moving the order to NEEDS_ATTENTION', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const notifyMock = jest.fn(async () => {
        throw new Error('Kênh thông báo lỗi');
      });
      const h = createHarness({ notifyImpl: notifyMock });
      await h.service.createOrder(orderData);
      expect(h.orders[0].post_create_status).toBe('FAILED');

      const max = SalesService.POST_CREATE_MAX_ATTEMPTS;
      h.orders[0].post_create_attempts = max - 1;
      h.orders[0].post_create_last_attempt_at = PAST();
      expect(await h.service.retryPendingPostCreateOrderEffects()).toEqual({ processed: 1, succeeded: 0, failed: 1 });
      expect(h.orders[0].post_create_status).toBe('NEEDS_ATTENTION');
      expect(h.orders[0].post_create_attempts).toBe(max);

      h.orders[0].post_create_last_attempt_at = PAST();
      const callsBefore = notifyMock.mock.calls.length;
      expect(await h.service.retryPendingPostCreateOrderEffects()).toEqual({ processed: 0, succeeded: 0, failed: 0 });
      expect(notifyMock.mock.calls.length).toBe(callsBefore);

      // RUNNING treo ở lần cuối cũng chuyển NEEDS_ATTENTION thay vì kẹt mãi
      h.orders.push({ ...h.orders[0], id: 2, post_create_status: 'RUNNING', post_create_attempts: max, post_create_last_attempt_at: PAST() });
      await h.service.retryPendingPostCreateOrderEffects();
      expect(h.orders[1].post_create_status).toBe('NEEDS_ATTENTION');
    });

    it('runs effects in a savepoint when a caller manager is passed: DB error rolls back only the effects and FAILED is recorded', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const logActionMock = jest.fn(async () => {
        throw new Error('duplicate key in audit log');
      });
      const h = createHarness({ logActionImpl: logActionMock });
      const savepoints: string[] = [];
      h.mockManager.transaction = jest.fn(async (cb: (m: any) => Promise<any>) => {
        const checklistCount = h.checklists.length;
        savepoints.push('SAVEPOINT');
        try {
          const res = await cb(h.mockManager);
          savepoints.push('RELEASE');
          return res;
        } catch (e) {
          h.checklists.splice(checklistCount); // ROLLBACK TO SAVEPOINT
          savepoints.push('ROLLBACK TO SAVEPOINT');
          throw e;
        }
      });

      const saved = await h.service.createOrder(orderData, undefined, h.mockManager);

      expect(savepoints).toEqual(['SAVEPOINT', 'ROLLBACK TO SAVEPOINT']);
      expect(saved.id).toBe(1);
      expect(saved.post_create_status).toBe('FAILED');
      expect(h.orders[0].post_create_status).toBe('FAILED');
      expect(h.orders[0].post_create_error).toContain('duplicate key in audit log');
      // Checklist đã rollback cùng savepoint nên trạng thái ghi nhận chưa xong để cron làm lại
      expect(h.checklists).toHaveLength(0);
      expect(h.orders[0].post_create_state?.checklist_done).toBe(false);
      expect(h.orders[0].post_create_state?.log_done).toBe(false);
    });
  });

  describe('manual visibility and retry (POST-CREATE-ATTENTION)', () => {
    const attnOrderData = {
      customer_id: 1,
      assigned_to_id: 99,
      user_id: 7,
      username: 'nhanvien.demo',
      items: [{ sku: 'SKU-01', quantity: 1, unit_price: 50000 }],
    };

    async function failedOrder(notifyImpl: jest.Mock) {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const h = createHarness({ notifyImpl });
      await h.service.createOrder(attnOrderData);
      expect(h.orders[0].post_create_status).toBe('FAILED');
      return h;
    }

    it('retries a NEEDS_ATTENTION order immediately: attempts reset to 1, COMPLETED on success', async () => {
      let fail = true;
      const notify = jest.fn(async () => {
        if (fail) throw new Error('Kênh thông báo lỗi');
        return {};
      });
      const h = await failedOrder(notify);
      h.orders[0].post_create_status = 'NEEDS_ATTENTION';
      h.orders[0].post_create_attempts = SalesService.POST_CREATE_MAX_ATTEMPTS;
      fail = false;

      const res = await h.service.retryPostCreateOrderEffects(h.orders[0].id);
      expect(res).toEqual({ id: h.orders[0].id, post_create_status: 'COMPLETED', post_create_attempts: 1, post_create_error: null });
      expect(h.orders[0].post_create_status).toBe('COMPLETED');
      expect(h.orders[0].post_create_attempts).toBe(1);
      expect(h.orders[0].post_create_error).toBeNull();
      // log đã thành công lần đầu, không ghi trùng
      expect(h.systemService.logAction).toHaveBeenCalledTimes(1);
    });

    it('a retry that fails again goes back to FAILED with 1 attempt so the cron keeps retrying later, not right away', async () => {
      const notify = jest.fn(async () => {
        throw new Error('Kênh thông báo lỗi');
      });
      const h = await failedOrder(notify);
      h.orders[0].post_create_attempts = 4;

      const res = await h.service.retryPostCreateOrderEffects(h.orders[0].id);
      expect(res.post_create_status).toBe('FAILED');
      expect(res.post_create_attempts).toBe(1);
      expect(h.orders[0].post_create_attempts).toBe(1);
      expect(h.orders[0].post_create_error).toContain('Kênh thông báo lỗi');
      // Mốc thời gian vừa đặt nằm trong cửa sổ: cron chưa nhận lại ngay
      expect(await h.service.retryPendingPostCreateOrderEffects()).toEqual({ processed: 0, succeeded: 0, failed: 0 });
    });

    it.each(['RUNNING', 'COMPLETED', 'PENDING'])('rejects retry with 409 when post_create_status is %s', async (status) => {
      const h = await failedOrder(jest.fn(async () => { throw new Error('x'); }));
      h.orders[0].post_create_status = status;
      h.orders[0].post_create_attempts = 3;
      await expect(h.service.retryPostCreateOrderEffects(h.orders[0].id)).rejects.toMatchObject({ status: 409 });
      expect(h.orders[0].post_create_status).toBe(status);
      expect(h.orders[0].post_create_attempts).toBe(3);
    });

    it('returns 409 when another run claims the order between read and claim (no double run)', async () => {
      const notify = jest.fn(async () => { throw new Error('x'); });
      const h = await failedOrder(notify);
      const origUpdate = h.orderRepo.update;
      h.orderRepo.update = jest.fn(async (criteria: any, patch: any) => {
        h.orders[0].post_create_status = 'RUNNING'; // cron/người khác vừa nhận
        return origUpdate(criteria, patch);
      });
      const calls = notify.mock.calls.length;
      await expect(h.service.retryPostCreateOrderEffects(h.orders[0].id)).rejects.toMatchObject({ status: 409 });
      expect(notify.mock.calls.length).toBe(calls);
    });

    it('returns 409 when the cron ran in between and left the order FAILED again (no repeat of finished effects)', async () => {
      const notify = jest.fn(async () => { throw new Error('x'); });
      const h = await failedOrder(notify);
      h.orders[0].post_create_attempts = 4;
      const origUpdate = h.orderRepo.update;
      h.orderRepo.update = jest.fn(async (criteria: any, patch: any) => {
        // cron vừa chạy xong một lượt: vẫn FAILED nhưng số lần chạy đã tăng
        h.orders[0].post_create_attempts = 5;
        return origUpdate(criteria, patch);
      });
      const calls = notify.mock.calls.length;
      await expect(h.service.retryPostCreateOrderEffects(h.orders[0].id)).rejects.toMatchObject({ status: 409 });
      expect(notify.mock.calls.length).toBe(calls);
      expect(h.orders[0].post_create_status).toBe('FAILED');
    });

    it('returns 404 for an unknown order', async () => {
      const h = createHarness();
      await expect(h.service.retryPostCreateOrderEffects(999)).rejects.toMatchObject({ status: 404 });
    });

    it('lists FAILED/NEEDS_ATTENTION orders with only tracking columns, capped', async () => {
      const h = createHarness();
      const calls: Record<string, any[]> = {};
      const qb: any = {};
      for (const m of ['select', 'where', 'andWhere', 'orderBy', 'addOrderBy', 'take']) {
        qb[m] = jest.fn((...args: any[]) => { calls[m] = args; return qb; });
      }
      qb.getManyAndCount = jest.fn(async () => [[{
        id: 5, order_code: 'SO-DEMO-05', status: 'SO_PENDING', post_create_status: 'NEEDS_ATTENTION',
        post_create_attempts: '10', post_create_last_attempt_at: null, post_create_error: 'x', order_date: null,
        customer_name: 'Khách hàng Demo 01',
      }], 1]);
      h.orderRepo.createQueryBuilder = jest.fn(() => qb);

      const res = await h.service.listPostCreateAttentionOrders(null);
      expect(calls.where[1]).toEqual({ attnStatuses: ['FAILED', 'NEEDS_ATTENTION'] });
      expect(calls.take[0]).toBe(SalesService.POST_CREATE_ATTENTION_LIMIT);
      expect(calls.select[0]).not.toContain('owner.customer_name');
      expect(res).toEqual({
        total: 1,
        items: [{
          id: 5, order_code: 'SO-DEMO-05', status: 'SO_PENDING', post_create_status: 'NEEDS_ATTENTION',
          post_create_attempts: 10, post_create_last_attempt_at: null, post_create_error: 'x', order_date: null,
        }],
      });
      expect(qb.andWhere).not.toHaveBeenCalled();
    });
  });
});
