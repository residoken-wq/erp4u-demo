import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InventoryAdjustmentRequestsService } from '../inventory-adjustment-requests.service';
import { InventoryAdjustmentRequest } from '../entities/inventory-adjustment-request.entity';
import {
  InventoryVoucher,
  InventoryVoucherStatus,
  InventoryVoucherType,
} from '../entities/inventory-voucher.entity';
import { InventoryVoucherItem } from '../entities/inventory-voucher-item.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { COMBO_STOCK_ADJUST_ERROR } from '../inventory-lock.helper';
import { AccountingPeriodService } from '../../finance/accounting-periods.service';
import { FinanceService } from '../../finance/finance.service';
import { Transaction } from '../../finance/transaction.entity';

interface HarnessOptions {
  flag?: string | null;
  flagError?: boolean;
  products?: any[];
  materials?: any[];
  stocks?: any[];
  stocktakeVouchers?: Partial<InventoryVoucher>[];
  stocktakeLines?: object[];
  accountingPeriodService?: AccountingPeriodService;
}

function createHarness(opts: HarnessOptions | string | null = {}) {
  const o: HarnessOptions = typeof opts === 'string' || opts === null ? { flag: opts as string | null } : opts;
  const rows: any[] = [];
  const locks: string[] = [];
  let nextId = 1;
  const repo: any = {
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (e: any) => {
      if (!e.id) {
        e.id = nextId++;
        rows.push(e);
        return e;
      }
      const i = rows.findIndex((r) => r.id === e.id);
      rows[i] = { ...rows[i], ...e };
      return rows[i];
    }),
    find: jest.fn(async ({ where }: any) => rows.filter((r) => !where?.status || r.status === where.status)),
    findOne: jest.fn(async ({ where, lock }: any) => {
      if (lock) locks.push('request');
      if (where.client_request_id !== undefined) {
        return rows.find((r) => r.client_request_id === where.client_request_id) ?? null;
      }
      return rows.find((r) => r.id === where.id) ?? null;
    }),
  };
  const products = o.products ?? [{ id: 5, product_type: 'SIMPLE' }];
  const materials = o.materials ?? [{ id: 5, code: 'NPL-TEST-05' }];
  const stocks = o.stocks ?? [];
  const byId = (list: any[]) => ({ findOne: jest.fn(async ({ where }: any) => list.find((x) => x.id === where.id) ?? null) });
  const matchStock = (w: any) => (s: any) =>
    s.warehouse_code === w.warehouse_code && s.item_type === w.item_type && Number(s.item_id) === Number(w.item_id);
  const stockRepo: any = {
    findOne: jest.fn(async ({ where }: any) => stocks.find(matchStock(where)) ?? null),
    find: jest.fn(async ({ where }: any) => stocks.filter((s) => (where as any[]).some((w) => matchStock(w)(s)))),
  };
  const matchingRepo = (records: object[]) => ({
    findOne: async ({ where, lock }: { where: Record<string, unknown>; lock?: unknown }) => {
      if (lock) locks.push('voucher');
      return records.find((record) => Object.entries(where).every(([key, value]) => record[key] === value)) ?? null;
    },
  });
  const transactionRepo = {
    create: (data: Partial<Transaction>) => ({ ...data }),
    save: jest.fn(async (data: Partial<Transaction>) => ({ id: 1, ...data })),
  };
  const repos = new Map<any, any>([
    [InventoryAdjustmentRequest, repo],
    [InventoryStock, stockRepo],
    [InventoryVoucher, matchingRepo(o.stocktakeVouchers ?? [])],
    [InventoryVoucherItem, matchingRepo(o.stocktakeLines ?? [])],
    [Transaction, transactionRepo],
    ['Product', byId(products)],
    ['Material', byId(materials)],
  ]);
  const manager: any = { getRepository: (t: any) => repos.get(t) };
  repo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)), getRepository: manager.getRepository };
  const inventoryService: any = { adjustStock: jest.fn(async () => {
    locks.push('adjustStock');
    return { ok: true };
  }) };
  const systemService: any = {
    getValue: o.flagError
      ? jest.fn().mockRejectedValue(new Error('config read failed'))
      : jest.fn().mockResolvedValue(o.flag ?? null),
  };
  const financeService = new FinanceService(
    null, null, null, null, null, null, null, undefined, o.accountingPeriodService,
  );
  const service = new InventoryAdjustmentRequestsService(repo, inventoryService, systemService, financeService);
  return { service, rows, inventoryService, manager, stocks, transactionRepo, locks, financeService };
}

