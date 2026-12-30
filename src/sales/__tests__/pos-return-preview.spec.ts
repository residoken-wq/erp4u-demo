import { BadRequestException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { ConfirmPosReturnDto } from '../dto/pos-return-preview.dto';
import { SalesReturnController } from '../sales-return.controller';
import { todayVN } from '../../common/business-date';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { Product } from '../../products/product.entity';
import { SalesIssueAllocation } from '../sales-issue-allocation.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { SalesReturnItem } from '../sales-return-item.entity';
import { SalesReturnSettlement } from '../sales-return-settlement.entity';
import { SalesReturnStockLine } from '../sales-return-stock-line.entity';
import { SalesReturnVatLink } from '../sales-return-vat-link.entity';
import { SalesReturn } from '../sales-return.entity';
import { SalesReturnService } from '../sales-return.service';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';

describe('POS return lookup and preview', () => {
  const actor = { id: 1, groupId: 2 };
  const receipt = 'SO-2612-0001';

  function setup(options: {
    seller?: number;
    other?: boolean;
    create?: boolean;
    method?: string;
    pending?: boolean;
    accountType?: string;
    missingAccount?: boolean;
    cash?: number;
    vat?: boolean;
    consumed?: number;
    scopeEnabled?: boolean;
    allOwners?: boolean;
    shiftCashier?: number;
  } = {}) {
    const order = {
      id: 1,
      order_code: receipt,
      order_date: new Date(),
      order_source: 'POS',
      status: SalesOrderStatus.COMPLETED,
      assigned_to_id: options.seller ?? actor.id,
      pos_shift_id: options.shiftCashier === undefined ? undefined : 10,
      total_amount: 200,
      vat_invoice_data: options.vat ? [{ ikey: receipt, invoiceStatus: 1 }] : null,
      customer_name: 'Khách hàng Demo 01',
    };
    const group = {
      issue_group_key: 'demo', source_type: 'POS', returnable_sold_quantity: 2,
      sales_order_item_id: 7, sold_product_id: 8, sold_sku: 'DEMO',
      components: [{ warehouse_code: 'KHO_TP' }],
    };
    const findOne = jest.fn().mockResolvedValue(order);
    const permCache = {
      hasAny: jest.fn((_group, [rule]) => {
        if (rule.module === 'POS_RETURN_OTHER') return options.other ?? false;
        if (rule.module === 'POS_RETURN') return options.create ?? true;
        if (rule.module === 'SALES_SCOPE_ALL') return options.allOwners ?? false;
        return true;
      }),
    };
    const service: SalesReturnService = Object.assign(Object.create(SalesReturnService.prototype), {
      permCache,
      ownerScope: new SalesOwnerScopeService(
        { getValue: async () => String(options.scopeEnabled ?? false) } as any, permCache as any,
      ),
      orderRepo: {
        findOne,
        manager: { getRepository: () => ({ findOneBy: async () => ({ cashier_id: options.shiftCashier }) }) },
      },
      orderItemRepo: { find: jest.fn().mockResolvedValue([{ id: 7, sku: 'DEMO', unit_price: 100, quantity: 2 }]) },
      sourceService: {
        getReturnableSummary: jest.fn().mockResolvedValue({
          issue_groups: [group],
          items: [{ sales_order_item_id: 7, returnable_quantity: 2, issue_groups: [group] }],
        }),
      },
      loadCumulativeReturnedByOrderItem: jest.fn(async () => new Map()),
      evaluatePolicyForGroups: jest.fn().mockResolvedValue({ is_overdue: false, window_days: 30 }),
      returnRepo: { find: jest.fn().mockResolvedValue([]) },
      settlementRepo: {
        find: jest.fn().mockResolvedValue(options.consumed
          ? [{ original_transaction_id: 9, amount: options.consumed }]
          : []),
      },
      financeService: {
        getTransactionsByRefCodes: jest.fn().mockResolvedValue([{
          id: 9, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES',
          reference_code: receipt, amount: options.pending ? 100 : 200, description: options.method === 'CASH' ? 'POS (TRANSFER)' : 'POS (CASH)',
          payment_method: options.method === '' ? null : options.method ?? 'CASH',
          cash_account_id: options.missingAccount ? null : 12,
          cash_account: options.missingAccount ? null : { id: 12, type: options.accountType ?? 'CASH' },
        }, ...(options.pending ? [{
          id: 10, type: 'INCOME', status: 'DRAFT', reference_type: 'SALES',
          reference_code: receipt, amount: 100, payment_method: 'BANK_QR',
        }] : [])]),
        assertPeriodOpenForDate: jest.fn().mockResolvedValue(todayVN()),
      },
      posShiftsService: {
        getCurrentShift: jest.fn().mockResolvedValue(options.cash === undefined
          ? { shift: null, summary: null }
          : { shift: { business_date: todayVN() }, summary: { expected_cash: 200, refund_available_cash: options.cash } }),
      },
    });
    return { service, findOne };
  }

  it('normalizes the internal QR, queries by exact POS code and returns minimal data', async () => {
    const { service, findOne } = setup({ cash: 200 });
    const result = await service.lookupPosReturn(' erp4u:pos:v1:so-2612-0001 ', actor);
    expect(findOne).toHaveBeenCalledWith({ where: { order_code: receipt, order_source: 'POS' } });
    expect(result).toMatchObject({
      order_code: receipt, eligible: true, refund_amount: 200,
      items: [{ order_item_id: 7, returnable_quantity: 2 }],
    });
    expect(result).not.toHaveProperty('customer_name');
    await expect(service.lookupPosReturn('https://example.com/' + receipt, actor)).rejects.toThrow(BadRequestException);
  });

  it('gates access to another seller and requires the POS return permission', async () => {
    await expect(setup({ seller: 3 }).service.lookupPosReturn(receipt, actor)).rejects.toThrow(NotFoundException);
    await expect(setup({ seller: 3, other: true }).service.lookupPosReturn(receipt, actor)).resolves.toMatchObject({ order_id: 1 });
    await expect(setup({ create: false }).service.lookupPosReturn(receipt, actor)).rejects.toThrow(ForbiddenException);
  });

  it('honors reassignment even for the original cashier, with a minimal POS exception', async () => {
    const options = { seller: 3, shiftCashier: actor.id, scopeEnabled: true, cash: 200 };
    const body = { receipt, items: [{ order_item_id: 7, quantity: 1 }] };
    const { service } = setup(options);
    await expect(service.lookupPosReturn(receipt, actor)).rejects.toThrow(NotFoundException);
    await expect(service.previewPosReturn(body, actor)).rejects.toThrow(NotFoundException);
    const exception = setup({ ...options, other: true }).service;
    for (const result of [await exception.lookupPosReturn(receipt, actor), await exception.previewPosReturn(body, actor)]) {
      expect(result).not.toHaveProperty('customer_name');
      expect(result).not.toHaveProperty('order_date');
      expect(result.items).toEqual([{ order_item_id: 7, sku: 'DEMO', returnable_quantity: 2 }]);
    }
    await expect(setup({ ...options, allOwners: true }).service.previewPosReturn(body, actor))
      .resolves.toMatchObject({ refund_amount: 100 });
  });

  it('prices the selected quantity and rejects over-returns or unrelated lines', async () => {
    const { service } = setup({ cash: 100 });
    const preview = (id: number, quantity: number) =>
      service.previewPosReturn({ receipt, items: [{ order_item_id: id, quantity }] }, actor);
    await expect(preview(7, 1)).resolves.toMatchObject({ eligible: true, refund_amount: 100 });
    await expect(preview(7, 3)).rejects.toThrow(BadRequestException);
    await expect(preview(8, 1)).rejects.toThrow(BadRequestException);
  });

  it.each([
    [{ pending: true, cash: 200 }, 'PENDING_TRANSFER'],
    [{ method: 'BANK_TRANSFER', cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ accountType: 'BANK', cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ missingAccount: true, cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ method: '', cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ consumed: 100, cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ vat: true, cash: 200 }, 'VAT_INVOICE'],
    [{}, 'NO_OPEN_SHIFT'],
    [{ cash: 199.99 }, 'INSUFFICIENT_SHIFT_CASH'],
  ] as const)('blocks an ineligible return for %j', async (options, reason) => {
    const { service } = setup(options);
    const result = await service.lookupPosReturn(receipt, actor);
    expect(result.eligible).toBe(false);
    expect(result.blocking_reasons).toContain(reason);
  });

  describe('confirm', () => {
    const request = {
      order_id: 1,
      pos_shift_id: 10,
      request_key: 'return-demo-1',
      reason: 'Demo return',
      items: [{ order_item_id: 7, quantity: 1 }],
    };

    function confirmationFixture(options: Parameters<typeof setup>[0] = {}) {
      const { service } = setup({ ...options, cash: options.cash ?? 200 });
      const dependencies = service as any;
      const newState = () => ({
        header: null as any,
        items: [] as any[],
        settlements: [] as any[],
        journals: [] as any[],
        stockQuantity: 0,
      });
      let committed = newState();
      const shift = { id: 10, cash_account_id: 12, business_date: todayVN() };
      const lockShift = jest.fn().mockResolvedValue({ shift, expectedCash: options.cash ?? 200 });
      dependencies.posShiftsService.lockOpenShiftForReturn = lockShift;
      let failRefund = false;
      const audit = jest.fn();
      dependencies.systemService = { logAction: audit };

      dependencies.dataSource = {
        transaction: async (work: (manager: any) => Promise<unknown>) => {
          const staged = structuredClone(committed);
          const repos = new Map<any, any>([
            [SalesReturn, {
              find: async ({ where, relations }: any = {}) => {
                const row = staged.header;
                if (!row || where?.created_by_user_id !== row.created_by_user_id ||
                  (typeof where.request_key === 'string' && where.request_key !== row.request_key) ||
                  (where.sales_order_id && where.sales_order_id !== row.sales_order_id)) return [];
                return [relations?.items ? { ...row, items: staged.items } : row];
              },
              findOne: async ({ where }: any) => {
                if (where.request_key && where.request_key !== staged.header?.request_key) return null;
                return staged.header;
              },
              create: (row: any) => row,
              save: async (row: any) => (staged.header = { ...row, id: 20 }),
            }],
            [SalesReturnItem, {
              create: (row: any) => row,
              find: async () => staged.items,
              save: async (rows: any[]) => (staged.items = rows.map((row) => ({ ...row, id: 21 }))),
            }],
            [SalesReturnSettlement, {
              create: (row: any) => row,
              find: async () => staged.settlements,
              save: async (rows: any[]) => (staged.settlements = rows),
            }],
            [SalesOrder, dependencies.orderRepo],
            [SalesOrderItem, dependencies.orderItemRepo],
            [SalesIssueAllocation, { find: async () => [] }],
            [SalesReturnStockLine, { find: async () => [] }],
            [SalesReturnVatLink, { find: async () => [] }],
            [Product, { find: async () => [] }],
          ]);
          const manager = {
            query: jest.fn(),
            getRepository: (entity: any) => repos.get(entity),
            staged,
          };
          const result = await work(manager);
          committed = staged;
          return result;
        },
      };
      dependencies.sourceService.calculateReturnCostReversal = jest.fn().mockResolvedValue({
        reversed_cost_total: 60,
        components: [{ component_product_id: 8, return_component_quantity: 1, allocation_id: 2 }],
      });
      dependencies.sourceService.recordReturnStockLines = jest.fn().mockResolvedValue([]);
      dependencies.inventoryService = {
        assertWarehouseInTx: jest.fn(),
        lockMastersInOrder: jest.fn(),
        lockStocksInOrder: jest.fn(),
        adjustStock: jest.fn(async (_action, _type, _id, quantity, _code, _note, _wh, _actor, manager) => {
          manager.staged.stockQuantity += quantity;
          return { id: 3 };
        }),
      };
      dependencies.financeService.lockTransactionPeriod = jest.fn();
      dependencies.financeService.syncSOPaymentStatus = jest.fn();
      dependencies.financeService.createTransaction = jest.fn(async (row, manager) => {
        if (failRefund && row.reference_type === 'SALES_RETURN_REFUND') {
          throw new Error('Demo refund write failed');
        }
        const journal = { ...row, id: 30 + manager.staged.journals.length };
        manager.staged.journals.push(journal);
        return journal;
      });
      return {
        service, lockShift, audit,
        getTransactions: dependencies.financeService.getTransactionsByRefCodes,
        state: () => committed,
        failRefund: () => { failRefund = true; },
        syncPayment: dependencies.financeService.syncSOPaymentStatus,
      };
    }

    it('recovers a recorded request through the pending route after the shift closes', async () => {
      const { service, lockShift } = confirmationFixture();
      const controller = new SalesReturnController(service);
      await expect(controller.pendingPosReturns(request.request_key, { user: actor })).resolves.toEqual([
        { request_key: request.request_key, recorded: false },
      ]);
      const result = await service.confirmPosReturn(request, actor);
      lockShift.mockRejectedValue(new Error('Shift closed'));
      await expect(controller.pendingPosReturns(request.request_key, { user: actor })).resolves.toEqual([
        { request_key: request.request_key, recorded: true, result: { ...result, replayed: true } },
      ]);
      await expect(controller.pendingPosReturns(request.request_key, { user: { ...actor, id: 999 } }))
        .resolves.toEqual([{ request_key: request.request_key, recorded: false }]);
      expect(lockShift).toHaveBeenCalledTimes(1);
    });

    it('requires confirmation for a new key with the same order lines and quantities', async () => {
      const { service, state } = confirmationFixture();
      await service.confirmPosReturn(request, actor);
      const another = { ...request, request_key: 'return-demo-2', reason: 'Another reason' };
      await expect(service.confirmPosReturn(another, actor)).rejects.toMatchObject({
        response: { message: 'POS_RETURN_DUPLICATE_INTENT', request_key: request.request_key },
      });
      expect(state().header.request_key).toBe(request.request_key);
      expect(state().stockQuantity).toBe(1);
    });

    it('accepts a generated request key and a Vietnamese reason through body validation', async () => {
      const pipe = new ValidationPipe({ transform: true });
      const meta = { type: 'body', metatype: ConfirmPosReturnDto } as const;
      await expect(pipe.transform({
        ...request, reason: 'Khách đổi ý', expected_refund_amount: 100,
      }, meta)).resolves.toMatchObject({ request_key: request.request_key, reason: 'Khách đổi ý' });
      await expect(pipe.transform({ ...request, reason: '  ' }, meta)).rejects.toThrow(BadRequestException);
    });

    it('rejects a changed refund amount before writing stock or payment', async () => {
      const { service, state } = confirmationFixture();
      await expect(service.confirmPosReturn({ ...request, expected_refund_amount: 90 }, actor))
        .rejects.toThrow('POS_RETURN_AMOUNT_CHANGED');
      expect(state()).toEqual({ header: null, items: [], settlements: [], journals: [], stockQuantity: 0 });
    });

    it('receives into stock, reverses original cost and settles via the current cash drawer', async () => {
      const { service, state, syncPayment } = confirmationFixture({ method: 'CASH' });
      await expect(service.confirmPosReturn(request, actor)).resolves.toMatchObject({
        return_id: 20, pos_shift_id: 10, status: 'COMPLETED',
        refund_amount: 100, refund_transaction_ids: [31],
      });
      expect(state().stockQuantity).toBe(1);
      expect(state().journals).toMatchObject([
        { reference_type: 'SALES_RETURN_COGS_REVERSAL', amount: 60 },
        {
          reference_type: 'SALES_RETURN_REFUND', type: 'EXPENSE', status: 'COMPLETED',
          amount: 100, pos_shift_id: 10, cash_account_id: 12,
        },
      ]);
      expect(state().journals[0].date).toBe(state().journals[1].date);
      expect(state().settlements).toMatchObject([
        { original_transaction_id: 9, refund_transaction_id: 31, payment_method: 'CASH' },
      ]);
      expect(syncPayment).toHaveBeenCalledWith(receipt, expect.objectContaining({ staged: state() }));
    });

    it('replays a committed request even after the shift closes', async () => {
      const { service, state, lockShift, audit } = confirmationFixture();
      const result = await service.confirmPosReturn(request, actor);
      lockShift.mockRejectedValue(new Error('NO_OPEN_SHIFT'));
      expect(result).not.toHaveProperty('replayed');
      await expect(service.confirmPosReturn(request, actor)).resolves.toEqual({ ...result, replayed: true });
      expect(lockShift).toHaveBeenCalledTimes(1);
      expect(audit).toHaveBeenCalledTimes(1);
      expect(state().journals).toHaveLength(2);
    });

    it('checks current order access when replaying after the override permission is revoked', async () => {
      const options = { seller: 3, other: true };
      const { service, lockShift, state } = confirmationFixture(options);
      const permissions = (service as any).permCache.hasAny;
      await service.confirmPosReturn(request, actor);
      permissions.mockImplementation((_group, [rule]) => rule.module !== 'POS_RETURN_OTHER');
      await expect(service.confirmPosReturn(request, actor)).rejects.toThrow(NotFoundException);
      expect(lockShift).toHaveBeenCalledTimes(1);
      expect(state().journals).toHaveLength(2);
    });

    it('returns HTTP 409 for a changed payload under an existing key', async () => {
      const { service, state } = confirmationFixture();
      await service.confirmPosReturn(request, actor);
      await expect(service.confirmPosReturn({ ...request, reason: 'Different reason' }, actor))
        .rejects.toMatchObject({ status: 409 });
      expect(state().journals).toHaveLength(2);
    });

    it('rolls back stock and cost reversal when the expense write fails', async () => {
      const { service, state, failRefund, audit } = confirmationFixture();
      failRefund();
      await expect(service.confirmPosReturn(request, actor)).rejects.toThrow('Demo refund write failed');
      expect(state()).toEqual({ header: null, items: [], settlements: [], journals: [], stockQuantity: 0 });
      expect(audit).not.toHaveBeenCalled();
    });

    it.each([
      [{ pending: true }, 'PENDING_TRANSFER'],
      [{ cash: 99 }, 'INSUFFICIENT_SHIFT_CASH'],
      [{ vat: true }, 'VAT_INVOICE'],
      [{ accountType: 'BANK' }, 'INELIGIBLE_CASH_RECEIPT'],
      [{ method: '' }, 'INELIGIBLE_CASH_RECEIPT'],
    ] as const)('rechecks eligibility before writing %j', async (options, blockingReason) => {
      const { service, state, getTransactions } = confirmationFixture(options);
      await expect(service.confirmPosReturn(request, actor)).rejects.toMatchObject({
        response: { blocking_reasons: expect.arrayContaining([blockingReason]) },
      });
      expect(state().header).toBeNull();
      expect(state().journals).toHaveLength(0);
      expect(getTransactions).toHaveBeenCalledWith([receipt], expect.anything(), {
        includeOrderAllocations: true, forPosRefund: true,
      });
    });

    it('stops before posting when closing the shift wins', async () => {
      const { service, state, lockShift } = confirmationFixture();
      lockShift.mockRejectedValue(new Error('NO_OPEN_SHIFT'));
      await expect(service.confirmPosReturn(request, actor)).rejects.toThrow('NO_OPEN_SHIFT');
      expect(state().header).toBeNull();
      expect(state().stockQuantity).toBe(0);
      expect(state().journals).toHaveLength(0);
    });
  });
});
