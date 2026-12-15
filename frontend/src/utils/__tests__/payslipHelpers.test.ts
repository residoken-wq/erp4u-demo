import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcStandardWorkDays,
  formatWorkDaysSourceLabel,
  calcPayslipDeductionsSummary,
} from '../payslipHelpers.ts';

describe('Frontend Payslip Helpers', () => {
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
});
