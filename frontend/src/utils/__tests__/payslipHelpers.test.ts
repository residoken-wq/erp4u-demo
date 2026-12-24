import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcStandardWorkDays,
  getDefaultedPayslips,
  formatBreakHoursLabel,
  formatWorkDaysSourceLabel,
  calcPayslipDeductionsSummary,
  getWorkDaysAlternatives,
  isHourlyPayslip,
  getPayslipWorkHoursBreakdown,
} from '../payslipHelpers.ts';

describe('Frontend Payslip Helpers', () => {
  it('counts only flagged payslips in the current selection', () => {
    const flagged = { standard_work_days: 26, standard_work_days_defaulted: true };
    const rows: { standard_work_days: number; standard_work_days_defaulted?: boolean }[] = [
      flagged, { standard_work_days: 26, standard_work_days_defaulted: false }, { standard_work_days: 26 },
    ];
    assert.deepEqual(getDefaultedPayslips(rows), [flagged]);
    assert.deepEqual(getDefaultedPayslips(rows.slice(1)), []);
  });

  it('calculates standard work days for 6-day and 5-day weeks', () => {
    // June 2026: 30 days, 4 Sundays -> 26 days (6-day week), 22 days (5-day week)
    assert.equal(calcStandardWorkDays(2026, 6, 6), 26);
    assert.equal(calcStandardWorkDays(2026, 6, 5), 22);
    assert.equal(calcStandardWorkDays(2026, 13, 6), 0);
  });

  it('formats work_days_source codes to readable Vietnamese labels', () => {
    assert.equal(formatWorkDaysSourceLabel('ATTENDANCE'), 'Chấm công & nghỉ không lương');
    assert.equal(formatWorkDaysSourceLabel('STANDARD_FALLBACK'), 'Công chuẩn (chưa có chấm công)');
    assert.equal(formatWorkDaysSourceLabel('HOURLY_ATTENDANCE'), 'Chấm công theo giờ');
    assert.equal(formatWorkDaysSourceLabel('MANUAL'), 'Nhập thủ công');
    assert.equal(formatWorkDaysSourceLabel(null), 'Chưa xác định');
  });

  it('calculates deduction totals and net salary preview safely', () => {
    const res = calcPayslipDeductionsSummary({
      gross_income: 12000000,
      bhxh_employee: 800000,
      bhyt_employee: 150000,
      bhtn_employee: 100000,
      union_fee: 100000,
      tax_income: 250000,
      other_deductions: 50000,
    });
    assert.equal(res.insuranceTotal, 1050000);
    assert.equal(res.totalDeductions, 1450000);
    assert.equal(res.netSalary, 10550000);

    const clamped = calcPayslipDeductionsSummary({
      gross_income: 5000000,
      union_fee: -100,
      tax_income: null,
      other_deductions: undefined,
    });
    assert.equal(clamped.totalDeductions, 0);
    assert.equal(clamped.netSalary, 5000000);
  });

  it('offers both work-day numbers only when they differ by at least one day', () => {
    assert.deepEqual(
      getWorkDaysAlternatives({ attendance_based_days: 1, standard_based_days: 26 }),
      { attendanceBasedDays: 1, standardBasedDays: 26 },
    );
    assert.deepEqual(
      getWorkDaysAlternatives({ attendance_based_days: '24', standard_based_days: '25' }),
      { attendanceBasedDays: 24, standardBasedDays: 25 },
    );
    assert.equal(getWorkDaysAlternatives({ attendance_based_days: 25.5, standard_based_days: 26 }), null);
    assert.equal(getWorkDaysAlternatives({ attendance_based_days: 18, standard_based_days: null }), null);
    assert.equal(getWorkDaysAlternatives({}), null);
    assert.equal(getWorkDaysAlternatives(null), null);
  });

  it('resolves hourly payslip and separates actual hours and deducted break hours', () => {
    const hourlyFromEmployee = {
      employee_id: 7,
      actual_work_days: 16,
      break_hours: 1.5,
      employee: { id: 7, full_name: 'Demo' },
    };
    const employees = [{ id: 7, work_shift: { calc_type: 'HOURLY' } }];
    assert.equal(isHourlyPayslip(hourlyFromEmployee, employees), true);
    assert.deepEqual(getPayslipWorkHoursBreakdown(hourlyFromEmployee, employees), {
      isHourly: true,
      actualHours: 16,
      breakHours: 1.5,
      showBreakRow: true,
    });

    const hourlyFromSource = {
      employee_id: 8,
      actual_work_days: 8,
      break_hours: 0,
      work_days_source: 'HOURLY_ATTENDANCE',
    };
    assert.equal(isHourlyPayslip(hourlyFromSource), true);
    assert.deepEqual(getPayslipWorkHoursBreakdown(hourlyFromSource), {
      isHourly: true,
      actualHours: 8,
      breakHours: 0,
      showBreakRow: true,
    });

    const daily = {
      employee_id: 9,
      actual_work_days: 24,
      break_hours: 0,
      employee: { id: 9, work_shift: { calc_type: 'DAILY' } },
    };
    assert.equal(isHourlyPayslip(daily), false);
    assert.deepEqual(getPayslipWorkHoursBreakdown(daily), {
      isHourly: false,
      actualHours: 0,
      breakHours: 0,
      showBreakRow: false,
    });
  });

  it('prefers historical work_days_source over current shift in both shift-change directions', () => {
    // Chiều 1: phiếu cũ là ca giờ (HOURLY_ATTENDANCE), nhân viên đã chuyển sang ca ngày (DAILY)
    const hourlyHistoryNowDaily = {
      employee_id: 21,
      actual_work_days: 160,
      break_hours: 12,
      work_days_source: 'HOURLY_ATTENDANCE',
      employee: { id: 21, work_shift: { calc_type: 'DAILY' } },
    };
    const dailyEmployees = [{ id: 21, work_shift: { calc_type: 'DAILY' } }];
    assert.equal(isHourlyPayslip(hourlyHistoryNowDaily, dailyEmployees), true);
    assert.deepEqual(getPayslipWorkHoursBreakdown(hourlyHistoryNowDaily, dailyEmployees), {
      isHourly: true,
      actualHours: 160,
      breakHours: 12,
      showBreakRow: true,
    });

    // Chiều 2: phiếu cũ là ca ngày (ATTENDANCE / STANDARD_FALLBACK), nhân viên đã chuyển sang ca giờ (HOURLY)
    const dailyHistoryNowHourly = {
      employee_id: 22,
      actual_work_days: 24,
      break_hours: null,
      work_days_source: 'ATTENDANCE',
      employee: { id: 22, work_shift: { calc_type: 'HOURLY' } },
    };
    const hourlyEmployees = [{ id: 22, work_shift: { calc_type: 'HOURLY' } }];
    assert.equal(isHourlyPayslip(dailyHistoryNowHourly, hourlyEmployees), false);
    assert.deepEqual(getPayslipWorkHoursBreakdown(dailyHistoryNowHourly, hourlyEmployees), {
      isHourly: false,
      actualHours: 0,
      breakHours: null,
      showBreakRow: false,
    });

    // Fallback ca hiện tại khi nguồn là MANUAL hoặc null
    assert.equal(
      isHourlyPayslip({ employee_id: 22, work_days_source: 'MANUAL' }, hourlyEmployees),
      true,
    );
    assert.equal(
      isHourlyPayslip({ employee_id: 21, work_days_source: null }, dailyEmployees),
      false,
    );
  });

  it('distinguishes null break_hours (unknown legacy data) from explicit 0 break_hours', () => {
    const legacyHourly = {
      employee_id: 30,
      actual_work_days: 120,
      break_hours: null,
      work_days_source: 'HOURLY_ATTENDANCE',
    };
    const breakdown = getPayslipWorkHoursBreakdown(legacyHourly);
    assert.equal(breakdown.breakHours, null);
    assert.equal(breakdown.showBreakRow, true);
    assert.equal(formatBreakHoursLabel(breakdown.breakHours), 'Chưa có dữ liệu');
    assert.equal(formatBreakHoursLabel(undefined), 'Chưa có dữ liệu');
    assert.equal(formatBreakHoursLabel(0), '0 giờ');
    assert.equal(formatBreakHoursLabel('1.5'), '1.5 giờ');
  });
});