const input = { type: 'EXPORT' as const, itemType: 'MATERIAL' as const, itemId: 5, quantity: 3, warehouse: 'KHO_NPL', note: 'Kiểm đếm', ref: 'REF-TEST' };
const creator = { id: 1, name: 'Kho Test 01' };
const approver = { id: 2, name: 'Quản lý kho Test 01' };

describe('InventoryAdjustmentRequestsService (duyệt điều chỉnh tồn)', () => {
  it('mặc định TẮT: ghi tồn ngay như cũ, không tạo phiếu', async () => {
    const { service, rows, inventoryService } = createHarness(null);
    await service.adjust(input, creator);
    expect(rows).toHaveLength(0);
    expect(inventoryService.adjustStock).toHaveBeenCalledWith('EXPORT', 'MATERIAL', 5, 3, 'REF-TEST', 'Kiểm đếm', 'KHO_NPL', 'Kho Test 01');
  });

  it('BẬT: bắt buộc lý do, tạo phiếu PENDING và chưa ghi tồn', async () => {
    const { service, rows, inventoryService } = createHarness('true');
    await expect(service.adjust(input, creator)).rejects.toBeInstanceOf(BadRequestException);
    const res: any = await service.adjust({ ...input, reason: 'Hàng hỏng do ẩm' }, creator);
    expect(res.pending_approval).toBe(true);
    expect(rows[0]).toMatchObject({ status: 'PENDING', reason: 'Hàng hỏng do ẩm', requested_by_user_id: 1, quantity: 3 });
    expect(inventoryService.adjustStock).not.toHaveBeenCalled();
  });

  it('duyệt: người khác duyệt thì ghi tồn trong transaction, chặn combo, ghi ref gốc vào note; không duyệt lại được', async () => {
    const { service, rows, inventoryService, manager } = createHarness('true');
    await service.adjust({ ...input, reason: 'Hàng hỏng do ẩm' }, creator);

    await expect(service.approve(rows[0].id, creator)).rejects.toBeInstanceOf(ForbiddenException);

    const approved = await service.approve(rows[0].id, approver, 'OK');
    expect(approved.status).toBe('APPROVED');
    expect(approved.decided_by).toBe('Quản lý kho Test 01');
    expect(inventoryService.adjustStock).toHaveBeenCalledWith(
      'EXPORT', 'MATERIAL', 5, 3, rows[0].code, 'Ref: REF-TEST | Kiểm đếm | Lý do: Hàng hỏng do ẩm', 'KHO_NPL', 'Quản lý kho Test 01', manager,
      undefined, { rejectCombo: true },
    );
    await expect(service.approve(rows[0].id, { id: 3, name: 'Khác' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('từ chối: bắt buộc lý do, không ghi tồn', async () => {
    const { service, rows, inventoryService } = createHarness('1');
    await service.adjust({ ...input, reason: 'Sai lệch kiểm đếm' }, creator);
    await expect(service.reject(rows[0].id, { id: 2, name: 'QL' }, '')).rejects.toBeInstanceOf(BadRequestException);
    const rejected = await service.reject(rows[0].id, { id: 2, name: 'QL' }, 'Cần kiểm lại');
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.decision_note).toBe('Cần kiểm lại');
    expect(inventoryService.adjustStock).not.toHaveBeenCalled();
  });

  describe('hạch toán chênh lệch kiểm kê khi duyệt', () => {
    const voucher = {
      id: 42,
      code: 'KK-DEMO-01',
      voucher_type: InventoryVoucherType.COUNT,
      status: InventoryVoucherStatus.POSTED,
      effective_date: '2026-12-01',
    };
    const line = {
      voucher_id: voucher.id,
      item_type: input.itemType,
      item_id: input.itemId,
      item_code: 'NPL-TEST-05',
      warehouse_code: input.warehouse,
      quantity: '-3.00',
      unit_cost: '12.50',
    };

    it('khóa kỳ trước điều chỉnh tồn và dùng lại ngày khi ghi sổ', async () => {
      const { service, manager, locks, financeService, transactionRepo } = createHarness({
        stocktakeVouchers: [voucher], stocktakeLines: [line],
      });
      const request = await service.createPendingInTransaction(manager, {
        ...input, reason: 'Kiểm kê', sourceStocktakeVoucherId: voucher.id,
      }, creator);
      jest.spyOn(financeService, 'lockTransactionPeriod').mockImplementation(async date => { locks.push(date); });
      await service.approve(request.id, approver);
      expect(locks).toEqual([transactionRepo.save.mock.calls[0][0].date, 'voucher', 'request', 'adjustStock']);
    });

    it('khóa phiếu nguồn trước yêu cầu kể cả khi chênh lệch không có giá trị', async () => {
      const { service, manager, locks, transactionRepo } = createHarness({
        stocktakeVouchers: [voucher], stocktakeLines: [{ ...line, unit_cost: '0' }],
      });
      const request = await service.createPendingInTransaction(manager, {
        ...input, reason: 'Kiểm kê', sourceStocktakeVoucherId: voucher.id,
      }, creator);
      await service.approve(request.id, approver);
      expect(locks).toEqual(['voucher', 'request', 'adjustStock']);
      expect(transactionRepo.save).not.toHaveBeenCalled();
    });

    it.each([
      ['EXPORT', '-3.00', 'STOCKTAKE_SHORTAGE', 'EXPENSE'],
      ['IMPORT', '3.00', 'STOCKTAKE_SURPLUS', 'INCOME'],
    ] as const)('ghi đúng một bút toán cho %s theo ngày duyệt tại Việt Nam', async (type, quantity, referenceType, entryType) => {
      const approvedAt = new Date('2026-12-13T18:00:00Z');
      jest.useFakeTimers({ now: approvedAt });
      try {
        const { service, manager, transactionRepo } = createHarness({
          stocktakeVouchers: [voucher],
          stocktakeLines: [{ ...line, quantity }],
        });
        const request = await service.createPendingInTransaction(manager, {
          ...input, type, ref: voucher.code, reason: 'Chênh lệch kiểm kê', sourceStocktakeVoucherId: voucher.id,
        }, creator);

        const approved = await service.approve(request.id, approver);

        expect(approved.decided_at).toEqual(approvedAt);
        expect(transactionRepo.save).toHaveBeenCalledTimes(1);
        expect(transactionRepo.save).toHaveBeenCalledWith(expect.objectContaining({
          type: entryType,
          reference_type: referenceType,
          reference_code: request.code,
          stocktake_voucher_id: voucher.id,
          amount: 37.5,
          date: '2026-12-14',
          cash_account_id: null,
          allocations: [{
            item_type: line.item_type,
            item_id: line.item_id,
            item_code: line.item_code,
            warehouse_code: line.warehouse_code,
            variance: Number(quantity),
            unit_cost: 12.5,
            value: 37.5,
          }],
        }));
      } finally {
        jest.useRealTimers();
      }
    });

    it.each([
      ['điều chỉnh thường', input.ref, [line]],
      ['khác kho', voucher.code, [{ ...line, warehouse_code: 'KHO-DEMO-KHAC' }]],
      ['giá trị bằng 0', voucher.code, [{ ...line, unit_cost: '0.00' }]],
      ['nhập tay ghi mã phiếu kiểm kê ở ô tham chiếu', voucher.code, [line]],
    ])('duyệt %s không lập bút toán kiểm kê', async (_name, ref, stocktakeLines) => {
      const { service, rows, transactionRepo } = createHarness({ flag: 'true', stocktakeVouchers: [voucher], stocktakeLines });
      await service.adjust({ ...input, ref, reason: 'Điều chỉnh Demo' }, creator);

      await expect(service.approve(rows[0].id, approver)).resolves.toMatchObject({ status: 'APPROVED' });
      expect(transactionRepo.save).not.toHaveBeenCalled();
    });

    it('phiếu từ kiểm kê nhưng lệch chiều hoặc số lượng so với dòng kiểm kê thì không lập bút toán', async () => {
      const { service, manager, transactionRepo } = createHarness({ stocktakeVouchers: [voucher], stocktakeLines: [line] });
      const request = await service.createPendingInTransaction(manager, {
        ...input, type: 'IMPORT', ref: voucher.code, reason: 'Chênh lệch kiểm kê', sourceStocktakeVoucherId: voucher.id,
      }, creator);

      await expect(service.approve(request.id, approver)).resolves.toMatchObject({ status: 'APPROVED' });
      expect(transactionRepo.save).not.toHaveBeenCalled();
    });

    it('từ chối phiếu điều chỉnh kiểm kê không lập bút toán', async () => {
      const { service, manager, transactionRepo } = createHarness({ stocktakeVouchers: [voucher], stocktakeLines: [line] });
      const request = await service.createPendingInTransaction(manager, {
        ...input, ref: voucher.code, reason: 'Chênh lệch kiểm kê', sourceStocktakeVoucherId: voucher.id,
      }, creator);

      await expect(service.reject(request.id, approver, 'Cần kiểm lại')).resolves.toMatchObject({ status: 'REJECTED' });
      expect(transactionRepo.save).not.toHaveBeenCalled();
    });

    it('lỗi kỳ kế toán trong cùng transaction làm duyệt thất bại', async () => {
      const error = new BadRequestException('Kỳ kế toán đã khóa');
      const resolveOpenAccountingDate = jest.fn().mockRejectedValue(error);
      const { service, manager, inventoryService, transactionRepo } = createHarness({
        stocktakeVouchers: [voucher],
        stocktakeLines: [line],
        accountingPeriodService: { lockPeriodForDate: jest.fn(), resolveOpenAccountingDate } as unknown as AccountingPeriodService,
      });
      const request = await service.createPendingInTransaction(manager, {
        ...input, ref: voucher.code, reason: 'Chênh lệch kiểm kê', sourceStocktakeVoucherId: voucher.id,
      }, creator);

      await expect(service.approve(request.id, approver)).rejects.toBe(error);
      expect(inventoryService.adjustStock.mock.calls[0][8]).toBe(manager);
      expect(resolveOpenAccountingDate).toHaveBeenCalledWith(expect.any(String), manager, expect.objectContaining({
        allowAutoAdjust: false,
      }));
      expect(request.status).toBe('PENDING');
      expect(transactionRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('chặn combo khi lập phiếu', () => {
    it('sản phẩm COMBO bị từ chối ngay khi lập phiếu, không lưu phiếu', async () => {
      const { service, rows } = createHarness({ flag: 'true', products: [{ id: 9, product_type: 'COMBO' }] });
      await expect(
        service.adjust({ ...input, itemType: 'PRODUCT', itemId: 9, warehouse: 'KHO_TP', reason: 'Kiểm kê' }, creator),
      ).rejects.toThrow(COMBO_STOCK_ADJUST_ERROR);
      expect(rows).toHaveLength(0);
    });

    it('mặt hàng không tồn tại bị từ chối', async () => {
      const { service, rows } = createHarness({ flag: 'true', products: [] });
      await expect(
        service.adjust({ ...input, itemType: 'PRODUCT', itemId: 99, warehouse: 'KHO_TP', reason: 'Kiểm kê' }, creator),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(rows).toHaveLength(0);
    });

    it('sản phẩm thường vẫn lập phiếu được', async () => {
      const { service, rows } = createHarness({ flag: 'true' });
      await service.adjust({ ...input, itemType: 'PRODUCT', itemId: 5, warehouse: 'KHO_TP', reason: 'Kiểm kê' }, creator);
      expect(rows).toHaveLength(1);
    });
  });

  describe('client_request_id khi bật duyệt', () => {
    const opts = { clientRequestId: 'inv-adj-test-001', rejectCombo: true };

    it('gửi lại cùng id + cùng nội dung trả về phiếu cũ, không tạo phiếu PENDING thứ hai', async () => {
      const { service, rows } = createHarness('true');
      const first: any = await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator, opts);
      const second: any = await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator, opts);
      expect(rows).toHaveLength(1);
      expect(rows[0].client_request_id).toBe('inv-adj-test-001');
      expect(rows[0].client_request_fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(second.request.id).toBe(first.request.id);
      expect(second.replayed).toBe(true);
    });

    it('cùng id nhưng khác nội dung trả 409', async () => {
      const { service, rows } = createHarness('true');
      await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator, opts);
      await expect(
        service.adjust({ ...input, quantity: 4, reason: 'Hàng hỏng' }, creator, opts),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(rows).toHaveLength(1);
    });

    it('lỗi unique khi lưu song song: trả về phiếu đã lưu', async () => {
      const { service, rows } = createHarness('true');
      await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator, opts);
      const existing = rows[0];
      const svc: any = service;
      const findReplay = jest.spyOn(svc, 'findReplay');
      findReplay.mockResolvedValueOnce(null);
      const repo = (svc as any).repo;
      repo.save.mockRejectedValueOnce(Object.assign(new Error('duplicate key value violates unique constraint "UQ_inventory_adjustment_requests_client_request_id"'), { code: '23505' }));
      const res: any = await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator, opts);
      expect(res.request.id).toBe(existing.id);
      expect(rows).toHaveLength(1);
    });
  });

  describe('đọc cài đặt', () => {
    it('không đọc được cài đặt: báo lỗi 503, không ghi tồn trực tiếp', async () => {
      const { service, rows, inventoryService } = createHarness({ flagError: true });
      await expect(service.adjust({ ...input, reason: 'x' }, creator)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(rows).toHaveLength(0);
    });

    it('giá trị rỗng hoặc false: không yêu cầu duyệt', async () => {
      expect(await createHarness('').service.isApprovalRequired()).toBe(false);
      expect(await createHarness('false').service.isApprovalRequired()).toBe(false);
      expect(await createHarness('TRUE').service.isApprovalRequired()).toBe(true);
    });
  });

  describe('tồn lúc lập phiếu', () => {
    it('lưu stock_at_request; danh sách chờ duyệt có tồn hiện tại và cờ cảnh báo khi tồn đã đổi', async () => {
      const stocks = [{ warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5, quantity: 20 }];
      const { service, rows } = createHarness({ flag: 'true', stocks });
      await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator);
      expect(rows[0].stock_at_request).toBe(20);

      let list: any[] = await service.list('PENDING');
      expect(list[0]).toMatchObject({ current_stock: 20, stock_changed_since_request: false });

      stocks[0].quantity = 15;
      list = await service.list('PENDING');
      expect(list[0]).toMatchObject({ current_stock: 15, stock_changed_since_request: true });
    });

    it('duyệt khi tồn đã đổi: vẫn ghi delta, trả cờ cảnh báo', async () => {
      const stocks = [{ warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5, quantity: 20 }];
      const { service, rows, inventoryService } = createHarness({ flag: 'true', stocks });
      await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator);
      stocks[0].quantity = 10;
      const res: any = await service.approve(rows[0].id, approver);
      expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
      expect(res).toMatchObject({ status: 'APPROVED', current_stock_before_approval: 10, stock_changed_since_request: true });
    });

    it('duyệt khi tồn không đổi: không cảnh báo', async () => {
      const stocks = [{ warehouse_code: 'KHO_NPL', item_type: 'MATERIAL', item_id: 5, quantity: 20 }];
      const { service, rows } = createHarness({ flag: 'true', stocks });
      await service.adjust({ ...input, reason: 'Hàng hỏng' }, creator);
      const res: any = await service.approve(rows[0].id, approver);
      expect(res.stock_changed_since_request).toBe(false);
    });
  });

  describe('tắt cài đặt khi còn phiếu chờ duyệt', () => {
    it('phiếu PENDING vẫn duyệt được sau khi tắt cài đặt', async () => {
      const h = createHarness('true');
      await h.service.adjust({ ...input, reason: 'Hàng hỏng' }, creator);
      (h.service as any).systemService.getValue.mockResolvedValue('false');
      const approved: any = await h.service.approve(h.rows[0].id, approver);
      expect(approved.status).toBe('APPROVED');
      expect(h.inventoryService.adjustStock).toHaveBeenCalledTimes(1);
    });

    it('phiếu PENDING vẫn từ chối được sau khi tắt cài đặt; tự duyệt vẫn bị chặn', async () => {
      const h = createHarness('true');
      await h.service.adjust({ ...input, reason: 'Hàng hỏng' }, creator);
      (h.service as any).systemService.getValue.mockResolvedValue(null);
      await expect(h.service.approve(h.rows[0].id, creator)).rejects.toBeInstanceOf(ForbiddenException);
      const rejected: any = await h.service.reject(h.rows[0].id, approver, 'Sai số lượng');
      expect(rejected.status).toBe('REJECTED');
      expect(h.inventoryService.adjustStock).not.toHaveBeenCalled();
    });
  });

  describe('createPendingInTransaction (chốt kiểm kê)', () => {
    it('tạo phiếu PENDING bằng manager của bên gọi, không ghi tồn', async () => {
      const h = createHarness('true');
      const saved = await h.service.createPendingInTransaction(
        h.manager,
        { type: 'IMPORT', itemType: 'PRODUCT', itemId: 5, quantity: 2, warehouse: 'KHO_TP', reason: 'Chênh lệch kiểm kê phiếu KK-TEST', ref: 'KK-TEST', note: 'Kiểm kê kho', stockAtRequest: 10 },
        creator,
      );
      expect(saved).toMatchObject({ status: 'PENDING', ref: 'KK-TEST', stock_at_request: 10, requested_by_user_id: 1, client_request_id: null });
      expect(h.inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('số lượng không hợp lệ bị từ chối', async () => {
      const h = createHarness('true');
      await expect(
        h.service.createPendingInTransaction(h.manager, { type: 'IMPORT', itemType: 'PRODUCT', itemId: 5, quantity: 0, warehouse: 'KHO_TP', reason: 'x' }, creator),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
