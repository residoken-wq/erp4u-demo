import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SalesOrderStatus } from '../sales-order.entity';
import { SalesReturnService } from '../sales-return.service';

function makeSalesReturnService(overrides: Record<string, any> = {}) {
  const base: any = {
    logger: { warn: jest.fn(), log: jest.fn(), error: jest.fn() },
    returnRepo: {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    },
    returnItemRepo: {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    },
    orderRepo: { findOne: jest.fn() },
    orderItemRepo: { find: jest.fn().mockResolvedValue([]) },
    deliveryRepo: { find: jest.fn().mockResolvedValue([]) },
    allocationRepo: { find: jest.fn().mockResolvedValue([]) },
    stockLineRepo: { find: jest.fn().mockResolvedValue([]), save: jest.fn(async (d) => d) },
    productRepo: { find: jest.fn().mockResolvedValue([]) },
    sourceService: {
      getReturnableSummary: jest.fn(),
      reconstructLegacyIssuesForOrder: jest.fn(),
    },
    settlementRepo: {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    },
    vatLinkRepo: {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (d) => d),
    },
    financeService: undefined,
    customersService: undefined,
    easyInvoiceService: undefined,
    permCache: undefined,
    systemService: undefined,
    notificationsService: undefined,
  };
  return Object.assign(Object.create(SalesReturnService.prototype), base, overrides) as SalesReturnService;
}

