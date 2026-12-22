import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayslipPayload } from '../payslipHelpers.ts';

describe('buildPayslipPayload', () => {
    it('omits unchanged standard days when editing only the bonus', () => {
        const values = { bonus: 500000, standard_work_days: 26 };
        assert.deepEqual(buildPayslipPayload(values, '26.00'), { bonus: 500000 });
        assert.equal(values.standard_work_days, 26);
    });

    it('sends a manual change to standard days', () => {
        const values = { standard_work_days: 24, actual_work_days: 23 };
        assert.deepEqual(buildPayslipPayload(values, 26), values);
    });

    it('omits an unchanged standard value regardless of its number (edit mode only)', () => {
        for (const days of [22, 26]) {
            assert.deepEqual(buildPayslipPayload({ employee_id: 1, standard_work_days: days }, days), { employee_id: 1 });
        }
    });

    it('sends 26 when explicitly confirmed', () => {
        assert.deepEqual(buildPayslipPayload({ standard_work_days: '26' }, 26, true), { standard_work_days: 26 });
    });
});
