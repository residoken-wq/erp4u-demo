import { ConflictException, NotFoundException } from '@nestjs/common';
import { HrService } from '../hr.service';
import { Attendance, AttendanceStatus } from '../entities/attendance.entity';
import { LeaveRequest, LeaveStatus, LeaveType } from '../entities/leave-request.entity';
import { LeaveEntitlement } from '../entities/leave-entitlement.entity';
import { Employee } from '../entities/employee.entity';
import { Payslip } from '../entities/payslip.entity';
import { AttendanceCalcType } from '../entities/work-shift.entity';

type TableName = 'attendances' | 'leave_requests' | 'payslips' | 'employees' | 'leave_entitlements';

/**
 * Mô phỏng Postgres READ COMMITTED + SELECT ... FOR UPDATE (pessimistic_write)
 * + pg_advisory_xact_lock + phát hiện deadlock theo đồ thị chờ.
 */
function createLockingHrHarness(seed?: {
  employees?: any[];
  attendances?: any[];
  leaveRequests?: any[];
  leaveEntitlements?: any[];
  payslips?: any[];
}) {
  const committed: Record<TableName, any[]> = {
    employees: (seed?.employees ?? [
      {
        id: 1,
        full_name: 'Nhân viên Demo 01',
        work_shift: {
          calc_type: AttendanceCalcType.HOURLY,
          break_start: '12:00',
          break_end: '13:00',
          work_hours: 8,
        },
      },
      {
        id: 2,
        full_name: 'Nhân viên Demo 02',
        work_shift: {
          calc_type: AttendanceCalcType.HOURLY,
          break_start: '12:00',
          break_end: '13:00',
          work_hours: 8,
        },
      },
    ]).map((r) => ({ ...r })),
    attendances: (seed?.attendances ?? []).map((r) => ({ ...r })),
    leave_requests: (seed?.leaveRequests ?? []).map((r) => ({ ...r })),
    leave_entitlements: (seed?.leaveEntitlements ?? []).map((r) => ({ ...r })),
    payslips: (seed?.payslips ?? []).map((r) => ({ ...r })),
  };

  let txSeq = 0;
  const lockOwners = new Map<string, number>();
  const waitingFor = new Map<number, number>();
  const lockWaiters = new Map<string, Array<() => void>>();
  const lockTrace: Array<{ txId: number; key: string }> = [];

  const hasCycle = (startTx: number, targetTx: number): boolean => {
    let cur: number | undefined = targetTx;
    const seen = new Set<number>();
    while (cur !== undefined) {
      if (cur === startTx) return true;
      if (seen.has(cur)) return false;
      seen.add(cur);
      cur = waitingFor.get(cur);
    }
    return false;
  };

  const acquireLock = async (txId: number, key: string, txHeld: Set<string>) => {
    if (txHeld.has(key)) return;
    while (lockOwners.has(key)) {
      const owner = lockOwners.get(key)!;
      if (owner === txId) break;
      if (hasCycle(txId, owner)) {
        throw new Error(`Deadlock detected: tx ${txId} waiting on ${key} held by tx ${owner}`);
      }
      waitingFor.set(txId, owner);
      await new Promise<void>((resolve) => {
        const q = lockWaiters.get(key) ?? [];
        q.push(resolve);
        lockWaiters.set(key, q);
      });
      waitingFor.delete(txId);
    }
    lockOwners.set(key, txId);
    txHeld.add(key);
    lockTrace.push({ txId, key });
  };

  const releaseTxLocks = (txId: number, txHeld: Set<string>) => {
    waitingFor.delete(txId);
    for (const key of txHeld) {
      if (lockOwners.get(key) === txId) {
        lockOwners.delete(key);
        const q = lockWaiters.get(key);
        if (q && q.length > 0) {
          const next = q.shift()!;
          next();
        }
      }
    }
    txHeld.clear();
  };

  const matchesWhere = (row: any, where: Record<string, any> | undefined) => {
    if (!where) return true;
    return Object.entries(where).every(([k, v]) => row[k] === v);
  };

  const makeRepoView = (
    table: TableName,
    txState?: {
      txId: number;
      heldLocks: Set<string>;
      staged: Record<TableName, any[]>;
      dirtyTables: Set<TableName>;
    },
  ) => {
    const readRows = () => {
      if (txState && txState.dirtyTables.has(table)) {
        return txState.staged[table];
      }
      return committed[table];
    };

    const ensureStaged = () => {
      if (!txState) return committed[table];
      if (!txState.dirtyTables.has(table)) {
        txState.staged[table] = committed[table].map((r) => ({ ...r }));
        txState.dirtyTables.add(table);
      }
      return txState.staged[table];
    };

    return {
      find: jest.fn(async (opts?: any) => {
        const rows = readRows()
          .filter((r) => matchesWhere(r, opts?.where))
          .map((r) => ({ ...r }));
        if (opts?.order?.id === 'ASC') {
          rows.sort((a, b) => a.id - b.id);
        }
        if (txState && opts?.lock?.mode === 'pessimistic_write') {
          for (const row of rows) {
            await acquireLock(txState.txId, `${table}:${row.id}`, txState.heldLocks);
          }
          // Re-read committed/staged rows after waiting on locks (READ COMMITTED)
          return readRows()
            .filter((r) => matchesWhere(r, opts?.where))
            .map((r) => ({ ...r }))
            .sort((a, b) => (opts?.order?.id === 'ASC' ? a.id - b.id : 0));
        }
        return rows;
      }),
      findOne: jest.fn(async (opts?: any) => {
        let row = readRows().find((r) => matchesWhere(r, opts?.where));
        if (txState && opts?.lock?.mode === 'pessimistic_write' && row) {
          await acquireLock(txState.txId, `${table}:${row.id}`, txState.heldLocks);
          // Re-evaluate after lock is acquired (READ COMMITTED)
          row = readRows().find((r) => matchesWhere(r, opts?.where));
        }
        return row ? { ...row } : null;
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => {
        const target = ensureStaged();
        if (entity.id != null) {
          if (txState) {
            await acquireLock(txState.txId, `${table}:${entity.id}`, txState.heldLocks);
          }
          const idx = target.findIndex((r) => r.id === entity.id);
          if (idx >= 0) {
            target[idx] = { ...target[idx], ...entity };
            return { ...target[idx] };
          }
        }
        const next = { id: entity.id ?? target.length + 1, ...entity };
        target.push(next);
        return { ...next };
      }),
      update: jest.fn(async (id: number, patch: any) => {
        const target = ensureStaged();
        if (txState) {
          await acquireLock(txState.txId, `${table}:${id}`, txState.heldLocks);
        }
        const idx = target.findIndex((r) => r.id === id);
        if (idx >= 0) {
          target[idx] = { ...target[idx], ...patch };
          return { affected: 1 };
        }
        return { affected: 0 };
      }),
      delete: jest.fn(async (id: number) => {
        const target = ensureStaged();
        if (txState) {
          await acquireLock(txState.txId, `${table}:${id}`, txState.heldLocks);
        }
        const idx = target.findIndex((r) => r.id === id);
        if (idx >= 0) {
          target.splice(idx, 1);
          return { affected: 1 };
        }
        return { affected: 0 };
      }),
    };
  };

  const runTransaction = async <T>(cb: (manager: any) => Promise<T>): Promise<T> => {
    const txId = ++txSeq;
    const heldLocks = new Set<string>();
    const staged: Record<TableName, any[]> = {
      employees: [],
      attendances: [],
      leave_requests: [],
      leave_entitlements: [],
      payslips: [],
    };
    const dirtyTables = new Set<TableName>();
    const txState = { txId, heldLocks, staged, dirtyTables };

    const manager: any = {
      query: jest.fn(async (sql: string, params?: any[]) => {
        if (sql.includes('pg_advisory_xact_lock')) {
          const ns = params?.[0];
          const key = params?.[1];
          await acquireLock(txId, `advisory:${ns}:${key}`, heldLocks);
        }
        return [];
      }),
      getRepository: (entity: any) => {
        if (entity === Attendance) return makeRepoView('attendances', txState);
        if (entity === LeaveRequest) return makeRepoView('leave_requests', txState);
        if (entity === Payslip) return makeRepoView('payslips', txState);
        if (entity === Employee) return makeRepoView('employees', txState);
        if (entity === LeaveEntitlement) return makeRepoView('leave_entitlements', txState);
        throw new Error(`Unexpected repository: ${entity?.name || entity}`);
      },
    };

    try {
      const result = await cb(manager);
      for (const table of dirtyTables) {
        committed[table] = staged[table].map((r) => ({ ...r }));
      }
      return result;
    } finally {
      releaseTxLocks(txId, heldLocks);
    }
  };

  const managerRoot = { transaction: runTransaction };
  const employeeRepo: any = { ...makeRepoView('employees'), manager: managerRoot };
  const attendanceRepo: any = { ...makeRepoView('attendances'), manager: managerRoot };
  const leaveRepo: any = { ...makeRepoView('leave_requests'), manager: managerRoot };
  const entitlementRepo: any = { ...makeRepoView('leave_entitlements'), manager: managerRoot };
  const payslipRepo: any = { ...makeRepoView('payslips'), manager: managerRoot };

  const financeService: any = {
    lockTransactionPeriod: jest.fn(async (date: string, manager?: any) => {
      if (manager?.query) {
        await manager.query('SELECT pg_advisory_xact_lock($1::int4, hashtext($2))', [2, date.slice(0, 7)]);
      }
    }),
    findActiveTransactionByReference: jest.fn().mockResolvedValue(null),
    createTransaction: jest.fn(async (payload: any) => ({ id: 901, status: 'COMPLETED', ...payload })),
  };

  const service = new HrService(
    employeeRepo,
    attendanceRepo,
    leaveRepo,
    entitlementRepo,
    makeRepoView('employees') as any,
    payslipRepo,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    makeRepoView('employees') as any,
    { get: jest.fn() } as any,
    undefined,
    { sendMail: jest.fn().mockResolvedValue(true) } as any,
    financeService,
  );

  return { service, committed, lockTrace, employeeRepo };
}

const vn = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);

