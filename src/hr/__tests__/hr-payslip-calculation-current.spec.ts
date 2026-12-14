import { HrService } from '../hr.service';
import { AttendanceCalcType } from '../entities/work-shift.entity';
import { Employee } from '../entities/employee.entity';

describe('HrService Payslip Daily/Hourly & Insurance Current Behavior (TEST-COV12)', () => {
  let service: HrService;
  let mockEmployeeRepo: any;
  let mockPayslipRepo: any;

  const makeRepo = () => ({
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((data) => ({ ...data })),
    save: jest.fn(async (data) => ({ id: data.id || 1, ...data })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  });

  beforeEach(() => {
    mockEmployeeRepo = makeRepo();
    mockPayslipRepo = makeRepo();
    const manager = {
      query: jest.fn(),
      getRepository: entity => entity === Employee ? mockEmployeeRepo : mockPayslipRepo,
      transaction: async callback => callback(manager),
    };
    mockPayslipRepo.manager = manager;

    service = new HrService(
      mockEmployeeRepo,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      mockPayslipRepo,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      { get: jest.fn() } as any,
      undefined,
      { sendMail: jest.fn().mockResolvedValue(true) } as any,
    );
  });

  it.each([
    [{ standard_work_days: 0 }, 'Cấu hình công chuẩn phải lớn hơn 0.'],
    [{ standard_work_days: -1 }, 'Cấu hình công chuẩn phải lớn hơn 0.'],
    [{ actual_work_days: -1 }, 'Công thực tế và lương cơ bản phải là số không âm.'],
    [{ base_salary: -1 }, 'Công thực tế và lương cơ bản phải là số không âm.'],
  ])('rejects invalid payroll inputs %o on creation and recalculation', async (changes, message) => {
    const draft = {
      employee_id: 1, month: 12, year: 2026, base_salary: 2600000,
      standard_work_days: 26, actual_work_days: 1,
    };
    await expect(service.createPayslip({ ...draft, ...changes })).rejects.toThrow(message);

    mockPayslipRepo.findOne.mockResolvedValueOnce({ id: 1, ...draft });
    await expect(service.updatePayslip(1, changes)).rejects.toThrow(message);
    expect(mockPayslipRepo.save).not.toHaveBeenCalled();
  });

  it('uses 26 standard days when the field is omitted for a daily shift', async () => {
    const payslip = await service.createPayslip({
      employee_id: 1, month: 12, year: 2026, base_salary: 2600000, actual_work_days: 1,
    });
    expect(payslip.actual_salary).toBe(100000);
  });

  it('ca ngày làm tròn lương thực tế về 1.000 nhưng tính bảo hiểm trên base_salary gốc', async () => {
    mockEmployeeRepo.findOne.mockResolvedValueOnce({
      id: 2,
      work_shift: { calc_type: AttendanceCalcType.DAILY },
    });

    const payslip = await service.createPayslip({
      employee_id: 2,
      month: 12,
      year: 2026,
      base_salary: 2600000,
      standard_work_days: 26,
      actual_work_days: 10.004,
      allowance_meal: 500000,
      include_insurance: true,
    });

    // actual_salary = Math.round((2600000 / 26 * 10.004) / 1000) * 1000 = 1000000
    expect(payslip.actual_salary).toBe(1000000);
    expect(payslip.gross_income).toBe(1500000);
    // Bảo hiểm tính trên base_salary = 2.600.000
    expect(payslip.bhxh_employee).toBe(Math.round(2600000 * 0.08));
    expect(payslip.bhyt_employee).toBe(Math.round(2600000 * 0.015));
    expect(payslip.bhtn_employee).toBe(Math.round(2600000 * 0.01));
    expect(payslip.bhxh_company).toBe(Math.round(2600000 * 0.175));
  });

  it('ca giờ làm tròn lương thực tế về 1.000 trước khi cộng phụ cấp và tính bảo hiểm trên lương đã làm tròn', async () => {
    // Ví dụ GAP-CHECK11: ca giờ lương thô 100.500 -> làm tròn 101.000, BHXH NLĐ 8% = 8.080 (so với 8.040 trên cơ sở thô)
    mockEmployeeRepo.findOne.mockResolvedValueOnce({
      id: 3,
      work_shift: { calc_type: AttendanceCalcType.HOURLY },
    });

    const payslip = await service.createPayslip({
      employee_id: 3,
      month: 12,
      year: 2026,
      base_salary: 100500,
      actual_work_days: 1,
      allowance_meal: 50000,
      include_insurance: true,
    });

    expect(payslip.actual_salary).toBe(101000);
    expect(payslip.gross_income).toBe(151000);
    expect(payslip.bhxh_employee).toBe(8080);
    expect(payslip.bhxh_company).toBe(Math.round(101000 * 0.175));
  });

  it.skip('BUG: thống nhất cơ sở bảo hiểm ca giờ trên lương thô (8.040 với 100.500đ) hoặc đồng bộ quy tắc làm tròn với ca ngày', async () => {
    mockEmployeeRepo.findOne.mockResolvedValueOnce({
      id: 3,
      work_shift: { calc_type: AttendanceCalcType.HOURLY },
    });

    const payslip = await service.createPayslip({
      employee_id: 3,
      month: 12,
      year: 2026,
      base_salary: 100500,
      actual_work_days: 1,
      include_insurance: true,
    });
    expect(payslip.bhxh_employee).toBe(8040);
  });
});
