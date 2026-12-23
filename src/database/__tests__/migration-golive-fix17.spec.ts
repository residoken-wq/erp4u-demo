import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../entities';
import { PayslipWorkSummary1795678820000 } from '../migrations/1795678820000-PayslipWorkSummary';
import { PayslipStandardWorkDaysSource1795928820000 } from '../migrations/1795928820000-PayslipStandardWorkDaysSource';
import { PayslipBreakHours1795958820000 } from '../migrations/1795958820000-PayslipBreakHours';

describe('Payslip work days migrations', () => {
  it('registers the work day columns in migration order at the end of payslips', async () => {
    const ds = new DataSource({
      type: 'postgres',
      entities: ENTITIES,
    });
    await (ds as any).buildMetadatas();

    const meta = ds.getMetadata('payslips');
    const colNames = meta.columns.map((c) => c.databaseName);
    expect(colNames.slice(-4)).toEqual(['work_days_source', 'overtime_hours', 'standard_work_days_source', 'break_hours']);
    expect(meta.columns.find(c => c.databaseName === 'standard_work_days_source')).toMatchObject({
      type: 'varchar', length: '16', isNullable: true,
    });

    const actualWorkDaysCol = meta.columns.find((c) => c.databaseName === 'actual_work_days');
    expect(actualWorkDaysCol?.precision).toBe(6);
    expect(actualWorkDaysCol?.scale).toBe(2);
    expect(actualWorkDaysCol?.isNullable).toBe(false);
    expect(actualWorkDaysCol?.default).toBe(0);

    const breakCol = meta.columns.find((c) => c.databaseName === 'break_hours');
    expect(breakCol?.precision).toBe(6);
    expect(breakCol?.scale).toBe(2);
    expect(breakCol?.isNullable).toBe(true);

    const attendanceMeta = ds.getMetadata('attendances');
    const attColNames = attendanceMeta.columns.map((c) => c.databaseName);
    expect(attColNames[attColNames.length - 1]).toBe('break_hours');
    const attBreakCol = attendanceMeta.columns.find((c) => c.databaseName === 'break_hours');
    expect(attBreakCol?.precision).toBe(6);
    expect(attBreakCol?.scale).toBe(2);
    expect(attBreakCol?.isNullable).toBe(true);

    const sourceCol = meta.columns.find((c) => c.databaseName === 'work_days_source');
    expect(sourceCol?.isNullable).toBe(true);
    expect(sourceCol?.length).toBe('50');

    const otCol = meta.columns.find((c) => c.databaseName === 'overtime_hours');
    expect(otCol?.isNullable).toBe(false);
    expect(otCol?.default).toBe(0);
  });

  it('adds a nullable standard work days source without backfilling old payslips and drops it on rollback', async () => {
    const migration = new PayslipStandardWorkDaysSource1795928820000();
    const query = jest.fn();
    const runner = { query } as unknown as QueryRunner;
    await migration.up(runner);
    await migration.down(runner);
    expect(query.mock.calls).toEqual([
      ['ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "standard_work_days_source" varchar(16) NULL'],
      ['ALTER TABLE "payslips" DROP COLUMN IF EXISTS "standard_work_days_source"'],
    ]);
  });

  it('adds and drops work_days_source and overtime_hours cleanly', async () => {
    const migration = new PayslipWorkSummary1795678820000();
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
        return [];
      },
    } as unknown as QueryRunner;

    await migration.up(runner);
    await migration.down(runner);

    expect(queries[0]).toContain('ADD "work_days_source" character varying(50)');
    expect(queries[0]).toContain('ADD "overtime_hours" numeric(6,2) NOT NULL DEFAULT \'0\'');
    expect(queries[1]).toContain('DROP COLUMN "overtime_hours"');
    expect(queries[1]).toContain('DROP COLUMN "work_days_source"');
  });

  it('updates actual_work_days precision and adds nullable break_hours on payslips and attendances', async () => {
    const migration = new PayslipBreakHours1795958820000();
    const query = jest.fn().mockResolvedValue([]);
    const runner = { query } as unknown as QueryRunner;
    await migration.up(runner);
    await migration.down(runner);
    expect(query.mock.calls).toEqual([
      ['ALTER TABLE "payslips" ALTER COLUMN "actual_work_days" TYPE numeric(6,2)'],
      ['ALTER TABLE "payslips" ADD "break_hours" numeric(6,2)'],
      ['ALTER TABLE "attendances" ADD "break_hours" numeric(6,2)'],
      ['ALTER TABLE "attendances" DROP COLUMN "break_hours"'],
      ['ALTER TABLE "payslips" DROP COLUMN "break_hours"'],
      ['ALTER TABLE "payslips" ALTER COLUMN "actual_work_days" TYPE numeric(4,1)'],
    ]);
  });
});