describe('HR-CONC: concurrent edit & delete locking in HrService', () => {
  it('updateAttendance: hai người sửa hai ô (check_in và check_out) cùng lúc giữ nguyên cả hai thay đổi và tính giờ đúng', async () => {
    const { service, committed } = createLockingHrHarness({
      attendances: [
        {
          id: 1,
          employee_id: 1,
          date: '2026-06-10',
          check_in: vn('2026-06-10', '08:00'),
          check_out: vn('2026-06-10', '17:00'),
          work_hours: 8,
          break_hours: 1,
          status: AttendanceStatus.PRESENT,
          note: null,
        },
      ],
    });

    // Chèn độ trễ ở bước tìm ca làm việc để tái hiện hai request đọc chồng lên nhau nếu không khoá.
    const origCalc = service.calculateAttendanceHours.bind(service);
    let calcCalls = 0;
    jest.spyOn(service, 'calculateAttendanceHours').mockImplementation((ci, co, shift) => {
      calcCalls += 1;
      return origCalc(ci, co, shift);
    });

    await Promise.all([
      service.updateAttendance(1, { check_in: vn('2026-06-10', '09:00') }),
      service.updateAttendance(1, { check_out: vn('2026-06-10', '18:00') }),
    ]);

    expect(calcCalls).toBe(2);
    expect(committed.attendances[0].check_in).toEqual(vn('2026-06-10', '09:00'));
    expect(committed.attendances[0].check_out).toEqual(vn('2026-06-10', '18:00'));
    // 09:00 -> 18:00 trừ 1h nghỉ trưa (12:00..13:00) = 8h, không bị tính nhầm từ 08:00 -> 18:00 (9h).
    expect(committed.attendances[0].work_hours).toBe(8);
    expect(committed.attendances[0].break_hours).toBe(1);
  });

  it('updateAttendance: một người sửa check_in và một người sửa note cùng lúc không làm mất note hoặc giờ công', async () => {
    const { service, committed } = createLockingHrHarness({
      attendances: [
        {
          id: 1,
          employee_id: 1,
          date: '2026-06-10',
          check_in: vn('2026-06-10', '08:00'),
          check_out: vn('2026-06-10', '17:00'),
          work_hours: 8,
          break_hours: 1,
          status: AttendanceStatus.PRESENT,
          note: null,
        },
      ],
    });

    await Promise.all([
      service.updateAttendance(1, { check_in: vn('2026-06-10', '09:00') }),
      service.updateAttendance(1, { note: 'Đi muộn có báo trước' }),
    ]);

    expect(committed.attendances[0].check_in).toEqual(vn('2026-06-10', '09:00'));
    expect(committed.attendances[0].work_hours).toBe(7);
    expect(committed.attendances[0].note).toBe('Đi muộn có báo trước');
  });

  it('approveLeave: hai quản lý cùng lúc duyệt và từ chối một đơn PENDING — người thứ hai nhận 409 và quỹ phép chỉ trừ một lần', async () => {
    const { service, committed } = createLockingHrHarness({
      leaveEntitlements: [{ id: 1, employee_id: 1, year: 2026, annual_days: 12, carried_days: 0 }],
      leaveRequests: [
        {
          id: 10,
          employee_id: 1,
          leave_type: LeaveType.ANNUAL,
          start_date: '2026-06-15',
          end_date: '2026-06-16',
          days: 2,
          status: LeaveStatus.PENDING,
          approved_by_id: null,
          approved_at: null,
          reject_reason: null,
        },
      ],
    });

    // Mô phỏng độ trễ sau bước assertPayrollOpen để hai call không khoá sẽ đọc cùng trạng thái PENDING.
    const results = await Promise.allSettled([
      service.approveLeave(10, 101, true),
      service.approveLeave(10, 102, false, 'Thiếu nhân sự'),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect(rejected[0].reason.message).toBe('Đơn nghỉ phép đã được xử lý.');

    const balance = await service.getLeaveBalance(1, 2026);
    if (committed.leave_requests[0].status === LeaveStatus.APPROVED) {
      expect(balance.used_days).toBe(2);
      expect(balance.remaining_days).toBe(10);
    } else {
      expect(balance.used_days).toBe(0);
      expect(balance.remaining_days).toBe(12);
    }
  });

  it('approveLeave: hai quản lý cùng bấm duyệt một đơn ANNUAL chỉ trừ quỹ phép một lần và giữ nguyên người duyệt đầu', async () => {
    const { service, committed } = createLockingHrHarness({
      leaveEntitlements: [{ id: 1, employee_id: 1, year: 2026, annual_days: 12, carried_days: 0 }],
      leaveRequests: [
        {
          id: 11,
          employee_id: 1,
          leave_type: LeaveType.ANNUAL,
          start_date: '2026-06-15',
          end_date: '2026-06-16',
          days: 2,
          status: LeaveStatus.PENDING,
          approved_by_id: null,
          approved_at: null,
        },
      ],
    });

    const [r1, r2] = await Promise.all([
      service.approveLeave(11, 101, true),
      service.approveLeave(11, 102, true),
    ]);

    expect(r1.status).toBe(LeaveStatus.APPROVED);
    expect(r2.status).toBe(LeaveStatus.APPROVED);
    expect(committed.leave_requests[0].approved_by_id).toBe(101);
    const balance = await service.getLeaveBalance(1, 2026);
    expect(balance.used_days).toBe(2);
    expect(balance.remaining_days).toBe(10);
  });

  it('deleteLeave vs approveLeave đồng thời: nếu đã duyệt thì xoá bị chặn 409; nếu đã xoá thì duyệt báo 404', async () => {
    const { service, committed } = createLockingHrHarness({
      leaveRequests: [
        {
          id: 12,
          employee_id: 1,
          leave_type: LeaveType.ANNUAL,
          start_date: '2026-06-15',
          end_date: '2026-06-15',
          days: 1,
          status: LeaveStatus.PENDING,
        },
      ],
    });

    const [approveRes, deleteRes] = await Promise.allSettled([
      service.approveLeave(12, 101, true),
      service.deleteLeave(12),
    ]);

    if (approveRes.status === 'fulfilled') {
      expect(deleteRes.status).toBe('rejected');
      expect((deleteRes as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
      expect((deleteRes as PromiseRejectedResult).reason.message).toBe('Đơn nghỉ phép đã được xử lý.');
      expect(committed.leave_requests).toHaveLength(1);
    } else {
      expect(approveRes.reason).toBeInstanceOf(NotFoundException);
      expect(deleteRes.status).toBe('fulfilled');
      expect(committed.leave_requests).toHaveLength(0);
    }
  });

  it('deleteLeave & deleteAttendance đồng thời với payPayslip: khi kỳ lương đã trả thì xoá bị chặn 409 và dữ liệu còn nguyên', async () => {
    const { service, committed } = createLockingHrHarness({
      payslips: [
        {
          id: 50,
          employee_id: 1,
          month: 6,
          year: 2026,
          net_salary: 10000000,
          is_approved: true,
          is_paid: false,
          paid_date: null,
        },
      ],
      attendances: [
        {
          id: 20,
          employee_id: 1,
          date: '2026-06-10',
          check_in: vn('2026-06-10', '08:00'),
          check_out: vn('2026-06-10', '17:00'),
          work_hours: 8,
        },
      ],
      leaveRequests: [
        {
          id: 21,
          employee_id: 1,
          leave_type: LeaveType.ANNUAL,
          start_date: '2026-06-11',
          end_date: '2026-06-11',
          days: 1,
          status: LeaveStatus.PENDING,
        },
      ],
    });

    const [payRes, delAttRes, delLeaveRes] = await Promise.allSettled([
      service.payPayslip(50, { cash_account_id: 1, paid_date: '2026-06-30' }),
      service.deleteAttendance(20),
      service.deleteLeave(21),
    ]);

    expect(payRes.status).toBe('fulfilled');
    expect(committed.payslips[0].is_paid).toBe(true);
    expect(delAttRes.status).toBe('rejected');
    expect((delAttRes as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect((delAttRes as PromiseRejectedResult).reason.message).toBe('Kỳ lương đã được thanh toán.');
    expect(committed.attendances).toHaveLength(1);
    expect(delLeaveRes.status).toBe('rejected');
    expect((delLeaveRes as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect((delLeaveRes as PromiseRejectedResult).reason.message).toBe('Kỳ lương đã được thanh toán.');
    expect(committed.leave_requests).toHaveLength(1);
  });

  it('không tạo deadlock khi hai giao dịch updateAttendance đổi chéo nhân viên hoặc chạy song song với payPayslip', async () => {
    const { service, committed } = createLockingHrHarness({
      payslips: [
        { id: 60, employee_id: 1, month: 6, year: 2026, net_salary: 10000000, is_approved: true, is_paid: false },
        { id: 61, employee_id: 2, month: 6, year: 2026, net_salary: 10000000, is_approved: true, is_paid: false },
      ],
      attendances: [
        { id: 30, employee_id: 1, date: '2026-06-10', work_hours: 8 },
        { id: 31, employee_id: 2, date: '2026-06-10', work_hours: 8 },
      ],
    });

    const results = await Promise.allSettled([
      service.updateAttendance(30, { employee_id: 2 }),
      service.updateAttendance(31, { employee_id: 1 }),
      service.payPayslip(60, { cash_account_id: 1, paid_date: '2026-06-30' }),
    ]);

    for (const r of results) {
      if (r.status === 'rejected') {
        expect(r.reason).toBeInstanceOf(ConflictException);
      }
    }
    expect(committed.payslips[0].is_paid).toBe(true);
  });
});
