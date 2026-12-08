import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Not } from 'typeorm';
import { HrService } from '../hr.service';
import { HrController } from '../hr.controller';
import { Payslip } from '../entities/payslip.entity';
import { Employee } from '../entities/employee.entity';
import { FinanceService } from '../../finance/finance.service';
import { PERMISSION_KEY, RBAC_KEY } from '../../auth/permissions.decorator';

describe('HrService.payPayslip & HrController.payPayslip (FIX-HR2)', () => {
  const makeBasicRepo = () => ({
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((data) => ({ ...data })),
    save: jest.fn(async (data) => ({ id: data.id || 1, ...data })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  });

  function createHarness(options?: {
    initialPayslips?: any[];
    initialEmployees?: any[];
    initialTransactions?: any[];
  }) {
    const db = {
      payslips: (options?.initialPayslips ?? [
        {
          id: 1,
          employee_id: 10,
          month: 12,
          year: 2026,
          net_salary: 12000000,
          is_paid: false,
          paid_date: null,
          note: null,
        },
      ]).map((p) => ({ ...p })),
      employees: (options?.initialEmployees ?? [
        { id: 10, full_name: 'Nhân viên Test 01' },
      ]).map((e) => ({ ...e })),
      transactions: (options?.initialTransactions ?? []).map((t) => ({ ...t })),
    };

    const makeTxManager = (snapshot: typeof db) => {
      const txPayslipRepo = {
        findOne: jest.fn(async (opts: any) => {
          const found = snapshot.payslips.find((p) => p.id === opts?.where?.id);
          return found ? { ...found } : null;
        }),
        save: jest.fn(async (entity: any) => {
          const idx = snapshot.payslips.findIndex((p) => p.id === entity.id);
          if (idx >= 0) {
            snapshot.payslips[idx] = { ...entity };
            return { ...snapshot.payslips[idx] };
          }
          snapshot.payslips.push({ ...entity });
          return { ...entity };
        }),
      };

      const txEmployeeRepo = {
        findOne: jest.fn(async (opts: any) => {
          const found = snapshot.employees.find((e) => e.id === opts?.where?.id);
          return found ? { ...found } : null;
        }),
      };

      return {
        txPayslipRepo,
        txEmployeeRepo,
        snapshot,
        manager: {
          getRepository: jest.fn((entity: any) => {
            if (entity === Payslip) return txPayslipRepo;
            if (entity === Employee) return txEmployeeRepo;
            throw new Error(`Unexpected repository requested: ${entity?.name || entity}`);
          }),
        },
      };
    };

    let lastTxRepos: ReturnType<typeof makeTxManager> | null = null;

    const mockPayslipRepo: any = {
      ...makeBasicRepo(),
      manager: {
        transaction: jest.fn(async (cb: (manager: any) => Promise<any>) => {
          const snapshot = {
            payslips: db.payslips.map((p) => ({ ...p })),
            employees: db.employees.map((e) => ({ ...e })),
            transactions: db.transactions.map((t) => ({ ...t })),
          };
          lastTxRepos = makeTxManager(snapshot);
          const result = await cb(lastTxRepos.manager);
          db.payslips = snapshot.payslips;
          db.employees = snapshot.employees;
          db.transactions = snapshot.transactions;
          return result;
        }),
      },
    };

    const mockFinanceService: any = {
      findActiveTransactionByReference: jest.fn(
        async (referenceType: string, referenceCode: string, manager?: any) => {
          expect(manager).toBeDefined();
          const source = lastTxRepos?.snapshot.transactions ?? db.transactions;
          const found = source.find(
            (t) =>
              t.reference_type === referenceType &&
              t.reference_code === referenceCode &&
              t.status !== 'CANCELLED',
          );
          return found ? { ...found } : null;
        },
      ),
      createTransaction: jest.fn(async (payload: any, manager?: any) => {
        expect(manager).toBeDefined();
        const source = lastTxRepos?.snapshot.transactions ?? db.transactions;
        const created = {
          id: 500 + source.length + 1,
          status: 'COMPLETED',
          ...payload,
        };
        source.push(created);
        return created;
      }),
    };

    const service = new HrService(
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      mockPayslipRepo,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      makeBasicRepo() as any,
      { get: jest.fn() } as any,
      undefined,
      { sendMail: jest.fn().mockResolvedValue(true) } as any,
      mockFinanceService,
    );

    return {
      service,
      db,
      mockPayslipRepo,
      mockFinanceService,
      getLastTxRepos: () => lastTxRepos,
    };
  }

  it('chi thành công tạo đúng 1 phiếu chi với manager, khóa pessimistic_write và đặt is_paid = true', async () => {
    const { service, db, mockFinanceService, getLastTxRepos } = createHarness();

    const result = await service.payPayslip(1, {
      cash_account_id: 7,
      paid_date: '2026-12-09',
      note: 'Chi lương tháng 12/2026 - Nhân viên Test 01',
    });

    expect(mockFinanceService.findActiveTransactionByReference).toHaveBeenCalledTimes(1);
    expect(mockFinanceService.createTransaction).toHaveBeenCalledTimes(1);
    const [txPayload, txManager] = mockFinanceService.createTransaction.mock.calls[0];
    expect(txManager).toBeDefined();
    expect(txPayload).toEqual({
      type: 'EXPENSE',
      amount: 12000000,
      date: '2026-12-09',
      description: 'Chi lương tháng 12/2026 - Nhân viên Test 01',
      reference_type: 'PAYSLIP',
      reference_code: 'PAYSLIP-1',
      cash_account_id: 7,
    });

    const txRepos = getLastTxRepos()!;
    expect(txRepos.txPayslipRepo.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(mockFinanceService.findActiveTransactionByReference).toHaveBeenCalledWith(
      'PAYSLIP',
      'PAYSLIP-1',
      txRepos.manager,
    );

    expect(result.payslip.is_paid).toBe(true);
    expect(result.payslip.paid_date).toEqual(new Date('2026-12-09'));
    expect(result.payslip.note).toBe('Chi lương tháng 12/2026 - Nhân viên Test 01');
    expect(db.payslips[0].is_paid).toBe(true);
    expect(db.transactions).toHaveLength(1);
    expect(db.transactions[0].reference_code).toBe('PAYSLIP-1');
  });

  it('gọi lần 2 trả về 409 ConflictException và không tạo thêm phiếu chi', async () => {
    const { service, db, mockFinanceService } = createHarness();

    await service.payPayslip(1, { cash_account_id: 7, paid_date: '2026-12-09' });
    expect(mockFinanceService.createTransaction).toHaveBeenCalledTimes(1);

    await expect(
      service.payPayslip(1, { cash_account_id: 7, paid_date: '2026-12-09' }),
    ).rejects.toThrow(ConflictException);

    expect(mockFinanceService.createTransaction).toHaveBeenCalledTimes(1);
    expect(db.transactions).toHaveLength(1);
  });

  it('đã có phiếu chi PAYSLIP trạng thái khác CANCELLED trả về 409 và không tạo phiếu chi mới', async () => {
    const { service, db, mockFinanceService, getLastTxRepos } = createHarness({
      initialTransactions: [
        {
          id: 99,
          type: 'EXPENSE',
          status: 'COMPLETED',
          reference_type: 'PAYSLIP',
          reference_code: 'PAYSLIP-1',
          amount: 12000000,
        },
      ],
    });

    await expect(
      service.payPayslip(1, { cash_account_id: 7 }),
    ).rejects.toThrow(ConflictException);

    expect(mockFinanceService.createTransaction).not.toHaveBeenCalled();
    expect(getLastTxRepos()!.txPayslipRepo.save).not.toHaveBeenCalled();
    expect(db.payslips[0].is_paid).toBe(false);
    expect(db.transactions).toHaveLength(1);
  });

  it('cho phép chi lại nếu phiếu chi PAYSLIP trước đó đã bị CANCELLED', async () => {
    const { service, db, mockFinanceService } = createHarness({
      initialTransactions: [
        {
          id: 98,
          type: 'EXPENSE',
          status: 'CANCELLED',
          reference_type: 'PAYSLIP',
          reference_code: 'PAYSLIP-1',
          amount: 12000000,
        },
      ],
    });

    const result = await service.payPayslip(1, { cash_account_id: 7 });

    expect(mockFinanceService.createTransaction).toHaveBeenCalledTimes(1);
    expect(result.payslip.is_paid).toBe(true);
    expect(db.transactions).toHaveLength(2);
  });

  it('lỗi khi tạo phiếu chi → rollback, không đặt is_paid = true', async () => {
    const { service, db, mockFinanceService, getLastTxRepos } = createHarness();
    mockFinanceService.createTransaction.mockRejectedValueOnce(
      new BadRequestException('Kỳ kế toán đã khóa'),
    );

    await expect(
      service.payPayslip(1, { cash_account_id: 7, paid_date: '2026-12-09' }),
    ).rejects.toThrow(BadRequestException);

    expect(getLastTxRepos()!.txPayslipRepo.save).not.toHaveBeenCalled();
    expect(db.payslips[0].is_paid).toBe(false);
    expect(db.payslips[0].paid_date).toBeNull();
    expect(db.transactions).toHaveLength(0);
  });

  it('ném 404 NotFoundException khi phiếu lương không tồn tại', async () => {
    const { service, mockFinanceService } = createHarness();

    await expect(
      service.payPayslip(999, { cash_account_id: 7 }),
    ).rejects.toThrow(NotFoundException);

    expect(mockFinanceService.createTransaction).not.toHaveBeenCalled();
  });

  it('ném 400 BadRequestException khi ngày chi không hợp lệ', async () => {
    const { service, mockPayslipRepo, mockFinanceService } = createHarness();

    await expect(
      service.payPayslip(1, { cash_account_id: 7, paid_date: 'invalid-date' }),
    ).rejects.toThrow(BadRequestException);

    expect(mockPayslipRepo.manager.transaction).not.toHaveBeenCalled();
    expect(mockFinanceService.createTransaction).not.toHaveBeenCalled();
  });

  describe('FinanceService.findActiveTransactionByReference', () => {
    it('truy vấn giao dịch không CANCELLED qua manager được truyền vào', async () => {
      const txRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 55, reference_code: 'PAYSLIP-1' }),
      };
      const manager = {
        getRepository: jest.fn().mockReturnValue(txRepo),
      } as any;
      const financeService = new FinanceService(
        makeBasicRepo() as any,
        makeBasicRepo() as any,
        makeBasicRepo() as any,
        makeBasicRepo() as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const res = await financeService.findActiveTransactionByReference('PAYSLIP', 'PAYSLIP-1', manager);

      expect(res).toEqual({ id: 55, reference_code: 'PAYSLIP-1' });
      expect(txRepo.findOne).toHaveBeenCalledWith({
        where: {
          reference_type: 'PAYSLIP',
          reference_code: 'PAYSLIP-1',
          status: Not('CANCELLED'),
        },
      });
    });
  });

  describe('HrController.payPayslip permission checks', () => {
    it('gắn metadata quyền HR:update và yêu cầu FINANCE:create khi chi lương', async () => {
      const reflector = new Reflector();
      const legacyPerm = reflector.get(PERMISSION_KEY, HrController.prototype.payPayslip);
      const rbacRule = reflector.get(RBAC_KEY, HrController.prototype.payPayslip);

      expect(legacyPerm).toEqual({ moduleCode: 'HR', action: 'can_update' });
      expect(rbacRule).toEqual({ tier: 'PERM', any: [{ module: 'HR', action: 'update' }] });

      const mockHrService: any = {
        payPayslip: jest.fn().mockResolvedValue({ payslip: { id: 1, is_paid: true } }),
      };
      const mockPermCache: any = {
        hasAny: jest.fn().mockResolvedValue(false),
      };
      const controller = new HrController(mockHrService, mockPermCache);

      await expect(
        controller.payPayslip(1, { cash_account_id: 7 }, { user: { userId: 1, groupId: 2 } }),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPermCache.hasAny).toHaveBeenCalledWith(2, [{ module: 'FINANCE', action: 'create' }]);
      expect(mockHrService.payPayslip).not.toHaveBeenCalled();

      mockPermCache.hasAny.mockResolvedValueOnce(true);
      const res = await controller.payPayslip(
        1,
        { cash_account_id: 7 },
        { user: { userId: 1, groupId: 2 } },
      );
      expect(res).toEqual({ payslip: { id: 1, is_paid: true } });
      expect(mockHrService.payPayslip).toHaveBeenCalledWith(1, { cash_account_id: 7 });
    });
  });
});
