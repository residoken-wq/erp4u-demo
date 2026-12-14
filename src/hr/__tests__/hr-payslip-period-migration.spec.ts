import { QueryRunner } from 'typeorm';
import { UniquePayslipPeriod1795498820000 } from '../../database/migrations/1795498820000-UniquePayslipPeriod';

describe('unique payslip period migration', () => {
    const migration = new UniquePayslipPeriod1795498820000();

    it('reports the duplicate period without creating the index or altering data', async () => {
        const query = jest.fn().mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ employee_id: 1, month: 6, year: 2026, count: '2' }]);
        await expect(migration.up({ query } as unknown as QueryRunner))
            .rejects.toThrow('Nhân viên ID 1 có 2 phiếu trong kỳ 6/2026');
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.calls[1][0]).toContain('HAVING COUNT(*) > 1');
    });

    it('creates the unique index after checking for duplicates and drops it on rollback', async () => {
        const query = jest.fn().mockResolvedValue([]);
        const runner = { query } as unknown as QueryRunner;
        await migration.up(runner);
        await migration.down(runner);
        expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining('CREATE UNIQUE INDEX "UQ_payslips_employee_year_month"'));
        expect(query).toHaveBeenNthCalledWith(4, 'DROP INDEX "UQ_payslips_employee_year_month"');
    });
});
