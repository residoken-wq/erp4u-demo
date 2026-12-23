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
    await expect(service.createPayslip({ ...draft, ...changes })).rejects.toMatchObject({ status: 400, message });

    mockPayslipRepo.findOne.mockResolvedValueOnce({ id: 1, ...draft });
    await expect(service.updatePayslip(1, changes)).rejects.toMatchObject({ status: 400, message });
    expect(mockPayslipRepo.save).not.toHaveBeenCalled();
  });

  it('uses 26 standard days when the field is omitted for a daily shift', async () => {
    const payslip = await service.createPayslip({
      employee_id: 1, month: 12, year: 2026, base_salary: 2600000, actual_work_days: 1,
    });
    expect(payslip.actual_salary).toBe(100000);
    expect(payslip).toMatchObject({
      standard_work_days: 26, standard_work_days_source: 'DEFAULT', standard_work_days_defaulted: true,
    });
    expect(mockPayslipRepo.save).toHaveBeenCalledWith(expect.objectContaining({ standard_work_days_source: 'DEFAULT' }));
  });

  it.each(['DEFAULT', 'MANUAL', 'SCHEDULE', null] as const)('reads and preserves source %s on recalculation', async source => {
    const row = { id: 1, employee_id: 1, month: 12, year: 2026, standard_work_days: '26.0', standard_work_days_source: source };
    const expected = { standard_work_days_source: source, standard_work_days_defaulted: source === 'DEFAULT' };
    mockPayslipRepo.find.mockResolvedValue([row]);
    mockPayslipRepo.findOne.mockResolvedValue(row);
    expect((await service.findPayslips())[0]).toMatchObject(expected);
    expect(await service.findOnePayslip(1)).toMatchObject(expected);
    expect(await service.updatePayslip(1, { bonus: 1000, standard_work_days_source: 'MANUAL' })).toMatchObject(expected);
    expect(await service.updatePayslip(1, { standard_work_days: 26 })).toMatchObject({
      standard_work_days_source: 'MANUAL', standard_work_days_defaulted: false,
    });
  });

  it('does not warn for 26 days calculated from the shift calendar', async () => {
    const result = await service.createPayslip({ employee_id: 1, month: 6, year: 2026 });
    expect(result).toMatchObject({
      standard_work_days: 26, standard_work_days_source: 'SCHEDULE', standard_work_days_defaulted: false,
    });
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
    expect(payslip).toMatchObject({ standard_work_days_source: 'MANUAL', standard_work_days_defaulted: false });
    expect(payslip.gross_income).toBe(1500000);
    // Bảo hiểm tính trên base_salary = 2.600.000
    expect(payslip.bhxh_employee).toBe(Math.round(2600000 * 0.08));
    expect(payslip.bhyt_employee).toBe(Math.round(2600000 * 0.015));
    expect(payslip.bhtn_employee).toBe(Math.round(2600000 * 0.01));
    expect(payslip.bhxh_company).toBe(Math.round(2600000 * 0.175));
  });

  it('ca giờ làm tròn lương thực tế về 1.000 nhưng tính bảo hiểm trên lương thô trước làm tròn (35-09)', async () => {
    // Ca giờ lương thô 100.500 -> actual_salary làm tròn 101.000, nhưng BHXH NLĐ 8% tính trên 100.500 = 8.040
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
    expect(payslip.bhxh_employee).toBe(8040);
    expect(payslip.bhyt_employee).toBe(Math.round(100500 * 0.015));
    expect(payslip.bhtn_employee).toBe(Math.round(100500 * 0.01));
    expect(payslip.bhxh_company).toBe(Math.round(100500 * 0.175));
  });

  it('35-09: cùng mức lương trước làm tròn, ca ngày và ca giờ ra cùng cơ sở BHXH và cùng số tiền BHXH', async () => {
    mockEmployeeRepo.findOne
      .mockResolvedValueOnce({ id: 10, work_shift: { calc_type: AttendanceCalcType.DAILY } })
      .mockResolvedValueOnce({ id: 11, work_shift: { calc_type: AttendanceCalcType.HOURLY } });

    const dailyPayslip = await service.createPayslip({
      employee_id: 10,
      month: 12,
      year: 2026,
      base_salary: 5000500,
      standard_work_days: 26,
      actual_work_days: 26,
      include_insurance: true,
    });

    const hourlyPayslip = await service.createPayslip({
      employee_id: 11,
      month: 12,
      year: 2026,
      base_salary: 50000,
      actual_work_days: 100.01, // lương thô = 5.000.500, actual_salary làm tròn = 5.001.000
      include_insurance: true,
    });

    expect(dailyPayslip.actual_salary).toBe(5001000);
    expect(hourlyPayslip.actual_salary).toBe(5001000);
    expect(hourlyPayslip.bhxh_employee).toBe(dailyPayslip.bhxh_employee);
    expect(hourlyPayslip.bhyt_employee).toBe(dailyPayslip.bhyt_employee);
    expect(hourlyPayslip.bhtn_employee).toBe(dailyPayslip.bhtn_employee);
    expect(hourlyPayslip.bhxh_company).toBe(dailyPayslip.bhxh_company);
    expect(hourlyPayslip.bhyt_company).toBe(dailyPayslip.bhyt_company);
    expect(hourlyPayslip.bhtn_company).toBe(dailyPayslip.bhtn_company);
    expect(hourlyPayslip.bhxh_employee).toBe(Math.round(5000500 * 0.08));
  });

  it('preserves 2-decimal actual_work_days and insurance base across create, reload, and allowance update', async () => {
    const hourlyEmployee = { id: 12, work_shift: { calc_type: AttendanceCalcType.HOURLY } };
    mockEmployeeRepo.findOne.mockResolvedValue(hourlyEmployee);

    const created = await service.createPayslip({
      employee_id: 12,
      month: 12,
      year: 2026,
      base_salary: 10000,
      actual_work_days: 8.24,
      allowance_meal: 0,
      include_insurance: true,
    });
    expect(created.actual_salary).toBe(82000);
    expect(created.bhxh_employee).toBe(6592);

    // Giả lập đọc lại từ PostgreSQL numeric(6,2) với đầy đủ 2 chữ số thập phân
    mockPayslipRepo.findOne.mockResolvedValueOnce({
      ...created,
      id: 99,
      actual_work_days: Number(created.actual_work_days).toFixed(2) as any,
      is_paid: false,
      is_approved: false,
    });
    const updated = await service.updatePayslip(99, { allowance_meal: 500000 });
    expect(updated.actual_salary).toBe(82000);
    expect(updated.gross_income).toBe(582000);
    expect(updated.bhxh_employee).toBe(6592);
  });

  it('rounds BHYT accurately at half-dong boundary without float representation drift', async () => {
    mockEmployeeRepo.findOne
      .mockResolvedValueOnce({ id: 13, work_shift: { calc_type: AttendanceCalcType.HOURLY } })
      .mockResolvedValueOnce({ id: 14, work_shift: { calc_type: AttendanceCalcType.HOURLY } });

    // 20.500 * 8,2 = 168.100; 168.100 * 1,5% = 2.521,5đ -> 2.522đ (tránh 2521.4999999999995 -> 2.521đ)
    const boundary = await service.createPayslip({
      employee_id: 13,
      month: 12,
      year: 2026,
      base_salary: 20500,
      actual_work_days: 8.2,
      include_insurance: true,
    });
    expect(boundary.actual_salary).toBe(168000);
    expect(boundary.bhyt_employee).toBe(2522);
    expect(boundary.bhxh_employee).toBe(13448);
    expect(boundary.bhtn_employee).toBe(1681);

    // 30.000 * 1,15 = 34.500 (tránh 34499.99999999999 -> làm tròn lương 34.000đ và BHYT 517đ)
    const boundary2 = await service.createPayslip({
      employee_id: 14,
      month: 12,
      year: 2026,
      base_salary: 30000,
      actual_work_days: 1.15,
      include_insurance: true,
    });
    expect(boundary2.actual_salary).toBe(35000);
    expect(boundary2.bhyt_employee).toBe(518);
  });
});
