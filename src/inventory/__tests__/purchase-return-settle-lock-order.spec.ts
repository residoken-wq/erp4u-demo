import { BadRequestException } from '@nestjs/common';
import { PurchaseReturnsService } from '../purchase-returns.service';

describe('PurchaseReturnsService.settleReturn — lock order', () => {
  it('locks the supplier first, then all related POs in one ascending query, before source documents', async () => {
    const calls: Array<{ step: string; args?: any }> = [];
    const snapshot = {
      id: 1, po_id: 20, supplier_id: 7, status: 'STOCK_CONFIRMED', settlement_method: 'DEBT_OFFSET',
      goods_receipt_id: 40, goods_issue_id: null, items: [{ id: 1, child_po_id: 30 }],
    };
    const repos: Record<string, any> = {
      PurchaseReturn: { findOne: jest.fn(async () => snapshot) },
      PurchaseReturnItem: { find: jest.fn(async () => []) },
      Supplier: {
        findOne: jest.fn(async (opts: any) => {
          calls.push({ step: opts.lock ? 'supplier:lock' : 'supplier:read', args: opts.where });
          return { id: 7 };
        }),
      },
      PurchaseOrder: {
        find: jest.fn(async (opts: any) => {
          if (!opts.lock) {
            calls.push({ step: 'po:read' });
            return [{ id: 20, parent_po_id: null }, { id: 30, parent_po_id: 20 }, { id: 5, parent_po_id: null }];
          }
          calls.push({ step: 'po:lock', args: opts });
          return [];
        }),
      },
    };
    const manager = { getRepository: (entity: any) => repos[entity?.name] };
    const sentinel = new Error('stop-after-source-locks');
    const service: any = Object.assign(Object.create(PurchaseReturnsService.prototype), {
      runInTransaction: (work: any) => work(manager),
      lockSourceParents: jest.fn(async () => {
        calls.push({ step: 'source-parents' });
        throw sentinel;
      }),
    });

    await expect(service.settleReturn(1, {})).rejects.toBe(sentinel);

    expect(calls.map((c) => c.step)).toEqual(['supplier:lock', 'po:read', 'po:read', 'po:lock', 'source-parents']);
    expect(calls[0].args).toEqual({ id: 7 });
    const lockCall = calls.find((c) => c.step === 'po:lock')!.args;
    expect(lockCall.where.id.value).toEqual([5, 20, 30]);
    expect(lockCall.order).toEqual({ id: 'ASC' });
    expect(lockCall.lock).toEqual({ mode: 'pessimistic_write' });
    expect(repos.PurchaseOrder.find).toHaveBeenCalledTimes(3);
  });

  it('does not lock other supplier POs for cash refund settlement', async () => {
    const lockCalls: any[] = [];
    const repos: Record<string, any> = {
      PurchaseReturn: {
        findOne: jest.fn(async () => ({
          id: 2, po_id: 20, supplier_id: 7, status: 'STOCK_CONFIRMED', settlement_method: 'CASH_REFUND', items: [],
        })),
      },
      Supplier: { findOne: jest.fn(async () => ({ id: 7 })) },
      PurchaseOrder: {
        find: jest.fn(async (opts: any) => {
          if (opts.lock) lockCalls.push(opts);
          return [{ id: 20, parent_po_id: null }];
        }),
      },
    };
    const manager = { getRepository: (entity: any) => repos[entity?.name] };
    const sentinel = new Error('stop');
    const service: any = Object.assign(Object.create(PurchaseReturnsService.prototype), {
      runInTransaction: (work: any) => work(manager),
      lockSourceParents: jest.fn(async () => { throw sentinel; }),
    });

    await expect(service.settleReturn(2, {})).rejects.toBe(sentinel);
    const readWhere = repos.PurchaseOrder.find.mock.calls[0][0].where;
    expect(readWhere).toHaveLength(1);
    expect(readWhere[0].id.value).toEqual([20]);
    expect(lockCalls[0].where.id.value).toEqual([20]);
  });

  it.each([
    ['settleReturn', { status: 'STOCK_CONFIRMED', settlement_method: 'DEBT_OFFSET' }],
    ['convertRefundToDebtOffset', { status: 'COMPLETED', settlement_method: 'CASH_REFUND' }],
  ])('%s khoá kỳ kế toán trước NCC, kỳ đã khoá chưa báo lỗi khi chưa ghi sổ', async (method, state) => {
    const steps: string[] = [];
    const repos: Record<string, any> = {
      PurchaseReturn: { findOne: jest.fn(async () => ({ id: 3, po_id: 20, supplier_id: 7, items: [], ...state })) },
      PurchaseReturnItem: {},
      Supplier: { findOne: jest.fn(async () => { steps.push('supplier'); return { id: 7 }; }) },
      PurchaseOrder: { find: jest.fn(async () => [{ id: 20, parent_po_id: null }]) },
    };
    const sentinel = new Error('stop');
    const service: any = Object.assign(Object.create(PurchaseReturnsService.prototype), {
      runInTransaction: (work: any) => work({ getRepository: (entity: any) => repos[entity?.name] }),
      financeService: {
        assertPeriodOpenForDate: jest.fn(async () => { steps.push('period'); throw new BadRequestException('Kỳ đã khoá'); }),
      },
      lockSourceParents: jest.fn(async () => { throw sentinel; }),
    });

    await expect(service[method](3, {})).rejects.toBe(sentinel);
    expect(steps).toEqual(['period', 'supplier']);
  });
});