describe('SalesReturnService (cov18 rejection & boundary cases)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('getReturnWindowDays falls back to default when systemService is missing, blank, invalid, or throws', async () => {
    const noSys = makeSalesReturnService();
    expect(await noSys.getReturnWindowDays()).toBe(30);

    const sys = { getValue: jest.fn() };
    const svc = makeSalesReturnService({ systemService: sys });

    sys.getValue.mockResolvedValueOnce('');
    expect(await svc.getReturnWindowDays()).toBe(30);

    sys.getValue.mockResolvedValueOnce('-5');
    expect(await svc.getReturnWindowDays()).toBe(30);

    sys.getValue.mockResolvedValueOnce('0');
    expect(await svc.getReturnWindowDays()).toBe(0);

    sys.getValue.mockResolvedValueOnce('14');
    expect(await svc.getReturnWindowDays()).toBe(14);

    sys.getValue.mockRejectedValueOnce(new Error('db err'));
    expect(await svc.getReturnWindowDays()).toBe(30);
  });

  it('getReturnableForOrder reports ineligible reasons for QUOTATION, CANCELLED, and exhausted quantity', async () => {
    const orderRepo = { findOne: jest.fn() };
    const sourceService = {
      getReturnableSummary: jest.fn(),
      reconstructLegacyIssuesForOrder: jest.fn(),
    };
    const svc = makeSalesReturnService({ orderRepo, sourceService });

    orderRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.getReturnableForOrder(999)).rejects.toThrow(NotFoundException);

    orderRepo.findOne.mockResolvedValueOnce({ id: 1, order_code: 'SO-01', status: SalesOrderStatus.QUOTATION });
    sourceService.getReturnableSummary.mockResolvedValueOnce({
      has_issue_snapshots: false,
      total_issued_quantity: 0,
      total_returnable_quantity: 0,
      issue_groups: [],
    });
    const qRes = await svc.getReturnableForOrder(1);
    expect(qRes.eligible).toBe(false);
    expect(qRes.ineligible_reason).toMatch(/Báo giá/);

    orderRepo.findOne.mockResolvedValueOnce({ id: 2, order_code: 'SO-02', status: SalesOrderStatus.CANCELLED });
    sourceService.getReturnableSummary.mockResolvedValueOnce({
      has_issue_snapshots: false,
      total_issued_quantity: 0,
      total_returnable_quantity: 0,
      issue_groups: [],
    });
    const cRes = await svc.getReturnableForOrder(2);
    expect(cRes.eligible).toBe(false);
    expect(cRes.ineligible_reason).toMatch(/đã hủy/);

    orderRepo.findOne.mockResolvedValueOnce({ id: 3, order_code: 'SO-03', status: SalesOrderStatus.DELIVERED });
    sourceService.getReturnableSummary.mockResolvedValueOnce({
      has_issue_snapshots: true,
      total_issued_quantity: 5,
      total_returnable_quantity: 0,
      issue_groups: [],
    });
    const fullRes = await svc.getReturnableForOrder(3);
    expect(fullRes.eligible).toBe(false);
    expect(fullRes.ineligible_reason).toMatch(/đã trả hết/);
  });

  it('createDraft rejects empty reason and conflicting request_key, and returns existing on matching fingerprint', async () => {
    const returnRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };
    const svc = makeSalesReturnService({ returnRepo });

    await expect(
      svc.createDraft(1, { reason: '   ', items: [{ issue_group_key: 'G1', requested_quantity: 1 }] }),
    ).rejects.toThrow(BadRequestException);

    returnRepo.findOne.mockResolvedValueOnce({
      id: 10,
      sales_order_id: 1,
      request_key: 'RK-1',
      items: [{ issue_group_key: 'G1', requested_quantity: 2 }],
    });
    const idempotent = await svc.createDraft(1, {
      request_key: 'RK-1',
      reason: 'Khách hàng Test 01 đổi mẫu',
      items: [{ issue_group_key: 'G1', requested_quantity: 2 }],
    });
    expect(idempotent.id).toBe(10);

    returnRepo.findOne.mockResolvedValueOnce({
      id: 10,
      sales_order_id: 1,
      request_key: 'RK-1',
      items: [{ issue_group_key: 'G1', requested_quantity: 2 }],
    });
    await expect(
      svc.createDraft(1, {
        request_key: 'RK-1',
        reason: 'Khách hàng Test 01 đổi mẫu',
        items: [{ issue_group_key: 'G1', requested_quantity: 5 }],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('updateDraft & deleteDraft enforce existence, DRAFT status, and non-empty reason', async () => {
    const returnRepo = { findOne: jest.fn(), save: jest.fn(async (d) => d), delete: jest.fn() };
    const returnItemRepo = { delete: jest.fn(), create: jest.fn((d) => d), save: jest.fn(async (d) => d) };
    const orderRepo = { findOne: jest.fn().mockResolvedValue({ id: 1, order_code: 'SO-01', status: SalesOrderStatus.DELIVERED }) };
    const sourceService = {
      getReturnableSummary: jest.fn().mockResolvedValue({
        has_issue_snapshots: true,
        total_issued_quantity: 10,
        total_returnable_quantity: 10,
        issue_groups: [],
      }),
    };
    const svc = makeSalesReturnService({ returnRepo, returnItemRepo, orderRepo, sourceService });

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.updateDraft(1, 99, { reason: 'ok' })).rejects.toThrow(NotFoundException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 5, sales_order_id: 1, status: 'APPROVED' });
    await expect(svc.updateDraft(1, 5, { reason: 'ok' })).rejects.toThrow(ConflictException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 5, sales_order_id: 1, status: 'DRAFT', items: [] });
    await expect(svc.updateDraft(1, 5, { reason: '   ' })).rejects.toThrow(BadRequestException);

    returnRepo.findOne.mockResolvedValueOnce({
      id: 5,
      sales_order_id: 1,
      status: 'DRAFT',
      return_code: 'TH-01',
      target_warehouse_code: 'KHO_TP',
      items: [],
    });
    const updated = await svc.updateDraft(1, 5, { reason: 'Đổi size', note: 'Ghi chú', target_warehouse_code: 'KHO_LOI' });
    expect(updated.target_warehouse_code).toBe('KHO_LOI');
    expect(updated.reason).toBe('Đổi size');

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.deleteDraft(1, 99)).rejects.toThrow(NotFoundException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 5, sales_order_id: 1, status: 'PENDING_APPROVAL' });
    await expect(svc.deleteDraft(1, 5)).rejects.toThrow(ConflictException);
  });

  it('submitReturn, rejectReturn, and cancelReturn enforce status, reason, and permission checks', async () => {
    const returnRepo = { findOne: jest.fn(), save: jest.fn(async (d) => d) };
    const returnItemRepo = { find: jest.fn().mockResolvedValue([]), save: jest.fn() };
    const permCache = { hasAny: jest.fn().mockResolvedValue(false) };
    const svc = makeSalesReturnService({ returnRepo, returnItemRepo, permCache });

    // submitReturn guards (header được khóa không kèm relation; dòng hàng nạp riêng)
    jest.spyOn(svc as any, 'ensureOrderAndSummary').mockResolvedValue({ order: { id: 1 }, summary: { issue_groups: [] } });
    jest.spyOn(svc as any, 'assertOrderEligibleForReturn').mockReturnValue(undefined);
    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.submitReturn(1, 99)).rejects.toThrow(NotFoundException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'APPROVED' });
    await expect(svc.submitReturn(1, 1)).rejects.toThrow(ConflictException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'DRAFT', reason: ' ' });
    returnItemRepo.find.mockResolvedValueOnce([{}]);
    await expect(svc.submitReturn(1, 1)).rejects.toThrow(BadRequestException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'DRAFT', reason: 'Hàng lỗi' });
    returnItemRepo.find.mockResolvedValueOnce([]);
    await expect(svc.submitReturn(1, 1)).rejects.toThrow(BadRequestException);

    // rejectReturn guards
    await expect(
      svc.rejectReturn(1, 1, { reject_reason: 'Sai số' }, { id: 1, group_id: 2 }),
    ).rejects.toThrow(ForbiddenException);

    permCache.hasAny.mockResolvedValue(true);
    await expect(
      svc.rejectReturn(1, 1, { reject_reason: '  ' }, { id: 1, group_id: 2 }),
    ).rejects.toThrow(BadRequestException);

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.rejectReturn(1, 99, { reject_reason: 'Không đạt' }, { id: 1, group_id: 2 })).rejects.toThrow(
      NotFoundException,
    );

    returnRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'DRAFT' });
    await expect(svc.rejectReturn(1, 1, { reject_reason: 'Không đạt' }, { id: 1, group_id: 2 })).rejects.toThrow(
      ConflictException,
    );

    // cancelReturn guards
    await expect(svc.cancelReturn(1, 1, { cancel_reason: '  ' })).rejects.toThrow(BadRequestException);

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.cancelReturn(1, 99, { cancel_reason: 'Hủy' })).rejects.toThrow(NotFoundException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'RECEIVED' });
    await expect(svc.cancelReturn(1, 1, { cancel_reason: 'Hủy' })).rejects.toThrow(ConflictException);
  });

  it('listAll, listForFinance, listByOrder, and getDetail query and enrich returns', async () => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([
        { id: 1, return_code: 'TH-01', customer_id: 5, order_code: 'SO-01', customer_name: 'Khách hàng Test 01' },
      ]),
    };
    const returnRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(qb),
      find: jest.fn().mockResolvedValue([
        { id: 1, return_code: 'TH-01', order_code: 'SO-01', customer_name: 'Khách hàng Test 01', customer_id: null },
      ]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    const settlementRepo = {
      find: jest.fn().mockResolvedValue([
        { sales_return_id: 1, status: 'SETTLED', amount: 50000, receivable_offset_amount: 0 },
      ]),
    };
    const vatLinkRepo = {
      find: jest.fn().mockResolvedValue([
        { sales_return_id: 1, handling_status: 'NEEDS_ACTION' },
      ]),
    };
    const svc = makeSalesReturnService({ returnRepo, settlementRepo, vatLinkRepo });

    const all = await svc.listAll({ status: 'RECEIVED', sales_order_id: 10, search: 'TH-01' });
    expect(qb.andWhere).toHaveBeenCalledTimes(3);
    expect((all[0] as any).settlement_status).toBe('SETTLED');
    expect((all[0] as any).has_pending_vat).toBe(true);
    expect((all[0] as any).can_credit_customer).toBe(true);

    const forFin = await svc.listForFinance({ search: 'khách hàng test' });
    expect(forFin).toHaveLength(1);
    expect((forFin[0] as any).can_credit_customer).toBe(false);

    const byOrder = await svc.listByOrder(10);
    expect(byOrder).toHaveLength(1);

    await expect(svc.getDetail(999, 10)).rejects.toThrow(NotFoundException);
  });

  it('settleReturn, handleReturnVat, getOrderReturnFinancialSummary, and getSalesReversalBalance enforce guards', async () => {
    const settlementRepo = { findOne: jest.fn(), find: jest.fn().mockResolvedValue([]), create: jest.fn((d) => d), save: jest.fn() };
    const returnRepo = { findOne: jest.fn(), find: jest.fn().mockResolvedValue([]) };
    const orderRepo = { findOne: jest.fn() };
    const vatLinkRepo = { find: jest.fn().mockResolvedValue([]) };
    const permCache = { hasAny: jest.fn().mockResolvedValue(true) };
    const svc = makeSalesReturnService({ settlementRepo, returnRepo, orderRepo, vatLinkRepo, permCache });

    settlementRepo.findOne.mockResolvedValueOnce({ sales_return_id: 88, request_key: 'RK-USED' });
    await expect(
      svc.settleReturn(1, { settlement_type: 'REFUND', request_key: 'RK-USED' }, { id: 1, group_id: 1 }),
    ).rejects.toThrow(ConflictException);

    settlementRepo.findOne.mockResolvedValueOnce(null);
    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      svc.settleReturn(1, { settlement_type: 'REFUND' }, { id: 1, group_id: 1 }),
    ).rejects.toThrow(NotFoundException);

    // Status != RECEIVED
    returnRepo.findOne.mockResolvedValue({ id: 2, sales_order_id: 10, status: 'APPROVED', return_code: 'TH-02' });
    orderRepo.findOne.mockResolvedValue({ id: 10, order_code: 'SO-10' });
    await expect(
      svc.settleReturn(2, { settlement_type: 'REFUND' }, { id: 1, group_id: 1 }),
    ).rejects.toThrow(ConflictException);

    // handleReturnVat missing return & missing link
    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.handleReturnVat(99, { action_type: 'DELETE_DRAFT' }, { id: 1, group_id: 1 })).rejects.toThrow(
      NotFoundException,
    );

    returnRepo.findOne.mockResolvedValue({ id: 3, sales_order_id: 10, status: 'RECEIVED' });
    orderRepo.findOne.mockResolvedValue({ id: 10, order_code: 'SO-10', items: [] });
    vatLinkRepo.find.mockResolvedValueOnce([]);
    await expect(svc.handleReturnVat(3, { action_type: 'DELETE_DRAFT' }, { id: 1, group_id: 1 })).rejects.toThrow(
      NotFoundException,
    );

    // Financial summary empty & not found
    expect(await svc.getOrderReturnFinancialSummaryMap([])).toEqual(new Map());
    orderRepo.findOne.mockResolvedValueOnce(null);
    expect(await svc.getOrderReturnFinancialSummary('SO-MISSING')).toEqual({
      returned_amount: 0,
      refunded_amount: 0,
      credited_amount: 0,
      reversed_cogs: 0,
    });

    // getSalesReversalBalance missing order
    orderRepo.findOne.mockResolvedValueOnce(null);
    await expect(svc.getSalesReversalBalance(999)).rejects.toThrow(NotFoundException);
  });
  it('submitReturn khóa đơn -> allocation -> phiếu nháp theo thứ tự cố định và kiểm lại trạng thái sau khóa', async () => {
    const calls: string[] = [];
    const header: any = { id: 7, sales_order_id: 1, status: 'DRAFT', reason: 'Hàng lỗi', return_code: 'RT-1', order_code: 'SO-1' };
    const returnRepo = {
      findOne: jest.fn(async (opts: any) => {
        calls.push(`return:${opts.lock?.mode ?? 'nolock'}`);
        return header;
      }),
      save: jest.fn(async (d) => d),
    };
    const returnItemRepo = { find: jest.fn().mockResolvedValue([]) };
    const allocationRepo = {
      find: jest.fn(async (opts: any) => {
        calls.push(`alloc:${opts.lock?.mode ?? 'nolock'}`);
        return [];
      }),
    };
    const svc = makeSalesReturnService({ returnRepo, returnItemRepo, allocationRepo });
    jest.spyOn(svc as any, 'ensureOrderAndSummary').mockImplementation(async (_id: number, _m: any, lock: boolean) => {
      calls.push(`order:${lock ? 'pessimistic_write' : 'nolock'}`);
      return { order: { id: 1 }, summary: { issue_groups: [] } };
    });
    jest.spyOn(svc as any, 'assertOrderEligibleForReturn').mockReturnValue(undefined);

    returnItemRepo.find.mockResolvedValueOnce([]);
    await expect(svc.submitReturn(1, 7)).rejects.toThrow(BadRequestException);
    expect(calls).toEqual(['order:pessimistic_write', 'alloc:pessimistic_write', 'return:pessimistic_write']);
  });

  it('submitReturn gửi trùng/đồng thời: lần sau thấy phiếu đã PENDING_APPROVAL sau khóa -> Conflict, chỉ lưu một lần', async () => {
    const header: any = { id: 7, sales_order_id: 1, status: 'DRAFT', reason: 'Hàng lỗi', return_code: 'RT-1', order_code: 'SO-1' };
    // Mô phỏng khóa hàng: lời gọi thứ hai chỉ chạy sau khi lời gọi thứ nhất xong transaction.
    let chain: Promise<unknown> = Promise.resolve();
    const returnRepo = {
      findOne: jest.fn(async () => header),
      save: jest.fn(async (d) => d),
    };
    const item = { sku: 'SKU-1', issue_group_key: 'G1', requested_quantity: 1 };
    const returnItemRepo = { find: jest.fn().mockResolvedValue([item]) };
    const allocationRepo = { find: jest.fn().mockResolvedValue([]) };
    const svc = makeSalesReturnService({
      returnRepo,
      returnItemRepo,
      allocationRepo,
      dataSource: {
        transaction: (work: any) => {
          const manager = {
            getRepository: (entity: any) =>
              ({ SalesReturn: returnRepo, SalesReturnItem: returnItemRepo, SalesIssueAllocation: allocationRepo })[entity?.name],
          };
          const run = chain.then(() => work(manager));
          chain = run.catch(() => undefined);
          return run;
        },
      },
    });
    jest.spyOn(svc as any, 'ensureOrderAndSummary').mockResolvedValue({
      order: { id: 1 },
      summary: { issue_groups: [{ issue_group_key: 'G1', is_combo: false, returnable_sold_quantity: 5 }] },
    });
    jest.spyOn(svc as any, 'assertOrderEligibleForReturn').mockReturnValue(undefined);
    jest.spyOn(svc as any, 'evaluatePolicyForGroups').mockResolvedValue({ is_overdue: false, window_days: 30 });
    jest.spyOn(svc as any, 'logActivity').mockResolvedValue(undefined);
    jest.spyOn(svc as any, 'notifyPermissionHolders').mockResolvedValue(undefined);

    const results = await Promise.allSettled([svc.submitReturn(1, 7, { id: 1 }), svc.submitReturn(1, 7, { id: 1 })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictException);
    expect(returnRepo.save).toHaveBeenCalledTimes(1);
    expect((svc as any).logActivity).toHaveBeenCalledTimes(1);
    expect((svc as any).notifyPermissionHolders).toHaveBeenCalledTimes(1);
  });
});
