import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { POS_SHIFT_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';
import { todayVN } from '../../common/business-date';
import { SalesOrderStatus } from '../sales-order.entity';
import {
  AddPosShiftCashMovementDto,
  ClosePosShiftDto,
  OpenPosShiftDto,
} from './dto/pos-shift.dto';
import { PosShiftsService } from './pos-shifts.service';

describe('PosShiftsService', () => {
  const cashierA = { id: 10, username: 'cashier_a', full_name: 'Thu Ngân A', groupId: 2 };
  const cashierB = { id: 11, username: 'cashier_b', full_name: 'Thu Ngân B', groupId: 2 };
  const managerUser = { id: 1, username: 'manager', full_name: 'Quản Lý', groupId: 1 };

  function createHarness(options?: {
    canDelete?: boolean;
    dbType?: string;
    cashAccounts?: any[];
    shifts?: any[];
    movements?: any[];
    orders?: any[];
    returns?: any[];
    transactions?: any[];
    periodLocked?: boolean;
  }) {
    const state = {
      nextShiftId: 100,
      nextMovementId: 200,
      nextTxId: 300,
      shifts: [...(options?.shifts || [])],
      movements: [...(options?.movements || [])],
      orders: [...(options?.orders || [])],
      returns: [...(options?.returns || [])],
      transactions: [...(options?.transactions || [])],
      cashAccounts: options?.cashAccounts || [
        { id: 1, code: 'CASH_MAIN', name: 'Quỹ tiền mặt', type: 'CASH', is_active: true, is_system: false },
        { id: 2, code: 'BANK_MAIN', name: 'Ngân hàng', type: 'BANK', is_active: true, is_system: false },
      ],
      users: [cashierA, cashierB, managerUser],
      advisoryLocks: [] as Array<{ ns: number; key: string }>,
      pessimisticLocks: [] as number[],
    };

    const matchWhere = (row: any, where: any): boolean => {
      if (!where) return true;
      return Object.entries(where).every(([k, v]) => {
        if (v && typeof v === 'object' && '_type' in (v as any)) {
          const op = v as any;
          if (op._type === 'like') {
            const prefix = String(op._value || '').replace(/%$/, '');
            return String(row[k] || '').startsWith(prefix);
          }
          if (op._type === 'in') {
            return Array.isArray(op._value) && op._value.includes(row[k]);
          }
        }
        return row[k] === v;
      });
    };

    const shiftRepo: any = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (entity) => {
        if (!entity.id) {
          entity.id = ++state.nextShiftId;
          entity.created_at = new Date();
          entity.updated_at = new Date();
          state.shifts.push(entity);
          return entity;
        }
        const idx = state.shifts.findIndex((s) => s.id === entity.id);
        entity.updated_at = new Date();
        if (idx >= 0) state.shifts[idx] = { ...state.shifts[idx], ...entity };
        else state.shifts.push(entity);
        return idx >= 0 ? state.shifts[idx] : entity;
      }),
      findOne: jest.fn(async (opts: any) => {
        const found = state.shifts.find((s) => matchWhere(s, opts?.where)) || null;
        if (found && opts?.lock?.mode === 'pessimistic_write') {
          state.pessimisticLocks.push(found.id);
        }
        return found ? { ...found } : null;
      }),
      find: jest.fn(async (opts: any) =>
        state.shifts.filter((s) => matchWhere(s, opts?.where)).map((s) => ({ ...s })),
      ),
      createQueryBuilder: jest.fn(() => {
        let filterCashierId: number | undefined;
        let filterStatus: string | undefined;
        let filterRegister: string | undefined;
        let filterDateFrom: string | undefined;
        let filterDateTo: string | undefined;
        let skipNum = 0;
        let takeNum = 20;
        const qb: any = {
          leftJoinAndSelect: jest.fn(() => qb),
          andWhere: jest.fn((clause: string, params: any) => {
            if (clause.includes('cashier_id')) {
              filterCashierId = params.actorId ?? params.cashierId;
            } else if (clause.includes('status')) {
              filterStatus = params.status;
            } else if (clause.includes('register_code')) {
              filterRegister = params.registerCode;
            } else if (clause.includes('>=')) {
              filterDateFrom = params.dateFrom;
            } else if (clause.includes('<=')) {
              filterDateTo = params.dateTo;
            }
            return qb;
          }),
          orderBy: jest.fn(() => qb),
          addOrderBy: jest.fn(() => qb),
          skip: jest.fn((n: number) => {
            skipNum = n;
            return qb;
          }),
          take: jest.fn((n: number) => {
            takeNum = n;
            return qb;
          }),
          getManyAndCount: jest.fn(async () => {
            const filtered = state.shifts.filter((s) => {
              if (filterCashierId && s.cashier_id !== filterCashierId) return false;
              if (filterStatus && s.status !== filterStatus) return false;
              if (filterRegister && s.register_code !== filterRegister) return false;
              if (filterDateFrom && s.business_date < filterDateFrom) return false;
              if (filterDateTo && s.business_date > filterDateTo) return false;
              return true;
            });
            return [filtered.slice(skipNum, skipNum + takeNum), filtered.length];
          }),
        };
        return qb;
      }),
    };

    const movementRepo: any = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (entity) => {
        if (!entity.id) {
          entity.id = ++state.nextMovementId;
          entity.created_at = new Date();
          state.movements.push(entity);
        }
        return { ...entity };
      }),
      findOne: jest.fn(async (opts: any) => {
        const found = state.movements.find((m) => matchWhere(m, opts?.where)) || null;
        return found ? { ...found } : null;
      }),
      find: jest.fn(async (opts: any) =>
        state.movements
          .filter((m) => matchWhere(m, opts?.where))
          .map((m) => ({
            ...m,
            created_by: state.users.find((u) => u.id === m.created_by_id) || null,
          })),
      ),
    };

    const orderRepo: any = {
      find: jest.fn(async (opts: any) =>
        state.orders.filter((o) => matchWhere(o, opts?.where)).map((o) => ({ ...o })),
      ),
    };

    const returnRepo: any = {
      find: jest.fn(async (opts: any) =>
        state.returns.filter((r) => matchWhere(r, opts?.where)).map((r) => ({ ...r })),
      ),
    };

    const transRepo: any = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (entity) => {
        if (!entity.id) {
          entity.id = ++state.nextTxId;
          entity.created_at = new Date();
          state.transactions.push(entity);
        }
        return { ...entity };
      }),
      findOne: jest.fn(async (opts: any) => {
        const found = state.transactions.find((t) => matchWhere(t, opts?.where)) || null;
        return found ? { ...found } : null;
      }),
      find: jest.fn(async (opts: any) =>
        state.transactions
          .filter((t) => matchWhere(t, opts?.where))
          .map((t) => ({
            ...t,
            cash_account: state.cashAccounts.find((a) => a.id === t.cash_account_id) || null,
          })),
      ),
    };

    const cashAccountRepo: any = {
      findOne: jest.fn(async (opts: any) => {
        const found = state.cashAccounts.find((a) => matchWhere(a, opts?.where)) || null;
        return found ? { ...found } : null;
      }),
      find: jest.fn(async (opts: any) =>
        state.cashAccounts.filter((a) => matchWhere(a, opts?.where)).map((a) => ({ ...a })),
      ),
    };

    const userRepo: any = {
      findOne: jest.fn(async (opts: any) => {
        const found = state.users.find((u) => matchWhere(u, opts?.where)) || null;
        return found ? { ...found } : null;
      }),
    };

    const entityManager: any = {
      connection: { options: { type: options?.dbType || 'postgres' } },
      query: jest.fn(async (_sql: string, params: any[]) => {
        if (Array.isArray(params) && params.length >= 2) {
          state.advisoryLocks.push({ ns: params[0], key: params[1] });
        }
        return [];
      }),
      getRepository: jest.fn((entity: any) => {
        const name = typeof entity === 'string' ? entity : entity?.name;
        if (name === 'PosShift') return shiftRepo;
        if (name === 'PosShiftCashMovement') return movementRepo;
        if (name === 'SalesOrder') return orderRepo;
        if (name === 'SalesReturn') return returnRepo;
        if (name === 'Transaction') return transRepo;
        if (name === 'CashAccount') return cashAccountRepo;
        if (name === 'User') return userRepo;
        return undefined;
      }),
    };

    const dataSource: any = {
      options: { type: options?.dbType || 'postgres' },
      transaction: jest.fn(async (fn: any) => fn(entityManager)),
      getRepository: (entity: any) => entityManager.getRepository(entity),
    };

    const financeService: any = {
      assertPeriodOpenForDate: jest.fn(async (date: string) => {
        if (options?.periodLocked) {
          throw new BadRequestException(`Kỳ kế toán của ngày ${date} đã bị khóa`);
        }
        return date;
      }),
      resolvePosAccountId: jest.fn(async (rawId?: number) => rawId || 1),
    };

    const cashAccountsService: any = {
      resolveAccountForWrite: jest.fn(async (rawId?: number) => {
        if (rawId) {
          const acc = state.cashAccounts.find((a) => a.id === Number(rawId));
          if (!acc) throw new BadRequestException(`Không tìm thấy quỹ #${rawId}`);
          return acc.id;
        }
        const defCash = state.cashAccounts.find((a) => a.type === 'CASH');
        return defCash?.id;
      }),
    };

    const permCache: any = {
      hasAny: jest.fn(async (groupId: number, perms: Array<{ module: string; action: string }>) => {
        if (groupId === 1) return true;
        return Boolean(options?.canDelete && perms.some((p) => p.action === 'delete'));
      }),
    };

    const service = new PosShiftsService(
      shiftRepo,
      movementRepo,
      orderRepo,
      returnRepo,
      userRepo,
      dataSource,
      financeService,
      cashAccountsService,
      permCache,
    );

    return {
      service,
      state,
      entityManager,
      shiftRepo,
      movementRepo,
      transRepo,
      financeService,
      cashAccountsService,
      permCache,
    };
  }

  describe('DTO validation', () => {
    it('rejects negative amounts, non-positive movement amounts, and invalid request_key', async () => {
      const badOpen = plainToInstance(OpenPosShiftDto, { opening_cash: -100 });
      const openErrors = await validate(badOpen);
      expect(openErrors.length).toBeGreaterThan(0);

      const badMovement = plainToInstance(AddPosShiftCashMovementDto, {
        type: 'CASH_IN',
        amount: 0,
        reason: 'Tiếp quỹ',
        request_key: 'bad key with space!',
      });
      const moveErrors = await validate(badMovement);
      expect(moveErrors.length).toBeGreaterThanOrEqual(2);

      const badClose = plainToInstance(ClosePosShiftDto, {
        actual_cash: -1,
        close_request_key: 'invalid$key',
      });
      const closeErrors = await validate(badClose);
      expect(closeErrors.length).toBeGreaterThanOrEqual(2);
    });

    it('accepts valid OpenPosShiftDto, AddPosShiftCashMovementDto, and ClosePosShiftDto', async () => {
      const okOpen = plainToInstance(OpenPosShiftDto, {
        register_code: 'QUAY-01',
        cash_account_id: 1,
        opening_cash: 0,
      });
      expect(await validate(okOpen)).toHaveLength(0);

      const okMove = plainToInstance(AddPosShiftCashMovementDto, {
        type: 'CASH_OUT',
        amount: 50000,
        reason: 'Nộp két chính',
        request_key: 'move_01-ABC',
      });
      expect(await validate(okMove)).toHaveLength(0);

      const okClose = plainToInstance(ClosePosShiftDto, {
        actual_cash: 500000,
        close_request_key: 'close-20261209_01',
      });
      expect(await validate(okClose)).toHaveLength(0);
    });
  });

  describe('openShift', () => {
    it('opens a shift with todayVN business_date, advisory locks, and default QUAY-01', async () => {
      const { service, state } = createHarness();
      const res = await service.openShift({ opening_cash: 500000 }, cashierA);

      expect(res.shift.status).toBe('OPEN');
      expect(res.shift.register_code).toBe('QUAY-01');
      expect(res.shift.cashier_id).toBe(cashierA.id);
      expect(res.shift.cash_account_id).toBe(1);
      expect(res.shift.business_date).toBe(todayVN());
      expect(res.shift.shift_code).toBe(`SHIFT-${todayVN().replace(/-/g, '')}-0001`);
      expect(res.expected_cash).toBe(500000);
      expect(state.advisoryLocks).toEqual([
        { ns: POS_SHIFT_LOCK_NAMESPACE, key: `cashier:${cashierA.id}` },
        { ns: POS_SHIFT_LOCK_NAMESPACE, key: 'register:QUAY-01' },
        { ns: POS_SHIFT_LOCK_NAMESPACE, key: `shift-code:${todayVN().replace(/-/g, '')}` },
      ]);
    });

    it('blocks the same cashier from opening a second OPEN shift', async () => {
      const { service } = createHarness();
      await service.openShift({ register_code: 'QUAY-01', opening_cash: 100000 }, cashierA);

      await expect(
        service.openShift({ register_code: 'QUAY-02', opening_cash: 100000 }, cashierA),
      ).rejects.toThrow(ConflictException);
    });

    it('blocks another cashier from opening a shift on an already-open register', async () => {
      const { service } = createHarness();
      await service.openShift({ register_code: 'QUAY-01', opening_cash: 100000 }, cashierA);

      await expect(
        service.openShift({ register_code: 'QUAY-01', opening_cash: 200000 }, cashierB),
      ).rejects.toThrow(ConflictException);
    });

    it('maps Postgres 23505 partial unique index violation to ConflictException', async () => {
      const { service, shiftRepo } = createHarness();
      shiftRepo.save.mockRejectedValueOnce({
        code: '23505',
        constraint: 'UQ_pos_shifts_open_register',
      });

      await expect(
        service.openShift({ register_code: 'QUAY-01', opening_cash: 100000 }, cashierA),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects opening a shift with a BANK cash account', async () => {
      const { service } = createHarness();
      await expect(
        service.openShift({ cash_account_id: 2, opening_cash: 100000 }, cashierA),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getCurrentShift', () => {
    it('returns null shift when cashier has no open shift, and returns realtime summary when open', async () => {
      const { service } = createHarness();
      const empty = await service.getCurrentShift(cashierA);
      expect(empty).toEqual({ shift: null, summary: null });

      await service.openShift({ opening_cash: 250000 }, cashierA);
      const current = await service.getCurrentShift(cashierA);
      expect(current.shift).not.toBeNull();
      expect(current.shift?.status).toBe('OPEN');
      expect(current.summary?.expected_cash).toBe(250000);
    });
  });

  describe('addCashMovement', () => {
    it('records CASH_IN and CASH_OUT with COMPLETED Transaction and is idempotent by request_key', async () => {
      const { service, state } = createHarness();
      const opened = await service.openShift({ opening_cash: 500000 }, cashierA);
      const shiftId = opened.shift.id;

      const inRes = await service.addCashMovement(
        shiftId,
        { type: 'CASH_IN', amount: 200000.55, reason: 'Tiếp quỹ tiền lẻ', request_key: 'in_1' },
        cashierA,
      );
      expect(inRes.is_existing).toBe(false);
      expect(inRes.transaction?.status).toBe('COMPLETED');
      expect(inRes.transaction?.type).toBe('INCOME');
      expect(inRes.transaction?.reference_type).toBe('POS_SHIFT_CASH_IN');
      expect(inRes.transaction?.pos_shift_id).toBe(shiftId);
      expect(inRes.shift.cash_in_total).toBe(200000.55);

      const retryIn = await service.addCashMovement(
        shiftId,
        { type: 'CASH_IN', amount: 200000.55, reason: 'Tiếp quỹ tiền lẻ', request_key: 'in_1' },
        cashierA,
      );
      expect(retryIn.is_existing).toBe(true);
      expect(state.movements).toHaveLength(1);
      expect(state.transactions).toHaveLength(1);

      const outRes = await service.addCashMovement(
        shiftId,
        { type: 'CASH_OUT', amount: 50000.25, reason: 'Nộp két', request_key: 'out_1' },
        cashierA,
      );
      expect(outRes.transaction?.type).toBe('EXPENSE');
      expect(outRes.transaction?.reference_type).toBe('POS_SHIFT_CASH_OUT');
      expect(outRes.shift.cash_out_total).toBe(50000.25);
      expect(outRes.summary.expected_cash).toBe(650000.3);
    });

    it('checks open accounting period and blocks movements when shift is CLOSED', async () => {
      const lockedHarness = createHarness({ periodLocked: true });
      const openedLocked = await lockedHarness.service.openShift({ opening_cash: 100000 }, cashierA);
      await expect(
        lockedHarness.service.addCashMovement(
          openedLocked.shift.id,
          { type: 'CASH_IN', amount: 50000, reason: 'Tiếp quỹ', request_key: 'lock_1' },
          cashierA,
        ),
      ).rejects.toThrow(BadRequestException);

      const { service } = createHarness();
      const opened = await service.openShift({ opening_cash: 100000 }, cashierA);
      await service.closeShift(
        opened.shift.id,
        { actual_cash: 100000, close_request_key: 'close_1' },
        cashierA,
      );

      await expect(
        service.addCashMovement(
          opened.shift.id,
          { type: 'CASH_IN', amount: 50000, reason: 'Thêm sau khi đóng', request_key: 'after_close' },
          cashierA,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getSummary & closeShift', () => {
    it('closes with pending transfers and keeps cash unchanged after approval', async () => {
      const { service, state } = createHarness();
      const { shift } = await service.openShift({ opening_cash: 100000 }, cashierA);
      const bank = { id: 10, pos_shift_id: shift.id, type: 'INCOME', reference_type: 'SALES',
        payment_method: 'BANK_QR', cash_account_id: 2, status: 'DRAFT', amount: 80000 };
      state.transactions.push(bank, { ...bank, id: 11, status: 'CANCELLED' });
      expect(await service.getSummary(shift.id, cashierA)).toMatchObject({
        revenue_by_method: { transfer: 0, pending_transfer: 80000, total: 0 }, expected_cash: 100000,
      });
      const closed = await service.closeShift(shift.id, { actual_cash: 100000, close_request_key: 'demo' }, cashierA);
      expect(closed.difference_amount).toBe(0);
      bank.status = 'COMPLETED';
      expect(await service.getSummary(shift.id, cashierA)).toMatchObject({
        revenue_by_method: { transfer: 80000, pending_transfer: 0, total: 80000 },
        expected_cash: 100000, cash_sales_total: 0, refund_available_cash: 100000,
      });
    });

    it('uses only completed documents posted to the shift drawer for quick refunds', async () => {
      const { service, state, entityManager } = createHarness({
        cashAccounts: [
          { id: 1, code: 'CASH_MAIN', name: 'Quỹ demo 1', type: 'CASH', is_active: true },
          { id: 2, code: 'CASH_OTHER', name: 'Quỹ demo 2', type: 'CASH', is_active: true },
        ],
      });
      const { shift } = await service.openShift({ opening_cash: 100 }, cashierA);
      const document = { pos_shift_id: shift.id, status: 'COMPLETED', cash_account_id: 1 };
      state.transactions.push(
        { ...document, id: 1, type: 'INCOME', reference_type: 'SALES', amount: 50 },
        { ...document, id: 2, type: 'INCOME', reference_type: 'SALES', amount: 500, cash_account_id: 2 },
        { ...document, id: 3, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 10 },
        { ...document, id: 4, type: 'EXPENSE', reference_type: 'SALES_RETURN_REFUND', amount: 40, cash_account_id: 2 },
        { ...document, id: 5, type: 'INCOME', reference_type: 'SALES', amount: 100, status: 'DRAFT' },
      );
      await service.addCashMovement(
        shift.id, { type: 'CASH_IN', amount: 20, reason: 'Demo', request_key: 'demo-in' }, cashierA,
      );
      await service.addCashMovement(
        shift.id, { type: 'CASH_OUT', amount: 5, reason: 'Demo', request_key: 'demo-out' }, cashierA,
      );
      const current = await service.getCurrentShift(cashierA);
      expect(current.summary).toMatchObject({ refund_available_cash: 155, expected_cash: 615 });
      await expect(service.lockOpenShiftForReturn(shift.id, cashierA, todayVN(), entityManager))
        .resolves.toMatchObject({ expectedCash: 155 });
    });

    it('computes revenue by method, refunds, movements, expected_cash and difference_amount accurately', async () => {
      const { service, state } = createHarness({
        orders: [
          { id: 1, order_code: 'SO-1', pos_shift_id: 101, status: SalesOrderStatus.COMPLETED, total_amount: 300000, paid_amount: 300000 },
          { id: 2, order_code: 'SO-2', pos_shift_id: 101, status: SalesOrderStatus.COMPLETED, total_amount: 150000, paid_amount: 150000 },
          { id: 3, order_code: 'SO-3', pos_shift_id: 101, status: SalesOrderStatus.CANCELLED, total_amount: 999999, paid_amount: 0 },
          { id: 4, order_code: 'SO-4', pos_shift_id: 100, status: SalesOrderStatus.COMPLETED, total_amount: 40000, paid_amount: 40000 },
        ],
        returns: [
          { id: 10, sales_order_id: 4, pos_shift_id: 101, status: 'COMPLETED', total_received_amount: 40000, total_requested_amount: 40000 },
          { id: 11, sales_order_id: 1, pos_shift_id: 102, status: 'COMPLETED', total_received_amount: 15000 },
          { id: 12, sales_order_id: 2, pos_shift_id: null, status: 'COMPLETED', total_received_amount: 20000 },
        ],
        transactions: [
          { id: 1, pos_shift_id: 101, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', amount: 300000, cash_account_id: 1 },
          { id: 2, pos_shift_id: 101, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', amount: 150000, cash_account_id: 2 },
          { id: 3, pos_shift_id: 101, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'SALES_RETURN_REFUND', amount: 40000, cash_account_id: 1 },
        ],
      });

      const opened = await service.openShift({ opening_cash: 500000 }, cashierA);
      const shiftId = opened.shift.id; // 101
      await service.addCashMovement(
        shiftId,
        { type: 'CASH_IN', amount: 100000, reason: 'Tiếp quỹ', request_key: 'm_in' },
        cashierA,
      );
      await service.addCashMovement(
        shiftId,
        { type: 'CASH_OUT', amount: 60000, reason: 'Nộp két', request_key: 'm_out' },
        cashierA,
      );

      const summary = await service.getSummary(shiftId, cashierA);
      // expected = 500000 + 300000 - 40000 + 100000 - 60000 = 800000
      expect(summary.orders_count).toBe(2);
      expect(summary.sales_total).toBe(450000);
      expect(summary.revenue_by_method).toEqual({
        cash: 300000,
        transfer: 150000,
        pending_transfer: 0,
        other: 0,
        total: 450000,
      });
      expect(summary.returns_count).toBe(1);
      expect(summary.returns_total).toBe(40000);
      expect(summary.cash_refunds_total).toBe(40000);
      expect(summary.expected_cash).toBe(800000);

      // Close with shortage of 25000 (actual_cash = 775000) via denominations
      const closed = await service.closeShift(
        shiftId,
        {
          denominations: [
            { denomination: 500000, count: 1 },
            { denomination: 200000, count: 1 },
            { denomination: 50000, count: 1 },
            { denomination: 25000, count: 1 },
          ],
          closing_note: 'Thiếu 25k',
          close_request_key: 'close_shortage_1',
        },
        cashierA,
      );

      expect(closed.is_existing).toBe(false);
      expect(closed.shift.status).toBe('CLOSED');
      expect(closed.expected_cash).toBe(800000);
      expect(closed.actual_cash).toBe(775000);
      expect(closed.difference_amount).toBe(-25000);
      expect(closed.difference_transaction).toMatchObject({
        type: 'EXPENSE',
        status: 'DRAFT',
        amount: 25000,
        reference_type: 'POS_SHIFT_ADJUSTMENT',
        reference_code: closed.shift.shift_code,
      });
      expect(closed.shift.difference_transaction_id).toBe(closed.difference_transaction?.id);
      expect(state.pessimisticLocks).toContain(shiftId);

      state.returns[0].total_received_amount = 50000;
      state.transactions.find((tx) => tx.id === 3)!.amount = 50000;
      const history = await service.getSummary(shiftId, cashierA);
      expect(history).toMatchObject({
        returns_count: 1,
        returns_total: 40000,
        cash_refunds_total: 40000,
        refunds_total: 40000,
        expected_cash: 800000,
      });

      // Idempotent retry returns same result without extra DRAFT transaction
      const txCountBeforeRetry = state.transactions.length;
      const retried = await service.closeShift(
        shiftId,
        { actual_cash: 775000, close_request_key: 'close_shortage_1' },
        cashierA,
      );
      expect(retried.is_existing).toBe(true);
      expect(state.transactions.length).toBe(txCountBeforeRetry);

      // Different close_request_key on already-closed shift throws ConflictException
      await expect(
        service.closeShift(
          shiftId,
          { actual_cash: 775000, close_request_key: 'close_shortage_other' },
          cashierA,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('creates INCOME DRAFT adjustment transaction when closing with surplus, and no transaction when difference is 0', async () => {
      const { service, state } = createHarness();
      const s1 = await service.openShift({ register_code: 'QUAY-01', opening_cash: 100000 }, cashierA);
      const closedExact = await service.closeShift(
        s1.shift.id,
        { actual_cash: 100000, close_request_key: 'exact_1' },
        cashierA,
      );
      expect(closedExact.difference_amount).toBe(0);
      expect(closedExact.difference_transaction).toBeNull();
      expect(state.transactions).toHaveLength(0);

      const s2 = await service.openShift({ register_code: 'QUAY-02', opening_cash: 100000 }, cashierB);
      const closedSurplus = await service.closeShift(
        s2.shift.id,
        { actual_cash: 115000, close_request_key: 'surplus_1' },
        cashierB,
      );
      expect(closedSurplus.difference_amount).toBe(15000);
      expect(closedSurplus.difference_transaction).toMatchObject({
        type: 'INCOME',
        status: 'DRAFT',
        amount: 15000,
        reference_type: 'POS_SHIFT_ADJUSTMENT',
      });
    });

    it('enforces POS_SHIFT:delete when closing or viewing another cashier shift', async () => {
      const { service } = createHarness({ canDelete: false });
      const opened = await service.openShift({ opening_cash: 100000 }, cashierA);

      await expect(
        service.closeShift(
          opened.shift.id,
          { actual_cash: 100000, close_request_key: 'other_1' },
          cashierB,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(service.getSummary(opened.shift.id, cashierB)).rejects.toThrow(
        ForbiddenException,
      );

      // Manager (groupId 1 => has POS_SHIFT:delete) can close cashierA's shift
      const closedByManager = await service.closeShift(
        opened.shift.id,
        { actual_cash: 100000, close_request_key: 'mgr_close_1' },
        managerUser,
      );
      expect(closedByManager.shift.status).toBe('CLOSED');
      expect(closedByManager.shift.closed_by_id).toBe(managerUser.id);

      await expect(
        service.getSummary(99999, managerUser),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('listShifts', () => {
    it('scopes regular cashier to own shifts while manager sees all', async () => {
      const { service } = createHarness();
      await service.openShift({ register_code: 'QUAY-01', opening_cash: 100000 }, cashierA);
      await service.openShift({ register_code: 'QUAY-02', opening_cash: 200000 }, cashierB);

      const ownList = await service.listShifts({}, cashierA);
      expect(ownList.total).toBe(1);
      expect(ownList.data[0].cashier_id).toBe(cashierA.id);

      await expect(
        service.listShifts({ cashier_id: cashierB.id }, cashierA),
      ).rejects.toThrow(ForbiddenException);

      const allList = await service.listShifts({}, managerUser);
      expect(allList.total).toBe(2);
    });
  });
});
