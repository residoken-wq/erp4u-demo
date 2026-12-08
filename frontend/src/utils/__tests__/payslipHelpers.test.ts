import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergePayslipFromServer } from '../payslipHelpers.ts';

describe('payslipHelpers (FIX-PAYSLIP1)', () => {
  it('replaces existing payslip with recalculated server response values including 0', () => {
    const employees = [{ id: 1, full_name: 'Nhân viên Test 01' }];
    const current = [
      {
        id: 10,
        employee_id: 1,
        employee: employees[0],
        base_salary: 10000000,
        actual_work_days: 26,
        bonus: 500000,
        actual_salary: 10000000,
        gross_income: 10500000,
        net_salary: 10500000,
      },
    ];

    const serverResponse = {
      id: 10,
      employee_id: 1,
      base_salary: 10000000,
      actual_work_days: 0,
      bonus: 0,
      actual_salary: 0,
      gross_income: 0,
      net_salary: 0,
    };

    const next = mergePayslipFromServer(current, serverResponse, employees);
    assert.equal(next.length, 1);
    assert.equal(next[0].actual_salary, 0);
    assert.equal(next[0].gross_income, 0);
    assert.equal(next[0].net_salary, 0);
    assert.equal(next[0].employee.full_name, 'Nhân viên Test 01');
  });

  it('prepends newly created payslip and resolves employee from employees list', () => {
    const employees = [{ id: 2, full_name: 'Nhân viên Test 02' }];
    const current = [{ id: 10, employee_id: 1, net_salary: 5000000 }];
    const created = { id: 11, employee_id: 2, gross_income: 8000000, net_salary: 7500000 };

    const next = mergePayslipFromServer(current, created, employees);
    assert.equal(next.length, 2);
    assert.equal(next[0].id, 11);
    assert.equal(next[0].net_salary, 7500000);
    assert.equal(next[0].employee.full_name, 'Nhân viên Test 02');
  });

  it('returns existing list unchanged when server response is empty', () => {
    const current = [{ id: 10, net_salary: 5000000 }];
    assert.equal(mergePayslipFromServer(current, null), current);
    assert.equal(mergePayslipFromServer(current, {} as any), current);
  });
});
