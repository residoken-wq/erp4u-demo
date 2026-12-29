import { HrService } from '../hr.service';

describe('ROUND-PAYROLL-COST mục 8: làm tròn từng khoản phiếu lương', () => {
  let service: HrService;
  let payslipRepo: any;
  const makeRepo = () => ({
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((d) => ({ ...d })),
    save: jest.fn(async (d) => ({ id: 1, ...d })),
    update: jest.fn(),
    delete: jest.fn(),
  });

  beforeEach(() => {
    const employeeRepo = makeRepo();
    payslipRepo = makeRepo();
    const manager: any = {
      query: jest.fn(),
      getRepository: (e: any) => (e?.name === 'Employee' ? employeeRepo : payslipRepo),
      transaction: async (cb: any) => cb(manager),
    };
    payslipRepo.manager = manager;
    service = new HrService(
      employeeRepo as any, makeRepo() as any, makeRepo() as any, makeRepo() as any, makeRepo() as any,
      payslipRepo, makeRepo() as any, makeRepo() as any, makeRepo() as any, makeRepo() as any,
      makeRepo() as any, makeRepo() as any, makeRepo() as any, makeRepo() as any, makeRepo() as any,
      makeRepo() as any, { get: jest.fn() } as any, undefined, { sendMail: jest.fn() } as any,
    );
  });

  const base = { employee_id: 1, month: 12, year: 2026, base_salary: 1000000, standard_work_days: 26, actual_work_days: 26, include_insurance: false };

  it('10.000,40 + 10.000,40 → mỗi khoản 10.000, thực lĩnh 1.020.000', async () => {
    const p: any = await service.createPayslip({ ...base, allowance_meal: 10000.4, allowance_transport: 10000.4 } as any);
    expect(p.allowance_meal).toBe(10000);
    expect(p.allowance_transport).toBe(10000);
    expect(p.gross_income).toBe(1020000);
    expect(p.net_salary).toBe(1020000);
  });

  it('ca lẻ khác: thưởng 5.000,5 và khấu trừ 2.000,6 → 5.001 và 2.001', async () => {
    const p: any = await service.createPayslip({ ...base, bonus: 5000.5, other_deductions: 2000.6 } as any);
    expect(p.bonus).toBe(5001);
    expect(p.other_deductions).toBe(2001);
    expect(p.net_salary).toBe(1000000 + 5001 - 2001);
  });

  it('số chẵn không đổi', async () => {
    const p: any = await service.createPayslip({ ...base, allowance_meal: 10000, bonus: 5000, union_fee: 1000 } as any);
    expect(p.net_salary).toBe(1000000 + 10000 + 5000 - 1000);
  });
});
